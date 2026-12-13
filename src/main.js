import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { U, foliageRegistry } from './core/materials.js';
import { setMaxAnisotropy } from './core/textures.js';
import { WALK, ellD, roofH } from './core/config.js';
import { buildTerrain, heightAt } from './world/terrain.js';
import { buildRoof, nightMaterials } from './world/roof.js';
import { buildColumns, buildSkywalk, buildIsland, buildExterior, HAZE } from './world/structures.js';
import { buildWater } from './world/water.js';
import { buildFlora } from './world/flora.js';
import { buildLife } from './world/life.js';
import { SkySystem, TIMES, lerpPreset } from './render/sky.js';
import { Pipeline } from './render/pipeline.js';

const canvas = document.getElementById( 'scene' );
const ui = window.__ui || {};
const call = ( name, ...args ) => ( typeof ui[ name ] === 'function' ? ui[ name ]( ...args ) : undefined );
const frame = () => new Promise( r => requestAnimationFrame( () => r() ) );

const state = {
	time: 'golden',
	quality: 'high',
	params: null,
	ready: false,
	timer: new THREE.Timer(),
	elapsed: 0,
	transition: null,
	fly: null,
	tour: null,
	capturing: false
};

const isMobile = /Android|iPhone|iPad|iPod/i.test( navigator.userAgent ) || ( window.matchMedia( '(pointer: coarse)' ).matches && Math.min( window.innerWidth, window.innerHeight ) < 600 );
export const QUALITY = {
	low: { label: 'Fast', dpr: 0.75, maxDpr: 1, msaa: 0, shadow: 2048, volSteps: 22, volScale: 0.33, density: 0.55, terrainRes: 0.5 },
	high: { label: 'High', dpr: 1, maxDpr: 1.5, msaa: 4, shadow: 4096, volSteps: 40, volScale: 0.5, density: 1, terrainRes: 0.3 },
	ultra: { label: 'Ultra', dpr: 1, maxDpr: 2, msaa: 4, shadow: 4096, volSteps: 64, volScale: 0.5, density: 1, terrainRes: 0.3 }
};
const params = new URLSearchParams( location.search );
// offline film mode (film.html): no real-time loop; frames are rendered on demand at exact times
const FILM = window.__FILM === true;
state.quality = QUALITY[ params.get( 'q' ) ] ? params.get( 'q' ) : ( FILM ? 'ultra' : ( isMobile ? 'low' : 'high' ) );
if ( TIMES[ params.get( 't' ) ] ) state.time = params.get( 't' );

// ---------------------------------------------------------------------------
// Curated viewpoints (also reachable as #name in the URL)
// ---------------------------------------------------------------------------
export const VIEWS = {
	arrival: { label: 'Arrival', p: [ 0, 4.4, 47 ], t: [ 0, 11.5, 2 ] },
	lagoon: { label: 'Lagoon', p: [ 10.2, 1.35, 13.6 ], t: [ - 3, 6.8, - 2 ] },
	skywalk: { label: 'Skywalk', p: [ - 4.5, 13.8, 23.7 ], t: [ 9, 12.5, 11.2 ] },
	isle: { label: 'Floating Isle', p: [ - 25, 5, 17 ], t: [ 0, 13.5, 2 ] },
	terraces: { label: 'Cloud Terraces', p: [ 7, 3.2, - 7 ], t: [ - 2, 12.5, - 32 ] },
	canopy: { label: 'Canopy', p: [ - 30, 26, 30 ], t: [ 0, 6, - 4 ] },
	exterior: { label: 'Exterior', p: [ - 92, 26, 118 ], t: [ 0, 13, 0 ] }
};
const startView = VIEWS[ location.hash.slice( 1 ) ] ? location.hash.slice( 1 ) : 'arrival';

