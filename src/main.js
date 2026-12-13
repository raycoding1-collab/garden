import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { U, foliageRegistry } from './core/materials.js';
import { setMaxAnisotropy } from './core/textures.js';
import { WALK, ellD, roofH } from './core/config.js';
import { buildTerrainSteps, heightAt } from './world/terrain.js';
import { buildRoof, nightMaterials } from './world/roof.js';
import { buildColumns, buildSkywalk, buildIsland, buildExterior, HAZE } from './world/structures.js';
import { buildWaterSteps } from './world/water.js';
import { buildFloraSteps } from './world/flora.js';
import { buildLife } from './world/life.js';
import { SkySystem, TIMES, lerpPreset, preparePreset, blendPresets } from './render/sky.js';
import { Pipeline } from './render/pipeline.js';
import { detectCaps, bytesPerPixel, fixedBytes, OUTPUT_BYTES } from './engine/caps.js';
import { FrameClock } from './engine/clock.js';
import { EnvLibrary } from './engine/env.js';
import { LADDER, QualityController, chooseLevel, GpuTimer } from './engine/quality.js';

// ---------------------------------------------------------------------------
// Lumen Grove engine: builds the conservatory, keeps it rendering at the best
// quality the device can sustain, and exposes a small API (window.__app) that
// the website (src/site/), the offline film renderer (src/film/) and the tests
// drive.
// ---------------------------------------------------------------------------

const canvas = document.getElementById( 'scene' );
const call = ( name, ...args ) => {

	const ui = window.__ui || {};
	return typeof ui[ name ] === 'function' ? ui[ name ]( ...args ) : undefined;

};

const params = new URLSearchParams( location.search );
const FILM = window.__FILM === true;   // offline film mode (film.html): no real-time loop
const MB = 1048576;

// yield to the browser between build steps (input, painting) — a macrotask, so
// it also works in a background tab where requestAnimationFrame is paused
const channel = new MessageChannel();
const queue = [];
channel.port1.onmessage = () => queue.shift()();
const yieldNow = () => new Promise( r => {

	queue.push( r ); channel.port2.postMessage( 0 );

} );
const nextFrame = () => new Promise( r => requestAnimationFrame( () => r() ) );

const state = {
	time: 'golden',
	params: null,
	ready: false,
	lost: false,
	paused: false,
	capturing: false,
	elapsed: 0,
	frame: 0,
	mode: FILM ? 'film' : 'site',   // 'site' (camera driven by the story), 'explore' (orbit), 'film'
	level: 0,
	fps: 60,
	loadMs: 0,
	stats: { fps: 0, gpuMs: - 1, frames: 0, slow: 0 }
};

// Named presets kept for the film tools and the URL (?q=): the live site uses
// the adaptive ladder instead.
export const QUALITY = {
	low: { label: 'Fast', level: LADDER.length - 1 },
	high: { label: 'High', level: 3 },
	ultra: { label: 'Ultra', level: 0 },
	max: { label: 'Max', level: 0 }
};

if ( TIMES[ params.get( 't' ) ] ) state.time = params.get( 't' );

// ---------------------------------------------------------------------------
// Viewpoints for free exploration (#name in the URL also works in the story)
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

// ---------------------------------------------------------------------------
// Renderer and device limits (read before any target is allocated)
// ---------------------------------------------------------------------------
let renderer;
try {

	renderer = new THREE.WebGLRenderer( {
		canvas, antialias: false, alpha: false, depth: false, stencil: false,
		powerPreference: 'high-performance', preserveDrawingBuffer: false
	} );

} catch ( e ) {

	// No WebGL 2 (hardware acceleration off, or a locked-down browser): the page
	// carries on with its stills and the film
	call( 'fallback', 'webgl', e );
	throw e;

}

const caps = detectCaps( renderer );
// test and debugging overrides: ?gpu=software|budget:<MB>|shadow:<px>|msaa:<n>
for ( const o of ( params.get( 'gpu' ) || '' ).split( ',' ).filter( Boolean ) ) {

	const [ k, v ] = o.split( ':' );
	if ( k === 'budget' ) caps.gpuBudget = + v * MB;
	else if ( k === 'shadow' ) caps.shadowSize = Math.min( caps.shadowSize, + v );
	else if ( k === 'msaa' ) caps.msaa = Math.min( caps.msaa, + v );
	else if ( k === 'software' ) caps.software = true;
	else if ( k === 'hardware' ) caps.software = false;
	else if ( k === 'nohalf' ) caps.halfFloatRT = false;

}

renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.setPixelRatio( 1 );
setMaxAnisotropy( Math.min( 8, renderer.capabilities.getMaxAnisotropy() ) );

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera( 52, 1, 0.1, 2500 );
camera.position.fromArray( VIEWS.arrival.p );

const controls = new OrbitControls( camera, canvas );
controls.target.fromArray( VIEWS.arrival.t );
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxDistance = 320;
controls.minDistance = 1.5;
controls.rotateSpeed = 0.55;
controls.zoomSpeed = 0.8;
controls.enabled = FILM;
controls.update();

