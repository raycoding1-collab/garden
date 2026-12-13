import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { LAGOON, ISLAND, lagoonR } from '../core/config.js';
import { RNG } from '../core/rng.js';
import { GLSL_NOISE } from '../core/glsl.js';
import { U } from '../core/materials.js';
import { waterNormalTexture, softSpriteTexture } from '../core/textures.js';
import { STREAM_ANGLES, islandRim, islandTopY } from './structures.js';
import { getCascadePolyline, heightAt } from './terrain.js';
import { taperedTube } from '../core/geom.js';

const G = 9.81;

// ---------------------------------------------------------------------------
// Stream trajectories from the island rim
// ---------------------------------------------------------------------------
export function streamDefs() {

	const rng = new RNG( 404 );
	return STREAM_ANGLES.map( ( th, i ) => {

		const rim = islandRim( th );
		const sx = ISLAND.x + Math.cos( th ) * ( rim + 0.15 );
		const sz = ISLAND.z + Math.sin( th ) * ( rim + 0.15 );
		const sy = islandTopY( rim, th ) - 0.2;
		const v0 = 0.95 + rng.next() * 0.45;
		const h = sy - LAGOON.level;
		const T = Math.sqrt( 2 * h / G );
		const ix = sx + Math.cos( th ) * v0 * T, iz = sz + Math.sin( th ) * v0 * T;
		const width = [ 1.5, 0.8, 1.9, 1.0, 1.4, 0.75, 1.2 ][ i % 7 ];
		return { th, sx, sy, sz, v0, T, ix, iz, width, phase: rng.next() * 10 };

	} );

}

function streamTube( def, scaleW, scaleD, rings = 64, radial = 14 ) {

	const pos = [], nor = [], uv = [], fall = [];
	const dir = new THREE.Vector3( Math.cos( def.th ), 0, Math.sin( def.th ) );
	const side = new THREE.Vector3( - Math.sin( def.th ), 0, Math.cos( def.th ) );
	const pts = [], tans = [];
	for ( let k = 0; k <= rings; k ++ ) {

		const t = def.T * Math.pow( k / rings, 0.8 );
		pts.push( new THREE.Vector3( def.sx + dir.x * def.v0 * t, def.sy - 0.5 * G * t * t, def.sz + dir.z * def.v0 * t ) );
		tans.push( new THREE.Vector3( dir.x * def.v0, - G * t, dir.z * def.v0 ).normalize() );

	}

	let len = 0;
	const h = def.sy - LAGOON.level;
	for ( let k = 0; k <= rings; k ++ ) {

		if ( k > 0 ) len += pts[ k ].distanceTo( pts[ k - 1 ] );
		const f = ( def.sy - pts[ k ].y ) / h;
		const T = tans[ k ];
		const N = new THREE.Vector3().crossVectors( side, T ).normalize();
		const w = def.width * scaleW * ( 1 + 0.7 * f ) * 0.5;
		const d = def.width * scaleD * ( 0.35 + 0.5 * f ) * 0.5 + 0.05;
		for ( let j = 0; j <= radial; j ++ ) {

			const a = j / radial * Math.PI * 2;
			const ca = Math.cos( a ), sa = Math.sin( a );
			const px = pts[ k ].x + side.x * ca * w + N.x * sa * d;
			const py = pts[ k ].y + side.y * ca * w + N.y * sa * d;
			const pz = pts[ k ].z + side.z * ca * w + N.z * sa * d;
			pos.push( px, py, pz );
			const nx = side.x * ca / w + N.x * sa / d, ny = side.y * ca / w + N.y * sa / d, nz = side.z * ca / w + N.z * sa / d;
			const nl = Math.hypot( nx, ny, nz );
			nor.push( nx / nl, ny / nl, nz / nl );
			uv.push( j / radial, len );
			fall.push( f );

		}

	}

	const idx = [];
	for ( let k = 0; k < rings; k ++ ) {

		for ( let j = 0; j < radial; j ++ ) {

			const a = k * ( radial + 1 ) + j, b = a + radial + 1;
			idx.push( a, b, a + 1, b, b + 1, a + 1 );

		}

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'normal', new THREE.Float32BufferAttribute( nor, 3 ) );
	g.setAttribute( 'uv', new THREE.Float32BufferAttribute( uv, 2 ) );
	g.setAttribute( 'aFall', new THREE.Float32BufferAttribute( fall, 1 ) );
	g.setIndex( idx );
	return g;

}