// ---------------------------------------------------------------------------
// Renderer, camera, controls
// ---------------------------------------------------------------------------
let renderer;
try {

	renderer = new THREE.WebGLRenderer( { canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false } );

} catch ( e ) {

	// No WebGL 2 (hardware acceleration off, or a locked-down browser): say so on the loader
	call( 'error', new Error( 'WebGL is unavailable' ) );
	throw e;

}
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
setMaxAnisotropy( Math.min( 8, renderer.capabilities.getMaxAnisotropy() ) );

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera( 52, 1, 0.1, 2500 );
camera.position.fromArray( VIEWS[ startView ].p );

const controls = new OrbitControls( camera, canvas );
controls.target.fromArray( VIEWS[ startView ].t );
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxDistance = 320;
controls.minDistance = 1.5;
controls.rotateSpeed = 0.55;
controls.zoomSpeed = 0.8;
controls.update();

const sky = new SkySystem( scene );
const pipeline = new Pipeline( renderer, scene, camera, sky.sun );

const world = {};

function resize( forced ) {

	let w, h;
	if ( forced ) {

		w = forced.w; h = forced.h;

	} else {

		const q = QUALITY[ state.quality ];
		const dpr = Math.min( window.devicePixelRatio * q.dpr, q.maxDpr );
		w = Math.max( 1, Math.floor( window.innerWidth * dpr ) );
		h = Math.max( 1, Math.floor( window.innerHeight * dpr ) );
		canvas.style.width = window.innerWidth + 'px';
		canvas.style.height = window.innerHeight + 'px';

	}

	renderer.setPixelRatio( 1 );
	renderer.setSize( w, h, false );
	camera.aspect = w / h;
	camera.updateProjectionMatrix();
	pipeline.setSize( w, h );
	if ( world.water ) {

		world.water.setPixelSize( w, h, camera.fov );
		const rs = QUALITY[ state.quality ].msaa ? 0.5 : 0.35;
		world.water.setReflectSize( w * rs, h * rs );

	}

	if ( world.life ) world.life.setPixelScale( h, camera.fov );

}

// ---------------------------------------------------------------------------
// Time of day
// ---------------------------------------------------------------------------
function applyTime( p ) {

	state.params = p;
	sky.apply( p );
	pipeline.finalMat.uniforms.toneMappingExposure.value = p.exposure;
	pipeline.finalMat.uniforms.uSat.value = p.grade.sat;
	pipeline.finalMat.uniforms.uWarm.value = p.grade.warm;
	scene.environmentIntensity = p.envInt;
	for ( const n of nightMaterials ) n.mat.emissiveIntensity = n.dayIntensity + ( n.intensity - n.dayIntensity ) * p.night;
	if ( world.roof ) world.roof.fritMat.emissive.set( p.sunColor ).multiplyScalar( 0.09 * p.sunInt * Math.max( 0, Math.sin( THREE.MathUtils.degToRad( p.elev ) ) ) * ( 1 - p.night ) + 0.02 );
	if ( world.island ) world.island.veinI.value = 0.1 + 2.5 * p.night;
	// aerial perspective for the landscape: the horizon sky's tint, warmer toward the sun
	HAZE.uHaze.value.set( p.fogAmb ).multiplyScalar( p.skyGain * ( 2.6 - 2.3 * p.night ) );
	HAZE.uSunHaze.value.set( p.sunColor ).multiplyScalar( p.sunInt * 0.12 * ( 1 - p.night ) );
	if ( world.life ) world.life.apply( p );
	const sunC = new THREE.Color( p.sunColor ).multiplyScalar( p.sunInt * p.vol * 0.13 );
	pipeline.setAtmosphere( { density: p.fog, mist: p.mist, sunColor: sunC, amb: new THREE.Color( p.fogAmb ).multiplyScalar( 0.12 + 0.3 * p.hemiInt ) } );

}