const sky = new SkySystem( scene );
allocShadowMap( sky.sun, caps.shadowSize );

// the glowing crystal and the lit lagoon throw a teal light onto the island's
// underside at night (as in the film). Present from the start with intensity 0,
// so turning it on never recompiles a shader.
const fill = new THREE.PointLight( 0x3fd6c4, 0, 24, 2 );
fill.position.set( 0, 9, 3 );
scene.add( fill );

const pipeline = new Pipeline( renderer, scene, camera, sky.sun, { half: caps.halfFloatRT, msaa: caps.msaa, volSteps: 64, volScale: 0.5 } );
const env = new EnvLibrary( renderer, scene, { size: 256, bounces: 2 } );
env.enabled = caps.halfFloatRT;
const clock = new FrameClock();
const gpuTimer = new GpuTimer( renderer.getContext() );
const world = {};

// The shadow map, allocated by hand: three gives a depth-only shadow map an
// RGBA8 colour attachment it never uses (64 MB at 4096^2); R8 holds 16 MB.
function allocShadowMap( light, size ) {

	const sh = light.shadow;
	if ( sh.map ) {

		if ( sh.map.depthTexture ) sh.map.depthTexture.dispose();
		sh.map.dispose();

	}

	sh.mapSize.set( size, size );
	const rt = new THREE.WebGLRenderTarget( size, size, {
		format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: true,
		minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false
	} );
	const dt = new THREE.DepthTexture( size, size, THREE.UnsignedIntType );
	dt.format = THREE.DepthFormat;
	dt.compareFunction = THREE.LessEqualCompare;
	dt.minFilter = THREE.LinearFilter;
	dt.magFilter = THREE.LinearFilter;
	dt.name = rt.texture.name = 'sun.shadowMap';
	rt.depthTexture = dt;
	sh.map = rt;
	sh.camera.updateProjectionMatrix();

}

// ---------------------------------------------------------------------------
// Sizes: output (canvas) vs internal (render) resolution, within the memory
// budget and the device's limits
// ---------------------------------------------------------------------------
const view = { cssW: 1, cssH: 1, outDpr: 1, maxDpr: 1, minDpr: 0.6, w: 1, h: 1, ow: 1, oh: 1, fov: 52, forced: null };

function measure() {

	const r = canvas.getBoundingClientRect();
	view.cssW = Math.max( 1, Math.round( r.width || window.innerWidth ) );
	view.cssH = Math.max( 1, Math.round( r.height || window.innerHeight ) );
	view.outDpr = Math.min( caps.dpr, 2 );
	const lim = Math.min( caps.maxRB, caps.maxTex, caps.maxViewport );
	view.outDpr = Math.min( view.outDpr, lim / view.cssW, lim / view.cssH );
	view.ow = Math.max( 1, Math.round( view.cssW * view.outDpr ) );
	view.oh = Math.max( 1, Math.round( view.cssH * view.outDpr ) );
	// the most internal pixels the budget allows at the top of the ladder
	const top = LADDER[ 0 ];
	const bpp = bytesPerPixel( { msaa: Math.min( top.msaa, caps.msaa ), volScale: top.volScale, reflectScale: 0.5, half: caps.halfFloatRT } );
	const avail = caps.gpuBudget - fixedBytes( caps.shadowSize ) - view.ow * view.oh * OUTPUT_BYTES;
	const maxPx = Math.max( 0.25e6, avail / bpp );
	view.maxDpr = Math.min( view.outDpr, Math.sqrt( maxPx / ( view.cssW * view.cssH ) ) );
	view.minDpr = Math.min( view.maxDpr, Math.max( 0.6, view.maxDpr * 0.45 ) );

}

function levelDpr( i ) {

	return Math.max( view.minDpr, view.maxDpr * LADDER[ i ].scale );

}

// how many ladder steps this device can use (stop once the floor is reached)
function usableLevels() {

	let n = 1;
	while ( n < LADDER.length && view.maxDpr * LADDER[ n - 1 ].scale > view.minDpr ) n ++;
	return n;

}

function applySize() {

	let w, h, ow, oh;
	if ( view.forced ) {

		w = ow = view.forced.w; h = oh = view.forced.h;

	} else {

		const d = levelDpr( state.level );
		w = Math.max( 1, Math.round( view.cssW * d ) );
		h = Math.max( 1, Math.round( view.cssH * d ) );
		ow = view.ow; oh = view.oh;

	}

	if ( ow !== view.ow2 || oh !== view.oh2 ) {

		renderer.setSize( ow, oh, false );
		view.ow2 = ow; view.oh2 = oh;
		pipeline.setOutputSize( ow, oh );

	}

	camera.aspect = view.forced ? w / h : view.cssW / view.cssH;
	camera.updateProjectionMatrix();
	if ( w !== view.w || h !== view.h || ! pipeline.w || pipeline.w !== w ) {

		view.w = w; view.h = h;
		pipeline.setSize( w, h );
		if ( world.water ) world.water.setReflectSize( w * 0.5, h * 0.5 );

	}

	updatePixelScales();

}