const FALL_VERT = /* glsl */`
attribute float aFall;
varying vec2 vUv;
varying float vFall;
varying vec3 vN;
varying vec3 vWP;
void main() {
	vUv = uv; vFall = aFall;
	vec4 wp = modelMatrix * vec4( position, 1.0 );
	vWP = wp.xyz;
	vN = normalize( mat3( modelMatrix ) * normal );
	gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FALL_FRAG = /* glsl */`
uniform float uTime;
uniform float uSpeed;
uniform float uDensity;
uniform float uSheath;
uniform float uPhase;
uniform vec3 uSunDirW;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uNight;
varying vec2 vUv;
varying float vFall;
varying vec3 vN;
varying vec3 vWP;
${GLSL_NOISE}
void main() {
	float ang = vUv.x * 6.2831853;
	vec2 ring = vec2( cos( ang ), sin( ang ) );
	float s = vUv.y;
	float flow = s * 0.5 - uTime * uSpeed * 0.5 + uPhase;
	float n1 = vnoise3( vec3( ring * 3.0, flow * 0.55 ) );
	float n2 = vnoise3( vec3( ring * 9.0, flow * 1.3 ) + 3.0 );
	float n3 = vnoise3( vec3( ring * 21.0, flow * 3.0 ) + 9.0 );
	float n = n1 * 0.42 + n2 * 0.36 + n3 * 0.22;
	// coherent sheet at the lip, breaking into streaks and spray further down
	float cohere = 1.0 - smoothstep( 0.0, 0.22, vFall );
	float thr = mix( 0.4, 0.56, uSheath ) + vFall * 0.07 - cohere * 0.22;
	float dens = smoothstep( thr, thr + 0.12, n ) * uDensity;
	vec3 V = normalize( cameraPosition - vWP );
	vec3 N = normalize( vN );
	float facing = abs( dot( N, V ) );
	float edge = pow( 1.0 - facing, 1.5 );
	float top = smoothstep( 0.0, 0.5, s );
	float bottom = 1.0 - smoothstep( 0.93, 1.0, vFall );
	vec3 base = mix( vec3( 0.55, 0.72, 0.74 ), vec3( 1.0 ), 0.45 + 0.55 * smoothstep( 0.0, 0.5, vFall ) );
	float sunN = max( dot( N, uSunDirW ), 0.0 );
	float fwd = pow( max( dot( - V, uSunDirW ), 0.0 ), 5.0 );
	vec3 light = uAmbient * 1.9 + uSunColor * ( 0.09 + 0.14 * sunN + 0.4 * fwd );
	vec3 col = base * light * ( 0.85 + 0.3 * n2 );
	col += vec3( 0.45, 0.95, 0.85 ) * uNight * 0.55 * ( 0.4 + 0.6 * vFall );
	float spark = step( 0.982, hash12( floor( vec2( vUv.x * 90.0, flow * 40.0 ) ) ) ) * n2;
	col += ( uSunColor * 0.7 + vec3( 0.6 ) * uNight ) * spark;
	float a = dens * ( 0.5 + 0.4 * edge ) * top * bottom;
	gl_FragColor = vec4( col, a );
}
`;

function makeFallMaterial( { speed = 7.5, density = 0.95, sheath = 0, phase = 0 } = {} ) {

	return new THREE.ShaderMaterial( {
		uniforms: {
			uTime: U.uTime, uSunDirW: U.uSunDirW, uSunColor: U.uSunColor, uAmbient: U.uAmbient, uNight: U.uNight,
			uSpeed: { value: speed }, uDensity: { value: density }, uSheath: { value: sheath }, uPhase: { value: phase }
		},
		vertexShader: FALL_VERT, fragmentShader: FALL_FRAG,
		transparent: true, depthWrite: false, side: THREE.DoubleSide
	} );

}

// ---------------------------------------------------------------------------
// Lagoon surface (planar reflection + procedural ripples)
// ---------------------------------------------------------------------------
const WATER_SHADER = {
	name: 'LagoonWater',
	uniforms: {
		color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
		tNormal: { value: null }, uTime: { value: 0 }, uSunDirW: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() },
		uAmbient: { value: new THREE.Color() }, uNight: { value: 0 }, uImpacts: { value: [] }, uCenter: { value: new THREE.Vector2() }
	},
	vertexShader: /* glsl */`
		uniform mat4 textureMatrix;
		varying vec4 vUv;
		varying vec3 vWP;
		void main() {
			vUv = textureMatrix * vec4( position, 1.0 );
			vec4 wp = modelMatrix * vec4( position, 1.0 );
			vWP = wp.xyz;
			gl_Position = projectionMatrix * viewMatrix * wp;
		}`,
	fragmentShader: /* glsl */`
		uniform vec3 color;
		uniform sampler2D tDiffuse;
		uniform sampler2D tNormal;
		uniform float uTime;
		uniform vec3 uSunDirW;
		uniform vec3 uSunColor;
		uniform vec3 uAmbient;
		uniform float uNight;
		uniform vec4 uImpacts[ 8 ];
		uniform vec2 uCenter;
		varying vec4 vUv;
		varying vec3 vWP;
		${GLSL_NOISE}
		void main() {
			vec2 p = vWP.xz;
			vec3 n1 = texture2D( tNormal, p * 0.09 + uTime * vec2( 0.011, 0.007 ) ).xyz * 2.0 - 1.0;
			vec3 n2 = texture2D( tNormal, p * 0.21 + uTime * vec2( - 0.009, 0.013 ) ).xyz * 2.0 - 1.0;
			vec3 n3 = texture2D( tNormal, p * 0.6 + uTime * vec2( 0.02, - 0.017 ) ).xyz * 2.0 - 1.0;
			vec2 g = ( n1.xy + n2.xy ) * 0.5 + n3.xy * 0.25;
			float foam = 0.0;
			for ( int i = 0; i < 7; i ++ ) {
				vec4 im = uImpacts[ i ];
				vec2 dv = p - im.xy;
				float d = length( dv ) + 1e-3;
				float w = sin( d * 6.0 - uTime * 8.0 + im.w * 7.0 ) * exp( - d * 0.32 ) * im.z;
				w += sin( d * 2.3 - uTime * 3.0 + im.w ) * exp( - d * 0.18 ) * im.z * 0.6;
				g += dv / d * w * 0.35;
				float fn = vnoise( p * 3.0 + vec2( uTime * 0.7, - uTime * 0.5 ) + im.w * 10.0 ) * 0.6 + vnoise( p * 8.0 - uTime * 1.3 ) * 0.4;
				foam += smoothstep( 0.55, 0.85, fn + 0.9 - d / ( 1.2 + im.z * 1.6 ) ) * im.z;
			}
			foam = clamp( foam, 0.0, 1.0 );
			vec3 N = normalize( vec3( g.x * 0.35, 1.0, g.y * 0.35 ) );
			vec3 V = normalize( cameraPosition - vWP );
			float NdV = max( dot( N, V ), 0.0 );
			float fres = 0.02 + 0.98 * pow( 1.0 - NdV, 5.0 );
			vec2 ruv = vUv.xy / vUv.w + g * 0.03;
			vec3 refl = texture2D( tDiffuse, ruv ).rgb;
			float r = length( p - uCenter );
			float deep = smoothstep( 4.0, 13.0, 16.0 - r );
			vec3 body = mix( vec3( 0.03, 0.11, 0.10 ), vec3( 0.005, 0.03, 0.035 ), deep );
			body = body * ( uAmbient * 2.2 + uSunColor * 0.04 * max( uSunDirW.y, 0.0 ) );
			body += vec3( 0.05, 0.55, 0.5 ) * uNight * ( 0.25 + 0.35 * ( 1.0 - deep ) );
			vec3 H = normalize( uSunDirW + V );
			float spec = pow( max( dot( N, H ), 0.0 ), 900.0 ) * 60.0 + pow( max( dot( N, H ), 0.0 ), 90.0 ) * 0.6;
			vec3 col = mix( body, refl, fres );
			col += uSunColor * spec * ( 1.0 - uNight );
			vec3 foamCol = vec3( 0.92, 0.95, 0.96 ) * ( uAmbient * 1.6 + uSunColor * 0.12 ) + vec3( 0.3, 0.7, 0.65 ) * uNight * 0.4;
			col = mix( col, foamCol, foam * 0.85 );
			float a = clamp( 0.72 + fres + foam, 0.0, 1.0 );
			gl_FragColor = vec4( col, a );
		}`
};

export function buildWater( { reflectScale = 0.5, w = 1024, h = 1024 } = {} ) {

	const group = new THREE.Group();
	group.name = 'water';
	const defs = streamDefs();

	// lagoon outline shape (in local XY with y = -z)
	const shape = new THREE.Shape();
	const N = 256;
	for ( let i = 0; i <= N; i ++ ) {

		const th = i / N * Math.PI * 2;
		const r = lagoonR( th ) + 0.6;
		const x = LAGOON.x + Math.cos( th ) * r, z = LAGOON.z + Math.sin( th ) * r;
		if ( i === 0 ) shape.moveTo( x, - z ); else shape.lineTo( x, - z );

	}

	const geo = new THREE.ShapeGeometry( shape, 1 );
	const reflector = new Reflector( geo, {
		shader: WATER_SHADER, textureWidth: Math.round( w * reflectScale ), textureHeight: Math.round( h * reflectScale ), clipBias: 0.003, multisample: 0
	} );
	reflector.rotateX( - Math.PI / 2 );
	reflector.position.y = LAGOON.level;
	const u = reflector.material.uniforms;
	u.tNormal.value = waterNormalTexture();
	u.uTime = U.uTime; u.uSunDirW = U.uSunDirW; u.uSunColor = U.uSunColor; u.uAmbient = U.uAmbient; u.uNight = U.uNight;
	u.uImpacts.value = defs.map( d => new THREE.Vector4( d.ix, d.iz, d.width / 1.5, d.phase ) );
	while ( u.uImpacts.value.length < 8 ) u.uImpacts.value.push( new THREE.Vector4( 999, 999, 0, 0 ) );
	u.uCenter.value.set( LAGOON.x, LAGOON.z );
	reflector.material.transparent = true;
	reflector.material.depthWrite = true;
	reflector.renderOrder = 1;
	reflector.userData.noEnv = true;
	reflector.name = 'lagoon';
	group.add( reflector );

	// falls: core + sheath per stream
	const falls = new THREE.Group();
	falls.userData.noEnv = true;
	for ( const d of defs ) {

		const core = new THREE.Mesh( streamTube( d, 1, 1 ), makeFallMaterial( { speed: 7.5, density: 0.9, phase: d.phase } ) );
		const sheath = new THREE.Mesh( streamTube( d, 1.45, 2.0 ), makeFallMaterial( { speed: 6.2, density: 0.28, sheath: 1, phase: d.phase + 3.3 } ) );
		core.renderOrder = 5; sheath.renderOrder = 6;
		falls.add( core, sheath );

	}

	group.add( falls );

	// cascade down the terraces
	const casc = buildCascade();
	group.add( casc );

	// spray and mist
	const sprite = softSpriteTexture();
	const spray = buildSpray( defs, sprite );
	group.add( spray.points );
	const mist = buildMist( defs, sprite );
	group.add( mist.points );

	// stone coping around the lagoon (open at the back where rocks meet the water)
	group.add( buildCoping() );

	return {
		group, reflector, defs,
		setPixelSize( width, height, fov ) {

			const s = height / ( 2 * Math.tan( THREE.MathUtils.degToRad( fov ) / 2 ) );
			spray.uScale.value = s; mist.uScale.value = s;

		},
		setReflectSize( width, height ) {

			reflector.getRenderTarget().setSize( Math.max( 64, Math.round( width ) ), Math.max( 64, Math.round( height ) ) );

		}
	};

}

// ---------------------------------------------------------------------------
// Cascade ribbon following the carved channel
// ---------------------------------------------------------------------------
const CASC_FRAG = /* glsl */`
uniform float uTime;
uniform vec3 uSunDirW;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uNight;
varying vec2 vUv;
varying float vSlope;
varying float vEnd;
varying vec3 vWP;
${GLSL_NOISE}
void main() {
	float flow = vUv.y - uTime * 1.0;
	float n = vnoise( vec2( vUv.x * 9.0, flow * 3.0 ) ) * 0.55 + vnoise( vec2( vUv.x * 23.0, flow * 8.0 ) + 4.0 ) * 0.45;
	float foam = smoothstep( 0.55 - vSlope * 0.45, 0.85, n ) * ( 0.25 + 0.75 * smoothstep( 0.15, 0.9, vSlope ) );
	float edge = smoothstep( 0.0, 0.18, vUv.x ) * smoothstep( 1.0, 0.82, vUv.x );
	vec3 V = normalize( cameraPosition - vWP );
	vec3 water = vec3( 0.02, 0.07, 0.07 ) * ( uAmbient * 2.0 + uSunColor * 0.05 );
	float fres = pow( 1.0 - max( V.y, 0.0 ), 4.0 );
	water += uAmbient * 0.9 * fres;
	vec3 foamCol = vec3( 0.95 ) * ( uAmbient * 1.5 + uSunColor * 0.14 * ( 0.4 + 0.6 * max( uSunDirW.y, 0.0 ) ) );
	vec3 col = mix( water, foamCol, foam );
	col += vec3( 0.4, 0.95, 0.85 ) * uNight * 0.25 * foam;
	float a = ( 0.55 + 0.45 * foam ) * edge * ( 1.0 - smoothstep( 0.85, 1.0, vEnd ) );
	gl_FragColor = vec4( col, a );
}
`;

function buildCascade() {

	const poly = getCascadePolyline();
	const pos = [], uv = [], slope = [], endA = [];
	const n = poly.length;
	let travel = 0;
	let prevH = null;
	for ( let i = 0; i < n; i ++ ) {

		const [ x, z ] = poly[ i ];
		const [ x2, z2 ] = poly[ Math.min( n - 1, i + 1 ) ];
		const [ x0, z0 ] = poly[ Math.max( 0, i - 1 ) ];
		let tx = x2 - x0, tz = z2 - z0;
		const tl = Math.hypot( tx, tz ); tx /= tl; tz /= tl;
		const sx = - tz, sz = tx;
		const t = i / ( n - 1 );
		const w = 1.1 + 1.9 * t;
		const hC = Math.max( heightAt( x, z ), LAGOON.level - 0.03 ) + 0.06;
		const ds = i > 0 ? Math.hypot( x - poly[ i - 1 ][ 0 ], z - poly[ i - 1 ][ 1 ] ) : 0;
		const dh = prevH !== null ? Math.abs( hC - prevH ) : 0;
		const sl = ds > 0 ? Math.min( 1, dh / ds * 0.7 ) : 0;
		prevH = hC;
		travel += ( Math.hypot( ds, dh ) ) / ( 1.0 + 5.0 * sl );
		for ( const s of [ - 1, 1 ] ) {

			const px = x + sx * s * w / 2, pz = z + sz * s * w / 2;
			const hy = Math.max( Math.min( heightAt( px, pz ) + 0.06, hC + 0.35 ), hC - 0.1 );
			pos.push( px, hy, pz );
			uv.push( s < 0 ? 0 : 1, travel );
			slope.push( sl );
			endA.push( t );

		}

	}

	// smooth slope attribute
	for ( let k = 0; k < 3; k ++ ) {

		for ( let i = 2; i < slope.length - 2; i ++ ) slope[ i ] = ( slope[ i - 2 ] + slope[ i ] * 2 + slope[ i + 2 ] ) / 4;

	}

	const idx = [];
	for ( let i = 0; i < n - 1; i ++ ) {

		const a = i * 2;
		idx.push( a, a + 2, a + 1, a + 1, a + 2, a + 3 );

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'uv', new THREE.Float32BufferAttribute( uv, 2 ) );
	g.setAttribute( 'aSlope', new THREE.Float32BufferAttribute( slope, 1 ) );
	g.setAttribute( 'aEnd', new THREE.Float32BufferAttribute( endA, 1 ) );
	g.setIndex( idx );
	const mat = new THREE.ShaderMaterial( {
		uniforms: { uTime: U.uTime, uSunDirW: U.uSunDirW, uSunColor: U.uSunColor, uAmbient: U.uAmbient, uNight: U.uNight },
		vertexShader: /* glsl */`
			attribute float aSlope; attribute float aEnd;
			varying vec2 vUv; varying float vSlope; varying float vEnd; varying vec3 vWP;
			void main() { vUv = uv; vSlope = aSlope; vEnd = aEnd; vec4 wp = modelMatrix * vec4( position, 1.0 ); vWP = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
		fragmentShader: CASC_FRAG,
		transparent: true, depthWrite: false, side: THREE.DoubleSide,
		polygonOffset: true, polygonOffsetFactor: - 2, polygonOffsetUnits: - 2
	} );
	const m = new THREE.Mesh( g, mat );
	m.renderOrder = 4;
	m.name = 'cascade';
	m.userData.noEnv = true;
	return m;

}