let pmrem = null, envRT = null;
function updateEnvironment() {

	if ( ! pmrem ) pmrem = new THREE.PMREMGenerator( renderer );
	const hidden = [];
	scene.traverse( o => {

		if ( o.userData.noEnv && o.visible ) {

			hidden.push( o ); o.visible = false;

		}

	} );
	const prev = envRT;
	const disc = sky.sky.material.uniforms.showSunDisc.value;
	sky.sky.material.uniforms.showSunDisc.value = 0;
	renderer.shadowMap.needsUpdate = true;
	envRT = pmrem.fromScene( scene, 0.0, 0.1, 1000, { size: 256, position: new THREE.Vector3( 0, 9, 10 ) } );
	scene.environment = envRT.texture;
	sky.sky.material.uniforms.showSunDisc.value = disc;
	hidden.forEach( o => o.visible = true );
	if ( prev ) prev.dispose();

}

function setTime( name, { instant = false } = {} ) {

	if ( ! TIMES[ name ] ) return;
	state.time = name;
	call( 'onTime', name );
	if ( instant || ! state.ready ) {

		state.transition = null;
		applyTime( TIMES[ name ] );
		if ( state.ready ) updateEnvironment();
		return;

	}

	state.transition = { from: state.params, to: TIMES[ name ], start: state.elapsed, dur: 2.6, mid: false };

}

function updateTransition() {

	const tr = state.transition;
	if ( ! tr ) return;
	const k = Math.min( 1, ( state.elapsed - tr.start ) / tr.dur );
	const e = k * k * ( 3 - 2 * k );
	applyTime( lerpPreset( tr.from, tr.to, e ) );
	if ( k > 0.5 && ! tr.mid ) {

		tr.mid = true; updateEnvironment();

	}

	if ( k >= 1 ) {

		state.transition = null;
		applyTime( tr.to );
		updateEnvironment();

	}

}

// ---------------------------------------------------------------------------
// Camera moves: fly-to, cinematic tour
// ---------------------------------------------------------------------------
const _v0 = new THREE.Vector3(), _v1 = new THREE.Vector3();
const easeInOut = ( k ) => ( k < 0.5 ? 4 * k * k * k : 1 - Math.pow( - 2 * k + 2, 3 ) / 2 );

function flyTo( name, { dur } = {} ) {

	const v = VIEWS[ name ];
	if ( ! v ) return;
	stopTour();
	const p1 = new THREE.Vector3().fromArray( v.p ), t1 = new THREE.Vector3().fromArray( v.t );
	const dist = camera.position.distanceTo( p1 );
	state.fly = {
		p0: camera.position.clone(), t0: controls.target.clone(), p1, t1, start: state.elapsed,
		dur: dur || THREE.MathUtils.clamp( 1.4 + dist / 30, 1.8, 4.5 ), lift: Math.min( 14, dist * 0.12 )
	};
	call( 'onView', name );

}

function updateFly() {

	const f = state.fly;
	if ( ! f ) return;
	const k = Math.min( 1, ( state.elapsed - f.start ) / f.dur );
	const e = easeInOut( k );
	camera.position.lerpVectors( f.p0, f.p1, e );
	camera.position.y += Math.sin( Math.PI * e ) * f.lift;
	controls.target.lerpVectors( f.t0, f.t1, e );
	if ( k >= 1 ) state.fly = null;

}

const walk = ( th, y = WALK.y + 1.7 ) => [ WALK.x + Math.cos( th ) * WALK.rx, y, WALK.z + Math.sin( th ) * WALK.rz ];
const TOUR = [
	{ p0: [ 0, 4.0, 54 ], t0: [ 0, 10.5, 0 ], p1: [ 0, 4.6, 38 ], t1: [ 0, 12.5, 0 ], dur: 11 },
	{ p0: [ 14.5, 1.4, 9.5 ], t0: [ - 3, 6.5, - 3 ], p1: [ 6.5, 1.4, 16.8 ], t1: [ - 3, 7.2, - 1 ], dur: 11 },
	{ p0: [ 17, 2.6, 15 ], t0: [ 4, 8, 6 ], p1: [ 16, 12, 15 ], t1: [ 2, 17, 3 ], dur: 11 },
	{ p0: walk( 2.05 ), t0: walk( 2.45, WALK.y + 2.2 ), p1: walk( 2.6 ), t1: walk( 3.0, WALK.y + 2.0 ), dur: 12, inward: 0.45 },
	{ p0: [ 17, 7.5, - 6 ], t0: [ - 5, 12, - 34 ], p1: [ - 15, 9.5, - 7 ], t1: [ 5, 13, - 34 ], dur: 13 },
	{ p0: [ - 30, 25.5, 30 ], t0: [ 0, 6, - 4 ], p1: [ - 36, 22, - 8 ], t1: [ 4, 6, 8 ], dur: 13 },
	{ p0: [ 0, 18, 76 ], t0: [ 0, 12, 0 ], p1: [ - 70, 28, 128 ], t1: [ 0, 12, 0 ], dur: 11 }
];

