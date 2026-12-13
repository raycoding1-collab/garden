import * as THREE from 'three';
import { A, B, LAGOON, ellD, lagoonSD, roofH } from '../core/config.js';
import { RNG } from '../core/rng.js';
import { U } from '../core/materials.js';
import { butterflyTexture, softSpriteTexture } from '../core/textures.js';
import { heightAt, pathAt } from './terrain.js';

// ---------------------------------------------------------------------------
// Butterflies: instanced two-wing quads, flight and flapping in the vertex shader
// ---------------------------------------------------------------------------
const BUTTERFLY_VERT = /* glsl */`
attribute float aWing;           // -1 left, +1 right
attribute vec3 aHome;
attribute vec4 aParam;           // speed, phase, radius, type
uniform float uTime;
varying vec2 vUv;
varying float vType;
varying float vShade;
vec3 pathAt( float t, vec4 prm ) {
	float r = prm.z;
	return vec3(
		sin( t * 0.31 + prm.y ) * r + sin( t * 0.83 + prm.y * 2.1 ) * r * 0.35,
		sin( t * 0.57 + prm.y * 1.7 ) * 0.55 + sin( t * 1.9 + prm.y ) * 0.12,
		cos( t * 0.23 + prm.y * 0.7 ) * r + cos( t * 0.71 + prm.y * 3.1 ) * r * 0.3 );
}
void main() {
	float t = uTime * aParam.x + aParam.y * 10.0;
	vec3 p = aHome + pathAt( t, aParam );
	vec3 v = pathAt( t + 0.05, aParam ) - pathAt( t - 0.05, aParam );
	vec3 fwd = normalize( vec3( v.x, v.y * 0.3, v.z ) + 1e-4 );
	vec3 side = normalize( cross( vec3( 0.0, 1.0, 0.0 ), fwd ) );
	vec3 up = cross( fwd, side );
	// wing flap: fast beats with occasional glides
	float glide = smoothstep( 0.55, 0.9, sin( t * 0.9 + aParam.y * 5.0 ) );
	float flap = mix( sin( uTime * 17.0 * ( 0.85 + aParam.x ) + aParam.y * 30.0 ), 0.35, glide );
	float ang = 0.15 + flap * 1.05;
	// local wing vertex: position.x along span (0..1), position.z along chord (-0.5..0.5)
	float span = position.x * 0.09;
	float chord = position.z * 0.085;
	vec3 local = side * ( aWing * span * cos( ang ) ) + up * ( span * sin( ang ) ) + fwd * chord;
	vec3 wp = p + local;
	vUv = vec2( aParam.w * 0.5 + position.x * 0.5 * 0.98 + 0.005, 0.5 - position.z );
	vType = aParam.w;
	vShade = 0.65 + 0.35 * sin( ang );
	gl_Position = projectionMatrix * viewMatrix * vec4( wp, 1.0 );
}
`;

const BUTTERFLY_FRAG = /* glsl */`
uniform sampler2D uMap;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uNight;
varying vec2 vUv;
varying float vType;
varying float vShade;
void main() {
	vec4 t = texture2D( uMap, vUv );
	if ( t.a < 0.5 ) discard;
	vec3 c = t.rgb * ( uAmbient * 1.3 + uSunColor * 0.11 * vShade );
	// morpho blue has an iridescent sheen
	c += vec3( 0.05, 0.25, 0.6 ) * ( 1.0 - vType ) * vShade * 0.6 * ( 1.0 - uNight );
	gl_FragColor = vec4( c * ( 1.0 - uNight * 0.85 ), 1.0 );
}
`;

function buildButterflies( rng, homes ) {

	const n = homes.length;
	const wing = new THREE.BufferGeometry();
	// two quads; x = span 0..1, z = chord -0.5..0.5
	const pos = [], wingSide = [], idx = [];
	for ( const s of [ - 1, 1 ] ) {

		const b = pos.length / 3;
		pos.push( 0, 0, - 0.5, 1, 0, - 0.5, 1, 0, 0.5, 0, 0, 0.5 );
		wingSide.push( s, s, s, s );
		idx.push( b, b + 1, b + 2, b, b + 2, b + 3 );

	}

	const geo = new THREE.InstancedBufferGeometry();
	geo.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	geo.setAttribute( 'aWing', new THREE.Float32BufferAttribute( wingSide, 1 ) );
	geo.setIndex( idx );
	const home = new Float32Array( n * 3 ), prm = new Float32Array( n * 4 );
	homes.forEach( ( h, i ) => {

		home.set( h, i * 3 );
		prm.set( [ rng.range( 0.45, 0.9 ), rng.next() * 6.28, rng.range( 1.2, 3.2 ), rng.chance( 0.55 ) ? 0 : 1 ], i * 4 );

	} );
	geo.setAttribute( 'aHome', new THREE.InstancedBufferAttribute( home, 3 ) );
	geo.setAttribute( 'aParam', new THREE.InstancedBufferAttribute( prm, 4 ) );
	geo.instanceCount = n;
	const mat = new THREE.ShaderMaterial( {
		uniforms: { uTime: U.uTime, uMap: { value: butterflyTexture() }, uSunColor: U.uSunColor, uAmbient: U.uAmbient, uNight: U.uNight },
		vertexShader: BUTTERFLY_VERT, fragmentShader: BUTTERFLY_FRAG, side: THREE.DoubleSide
	} );
	const mesh = new THREE.Mesh( geo, mat );
	mesh.frustumCulled = false;
	mesh.name = 'butterflies';
	mesh.userData.noEnv = true;
	return mesh;

}