// ---------------------------------------------------------------------------
// Particles (analytic motion in the vertex shader)
// ---------------------------------------------------------------------------
function buildSpray( defs, sprite ) {

	const rng = new RNG( 9 );
	const per = 260;
	const n = defs.length * per;
	const a0 = new Float32Array( n * 3 ), a1 = new Float32Array( n * 4 );
	let k = 0;
	for ( const d of defs ) {

		for ( let i = 0; i < per; i ++ ) {

			const ang = rng.next() * Math.PI * 2;
			const r = Math.sqrt( rng.next() ) * d.width * 0.7;
			a0[ k * 3 ] = d.ix + Math.cos( ang ) * r; a0[ k * 3 + 1 ] = LAGOON.level; a0[ k * 3 + 2 ] = d.iz + Math.sin( ang ) * r;
			const sp = 1.2 + rng.next() * 3.2;
			a1[ k * 4 ] = Math.cos( ang ) * sp * 0.6; a1[ k * 4 + 1 ] = 2.0 + rng.next() * 4.5; a1[ k * 4 + 2 ] = Math.sin( ang ) * sp * 0.6;
			a1[ k * 4 + 3 ] = rng.next();
			k ++;

		}

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.BufferAttribute( a0, 3 ) );
	g.setAttribute( 'aVel', new THREE.BufferAttribute( a1, 4 ) );
	const uScale = { value: 800 };
	const mat = new THREE.ShaderMaterial( {
		uniforms: { uTime: U.uTime, uScale, uMap: { value: sprite }, uSunColor: U.uSunColor, uAmbient: U.uAmbient, uNight: U.uNight },
		vertexShader: /* glsl */`
			attribute vec4 aVel;
			uniform float uTime; uniform float uScale;
			varying float vA;
			void main() {
				float life = 0.9 + aVel.w * 0.8;
				float tt = fract( uTime / life + aVel.w * 13.7 ) * life;
				vec3 p = position + vec3( aVel.x * tt, aVel.y * tt - 4.9 * tt * tt, aVel.z * tt );
				p.y = max( p.y, position.y );
				vA = ( 1.0 - tt / life ) * step( position.y + 0.001, p.y + 0.002 );
				vec4 mv = viewMatrix * modelMatrix * vec4( p, 1.0 );
				gl_PointSize = clamp( ( 0.05 + aVel.w * 0.08 ) * uScale / - mv.z, 1.0, 24.0 );
				gl_Position = projectionMatrix * mv;
			}`,
		fragmentShader: /* glsl */`
			uniform sampler2D uMap; uniform vec3 uSunColor; uniform vec3 uAmbient; uniform float uNight;
			varying float vA;
			void main() {
				float m = texture2D( uMap, gl_PointCoord ).r;
				vec3 c = vec3( 1.0 ) * ( uAmbient * 2.0 + uSunColor * 0.25 ) + vec3( 0.4, 0.9, 0.8 ) * uNight * 0.5;
				gl_FragColor = vec4( c, m * vA * 0.8 );
			}`,
		transparent: true, depthWrite: false
	} );
	const points = new THREE.Points( g, mat );
	points.frustumCulled = false;
	points.renderOrder = 7;
	points.userData.noEnv = true;
	return { points, uScale };

}