function startTour() {

	state.fly = null;
	state.tour = { start: state.elapsed, shot: - 1 };
	controls.enabled = false;
	call( 'onTour', true );

}

function stopTour() {

	if ( ! state.tour ) return;
	state.tour = null;
	controls.enabled = true;
	call( 'fade', 0 );
	call( 'onTour', false );

}

function updateTour() {

	const tr = state.tour;
	if ( ! tr ) return;
	const total = TOUR.reduce( ( s, x ) => s + x.dur, 0 );
	let t = ( state.elapsed - tr.start ) % total;
	let i = 0;
	while ( t > TOUR[ i ].dur ) {

		t -= TOUR[ i ].dur; i ++;

	}

	const s = TOUR[ i ];
	const k = t / s.dur;
	const e = k * k * ( 3 - 2 * k ) * 0.35 + k * 0.65; // mostly linear, soft ends
	camera.position.lerpVectors( _v0.fromArray( s.p0 ), _v1.fromArray( s.p1 ), e );
	controls.target.lerpVectors( _v0.fromArray( s.t0 ), _v1.fromArray( s.t1 ), e );
	if ( s.inward ) {

		// on the skywalk, look slightly towards the island
		_v0.set( - camera.position.x, 0, 3 - camera.position.z ).normalize().multiplyScalar( 4 * s.inward );
		controls.target.add( _v0 );

	}

	const fadeLen = 0.9;
	const fade = Math.max( 1 - t / fadeLen, 1 - ( s.dur - t ) / fadeLen, 0 );
	call( 'fade', Math.min( 1, fade ) );
	if ( tr.shot !== i ) {

		tr.shot = i;
		call( 'onShot', i, TOUR.length );

	}

}

// ---------------------------------------------------------------------------
// Quality
// ---------------------------------------------------------------------------
function setQuality( name ) {

	const q = QUALITY[ name ];
	if ( ! q ) return;
	state.quality = name;
	pipeline.setQuality( { msaa: q.msaa, volSteps: q.volSteps, volScale: q.volScale } );
	sky.sun.shadow.mapSize.set( q.shadow, q.shadow );
	if ( sky.sun.shadow.map ) {

		sky.sun.shadow.map.dispose();
		sky.sun.shadow.map = null;

	}

	if ( world.flora ) world.flora.setDensity( q.density );
	resize();
	call( 'onQuality', name );

}

