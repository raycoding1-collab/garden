import * as THREE from 'three';

// Image-based lighting for every time of day, captured once while the loader
// is up, and blended on the GPU during transitions.
//
// Each capture starts from no environment and adds a fixed number of bounces,
// so the result depends only on the time of day, never on what was captured
// before (the old live capture re-lit the scene with whatever map was current,
// so the lighting drifted with history). A transition never re-captures: the
// two prepared maps are mixed face by face and mip by mip into one PMREM-shaped
// target that the scene always uses, so no material ever recompiles and no
// frame ever pays for a capture.

const LOD_MIN = 3; // as in three's PMREMGenerator

const BLEND_FRAG = /* glsl */`
varying vec3 vWorldDirection;
uniform samplerCube envA;
uniform samplerCube envB;
uniform float uK;
uniform float uLod;
void main() {
	vec3 d = vWorldDirection;
	gl_FragColor = mix( textureLod( envA, d, uLod ), textureLod( envB, d, uLod ), uK );
}
`;

function pmremTarget( size ) {

	const rt = new THREE.WebGLCubeRenderTarget( size, {
		minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: false, type: THREE.HalfFloatType,
		colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: false
	} );
	const maxLod = Math.log2( size ) - LOD_MIN;
	for ( let lod = 0; lod <= maxLod; lod ++ ) rt.texture.mipmaps.push( { width: size >> lod, height: size >> lod } );
	rt.texture.name = 'PMREM';
	rt.texture.isPMREMTexture = true;
	return rt;

}

export class EnvLibrary {

	constructor( renderer, scene, { size = 256, bounces = 2, position = new THREE.Vector3( 0, 9, 10 ) } = {} ) {

		this.renderer = renderer;
		this.scene = scene;
		this.size = size;
		this.bounces = bounces;
		this.position = position;
		this.maps = new Map();     // time name -> PMREM render target
		this.target = null;        // what scene.environment points at
		this.a = null; this.b = null; this.k = - 1;
		this.pmrem = null;
		this.enabled = true;
		this.material = new THREE.ShaderMaterial( {
			name: 'EnvBlend',
			uniforms: { envA: { value: null }, envB: { value: null }, uK: { value: 0 }, uLod: { value: 0 } },
			vertexShader: THREE.ShaderChunk.cube_vert, fragmentShader: BLEND_FRAG,
			side: THREE.BackSide, blending: THREE.NoBlending, depthTest: false, depthWrite: false
		} );
		this.box = new THREE.Mesh( new THREE.BoxGeometry( 5, 5, 5 ), this.material );
		this.box.frustumCulled = false;
		this.cubeCamera = new THREE.CubeCamera( 1, 10, null );

	}

	// the target the scene samples (allocated before any capture, so programs
	// that use an environment map can be compiled up front)
	ensureTarget() {

		if ( ! this.target ) this.target = pmremTarget( this.size );
		return this.target;

	}

	// Capture one time of day. The caller has already applied that time's sky,
	// sun and materials. `hide()` hides what must not appear in reflections and
	// returns a function that shows it again.
	capture( name, hide ) {

		if ( ! this.enabled ) return null;
		const { renderer, scene } = this;
		if ( ! this.pmrem ) this.pmrem = new THREE.PMREMGenerator( renderer );
		const show = hide ? hide() : null;
		const prevEnv = scene.environment;
		scene.environment = null;
		let rt = null;
		for ( let b = 0; b <= this.bounces; b ++ ) {

			renderer.shadowMap.needsUpdate = true;
			const next = this.pmrem.fromScene( scene, 0, 0.1, 1000, { size: this.size, position: this.position } );
			if ( rt ) rt.dispose();
			rt = next;
			scene.environment = rt.texture;

		}

		scene.environment = prevEnv;
		if ( show ) show();
		const old = this.maps.get( name );
		if ( old && old !== rt ) old.dispose();
		this.maps.set( name, rt );
		this.ensureTarget();
		this.k = - 1; // the next set() draws
		return rt;

	}

	has( name ) {

		return this.maps.has( name );

	}

	// Keep the current blend as a time of its own ('~'), so a transition that is
	// interrupted can start from exactly what is on screen.
	snapshot( name = '~' ) {

		if ( ! this.target || this.k < 0 ) return false;
		let rt = this.maps.get( name );
		if ( ! rt ) {

			rt = pmremTarget( this.size );
			this.maps.set( name, rt );

		}

		this.draw( rt, this.target.texture, this.target.texture, 0 );
		this.a = null; // force the next set()
		return true;

	}

	// Point the scene at the blend of two captured times (k = 0..1). Draws only
	// when the inputs changed (36 tiny draws: 6 faces x 6 mip levels).
	set( a, b, k ) {

		if ( ! this.enabled || ! this.target ) return false;
		const A = this.maps.get( a ), B = this.maps.get( b ) || A;
		if ( ! A ) return false;
		if ( k <= 0.0005 ) k = 0; else if ( k >= 0.9995 ) k = 1;
		if ( a === this.a && b === this.b && this.k >= 0 && Math.abs( k - this.k ) < 0.004 ) return false;
		this.a = a; this.b = b; this.k = k;
		this.draw( this.target, A.texture, B.texture, k );
		if ( this.scene.environment !== this.target.texture ) this.scene.environment = this.target.texture;
		return true;

	}

	draw( target, texA, texB, k ) {

		const r = this.renderer;
		const u = this.material.uniforms;
		u.envA.value = texA; u.envB.value = texB; u.uK.value = k;
		const prev = r.getRenderTarget();
		const cam = this.cubeCamera;
		cam.renderTarget = target;
		const maxLod = target.texture.mipmaps.length - 1;
		for ( let lod = 0; lod <= maxLod; lod ++ ) {

			u.uLod.value = lod;
			const s = target.width >> lod;
			cam.activeMipmapLevel = lod;
			target.viewport.set( 0, 0, s, s );
			cam.update( r, this.box );

		}

		target.viewport.set( 0, 0, target.width, target.height );
		cam.activeMipmapLevel = 0;
		r.setRenderTarget( prev );

	}

	invalidate() {

		this.k = - 1;

	}

	bytes() {

		const face = ( s ) => {

			let n = 0;
			for ( let l = s; l >= 8; l >>= 1 ) n += l * l;
			return n * 6 * 8;

		};
		return ( this.maps.size + ( this.target ? 1 : 0 ) ) * face( this.size );

	}

	// after a lost context the captured maps are gone with the GPU memory
	resetGPU() {

		for ( const rt of this.maps.values() ) rt.dispose();
		this.maps.clear();
		if ( this.pmrem ) this.pmrem.dispose();
		this.pmrem = null;
		this.a = null;
		this.k = - 1;

	}

	dispose() {

		this.resetGPU();
		if ( this.target ) this.target.dispose();
		this.target = null;

	}

}