function buildMist( defs, sprite ) {

	const rng = new RNG( 19 );
	const per = 46;
	const extra = 0; // the cascade foot relies on volumetric mist
	const n = defs.length * per + extra;
	const a0 = new Float32Array( n * 3 ), a1 = new Float32Array( n * 4 );
	let k = 0;
	const put = ( x, y, z, spread ) => {

		const ang = rng.next() * Math.PI * 2, r = rng.next() * spread;
		a0[ k * 3 ] = x + Math.cos( ang ) * r; a0[ k * 3 + 1 ] = y; a0[ k * 3 + 2 ] = z + Math.sin( ang ) * r;
		a1[ k * 4 ] = Math.cos( ang ) * 0.5; a1[ k * 4 + 1 ] = 0.6 + rng.next() * 1.1; a1[ k * 4 + 2 ] = Math.sin( ang ) * 0.5;
		a1[ k * 4 + 3 ] = rng.next();
		k ++;

	};

	for ( const d of defs ) for ( let i = 0; i < per; i ++ ) put( d.ix, LAGOON.level + 0.2, d.iz, d.width * 0.8 );
	for ( let i = 0; i < extra; i ++ ) put( 2.6 + rng.range( - 2, 2 ), LAGOON.level + 0.3 + rng.next() * 3, - 11 + rng.range( - 2, 2 ), 2 );
	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.BufferAttribute( a0, 3 ) );
	g.setAttribute( 'aVel', new THREE.BufferAttribute( a1, 4 ) );
	const uScale = { value: 800 };
	const mat = new THREE.ShaderMaterial( {
		uniforms: { uTime: U.uTime, uScale, uMap: { value: sprite }, uSunColor: U.uSunColor, uAmbient: U.uAmbient, uNight: U.uNight },
		vertexShader: /* glsl */`
			attribute vec4 aVel;
			uniform float uTime; uniform float uScale;
			varying float vA;
			varying float vSeed;
			void main() {
				vSeed = aVel.w;
				float life = 7.0 + aVel.w * 6.0;
				float ph = fract( uTime / life + aVel.w * 7.31 );
				float tt = ph * life;
				vec3 p = position + vec3( aVel.x * tt, aVel.y * tt, aVel.z * tt );
				vA = smoothstep( 0.0, 0.15, ph ) * ( 1.0 - smoothstep( 0.5, 1.0, ph ) );
				vec4 mv = viewMatrix * modelMatrix * vec4( p, 1.0 );
				float ps = ( 1.1 + ph * 2.4 ) * uScale / - mv.z;
				vA *= smoothstep( 300.0, 120.0, ps ); // fade sprites that fill the screen near the camera
				gl_PointSize = clamp( ps, 1.0, 300.0 );
				gl_Position = projectionMatrix * mv;
			}`,
		fragmentShader: /* glsl */`
			uniform sampler2D uMap; uniform vec3 uSunColor; uniform vec3 uAmbient; uniform float uNight; uniform float uTime;
			varying float vA;
			varying float vSeed;
			${GLSL_NOISE}
			void main() {
				float m = texture2D( uMap, gl_PointCoord ).r;
				vec2 nq = gl_PointCoord * 2.6 + vSeed * 37.0 + vec2( uTime * 0.04, - uTime * 0.03 );
				m *= smoothstep( 0.25, 0.85, vnoise( nq ) * 0.65 + vnoise( nq * 2.3 + 5.0 ) * 0.35 + 0.1 );
				vec3 c = vec3( 0.95, 0.97, 1.0 ) * ( uAmbient * 1.6 + uSunColor * 0.12 ) + vec3( 0.25, 0.6, 0.55 ) * uNight * 0.3;
				gl_FragColor = vec4( c, m * vA * 0.06 );
			}`,
		transparent: true, depthWrite: false
	} );
	const points = new THREE.Points( g, mat );
	points.frustumCulled = false;
	points.renderOrder = 8;
	points.userData.noEnv = true;
	return { points, uScale };

}