// ---------------------------------------------------------------------------
// 4K still capture (3840 x 2160)
// ---------------------------------------------------------------------------
async function capture( { w = 3840, h = 2160, type = 'image/png', quality = 0.95 } = {} ) {

	if ( state.capturing || ! state.ready ) return null;
	state.capturing = true;
	call( 'onCapture', 'start' );
	await frame();
	const prevVolScale = pipeline.volScale, prevSteps = pipeline.volSteps;
	let blob = null;
	try {

		// highest settings for the still
		pipeline.volScale = 0.5;
		pipeline.volMat.defines.STEPS = 64; pipeline.volMat.needsUpdate = true;
		resize( { w, h } );
		controls.update();
		pipeline.render( state.elapsed );
		pipeline.render( state.elapsed ); // second pass: reflections and shadows settled
		blob = await new Promise( res => canvas.toBlob( res, type, quality ) );

	} catch ( e ) {

		console.error( e );

	}

	pipeline.volScale = prevVolScale;
	pipeline.volMat.defines.STEPS = prevSteps; pipeline.volMat.needsUpdate = true;
	resize();
	state.capturing = false;
	call( 'onCapture', blob ? 'done' : 'error', blob );
	return blob;

}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------
async function build() {

	const q = QUALITY[ state.quality ];
	sky.sun.shadow.mapSize.set( q.shadow, q.shadow );
	pipeline.setQuality( { msaa: q.msaa, volSteps: q.volSteps, volScale: q.volScale } );
	resize();
	applyTime( TIMES[ state.time ] );
	call( 'onTime', state.time );
	call( 'onQuality', state.quality );
	call( 'onView', startView );

	call( 'progress', 0.05, 'Shaping the terraces' ); await frame();
	const terrain = buildTerrain( { res: q.terrainRes } );
	scene.add( terrain.mesh );
	world.terrain = terrain;

	call( 'progress', 0.15, 'Weaving the glass canopy' ); await frame();
	world.roof = buildRoof();
	scene.add( world.roof.group );
	scene.add( buildColumns( heightAt ) );
	scene.add( buildSkywalk() );
	world.island = buildIsland();
	scene.add( world.island.group );
	scene.add( buildExterior() );

	call( 'progress', 0.3, 'Filling the lagoon' ); await frame();
	world.water = buildWater( { reflectScale: q.msaa ? 0.5 : 0.35, w: renderer.domElement.width, h: renderer.domElement.height } );
	scene.add( world.water.group );

	call( 'progress', 0.4, 'Growing the forest' ); await frame();
	world.flora = buildFlora( { density: 1, onProgress: ( f ) => call( 'progress', 0.4 + 0.45 * f, 'Growing the forest' ) } );
	scene.add( world.flora.group );
	world.flora.setDensity( q.density );
	world.life = buildLife();
	scene.add( world.life.group );

	resize();
	applyTime( state.params );

	call( 'progress', 0.9, 'Gathering light' ); await frame();
	updateEnvironment();
	// compile everything once so the first frames are smooth
	renderer.compile( scene, camera );
	call( 'progress', 1, 'Ready' );
	state.ready = true;
	window.__ready = true;
	call( 'ready' );

}

function loop() {

	requestAnimationFrame( loop );
	if ( ! state.ready || state.capturing ) return;
	state.timer.update();
	const dt = Math.min( state.timer.getDelta(), 0.1 );
	state.elapsed += dt;
	U.uTime.value = state.elapsed;
	updateTransition();
	updateFly();
	updateTour();
	controls.update();
	// keep the camera above the ground and below the glass
	const p = camera.position;
	const gh = heightAt( p.x, p.z ) + 0.5;
	if ( p.y < gh ) p.y = gh;
	if ( ellD( p.x, p.z ) < 0.97 ) {

		const rh = roofH( p.x, p.z ) - 1.0;
		if ( p.y > rh && controls.enabled && ! state.fly ) p.y = rh;

	}

	sky.update( state.elapsed );
	pipeline.render( state.elapsed );

}

window.addEventListener( 'resize', () => {

	if ( ! state.capturing ) resize();

} );
window.addEventListener( 'hashchange', () => {

	const n = location.hash.slice( 1 );
	if ( VIEWS[ n ] ) flyTo( n );

} );
canvas.addEventListener( 'pointerdown', () => {

	stopTour();
	state.fly = null;

} );
canvas.addEventListener( 'wheel', () => {

	stopTour();
	state.fly = null;

}, { passive: true } );

window.__app = {
	renderer, scene, camera, controls, pipeline, sky, state, world, applyTime, TIMES, VIEWS, QUALITY, lerpPreset, foliageRegistry,
	updateEnvironment, setTime, flyTo, startTour, stopTour, setQuality, capture, resize, U, heightAt
};

build().then( FILM ? () => {} : loop ).catch( e => {

	console.error( e );
	call( 'error', e );

} );