function updatePixelScales() {

	if ( world.water ) world.water.setPixelSize( view.w, view.h, camera.fov );
	if ( world.life ) world.life.setPixelScale( view.h, camera.fov );

}

// film/capture API: resize() follows the window; resize({w, h}) renders at exactly w x h
function resize( forced ) {

	view.forced = forced || null;
	if ( ! forced ) measure();
	applySize();

}

function setFov( fov ) {

	if ( Math.abs( camera.fov - fov ) < 1e-4 ) return;
	camera.fov = fov;
	camera.updateProjectionMatrix();
	updatePixelScales();

}

// ---------------------------------------------------------------------------
// Quality level: everything on the ladder changes without recompiling
// ---------------------------------------------------------------------------
const quality = new QualityController( { onChange: ( level ) => applyLevel( level ) } );
// triangle-bound devices: at the bottom of the ladder, thin the planting once
quality.onFloor = () => {

	if ( state.thinned || ! world.flora ) return false;
	state.thinned = true;
	world.flora.setDensity( 0.7 );
	call( 'onQuality', describeQuality() );
	return true;

};
quality.on30 = () => {

	state.fps = 30;
	clock.setTarget( 30 );
	// a slower cadence buys time: climb back to where the benchmark put 30 fps
	quality.set( Math.max( 0, Math.floor( quality.levels / 2 ) ), '30 fps cadence' );
	call( 'onQuality', describeQuality() );

};

function applyLevel( level ) {

	state.level = level;
	const L = LADDER[ level ];
	pipeline.setQuality( { msaa: Math.min( L.msaa, caps.msaa ), volSteps: L.volSteps, volScale: L.volScale } );
	if ( ! view.forced ) applySize();
	call( 'onQuality', describeQuality() );

}

function describeQuality() {

	return {
		level: state.level, levels: quality.levels, fps: state.fps, w: view.w, h: view.h, ow: view.ow, oh: view.oh,
		msaa: pipeline.msaa, volSteps: pipeline.volSteps, shadow: caps.shadowSize, fixed: quality.fixed
	};

}

// 'auto' or a fixed level / preset name
function setQuality( name ) {

	if ( name === 'auto' ) {

		quality.fixed = false;
		quality.hold( 1000 );
		call( 'onQuality', describeQuality() );
		return;

	}

	const lvl = typeof name === 'number' ? name : ( QUALITY[ name ] ? QUALITY[ name ].level : - 1 );
	if ( lvl < 0 ) return;
	quality.fixed = true;
	if ( lvl !== state.level ) {

		quality.level = lvl;
		applyLevel( Math.min( lvl, quality.levels - 1 ) );

	} else call( 'onQuality', describeQuality() );

}

// ---------------------------------------------------------------------------
// Time of day: presets prepared once, blended into a reused object (no
// allocations per frame); lighting maps blended on the GPU
// ---------------------------------------------------------------------------
const PREP = {};
for ( const k of Object.keys( TIMES ) ) PREP[ k ] = preparePreset( TIMES[ k ] );
const tod = { a: state.time, b: state.time, k: 0, exposure: null, p: blendPresets( PREP[ state.time ], PREP[ state.time ], 0, {} ), dirty: true, tr: null };
const _sunC = new THREE.Color(), _amb = new THREE.Color();
const ATMOS = { density: 0, mist: 0, sunColor: _sunC, amb: _amb };

function applyTime( p ) {

	state.params = p;
	sky.apply( p );
	const fu = pipeline.finalMat.uniforms;
	fu.toneMappingExposure.value = p.exposure;
	fu.uSat.value = p.grade.sat;
	fu.uWarm.value = p.grade.warm;
	scene.environmentIntensity = p.envInt;
	for ( const n of nightMaterials ) n.mat.emissiveIntensity = n.dayIntensity + ( n.intensity - n.dayIntensity ) * p.night;
	if ( world.roof ) world.roof.fritMat.emissive.set( p.sunColor ).multiplyScalar( 0.09 * p.sunInt * Math.max( 0, Math.sin( THREE.MathUtils.degToRad( p.elev ) ) ) * ( 1 - p.night ) + 0.02 );
	if ( world.island ) world.island.veinI.value = 0.1 + 2.5 * p.night;
	// aerial perspective for the landscape: the horizon sky's tint, warmer toward the sun
	HAZE.uHaze.value.set( p.fogAmb ).multiplyScalar( p.skyGain * ( 2.6 - 2.3 * p.night ) );
	HAZE.uSunHaze.value.set( p.sunColor ).multiplyScalar( p.sunInt * 0.12 * ( 1 - p.night ) );
	if ( world.life ) world.life.apply( p );
	_sunC.set( p.sunColor ).multiplyScalar( p.sunInt * p.vol * 0.13 );
	_amb.set( p.fogAmb ).multiplyScalar( 0.12 + 0.3 * p.hemiInt );
	ATMOS.density = p.fog; ATMOS.mist = p.mist;
	pipeline.setAtmosphere( ATMOS );
	// the practical night fill (live site only; the film sets its own per shot)
	if ( ! FILM ) fill.intensity = 400 * p.night;

}

