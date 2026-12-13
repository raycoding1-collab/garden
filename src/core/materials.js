import * as THREE from 'three';

// Uniforms shared by every animated material in the scene.
export const U = {
	uTime: { value: 0 },
	// offline film rendering: exposure time and sample count for fast-moving water
	uShutter: { value: 0 },
	uMB: { value: 1 },
	uWaterOfs: { value: 0 },
	uWindDir: { value: new THREE.Vector2( 0.82, 0.57 ) },
	uWindStr: { value: 1 },
	uNight: { value: 0 },
	uSunDirW: { value: new THREE.Vector3( 0, 1, 0 ) },
	uSunColor: { value: new THREE.Color( 1, 1, 1 ) },
	uAmbient: { value: new THREE.Color( 0.3, 0.35, 0.3 ) }
};

// Wind: gentle conservatory air circulation. Displacement grows with aFlex^2.
const WIND_PARS = /* glsl */`
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStr;
uniform float uSway;
uniform float uFlutter;
attribute float aFlex;
vec3 windOffset( vec3 wp, float flex ) {
	float ph = dot( wp.xz, vec2( 0.045, 0.037 ) );
	float gust = 0.6 + 0.4 * sin( uTime * 0.31 + wp.x * 0.013 - wp.z * 0.011 );
	float s = sin( uTime * 1.05 + ph * 6.2831 ) * 0.65 + sin( uTime * 1.73 + ph * 9.1 ) * 0.35;
	vec3 off = vec3( uWindDir.x, 0.0, uWindDir.y ) * s * gust * flex * flex * uSway * uWindStr;
	float fl = sin( uTime * 5.3 + dot( wp, vec3( 2.7, 3.1, 2.3 ) ) ) * 0.6 + sin( uTime * 8.9 + dot( wp, vec3( - 3.3, 2.2, 3.9 ) ) ) * 0.4;
	off += vec3( 0.35, 1.0, 0.35 ) * fl * flex * uFlutter * uWindStr;
	return off;
}
`;

const WIND_PROJECT = /* glsl */`
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
vec4 windWorld = modelMatrix * mvPosition;
windWorld.xyz += windOffset( windWorld.xyz, aFlex );
mvPosition = viewMatrix * windWorld;
gl_Position = projectionMatrix * mvPosition;
`;

const TRANSL_PARS = /* glsl */`
uniform float uTransl;
uniform vec3 uTranslTint;
uniform float uUplight;
uniform float uNight;
varying vec3 vWorldP;
`;

// Inject subsurface/translucency into the directional light loop only.
function patchLightsChunk() {

	let chunk = THREE.ShaderChunk.lights_fragment_begin;
	const start = chunk.indexOf( '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )' );
	const call = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
	const at = chunk.indexOf( call, start );
	if ( start < 0 || at < 0 ) return chunk; // fallback: no translucency
	const inject = /* glsl */`
		{
			float tBack = saturate( dot( geometryViewDir, - directLight.direction ) );
			float tDiff = saturate( dot( - geometryNormal, directLight.direction ) );
			reflectedLight.directDiffuse += directLight.color * material.diffuseColor * uTranslTint * ( pow( tBack, 4.0 ) * 1.5 + tDiff * 0.55 ) * uTransl;
		}
	`;
	chunk = chunk.slice( 0, at + call.length ) + inject + chunk.slice( at + call.length );
	return chunk;

}

let _lightsChunk = null;

/**
 * Turn a MeshStandardMaterial into an animated, translucent foliage material.
 */