// ---------------------------------------------------------------------------
// Fireflies (night) and sunlit dust motes (day): drifting point sprites
// ---------------------------------------------------------------------------
const MOTE_VERT = /* glsl */`
attribute vec4 aSeed;
uniform float uTime;
uniform float uScale;
uniform float uSize;
uniform float uFirefly;
varying float vBlink;
void main() {
	vec3 p = position;
	float t = uTime * ( 0.08 + aSeed.x * 0.08 );
	p += vec3( sin( t * 3.1 + aSeed.y * 6.28 ), sin( t * 2.3 + aSeed.z * 6.28 ) * 0.6, cos( t * 2.7 + aSeed.w * 6.28 ) ) * ( 0.6 + aSeed.x * 1.4 );
	vec4 mv = viewMatrix * vec4( p, 1.0 );
	gl_PointSize = clamp( uSize * ( 0.6 + aSeed.y * 0.8 ) * uScale / - mv.z, 1.0, 16.0 );
	gl_Position = projectionMatrix * mv;
	float blink = 0.5 + 0.5 * sin( uTime * ( 1.2 + aSeed.z * 2.0 ) + aSeed.w * 40.0 );
	vBlink = mix( 0.55 + 0.45 * aSeed.x, smoothstep( 0.55, 1.0, blink ), uFirefly );
	vBlink *= smoothstep( 90.0, 20.0, - mv.z );
}
`;

const MOTE_FRAG = /* glsl */`
uniform sampler2D uMap;
uniform vec3 uColor;
uniform float uAlpha;
varying float vBlink;
void main() {
	float m = texture2D( uMap, gl_PointCoord ).r;
	gl_FragColor = vec4( uColor * m * vBlink * uAlpha, 0.0 );
}
`;

function buildMotes( rng, pts, { color, size, firefly, sprite } ) {

	const n = pts.length;
	const p = new Float32Array( n * 3 ), s = new Float32Array( n * 4 );
	pts.forEach( ( v, i ) => {

		p.set( v, i * 3 );
		s.set( [ rng.next(), rng.next(), rng.next(), rng.next() ], i * 4 );

	} );
	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.BufferAttribute( p, 3 ) );
	g.setAttribute( 'aSeed', new THREE.BufferAttribute( s, 4 ) );
	const uniforms = {
		uTime: U.uTime, uScale: { value: 800 }, uSize: { value: size }, uFirefly: { value: firefly ? 1 : 0 },
		uMap: { value: sprite }, uColor: { value: new THREE.Color( color ) }, uAlpha: { value: 0 }
	};
	const mat = new THREE.ShaderMaterial( {
		uniforms, vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG,
		transparent: true, depthWrite: false, blending: THREE.CustomBlending,
		blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor
	} );
	const points = new THREE.Points( g, mat );
	points.frustumCulled = false;
	points.userData.noEnv = true;
	points.renderOrder = 9;
	return { points, uniforms };

}

export function buildLife() {

	const rng = new RNG( 2024 );
	const group = new THREE.Group();
	group.name = 'life';

	// flower-bed homes for butterflies
	const homes = [];
	for ( let i = 0; i < 20000 && homes.length < 46; i ++ ) {

		const x = rng.range( - A * 0.85, A * 0.85 ), z = rng.range( - B * 0.5, B * 0.85 );
		if ( ellD( x, z ) > 0.85 || pathAt( x, z ) > 0.3 || lagoonSD( x, z ) < - 2 ) continue;
		homes.push( [ x, heightAt( x, z ) + rng.range( 1.0, 2.6 ), z ] );

	}

	group.add( buildButterflies( rng, homes ) );

	const sprite = softSpriteTexture();
	// fireflies hover low over the beds and the lagoon edge
	const ff = [];
	for ( let i = 0; i < 40000 && ff.length < 700; i ++ ) {

		const x = rng.range( - A, A ), z = rng.range( - B, B );
		if ( ellD( x, z ) > 0.93 || pathAt( x, z ) > 0.35 ) continue;
		const y = Math.max( heightAt( x, z ), LAGOON.level ) + rng.range( 0.3, 2.4 );
		ff.push( [ x, y, z ] );

	}

	const fireflies = buildMotes( rng, ff, { color: '#c8ff6a', size: 0.09, firefly: true, sprite } );
	group.add( fireflies.points );

	// dust motes floating in the light shafts
	const dust = [];
	for ( let i = 0; i < 60000 && dust.length < 2400; i ++ ) {

		const x = rng.range( - A * 0.8, A * 0.8 ), z = rng.range( - B * 0.8, B * 0.9 );
		if ( ellD( x, z ) > 0.85 ) continue;
		const g = heightAt( x, z );
		const y = rng.range( g + 0.5, Math.min( g + 14, roofH( x, z ) - 2 ) );
		dust.push( [ x, y, z ] );

	}

	const motes = buildMotes( rng, dust, { color: '#fff1d6', size: 0.035, firefly: false, sprite } );
	group.add( motes.points );

	return {
		group,
		setPixelScale( h, fov ) {

			const s = h / ( 2 * Math.tan( THREE.MathUtils.degToRad( fov ) / 2 ) );
			fireflies.uniforms.uScale.value = s;
			motes.uniforms.uScale.value = s;

		},
		apply( p ) {

			fireflies.uniforms.uAlpha.value = 8.0 * p.night;
			const sunK = Math.max( 0, Math.sin( THREE.MathUtils.degToRad( p.elev ) ) ) * ( 1 - p.night );
			motes.uniforms.uAlpha.value = 0.55 * sunK;
			motes.uniforms.uColor.value.set( p.sunColor );

		}
	};

}