// Set the time of day directly: a blend of two named times (k = 0..1). Used by
// the story every frame; cheap when nothing changed.
function setTod( a, b = a, k = 0, exposure = null ) {

	if ( ! PREP[ a ] || ! PREP[ b ] ) return;
	tod.tr = null;
	if ( a === tod.a && b === tod.b && Math.abs( k - tod.k ) < 1e-4 && exposure === tod.exposure && ! tod.dirty ) return;
	tod.a = a; tod.b = b; tod.k = k; tod.exposure = exposure;
	tod.dirty = true;
	state.time = k < 0.5 ? a : b;

}

function updateTod() {

	const tr = tod.tr;
	if ( tr ) {

		const k = Math.min( 1, ( state.elapsed - tr.start ) / tr.dur );
		tod.k = k * k * ( 3 - 2 * k );
		tod.dirty = true;
		if ( k >= 1 ) {

			tod.tr = null;
			tod.a = tod.b; tod.k = 0;

		}

	}

	if ( ! tod.dirty ) return;
	tod.dirty = false;
	blendPresets( PREP[ tod.a ], PREP[ tod.b ], tod.k, tod.p );
	if ( tod.exposure !== null ) tod.p.exposure = tod.exposure;
	applyTime( tod.p );
	env.set( tod.a, tod.b, tod.k );

}

// Smooth change of the time of day (explore mode): 2.6 s, interruptible
// without a jump: an interrupted transition starts from what is on screen.
function setTime( name, { instant = false } = {} ) {

	if ( ! TIMES[ name ] ) return;
	call( 'onTime', name );
	if ( instant || ! state.ready ) {

		setTod( name );
		state.time = name;
		return;

	}

	if ( ! tod.tr && tod.a === name && tod.k === 0 ) return;
	if ( tod.tr || tod.k > 0 ) {

		// freeze the in-between state as '~' and blend from it
		PREP[ '~' ] = blendPresets( PREP[ tod.a ], PREP[ tod.b ], tod.k, PREP[ '~' ] || {} );
		env.snapshot( '~' );
		tod.a = '~';

	}

	tod.b = name;
	tod.k = 0;
	tod.exposure = null;
	tod.tr = { start: state.elapsed, dur: 2.6 };
	state.time = name;

}

// Film compatibility: capture the environment from the current scene state
let pmremLegacy = null, envRT = null;
function updateEnvironment() {

	if ( ! pmremLegacy ) pmremLegacy = new THREE.PMREMGenerator( renderer );
	const show = hideNoEnv();
	const prev = envRT;
	renderer.shadowMap.needsUpdate = true;
	envRT = pmremLegacy.fromScene( scene, 0.0, 0.1, 1000, { size: 256, position: new THREE.Vector3( 0, 9, 10 ) } );
	scene.environment = envRT.texture;
	show();
	if ( prev ) prev.dispose();

}

function hideNoEnv() {

	const hidden = [];
	scene.traverse( o => {

		if ( o.userData.noEnv && o.visible ) {

			hidden.push( o ); o.visible = false;

		}

	} );
	const disc = sky.sky.material.uniforms.showSunDisc.value;
	sky.sky.material.uniforms.showSunDisc.value = 0;
	return () => {

		sky.sky.material.uniforms.showSunDisc.value = disc;
		for ( const o of hidden ) o.visible = true;

	};

}

// capture all four times of day, history-free (loader and context restore)
async function captureEnvironments( onEach ) {

	if ( ! env.enabled ) return;
	const names = Object.keys( TIMES );
	for ( let i = 0; i < names.length; i ++ ) {

		await waitGPU();
		const n = names[ i ];
		applyTime( PREP[ n ] );
		env.capture( n, hideNoEnv );
		if ( onEach ) onEach( i + 1, names.length );
		await yieldNow();

	}

	// an interrupted transition's snapshot ('~') did not survive a lost context
	if ( tod.a === '~' && ! env.has( '~' ) ) {

		tod.a = tod.b; tod.k = 0; tod.tr = null;

	}

	tod.dirty = true;
	env.invalidate();
	updateTod();

}

// ---------------------------------------------------------------------------
// Camera: the story sets poses; explore mode uses the orbit controls
// ---------------------------------------------------------------------------
const pose = { p: new THREE.Vector3(), t: new THREE.Vector3(), roll: 0, fov: 52 };

function setPose( p, t, fov = camera.fov, roll = 0 ) {

	camera.position.copy( p );
	camera.up.set( 0, 1, 0 );
	camera.lookAt( t );
	if ( roll ) camera.rotateZ( THREE.MathUtils.degToRad( roll ) );
	setFov( fov );
	camera.updateMatrixWorld();

}

let director = null; // per-frame camera/time driver installed by the site

function setMode( mode ) {

	state.mode = mode;
	controls.enabled = mode === 'explore';
	canvas.style.touchAction = mode === 'explore' ? 'none' : '';

}

// Cut to another perspective: the frame on screen is kept and dissolves into
// the new one (no camera ever flies through the scenery).
const cut = { k: 0, dur: 0.75 };
function dissolve( dur = 0.75 ) {

	if ( ! state.ready || state.lost ) return;
	pipeline.snapshot( state.elapsed );
	cut.k = 1; cut.dur = Math.max( 0.05, dur );
	quality.hold( 300 );

}