// ---------------------------------------------------------------------------
// White stone coping
// ---------------------------------------------------------------------------
export const BACK_GAP = [ - 2.15, - 0.85 ]; // angular sector left natural (rocks + cascade entry)

function buildCoping() {

	const prof = [ [ - 0.05, LAGOON.level - 0.25 ], [ - 0.05, 0.1 ], [ 0.55, 0.1 ], [ 0.62, 0.0 ], [ 0.62, - 0.25 ] ];
	const geos = [];
	const N = 400;
	const a0 = BACK_GAP[ 1 ], a1 = BACK_GAP[ 0 ] + Math.PI * 2;
	for ( let k = 0; k < prof.length - 1; k ++ ) {

		const pos = [], idx = [];
		for ( let i = 0; i <= N; i ++ ) {

			const th = a0 + ( a1 - a0 ) * i / N;
			const r0 = lagoonR( th );
			for ( const pp of [ prof[ k ], prof[ k + 1 ] ] ) {

				const r = r0 + pp[ 0 ];
				pos.push( LAGOON.x + Math.cos( th ) * r, pp[ 1 ], LAGOON.z + Math.sin( th ) * r );

			}

		}

		for ( let i = 0; i < N; i ++ ) {

			const a = i * 2;
			idx.push( a, a + 2, a + 1, a + 1, a + 2, a + 3 );

		}

		const g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
		g.setIndex( idx );
		g.computeVertexNormals();
		geos.push( g );

	}

	const mat = new THREE.MeshStandardMaterial( { color: 0xe9e6de, roughness: 0.32, metalness: 0, side: THREE.DoubleSide } );
	const group = new THREE.Group();
	for ( const g of geos ) {

		const m = new THREE.Mesh( g, mat );
		m.receiveShadow = true; m.castShadow = true;
		group.add( m );

	}

	// overlook pier at the front of the lagoon
	const pier = new THREE.Mesh( new THREE.BoxGeometry( 6, 0.45, 5.2 ), mat );
	const zEdge = LAGOON.z + lagoonR( Math.PI / 2 );
	pier.position.set( 0, - 0.12, zEdge - 2.2 );
	pier.castShadow = true; pier.receiveShadow = true;
	group.add( pier );
	const glassMatPier = new THREE.MeshStandardMaterial( { color: 0xdff5ee, roughness: 0.05, transparent: true, opacity: 0.18, depthWrite: false } );
	for ( const s of [ - 1, 1 ] ) {

		const gpane = new THREE.Mesh( new THREE.BoxGeometry( 0.04, 1.05, 5.0 ), glassMatPier );
		gpane.position.set( s * 2.95, 0.62, zEdge - 2.2 );
		group.add( gpane );

	}

	const front = new THREE.Mesh( new THREE.BoxGeometry( 5.9, 1.05, 0.04 ), glassMatPier );
	front.position.set( 0, 0.62, zEdge - 4.78 );
	group.add( front );
	const rail = new THREE.MeshStandardMaterial( { color: 0xd8dad8, roughness: 0.22, metalness: 0.85 } );
	const pts = [ new THREE.Vector3( - 2.95, 1.15, zEdge + 0.2 ), new THREE.Vector3( - 2.95, 1.15, zEdge - 4.78 ), new THREE.Vector3( 2.95, 1.15, zEdge - 4.78 ), new THREE.Vector3( 2.95, 1.15, zEdge + 0.2 ) ];
	group.add( new THREE.Mesh( taperedTube( pts, 0.03, 6, { capEnd: false } ), rail ) );
	return group;

}
