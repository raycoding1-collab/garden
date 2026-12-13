import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GLSL_NOISE } from '../core/glsl.js';
import { GLSL_ROOF, ISLAND, LAGOON } from '../core/config.js';

const VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`;

// ---------------------------------------------------------------------------
// Volumetric sunlight: ray-marched in-scattering through the real sun shadow map
// ---------------------------------------------------------------------------
const VOL_FRAG = /* glsl */`
#include <packing>
uniform sampler2D tDepth;
uniform sampler2DShadow tShadow;
uniform mat4 uShadowMatrix;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmb;
uniform float uDensity;
uniform float uOutDensity;
uniform float uMist;
uniform float uTime;
uniform float uMaxDist;
uniform float uHasShadow;
uniform vec2 uRes;
uniform float uJitterT;
uniform int uSteps;
varying vec2 vUv;
${GLSL_NOISE}
${GLSL_ROOF}

float density( vec3 p ) {
	float inside = step( ellipseD( p.xz ), 1.0 ) * step( p.y, roofHeight( p.xz ) );
	float base = mix( uOutDensity, uDensity, inside );
	float hf = exp( - max( p.y, 0.0 ) * 0.045 );
	float n = vnoise3( p * 0.06 + vec3( uTime * 0.04, - uTime * 0.01, uTime * 0.025 ) );
	float d = base * ( 0.45 + 0.55 * hf ) * ( 0.55 + 0.9 * n );
	// mist from the island waterfalls and the terrace cascade
	vec2 q = p.xz - vec2( ${ISLAND.x.toFixed( 1 )}, ${ISLAND.z.toFixed( 1 )} );
	float r = length( q );
	float ring = exp( - ( r - 11.8 ) * ( r - 11.8 ) / 14.0 ) * exp( - max( p.y - ${LAGOON.level.toFixed( 2 )}, 0.0 ) / 6.0 );
	float casc = exp( - dot( p.xz - vec2( 2.5, - 12.0 ), p.xz - vec2( 2.5, - 12.0 ) ) / 22.0 ) * exp( - max( p.y + 0.5, 0.0 ) / 2.5 );
	float wisp = vnoise3( p * vec3( 0.32, 0.22, 0.32 ) + vec3( uTime * 0.05, - uTime * 0.16, 0.0 ) );
	wisp = wisp * wisp * 1.8;
	d += uMist * ( ring + casc * 0.35 ) * ( 0.15 + wisp ) * ( 0.6 + 0.8 * n ) * inside;
	return d;
}