// explore: jump to a viewpoint with a dissolve, then settle gently into it
const settle = { on: false, t0: 0, dur: 1.6, p0: new THREE.Vector3(), t0v: new THREE.Vector3(), p1: new THREE.Vector3(), t1: new THREE.Vector3() };
function flyTo( name ) {

	const v = VIEWS[ name ];
	if ( ! v ) return;
	settle.p1.fromArray( v.p ); settle.t1.fromArray( v.t );
	settle.p0.copy( settle.p1 ).sub( settle.t1 ).normalize().multiplyScalar( 2.2 ).add( settle.p1 );
	settle.p0.y += 0.6;
	settle.t0v.copy( settle.t1 );
	settle.on = true; settle.t0 = state.elapsed;
	dissolve( 0.6 );
	camera.position.copy( settle.p0 );
	controls.target.copy( settle.t0v );
	setFov( state.exploreFov || 52 );
	controls.update();
	call( 'onView', name );

}

const easeOut = ( k ) => 1 - Math.pow( 1 - k, 3 );
function updateSettle() {

	if ( ! settle.on ) return;
	const k = Math.min( 1, ( state.elapsed - settle.t0 ) / settle.dur );
	const e = easeOut( k );
	camera.position.lerpVectors( settle.p0, settle.p1, e );
	controls.target.lerpVectors( settle.t0v, settle.t1, e );
	if ( k >= 1 ) settle.on = false;

}

function stopSettle() {

	settle.on = false;

}

canvas.addEventListener( 'pointerdown', stopSettle );
canvas.addEventListener( 'wheel', stopSettle, { passive: true } );

// ---------------------------------------------------------------------------
// 4K still: the largest size (and MSAA) that fits the memory budget
// ---------------------------------------------------------------------------
async function capture( { w = 3840, h = 2160, type = 'image/png', quality: q = 0.95 } = {} ) {

	if ( state.capturing || ! state.ready || state.lost ) return null;
	state.capturing = true;
	call( 'onCapture', 'start' );
	await nextFrame();
	const prev = { msaa: pipeline.msaa, steps: pipeline.volSteps, scale: pipeline.volScale };
	const avail = caps.gpuBudget - fixedBytes( caps.shadowSize );
	let msaa = caps.msaa;
	while ( msaa > 0 && w * h * ( bytesPerPixel( { msaa, volScale: 0.5, half: caps.halfFloatRT } ) + OUTPUT_BYTES ) > avail ) msaa = msaa > 2 ? 2 : 0;
	while ( w * h * ( bytesPerPixel( { msaa: 0, volScale: 0.5, half: caps.halfFloatRT } ) + OUTPUT_BYTES ) > avail && w > 1280 ) {

		w = Math.round( w * 0.75 ); h = Math.round( h * 0.75 );

	}

	let blob = null;
	try {

		pipeline.setQuality( { msaa, volSteps: 64, volScale: 0.5 } );
		resize( { w, h } );
		pipeline.setFreeze( 0 );
		pipeline.render( state.elapsed );
		pipeline.render( state.elapsed ); // second pass: reflections and shadows settled
		blob = await new Promise( res => canvas.toBlob( res, type, q ) );

	} catch ( e ) {

		console.error( e );

	}

	pipeline.setQuality( { msaa: prev.msaa, volSteps: prev.steps, volScale: prev.scale } );
	view.ow2 = 0;
	resize();
	state.capturing = false;
	clock.reset();
	quality.hold( 1500 );
	call( 'onCapture', blob ? 'done' : 'error', blob, { w, h } );
	return blob;

}

// ---------------------------------------------------------------------------
// Build: progressive, yielding to the browser between steps, with real progress
// ---------------------------------------------------------------------------
const progress = ( p, label ) => call( 'progress', Math.min( 1, p ), label );

async function runSteps( gen, p0, p1, label ) {

	let r = gen.next();
	let last = performance.now();
	while ( ! r.done ) {

		if ( typeof r.value === 'number' ) progress( p0 + ( p1 - p0 ) * r.value, label );
		// hand control back about every 40 ms of work
		if ( performance.now() - last > 40 ) {

			await yieldNow();
			last = performance.now();

		}

		r = gen.next();

	}

	return r.value;

}

let gpuWaiters = [];
// GPU steps wait while the context is lost
function waitGPU() {

	if ( ! state.lost ) return Promise.resolve();
	return new Promise( r => gpuWaiters.push( r ) );

}

async function compileScene() {

	// both variants of every lit material (with and without an environment map)
	// compile in parallel where KHR_parallel_shader_compile is available
	await waitGPU();
	const saved = scene.environment;
	scene.environment = env.enabled ? env.ensureTarget().texture : null;
	await renderer.compileAsync( scene, camera );
	await waitGPU();
	scene.environment = null;
	await renderer.compileAsync( scene, camera );
	scene.environment = saved;

}