export function patchFoliage( material, { sway = 0.25, flutter = 0.02, transl = 0.6, tint = [ 1.0, 1.08, 0.55 ], uplight = 1 } = {} ) {

	if ( ! _lightsChunk ) _lightsChunk = patchLightsChunk();
	const uSway = { value: sway }, uFlutter = { value: flutter };
	const uTransl = { value: transl }, uTranslTint = { value: new THREE.Vector3( ...tint ) };
	const uUplight = { value: uplight };
	material.userData.wind = { uSway, uFlutter };

	material.onBeforeCompile = ( shader ) => {

		Object.assign( shader.uniforms, {
			uTime: U.uTime, uWindDir: U.uWindDir, uWindStr: U.uWindStr, uNight: U.uNight,
			uSway, uFlutter, uTransl, uTranslTint, uUplight
		} );
		shader.vertexShader = shader.vertexShader
			.replace( '#include <common>', '#include <common>\n' + WIND_PARS + '\nvarying vec3 vWorldP;' )
			.replace( '#include <project_vertex>', WIND_PROJECT + '\nvWorldP = windWorld.xyz;' );
		shader.fragmentShader = shader.fragmentShader
			.replace( '#include <common>', '#include <common>\n' + TRANSL_PARS )
			.replace( '#include <lights_fragment_begin>', _lightsChunk )
			// night: warm up-lights at the foot of the plants + faint bioluminescence
			.replace( '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
				float upPool = 0.5 + 0.5 * sin( vWorldP.x * 0.23 + sin( vWorldP.z * 0.11 ) * 2.0 ) * sin( vWorldP.z * 0.19 + sin( vWorldP.x * 0.09 ) * 2.0 );
				upPool = smoothstep( 0.4, 0.92, upPool );
				totalEmissiveRadiance += diffuseColor.rgb * uNight * uUplight * ( vec3( 1.0, 0.78, 0.5 ) * 1.6 * exp( - max( vWorldP.y, 0.0 ) * 0.28 ) * ( 0.12 + 0.88 * upPool ) + vec3( 0.25, 0.6, 0.55 ) * 0.05 );` );

	};

	material.customProgramCacheKey = () => 'foliage-v1';
	return material;

}

export function patchWindDepth( material, src ) {

	const w = src.userData.wind;
	material.onBeforeCompile = ( shader ) => {

		Object.assign( shader.uniforms, {
			uTime: U.uTime, uWindDir: U.uWindDir, uWindStr: U.uWindStr,
			uSway: w.uSway, uFlutter: w.uFlutter
		} );
		shader.vertexShader = shader.vertexShader
			.replace( '#include <common>', '#include <common>\n' + WIND_PARS )
			.replace( '#include <project_vertex>', WIND_PROJECT );

	};

	material.customProgramCacheKey = () => 'foliage-depth-v1';
	return material;

}

/**
 * Create a foliage material + matching shadow depth material.
 */
export function makeFoliage( opts = {} ) {

	const mat = new THREE.MeshStandardMaterial( {
		map: opts.map || null,
		normalMap: opts.normalMap || null,
		color: opts.color !== undefined ? opts.color : 0xffffff,
		roughness: opts.roughness !== undefined ? opts.roughness : 0.62,
		metalness: 0,
		side: THREE.DoubleSide,
		alphaTest: opts.map ? ( opts.alphaTest !== undefined ? opts.alphaTest : 0.45 ) : 0,
		vertexColors: !! opts.vertexColors,
		envMapIntensity: opts.envMapIntensity !== undefined ? opts.envMapIntensity : 0.85
	} );
	if ( opts.normalMap ) mat.normalScale.set( opts.normalScale || 0.8, opts.normalScale || 0.8 );
	patchFoliage( mat, opts );

	const depth = new THREE.MeshDepthMaterial( {
		map: opts.map || null,
		alphaTest: opts.map ? 0.45 : 0,
		side: THREE.DoubleSide
	} );
	patchWindDepth( depth, mat );
	return { mat, depth };

}

export function setupFoliageMesh( mesh, f, { cast = true, receive = true } = {} ) {

	mesh.material = f.mat;
	mesh.customDepthMaterial = f.depth;
	mesh.castShadow = cast;
	mesh.receiveShadow = receive;
	mesh.frustumCulled = false;
	return mesh;

}

// All foliage materials, so quality settings can toggle alpha-to-coverage.
export const foliageRegistry = [];
export function registerFoliage( f ) {

	foliageRegistry.push( f );
	return f;

}