void main() {
	float depth = texture2D( tDepth, vUv ).r;
	vec4 clip = vec4( vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0 );
	vec4 vp = uInvProj * clip; vp /= vp.w;
	vec3 wp = ( uCamWorld * vec4( vp.xyz, 1.0 ) ).xyz;
	vec3 rd = wp - uCamPos;
	float L = length( rd ); rd /= L;
	if ( depth >= 0.99999 ) L = uMaxDist;
	L = min( L, uMaxDist );
	float jitter = fract( ign( gl_FragCoord.xy ) + uJitterT );
	int nSteps = clamp( uSteps, 1, MAX_STEPS );
	float dt = L / float( nSteps );
	float mu = dot( rd, uSunDir );
	float g = 0.5;
	float hg = ( 1.0 - g * g ) / pow( 1.0 + g * g - 2.0 * g * mu, 1.5 );
	float phase = mix( 1.0, hg, 0.6 );
	vec3 acc = vec3( 0.0 );
	float T = 1.0;
	for ( int i = 0; i < MAX_STEPS; i ++ ) {
		if ( i >= nSteps ) break;
		float t = ( float( i ) + jitter ) * dt;
		vec3 p = uCamPos + rd * t;
		float dens = density( p );
		if ( dens > 1e-5 ) {
			float vis = 1.0;
			if ( uHasShadow > 0.5 ) {
				vec4 sc = uShadowMatrix * vec4( p, 1.0 );
				if ( sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0 ) vis = texture( tShadow, vec3( sc.xy, sc.z - 0.0015 ) );
			}
			vec3 S = ( uSunColor * vis * phase + uAmb ) * dens;
			float ext = dens * dt;
			acc += T * S * dt;
			T *= exp( - ext );
		}
	}
	gl_FragColor = vec4( acc, T );
}
`;

// depth-aware blur on the half-res volume
const BLUR_FRAG = /* glsl */`
#include <packing>
uniform sampler2D tVol;
uniform sampler2D tDepth;
uniform vec2 uDir;
uniform vec2 uTexel;
uniform float uNear;
uniform float uFar;
varying vec2 vUv;
float lin( vec2 uv ) { return - perspectiveDepthToViewZ( texture2D( tDepth, uv ).r, uNear, uFar ); }
void main() {
	float d0 = lin( vUv );
	vec4 sum = vec4( 0.0 ); float wsum = 0.0;
	for ( int i = - 4; i <= 4; i ++ ) {
		vec2 uv = vUv + uDir * uTexel * float( i ) * 1.5;
		float d = lin( uv );
		float w = exp( - float( i * i ) / 10.0 ) * exp( - abs( d - d0 ) / ( 0.04 * d0 + 0.2 ) );
		sum += texture2D( tVol, uv ) * w; wsum += w;
	}
	gl_FragColor = sum / max( wsum, 1e-4 );
}
`;

// composite scene with fog (joint bilateral upsample)
const COMP_FRAG = /* glsl */`
#include <packing>
uniform sampler2D tScene;
uniform sampler2D tVol;
uniform sampler2D tDepth;
uniform vec2 uLowRes;
uniform float uNear;
uniform float uFar;
uniform float uVolOn;
varying vec2 vUv;
float lin( vec2 uv ) { return - perspectiveDepthToViewZ( texture2D( tDepth, uv ).r, uNear, uFar ); }
void main() {
	vec4 sc = texture2D( tScene, vUv );
	sc.rgb = clamp( sc.rgb, vec3( 0.0 ), vec3( 2000.0 ) );
	if ( any( isnan( sc.rgb ) ) ) sc.rgb = vec3( 0.0 );
	if ( uVolOn < 0.5 ) { gl_FragColor = sc; return; }
	float d0 = lin( vUv );
	vec2 p = vUv * uLowRes - 0.5;
	vec2 f = fract( p ); vec2 b = ( floor( p ) + 0.5 ) / uLowRes;
	vec4 acc = vec4( 0.0 ); float ws = 0.0;
	for ( int j = 0; j < 2; j ++ ) for ( int i = 0; i < 2; i ++ ) {
		vec2 uv = b + vec2( float( i ), float( j ) ) / uLowRes;
		float bw = ( i == 0 ? 1.0 - f.x : f.x ) * ( j == 0 ? 1.0 - f.y : f.y );
		float dd = lin( uv );
		float w = bw * exp( - abs( dd - d0 ) / ( 0.03 * d0 + 0.15 ) ) + 1e-4;
		acc += texture2D( tVol, uv ) * w; ws += w;
	}
	vec4 v = acc / ws;
	gl_FragColor = vec4( sc.rgb * v.a + v.rgb, 1.0 );
}
`;

// final: tone mapping, grading, vignette, grain, sRGB
const FINAL_FRAG = /* glsl */`
uniform sampler2D tColor;
uniform float uTime;
uniform float uVignette;
uniform float uGrain;
uniform float uSat;
uniform float uWarm;
uniform float uCA;
uniform vec2 uRes;
uniform float uLookPow;
uniform float uLookSat;
uniform float uLift;
uniform vec2 uSrcTexel;
uniform float uSharp;
uniform sampler2D tFreeze;
uniform float uFreeze;
varying vec2 vUv;
#include <tonemapping_pars_fragment>
// AgX with a configurable 'punchy' look (power / saturation applied in AgX log space)
vec3 AgXLook( vec3 color ) {
	const mat3 AgXInsetMatrix = mat3(
		vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ),
		vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ),
		vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 )
	);
	const mat3 AgXOutsetMatrix = mat3(
		vec3( 1.1271005818144368, - 0.1413297634984383, - 0.14132976349843826 ),
		vec3( - 0.11060664309660323, 1.157823702216272, - 0.11060664309660294 ),
		vec3( - 0.016493938717834573, - 0.016493938717834257, 1.2519364065950405 )
	);
	const float AgxMinEv = - 12.47393;
	const float AgxMaxEv = 4.026069;
	color *= toneMappingExposure;
	color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
	color = AgXInsetMatrix * color;
	color = max( color, 1e-10 );
	color = log2( color );
	color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv );
	color = clamp( color, 0.0, 1.0 );
	color = agxDefaultContrastApprox( color );
	float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
	color = pow( max( color, 0.0 ), vec3( uLookPow ) );
	color = max( luma + uLookSat * ( color - luma ), 0.0 );
	color = AgXOutsetMatrix * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	color = LINEAR_REC2020_TO_LINEAR_SRGB * color;
	return clamp( color, 0.0, 1.0 );
}
float h12( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * 0.1031 ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.x + p3.y ) * p3.z ); }
void main() {
	vec2 d = vUv - 0.5;
	float r2 = dot( d, d );
	vec3 c;
	c.r = texture2D( tColor, vUv - d * uCA * r2 ).r;
	c.g = texture2D( tColor, vUv ).g;
	c.b = texture2D( tColor, vUv + d * uCA * r2 ).b;
	if ( uSharp > 0.0 ) {
		// the scene is rendered below the output resolution: restore edge contrast
		vec3 n4 = texture2D( tColor, vUv + vec2( uSrcTexel.x, 0.0 ) ).rgb + texture2D( tColor, vUv - vec2( uSrcTexel.x, 0.0 ) ).rgb
			+ texture2D( tColor, vUv + vec2( 0.0, uSrcTexel.y ) ).rgb + texture2D( tColor, vUv - vec2( 0.0, uSrcTexel.y ) ).rgb;
		vec3 cc = texture2D( tColor, vUv ).rgb;
		vec3 hp = cc - n4 * 0.25;
		// limit the boost on bright edges so it never rings
		c = max( c + hp * uSharp / ( 1.0 + abs( hp ) * 2.0 ), 0.0 );
	}
	c = AgXLook( c );
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	c = max( mix( vec3( l ), c, uSat ), 0.0 );
	// split toning: warm highlights, cool-teal shadows
	c *= mix( vec3( 0.97, 1.0, 1.03 ), vec3( 1.0 + uWarm, 1.0, 1.0 - uWarm * 1.3 ), smoothstep( 0.05, 0.6, l ) );
	c = sRGBTransferOETF( vec4( c, 1.0 ) ).rgb;
	// gentle S-curve
	c = mix( c, c * c * ( 3.0 - 2.0 * c ), 0.12 );
	c = max( c - uLift, 0.0 ) / ( 1.0 - uLift );
	float asp = uRes.x / uRes.y;
	float v = smoothstep( 1.05, 0.25, length( d * vec2( asp * 0.75, 1.0 ) ) );
	c *= mix( 1.0, v, uVignette );
	c += ( h12( gl_FragCoord.xy + fract( uTime * 13.7 ) * 400.0 ) - 0.5 ) * uGrain;
	if ( uFreeze > 0.0 ) c = mix( c, texture2D( tFreeze, vUv ).rgb, uFreeze );
	gl_FragColor = vec4( c, 1.0 );
}
`;

const NOOP = () => {};
const _pv = new THREE.Matrix4(), _frustum = new THREE.Frustum();

export class Pipeline {

	// opts.half: RGBA16F colour targets are renderable (EXT_color_buffer_float or
	// _half_float). Without them the HDR targets fall back to 8 bits and bloom is
	// switched off, so the page still renders instead of failing.
	constructor( renderer, scene, camera, sun, { half = true, msaa = 4, volSteps = 40, volScale = 0.5 } = {} ) {

		this.renderer = renderer;
		this.scene = scene;
		this.camera = camera;
		this.sun = sun;
		this.half = half;
		this.type = half ? THREE.HalfFloatType : THREE.UnsignedByteType;
		this.msaa = msaa;
		this.volSteps = volSteps;
		this.volScale = volScale;
		this.volOn = true;
		this.bloomOn = half;
		this.reflector = null;        // the lagoon's Reflector (rendered before the main pass)
		this.w = 1; this.h = 1;       // internal (render) size
		this.ow = 1; this.oh = 1;     // output (canvas) size

		const type = this.type;
		this.depthTex = new THREE.DepthTexture( 1, 1, THREE.FloatType );
		this.rtScene = new THREE.WebGLRenderTarget( 1, 1, {
			type, samples: this.msaa, depthTexture: this.depthTex, depthBuffer: true
		} );
		this.rtVol = new THREE.WebGLRenderTarget( 1, 1, { type, depthBuffer: false } );
		this.rtVol2 = new THREE.WebGLRenderTarget( 1, 1, { type, depthBuffer: false } );
		this.rtComp = new THREE.WebGLRenderTarget( 1, 1, { type, depthBuffer: false } );
		// two display-referred snapshots for dissolves between perspectives (allocated on first use)
		this.rtFreeze = [ null, null ];
		this.freezeIdx = 0;

		this.volMat = new THREE.ShaderMaterial( {
			defines: { MAX_STEPS: 64 },
			uniforms: {
				tDepth: { value: this.depthTex }, tShadow: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() },
				uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
				uSunDir: { value: new THREE.Vector3( 0, 1, 0 ) }, uSunColor: { value: new THREE.Color() }, uAmb: { value: new THREE.Color() },
				uDensity: { value: 0.009 }, uOutDensity: { value: 0.00045 }, uMist: { value: 0.05 }, uTime: { value: 0 },
				uMaxDist: { value: 220 }, uHasShadow: { value: 0 }, uRes: { value: new THREE.Vector2() }, uJitterT: { value: 0 },
				uSteps: { value: this.volSteps }
			},
			vertexShader: VERT, fragmentShader: VOL_FRAG, depthTest: false, depthWrite: false
		} );
		this.blurMat = new THREE.ShaderMaterial( {
			uniforms: {
				tVol: { value: null }, tDepth: { value: this.depthTex }, uDir: { value: new THREE.Vector2( 1, 0 ) },
				uTexel: { value: new THREE.Vector2() }, uNear: { value: 0.1 }, uFar: { value: 1000 }
			},
			vertexShader: VERT, fragmentShader: BLUR_FRAG, depthTest: false, depthWrite: false
		} );
		this.compMat = new THREE.ShaderMaterial( {
			uniforms: {
				tScene: { value: this.rtScene.texture }, tVol: { value: this.rtVol.texture }, tDepth: { value: this.depthTex },
				uLowRes: { value: new THREE.Vector2() }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uVolOn: { value: 1 }
			},
			vertexShader: VERT, fragmentShader: COMP_FRAG, depthTest: false, depthWrite: false
		} );
		this.finalMat = new THREE.ShaderMaterial( {
			uniforms: {
				tColor: { value: this.rtComp.texture }, toneMappingExposure: { value: 1 }, uTime: { value: 0 },
				uVignette: { value: 0.32 }, uGrain: { value: 0.012 }, uSat: { value: 1.06 }, uWarm: { value: 0.03 },
				uCA: { value: 0.006 }, uRes: { value: new THREE.Vector2() },
				uLookPow: { value: 1.22 }, uLookSat: { value: 1.25 }, uLift: { value: 0.0 },
				uSrcTexel: { value: new THREE.Vector2() }, uSharp: { value: 0 },
				tFreeze: { value: null }, uFreeze: { value: 0 }
			},
			vertexShader: VERT, fragmentShader: FINAL_FRAG, depthTest: false, depthWrite: false
		} );
		// offline film rendering: sub-frames are averaged here (motion blur + anti-aliasing)
		this.rtAccum = null;
		this.accumMat = new THREE.ShaderMaterial( {
			uniforms: { tSrc: { value: null }, uWeight: { value: 1 } },
			vertexShader: VERT,
			fragmentShader: 'uniform sampler2D tSrc; uniform float uWeight; varying vec2 vUv; void main() { gl_FragColor = texture2D( tSrc, vUv ) * uWeight; }',
			depthTest: false, depthWrite: false, transparent: true,
			blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
			blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor
		} );
		this.quad = new FullScreenQuad( this.volMat );
		this.bloom = new UnrealBloomPass( new THREE.Vector2( 256, 256 ), 0.2, 0.42, 6.0 );
		this._clear = new THREE.Color();
		// a 1x1 stand-in for the snapshot so the final shader always has a valid sampler
		this.blank = new THREE.DataTexture( new Uint8Array( [ 0, 0, 0, 255 ] ), 1, 1 );
		this.blank.needsUpdate = true;
		this.finalMat.uniforms.tFreeze.value = this.blank;

	}

	// Changes that never recompile a shader: the step count is a uniform, MSAA is
	// a render-target setting and the volumetric scale only resizes two small
	// targets.
	setQuality( { msaa = this.msaa, volSteps = this.volSteps, volScale = this.volScale, bloom = this.half, vol = true } ) {

		const sizeChanged = volScale !== this.volScale;
		if ( msaa !== this.msaa ) {

			this.msaa = msaa;
			this.rtScene.samples = msaa;
			this.rtScene.dispose();

		}

		this.volSteps = volSteps;
		this.volMat.uniforms.uSteps.value = volSteps;
		this.volScale = volScale;
		this.bloomOn = bloom && this.half;
		this.volOn = vol;
		if ( sizeChanged ) this.setSize( this.w, this.h );

	}

	setSize( w, h ) {

		this.w = w; this.h = h;
		this.rtScene.setSize( w, h );
		const vw = Math.max( 1, Math.round( w * this.volScale ) ), vh = Math.max( 1, Math.round( h * this.volScale ) );
		this.rtVol.setSize( vw, vh );
		this.rtVol2.setSize( vw, vh );
		this.rtComp.setSize( w, h );
		if ( this.rtAccum ) this.rtAccum.setSize( w, h );
		this.bloom.setSize( w, h );
		this.compMat.uniforms.uLowRes.value.set( vw, vh );
		this.blurMat.uniforms.uTexel.value.set( 1 / vw, 1 / vh );
		this.volMat.uniforms.uRes.value.set( vw, vh );
		this.finalMat.uniforms.uSrcTexel.value.set( 1 / w, 1 / h );
		this.updateSharpen();

	}

	// The canvas size. The final grade (grain, vignette) runs at this size, so the
	// look stays the same when the internal resolution adapts.
	setOutputSize( w, h ) {

		this.ow = w; this.oh = h;
		this.finalMat.uniforms.uRes.value.set( w, h );
		for ( const rt of this.rtFreeze ) if ( rt ) rt.setSize( w, h );
		this.updateSharpen();

	}

	updateSharpen() {

		// no sharpening at full resolution; up to 0.5 as the scene drops below it
		const r = Math.min( this.w / Math.max( 1, this.ow ), this.h / Math.max( 1, this.oh ) );
		this.finalMat.uniforms.uSharp.value = r >= 0.97 ? 0 : Math.min( 0.5, ( 1 - r ) * 1.2 );

	}

	setAtmosphere( { density, mist, sunColor, amb, outDensity } ) {

		const u = this.volMat.uniforms;
		if ( density !== undefined ) u.uDensity.value = density;
		if ( outDensity !== undefined ) u.uOutDensity.value = outDensity;
		if ( mist !== undefined ) u.uMist.value = mist;
		if ( sunColor ) u.uSunColor.value.copy( sunColor );
		if ( amb ) u.uAmb.value.copy( amb );

	}

	render( time, { shadows = true } = {} ) {

		this.renderHDR( time, { shadows } );
		this.post( time, this.rtComp );

	}

	// scene + volumetrics + composite, in linear HDR, into rtComp
	renderHDR( time, { shadows = true } = {} ) {

		const r = this.renderer, cam = this.camera;
		const shadowsOn = r.shadowMap.enabled;
		if ( shadows ) r.shadowMap.needsUpdate = true;

		// The lagoon reflection is rendered here, at the top level, instead of from
		// inside the main pass (the Reflector's onBeforeRender). three keeps one
		// lights state per nesting depth, so a nested pass made every lit material
		// switch lights-state versions twice per frame and re-resolve its program
		// (CPU time and garbage on every frame). Same frustum test as three's.
		const refl = this.reflector;
		let reflRender = null;
		if ( refl && refl.visible ) {

			cam.updateMatrixWorld();
			_pv.multiplyMatrices( cam.projectionMatrix, cam.matrixWorldInverse );
			_frustum.setFromProjectionMatrix( _pv, cam.coordinateSystem );
			if ( _frustum.intersectsObject( refl ) ) refl.onBeforeRender( r, this.scene, cam );
			reflRender = refl.onBeforeRender;
			refl.onBeforeRender = NOOP;

		}

		r.setRenderTarget( this.rtScene );
		r.clear();
		r.render( this.scene, cam );
		if ( reflRender ) refl.onBeforeRender = reflRender;

		const near = cam.near, far = cam.far;
		if ( this.volOn ) {

			const u = this.volMat.uniforms;
			u.uInvProj.value.copy( cam.projectionMatrixInverse );
			u.uCamWorld.value.copy( cam.matrixWorld );
			u.uCamPos.value.setFromMatrixPosition( cam.matrixWorld );
			u.uTime.value = time;
			const sh = this.sun.shadow;
			if ( shadowsOn && sh.map && sh.map.depthTexture ) {

				u.tShadow.value = sh.map.depthTexture;
				u.uShadowMatrix.value.copy( sh.matrix );
				u.uHasShadow.value = 1;

			} else u.uHasShadow.value = 0;
			u.uSunDir.value.copy( this.sun.position ).sub( this.sun.target.position ).normalize();

			this.quad.material = this.volMat;
			r.setRenderTarget( this.rtVol );
			this.quad.render( r );

			const b = this.blurMat.uniforms;
			b.uNear.value = near; b.uFar.value = far;
			b.tVol.value = this.rtVol.texture; b.uDir.value.set( 1, 0 );
			this.quad.material = this.blurMat;
			r.setRenderTarget( this.rtVol2 );
			this.quad.render( r );
			b.tVol.value = this.rtVol2.texture; b.uDir.value.set( 0, 1 );
			r.setRenderTarget( this.rtVol );
			this.quad.render( r );

		}

		const c = this.compMat.uniforms;
		c.uNear.value = near; c.uFar.value = far; c.uVolOn.value = this.volOn ? 1 : 0;
		this.quad.material = this.compMat;
		r.setRenderTarget( this.rtComp );
		this.quad.render( r );

	}

	// add the current HDR frame into the accumulation buffer with a weight
	accumulate( weight, first ) {

		const r = this.renderer;
		if ( ! this.rtAccum ) {

			this.rtAccum = new THREE.WebGLRenderTarget( this.w, this.h, { type: this.type, depthBuffer: false } );

		}

		r.setRenderTarget( this.rtAccum );
		if ( first ) {

			const ca = r.getClearAlpha();
			r.getClearColor( this._clear );
			r.setClearColor( 0x000000, 0 );
			r.clear( true, false, false );
			r.setClearColor( this._clear, ca );

		}

		this.accumMat.uniforms.tSrc.value = this.rtComp.texture;
		this.accumMat.uniforms.uWeight.value = weight;
		this.quad.material = this.accumMat;
		const ac = r.autoClear;
		r.autoClear = false; // add on top of the earlier sub-frames
		this.quad.render( r );
		r.autoClear = ac;

	}

	// bloom, grade, grain and output to the canvas (or to a snapshot target)
	post( time, src, target = null ) {

		const r = this.renderer;
		if ( this.bloomOn && target === null ) this.bloom.render( r, null, src, 0, false );

		this.finalMat.uniforms.tColor.value = src.texture;
		this.finalMat.uniforms.uTime.value = time;
		this.quad.material = this.finalMat;
		r.setRenderTarget( target );
		this.quad.render( r );

	}

	// Keep what is on screen now (the last frame, including a dissolve in
	// progress) so the next perspective can dissolve from it. rtComp still holds
	// the last frame with its bloom, so this is a single cheap pass.
	snapshot( time ) {

		const i = this.freezeIdx ^ 1;
		if ( ! this.rtFreeze[ i ] ) {

			this.rtFreeze[ i ] = new THREE.WebGLRenderTarget( this.ow, this.oh, { type: THREE.UnsignedByteType, depthBuffer: false } );

		}

		const u = this.finalMat.uniforms;
		if ( u.uFreeze.value <= 0 ) u.tFreeze.value = this.blank;
		this.post( time, this.rtComp, this.rtFreeze[ i ] );
		this.freezeIdx = i;
		u.tFreeze.value = this.rtFreeze[ i ].texture;
		u.uFreeze.value = 1;

	}

	setFreeze( k ) {

		const u = this.finalMat.uniforms;
		u.uFreeze.value = k;
		if ( k <= 0 ) u.tFreeze.value = this.blank;

	}

	// Memory held by the resolution-dependent targets (bytes), for the budget
	bytes() {

		const c = this.half ? 8 : 4;
		const px = this.w * this.h;
		const s = this.msaa;
		let n = px * ( c + 4 ) + ( s > 0 ? px * s * ( c + 4 ) : 0 ) + px * c;
		n += 2 * this.rtVol.width * this.rtVol.height * c;
		n += px * c * ( 0.25 + 2 / 3 );
		for ( const rt of this.rtFreeze ) if ( rt ) n += rt.width * rt.height * 4;
		return n;

	}

	// release the GPU-side targets (they are recreated on the next render)
	disposeTargets() {

		for ( const rt of [ this.rtScene, this.rtVol, this.rtVol2, this.rtComp, this.rtAccum, ...this.rtFreeze ] ) if ( rt ) rt.dispose();
		this.setFreeze( 0 );

	}

}