async function build() {

	// let the page paint and the site install its callbacks first
	await new Promise( r => setTimeout( r, 20 ) );
	const t0 = performance.now();
	measure();
	state.level = 0;
	applyLevel( 0 );
	applyTime( tod.p );

	progress( 0.02, 'Shaping the terraces' );
	await yieldNow();
	const terrain = await runSteps( buildTerrainSteps( { res: 0.3 } ), 0.02, 0.14, 'Shaping the terraces' );
	scene.add( terrain.mesh );
	world.terrain = terrain;

	progress( 0.15, 'Weaving the glass canopy' ); await yieldNow();
	world.roof = buildRoof();
	scene.add( world.roof.group );
	progress( 0.19, 'Raising the columns' ); await yieldNow();
	scene.add( buildColumns( heightAt ) );
	scene.add( buildSkywalk() );
	progress( 0.22, 'Lifting the island' ); await yieldNow();
	world.island = buildIsland();
	scene.add( world.island.group );
	progress( 0.26, 'Planting the parkland' ); await yieldNow();
	scene.add( buildExterior() );

	progress( 0.3, 'Filling the lagoon' ); await yieldNow();
	world.water = await runSteps( buildWaterSteps( { reflectScale: 0.5, w: Math.max( 64, view.w ), h: Math.max( 64, view.h ) } ), 0.3, 0.33, 'Filling the lagoon' );
	// the reflection is half-float by default: 8 bits where float targets are not renderable
	if ( ! caps.halfFloatRT ) world.water.reflector.getRenderTarget().texture.type = THREE.UnsignedByteType;
	pipeline.reflector = world.water.reflector;
	scene.add( world.water.group );

	progress( 0.33, 'Growing the forest' ); await yieldNow();
	world.flora = await runSteps( buildFloraSteps( { density: 1 } ), 0.33, 0.66, 'Growing the forest' );
	scene.add( world.flora.group );
	world.life = buildLife();
	scene.add( world.life.group );
	applySize();
	applyTime( tod.p );
	if ( FILM ) {

		// the film renderer does its own environment captures and settings
		progress( 0.8, 'Compiling' ); await yieldNow();
		updateEnvironment();
		renderer.compile( scene, camera );
		finishReady( t0 );
		return;

	}

	progress( 0.68, 'Compiling shaders' ); await yieldNow();
	await compileScene();

	progress( 0.76, 'Capturing the light' ); await yieldNow();
	await captureEnvironments( ( i, n ) => progress( 0.76 + 0.12 * i / n, 'Capturing the light' ) );

	// visit every perspective once: uploads every mesh and texture, compiles the
	// shadow, post and dissolve programs, so switching later never stalls. The
	// resolution does not matter for that, so it runs at the cheapest step.
	progress( 0.89, 'Visiting every perspective' );
	quality.levels = usableLevels();
	applyLevel( quality.levels - 1 );
	const poses = ( window.__site && window.__site.warmPoses ) ? window.__site.warmPoses() : [ VIEWS.arrival ].map( v => ( { p: v.p, t: v.t, fov: 52 } ) );
	const vp = new THREE.Vector3(), vt = new THREE.Vector3();
	for ( let i = 0; i < poses.length; i ++ ) {

		await waitGPU();
		const ps = poses[ i ];
		setPose( vp.fromArray( ps.p ), vt.fromArray( ps.t ), ps.fov || 52, ps.roll || 0 );
		if ( ps.tod ) {

			setTod( ps.tod ); updateTod();

		}

		pipeline.render( 0 );
		if ( i === 0 ) {

			pipeline.snapshot( 0 ); // the dissolve program
			pipeline.setFreeze( 0 );

		}

		progress( 0.89 + 0.07 * ( i + 1 ) / poses.length, 'Visiting every perspective' );
		await yieldNow();

	}

	await benchmark();
	finishReady( t0 );

}

function finishReady( t0 ) {

	state.loadMs = Math.round( performance.now() - t0 );
	progress( 1, 'Ready' );
	state.ready = true;
	window.__ready = true;
	clock.reset();
	quality.hold( 2500 );
	call( 'ready', describeQuality() );

}

// ---------------------------------------------------------------------------
// Startup benchmark: measure the real frame cost at two resolutions while the
// loader is up, fit cost = a + b * pixels, and open at the best level whose
// predicted cost fits the frame budget.
// ---------------------------------------------------------------------------
const bench = { model: null, result: null };
async function benchmark() {

	quality.levels = usableLevels();
	const forced = params.get( 'q' );
	if ( forced && QUALITY[ forced ] ) {

		setQuality( forced );
		bench.result = { forced };
		return;

	}

	if ( caps.software && params.get( 'bench' ) !== '1' ) {

		// a software rasteriser: the lowest step and a 30 fps cadence
		state.fps = 30; clock.setTarget( 30 ); quality.mode60 = false;
		applyLevel( quality.levels - 1 ); quality.level = state.level;
		bench.result = { software: true };
		return;

	}

	progress( 0.97, 'Measuring this device' );
	const gl = renderer.getContext();
	const px = new Uint8Array( 4 );
	const sync = () => gl.readPixels( 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px );
	const ms = async ( frames ) => {

		const t = [];
		for ( let i = 0; i < frames; i ++ ) {

			await waitGPU();
			const s = performance.now();
			pipeline.render( state.elapsed + i / 60 );
			sync();
			t.push( performance.now() - s );
			await yieldNow();

		}

		t.shift(); // the first frame after a resize pays for allocations
		t.sort( ( a, b ) => a - b );
		return t[ Math.floor( t.length / 2 ) ];

	};

	// the refresh rate, from the frames the loader has been showing
	clock.estimate();
	const hz = clock.refreshHz;
	clock.setTarget( 60 );
	const interval60 = clock.renderInterval * 1000;
	const interval30 = interval60 * 2;
	const pxAt = ( i ) => Math.round( view.cssW * levelDpr( i ) ) * Math.round( view.cssH * levelDpr( i ) );

	applyLevel( 0 );
	const m0 = await ms( 5 );
	const low = quality.levels - 1;
	applyLevel( low );
	const m1 = await ms( 5 );
	const p0 = pxAt( 0 ), p1 = pxAt( low );
	let b = p0 > p1 ? ( m0 - m1 ) / ( p0 - p1 ) : m0 / p0;
	b = Math.max( b, 0 );
	const a = Math.max( 0, m0 - b * p0 );
	bench.model = { a, b, m0, m1, p0, p1, hz };
	const pick = chooseLevel( { a, b }, pxAt, quality.levels, interval60, interval30 );
	bench.result = pick;
	if ( pick.fps === 30 ) {

		state.fps = 30; clock.setTarget( 30 ); quality.mode60 = false;

	}

	quality.level = pick.level;
	applyLevel( pick.level );

}

// ---------------------------------------------------------------------------
// Frame loop
// ---------------------------------------------------------------------------
let lastDrawn = 0, fpsT = 0, fpsN = 0;
const cpuRing = new Float32Array( 240 );
let cpuHead = 0;

function loop( ts ) {

	requestAnimationFrame( loop );
	if ( ! state.ready ) {

		clock.tick( ts ); // learn the refresh rate while loading
		return;

	}

	if ( state.capturing || state.lost || state.paused || document.hidden ) {

		clock.reset();
		return;

	}

	if ( ! clock.tick( ts ) ) return;
	const cpu0 = performance.now();
	const dt = clock.dt;
	state.elapsed += dt;
	state.frame ++;
	U.uTime.value = state.elapsed;
	// smooth water: integrate the falls over the frame interval (a 360 degree
	// shutter), so consecutive frames join up and the flow never strobes
	U.uShutter.value = Math.min( 1 / 30, Math.max( 1 / 120, dt ) );
	U.uMB.value = LADDER[ state.level ].waterMB;
	U.uWaterOfs.value = 0;

	if ( cut.k > 0 ) {

		cut.k = Math.max( 0, cut.k - dt / cut.dur );
		const e = cut.k * cut.k * ( 3 - 2 * cut.k );
		pipeline.setFreeze( e );

	}

	if ( state.mode === 'explore' ) {

		updateSettle();
		controls.update();
		// keep the camera above the ground and below the glass
		const p = camera.position;
		const gh = heightAt( p.x, p.z ) + 0.5;
		if ( p.y < gh ) p.y = gh;
		if ( ellD( p.x, p.z ) < 0.97 ) {

			const rh = roofH( p.x, p.z ) - 1.0;
			if ( p.y > rh ) p.y = rh;

		}

	} else if ( director ) director( dt, state.elapsed );

	updateTod();
	sky.update( state.elapsed );
	const L = LADDER[ state.level ];
	gpuTimer.begin();
	pipeline.render( state.elapsed, { shadows: state.frame % L.shadowEvery === 0 } );
	gpuTimer.end();
	const gpu = gpuTimer.poll();
	// main-thread time spent on this frame (JS + WebGL command submission)
	const cpu = performance.now() - cpu0;
	cpuRing[ cpuHead ] = cpu; cpuHead = ( cpuHead + 1 ) % cpuRing.length;
	state.stats.cpuMs = state.stats.cpuMs ? state.stats.cpuMs * 0.95 + cpu * 0.05 : cpu;

	const now = ts;
	const interval = lastDrawn ? ( now - lastDrawn ) / 1000 : clock.renderInterval;
	lastDrawn = now;
	quality.frame( interval, clock.renderInterval, gpu );

	// stats for the page (once a second)
	fpsN ++;
	if ( now - fpsT > 1000 ) {

		state.stats.fps = Math.round( fpsN * 1000 / ( now - fpsT ) );
		state.stats.gpuMs = gpuTimer.last;
		fpsT = now; fpsN = 0;
		call( 'stats', state.stats );

	}

}

// ---------------------------------------------------------------------------
// Resize, visibility, context loss
// ---------------------------------------------------------------------------
let resizeTimer = 0;
function onResize() {

	if ( state.capturing || FILM ) return;
	// the aspect follows at once; the targets are reallocated once it settles
	const r = canvas.getBoundingClientRect();
	if ( r.width > 0 && r.height > 0 ) {

		camera.aspect = r.width / r.height;
		camera.updateProjectionMatrix();

	}

	clearTimeout( resizeTimer );
	resizeTimer = setTimeout( () => {

		const ow = view.ow, oh = view.oh;
		measure();
		if ( view.ow !== ow || view.oh !== oh ) {

			quality.levels = usableLevels();
			if ( state.level >= quality.levels ) state.level = quality.levels - 1;
			applySize();
			quality.hold( 1200 );

		}

	}, 180 );

}

if ( ! FILM ) {

	window.addEventListener( 'resize', onResize );
	if ( window.ResizeObserver ) new ResizeObserver( onResize ).observe( canvas );
	document.addEventListener( 'visibilitychange', () => {

		clock.reset();
		quality.hold( 2000 );

	} );

}

// three's own handlers (registered by the renderer) run first and rebuild its
// GL state; every GPU resource is re-uploaded on next use. What only lived on
// the GPU (the captured lighting, the dissolve snapshot, timer queries) is
// rebuilt here, then rendering resumes where it was.
canvas.addEventListener( 'webglcontextlost', ( e ) => {

	e.preventDefault();
	state.lost = true;
	state.lostCount = ( state.lostCount || 0 ) + 1;
	call( 'contextLost' );

}, false );

canvas.addEventListener( 'webglcontextrestored', async () => {

	gpuTimer.reset();
	env.resetGPU();
	pipeline.setFreeze( 0 );
	cut.k = 0;
	allocShadowMap( sky.sun, caps.shadowSize );
	view.ow2 = 0;
	applySize();
	state.lost = false;
	const waiters = gpuWaiters; gpuWaiters = [];
	if ( ! state.ready ) {

		// lost while loading: the build carries on from where it was
		waiters.forEach( r => r() );
		return;

	}

	state.restoring = true;
	state.ready = false;
	call( 'contextRestoring' );
	try {

		await compileScene();
		await captureEnvironments();
		pipeline.render( state.elapsed );
		pipeline.snapshot( state.elapsed ); // the dissolve program, so the next switch has no stall
		pipeline.setFreeze( 0 );

	} catch ( err ) {

		console.error( err );

	}

	state.restoring = false;
	state.ready = true;
	clock.reset();
	quality.hold( 2500 );
	waiters.forEach( r => r() );
	call( 'contextRestored' );

}, false );

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
window.__app = {
	renderer, scene, camera, controls, pipeline, sky, state, world, caps, view, env, quality, clock, fill, bench, tod,
	applyTime, TIMES, VIEWS, QUALITY, LADDER, lerpPreset, foliageRegistry, updateEnvironment, setTime, setTod, flyTo,
	setQuality, capture, resize, setPose, setFov, setMode, dissolve, U, heightAt, describeQuality, updateTod,
	setDirector( fn ) {

		director = fn;

	},
	setPaused( p ) {

		state.paused = !! p;

	},
	// finish a dissolve at once (tests and captures)
	endDissolve() {

		cut.k = 0;
		pipeline.setFreeze( 0 );

	},
	// GPU memory held by the engine, by kind (bytes)
	memory() {

		const geo = new Set(), tex = new Set();
		let geoB = 0, texB = 0;
		scene.traverse( o => {

			if ( o.geometry && ! geo.has( o.geometry ) ) {

				geo.add( o.geometry );
				for ( const k in o.geometry.attributes ) geoB += o.geometry.attributes[ k ].array.byteLength;
				if ( o.geometry.index ) geoB += o.geometry.index.array.byteLength;

			}

			if ( o.isInstancedMesh ) geoB += o.instanceMatrix.array.byteLength + ( o.instanceColor ? o.instanceColor.array.byteLength : 0 );
			const mats = o.material ? ( Array.isArray( o.material ) ? o.material : [ o.material ] ) : [];
			for ( const m of mats ) {

				for ( const k in m ) if ( m[ k ] && m[ k ].isTexture && ! m[ k ].isRenderTargetTexture ) tex.add( m[ k ] );
				if ( m.uniforms ) for ( const k in m.uniforms ) {

					const v = m.uniforms[ k ].value;
					if ( v && v.isTexture && ! v.isRenderTargetTexture ) tex.add( v );

				}

			}

		} );
		for ( const t of tex ) {

			const im = t.image;
			if ( im && im.width ) texB += im.width * im.height * 4 * ( t.generateMipmaps !== false ? 4 / 3 : 1 );

		}

		const s = caps.shadowSize;
		const refl = world.water ? world.water.reflector.getRenderTarget() : null;
		const out = {
			targets: pipeline.bytes(),
			reflection: refl ? refl.width * refl.height * ( caps.halfFloatRT ? 12 : 8 ) : 0,
			shadow: s * s * 5,
			environment: env.bytes(),
			canvas: view.ow * view.oh * 12,
			geometry: geoB,
			textures: texB
		};
		out.total = Object.values( out ).reduce( ( a, b ) => a + b, 0 );
		out.budget = caps.gpuBudget;
		return out;

	},
	pose,
	WALK,
	cpuRing
};

build().catch( e => {

	console.error( e );
	call( 'error', e );

} );

if ( ! FILM ) requestAnimationFrame( loop );
