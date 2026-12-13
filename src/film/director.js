// Offline film renderer for Lumen Grove (film.html).
// The real-time loop is off; every frame is rendered at an exact time, with
// sub-frames averaged for motion blur and anti-aliasing, and the waterfalls
// integrated over the exposure inside their shader.
import * as THREE from 'three';
import '../main.js';
import { Shot, halton } from './rig.js';
import { SHOT_DEFS } from './shots.js';

const app = () => window.__app;
const shots = SHOT_DEFS.map( d => new Shot( d ) );
let starts = [], duration = 0;
function layout() {

	starts = []; duration = 0;
	shots.forEach( ( s, i ) => {

		const x = i > 0 ? ( s.xfade || 0 ) : 0;
		duration -= x;
		starts.push( duration ); duration += s.dur;

	} );

}

layout();

// shutter: camera exposure (180 degrees at 30 fps); waterShutter: the falls are
// integrated over the whole frame interval (360 degrees) so they flow continuously.
const opts = { w: 1920, h: 1080, sub: 4, shutter: 0.5 / 30, waterShutter: 1 / 30, mb: 6, msaa: 0, volSteps: 40, reflectOnce: true, envBounces: 2, grain: 0.008 };
let envKey = '';

function setup( o = {} ) {

	Object.assign( opts, o );
	const { pipeline, resize, renderer } = app();
	pipeline.setQuality( { msaa: opts.msaa, volSteps: opts.volSteps, volScale: 0.5 } );
	resize( { w: opts.w, h: opts.h } );
	pipeline.finalMat.uniforms.uGrain.value = opts.grain;
	renderer.domElement.style.width = '100%';
	reflRender = app().world.water.reflector.onBeforeRender;
	// a per-shot practical fill (e.g. the lagoon's glow bouncing onto the island's underside
	// at night); present from the start with intensity 0 so no shader recompiles mid-film
	if ( ! fillLight ) {

		fillLight = app().fill || new THREE.PointLight( 0xffffff, 0, 16, 2 );
		if ( ! fillLight.parent ) app().scene.add( fillLight );

	}
	return timeline();

}

function timeline() {

	return { duration, shots: shots.map( ( s, i ) => ( { name: s.name, start: starts[ i ], dur: s.dur, xfade: i > 0 ? ( s.xfade || 0 ) : 0 } ) ) };

}

function locate( T ) {

	let i = 0;
	while ( i < shots.length - 1 && T >= starts[ i + 1 ] ) i ++;
	return { i, shot: shots[ i ], u: T - starts[ i ] };

}

function preset( v ) {

	const { TIMES } = app();
	if ( typeof v === 'string' ) return TIMES[ v ];
	if ( v && v.base ) return Object.assign( {}, TIMES[ v.base ], v );
	return v;

}

// time of day for a shot at local time u (supports transitions inside a shot)
function todAt( shot, u ) {

	const { lerpPreset } = app();
	const a = preset( shot.tod );
	if ( ! shot.todTo ) return a;
	const [ k0, k1 ] = shot.todSpan || [ 0.2, 0.8 ];
	let k = ( u / shot.dur - k0 ) / ( k1 - k0 );
	k = Math.min( 1, Math.max( 0, k ) );
	k = k * k * ( 3 - 2 * k );
	return lerpPreset( a, preset( shot.todTo ), k );

}

function applyTod( p ) {

	const { applyTime, updateEnvironment, U } = app();
	const key = JSON.stringify( p );
	applyTime( p );
	if ( key !== envKey ) {

		// The capture renders the scene lit by the current environment map, so a single
		// capture depends on whatever was captured before (history). Start from no
		// environment and add a fixed number of bounces: every frame and every worker
		// then gets exactly the same lighting for the same time of day.
		app().scene.environment = null;
		for ( let b = 0; b <= opts.envBounces; b ++ ) updateEnvironment();
		envKey = key;

	}

}

let fillLight = null;
function applyFill( shot ) {

	if ( ! fillLight ) return;
	const f = shot.fill;
	fillLight.intensity = f ? f.intensity : 0;
	if ( f ) {

		fillLight.color.set( f.color );
		fillLight.position.fromArray( f.p );
		fillLight.distance = f.distance || 16;

	}

}

const noop = () => {};
let reflRender = null, curDt = 0;
// the single reflection pass integrates the falls over the whole frame window
function reflWhole( ...args ) {

	const { U } = app();
	const sh = U.uShutter.value, mb = U.uMB.value, of = U.uWaterOfs.value;
	U.uShutter.value = opts.waterShutter; U.uMB.value = opts.mb * 2; U.uWaterOfs.value = - curDt;
	reflRender.apply( this, args );
	U.uShutter.value = sh; U.uMB.value = mb; U.uWaterOfs.value = of;

}
const pose = {};
function placeCamera( shot, u, jx = 0, jy = 0 ) {

	const { camera, world } = app();
	shot.pose( u, pose );
	camera.position.copy( pose.p );
	camera.up.set( 0, 1, 0 );
	camera.lookAt( pose.t );
	if ( pose.roll ) camera.rotateZ( THREE.MathUtils.degToRad( pose.roll ) );
	if ( camera.fov !== pose.fov ) {

		camera.fov = pose.fov;
		world.water.setPixelSize( opts.w, opts.h, camera.fov );
		world.life.setPixelScale( opts.h, camera.fov );

	}

	if ( jx || jy ) camera.setViewOffset( opts.w, opts.h, jx, jy, opts.w, opts.h );
	else camera.clearViewOffset();
	camera.updateProjectionMatrix();
	camera.updateMatrixWorld( true );
	return pose;

}

// Render shot i at local time u (seconds) into the canvas. Scene time is the
// film time, so the water, wind and life run continuously through the edit.
function shotFrame( i, u ) {

	const { U, sky, pipeline } = app();
	const shot = shots[ i ];
	const T = starts[ i ] + u;
	U.uTime.value = T;
	sky.update( T );
	applyFill( shot );
	applyTod( todAt( shot, u ) );
	const S = Math.max( 1, opts.sub );
	U.uShutter.value = opts.waterShutter / S;
	U.uMB.value = opts.mb;
	for ( let j = 0; j < S; j ++ ) {

		const dt = S > 1 ? opts.shutter * ( ( j + 0.5 ) / S - 0.5 ) : 0;
		const uj = Math.min( shot.dur, Math.max( 0, u + dt ) );
		const jx = S > 1 ? halton( j + 1, 2 ) - 0.5 : 0, jy = S > 1 ? halton( j + 1, 3 ) - 0.5 : 0;
		placeCamera( shot, uj, jx, jy );
		U.uTime.value = T + dt;
		U.uWaterOfs.value = opts.waterShutter * ( ( j + 0.5 ) / S - 0.5 ) - dt;
		sky.update( T + dt );
		pipeline.volMat.uniforms.uJitterT.value = S > 1 ? halton( j + 1, 5 ) : 0;
		// the lagoon reflection can be rendered once per frame: later sub-frames reuse it
		// (it is projected in world space, so the few centimetres of camera motion are fine)
		const refl = app().world.water.reflector;
		if ( opts.reflectOnce && S > 1 ) {

			curDt = dt;
			refl.onBeforeRender = j === 0 ? reflWhole : noop;

		}

		pipeline.renderHDR( T + dt, { shadows: j === 0 } );
		refl.onBeforeRender = reflRender;
		pipeline.accumulate( 1 / S, j === 0 );

	}

	app().camera.clearViewOffset();
	pipeline.post( T, pipeline.rtAccum );
	return { shot: i, name: shot.name, u, T, pos: pose.p.toArray(), tgt: pose.t.toArray(), fov: pose.fov };

}

function frame( T ) {

	const { i, u } = locate( T );
	return shotFrame( i, u );

}

// camera path for the soundtrack and checks: one sample per frame of the edit
function cameraTrack( fps = 30 ) {

	const out = [];
	const n = Math.round( duration * fps );
	const pz = {};
	for ( let f = 0; f < n; f ++ ) {

		const T = f / fps;
		const vis = [];
		shots.forEach( ( s, i ) => {

			if ( T >= starts[ i ] - 1e-6 && T < starts[ i ] + s.dur - 1e-6 ) vis.push( i );

		} );
		const rows = vis.map( i => {

			const u = T - starts[ i ];
			shots[ i ].pose( u, pz );
			const tod = todAt( shots[ i ], u );
			return { i, u: + u.toFixed( 4 ), p: pz.p.toArray().map( v => + v.toFixed( 3 ) ), t: pz.t.toArray().map( v => + v.toFixed( 3 ) ), fov: + pz.fov.toFixed( 2 ), night: + tod.night.toFixed( 3 ) };

		} );
		out.push( { f, T: + T.toFixed( 4 ), shots: rows } );

	}

	return out;

}

// Clearance and line-of-sight along a shot's path
function probe( i, n = 24 ) {

	const { scene } = app();
	const rc = new THREE.Raycaster();
	const shot = shots[ i ];
	const pz = {};
	const dirs = [];
	for ( let a = 0; a < 26; a ++ ) {

		const x = ( a % 3 ) - 1, y = ( Math.floor( a / 3 ) % 3 ) - 1, z = Math.floor( a / 9 ) - 1;
		if ( x || y || z ) dirs.push( new THREE.Vector3( x, y, z ).normalize() );

	}

	const targets = [];
	scene.traverse( o => {

		if ( ( o.isMesh || o.isInstancedMesh ) && o.visible && o.name !== 'sky' && ! o.isPoints ) targets.push( o );

	} );
	const res = [];
	for ( let k = 0; k <= n; k ++ ) {

		const u = shot.dur * k / n;
		shot.pose( u, pz );
		rc.far = 2.5;
		let near = { d: 99, name: '' };
		for ( const d of dirs ) {

			rc.set( pz.p, d );
			const h = rc.intersectObjects( targets, false )[ 0 ];
			if ( h && h.distance < near.d ) near = { d: + h.distance.toFixed( 2 ), name: h.object.name || h.object.type, at: h.point.toArray().map( v => + v.toFixed( 2 ) ), parent: h.object.parent && h.object.parent.name };

		}

		const dir = pz.t.clone().sub( pz.p );
		const L = dir.length();
		rc.set( pz.p, dir.normalize() );
		rc.far = L;
		const h = rc.intersectObjects( targets, false )[ 0 ];
		res.push( { u: + u.toFixed( 2 ), p: pz.p.toArray().map( v => + v.toFixed( 1 ) ), near, los: h ? { d: + h.distance.toFixed( 1 ), of: + L.toFixed( 1 ), name: h.object.name || h.object.type } : null } );

	}

	return res;

}

function blobB64( type = 'image/png', quality = 0.95 ) {

	return new Promise( ( res, rej ) => app().renderer.domElement.toBlob( b => {

		if ( ! b ) return rej( new Error( 'toBlob failed' ) );
		const fr = new FileReader();
		fr.onload = () => res( fr.result.slice( fr.result.indexOf( ',' ) + 1 ) );
		fr.onerror = rej;
		fr.readAsDataURL( b );

	}, type, quality ) );

}

async function renderFrame( T, type, quality ) {

	const info = frame( T );
	const data = await blobB64( type, quality );
	return { info, data };

}

// A free still for scouting: { p, t, fov, tod, todTo, k, time, roll }
async function still( { p, t, fov = 50, tod = 'golden', todTo, k = 0, time = 10, roll = 0, fill }, type = 'image/jpeg', quality = 0.9 ) {

	const shot = new Shot( { name: 'still', dur: 1, p: [ p ], t: [ t ], fov, tod, todTo, todSpan: [ 0, 1 ], roll, drift: 0, fill } );
	const save = shots.slice();
	shots.length = 0; shots.push( shot ); layout();
	try {

		starts[ 0 ] = time - k;
		shotFrame( 0, k );
		return await blobB64( type, quality );

	} finally {

		shots.length = 0; shots.push( ...save ); layout();

	}

}

// what is under pixel (px, py) of shot i at local time u (debugging)
function pick( i, u, px, py ) {

	const { camera, scene } = app();
	placeCamera( shots[ i ], u );
	const rc = new THREE.Raycaster();
	rc.setFromCamera( new THREE.Vector2( px / opts.w * 2 - 1, 1 - py / opts.h * 2 ), camera );
	return rc.intersectObjects( scene.children, true ).slice( 0, 4 ).map( h => ( {
		name: h.object.name || h.object.type, parent: h.object.parent && h.object.parent.name, d: + h.distance.toFixed( 2 ),
		p: h.point.toArray().map( v => + v.toFixed( 2 ) ), geo: h.object.geometry && h.object.geometry.type, inst: h.instanceId
	} ) );

}

async function renderShotFrame( i, u, type, quality ) {

	const info = shotFrame( i, u );
	const data = await blobB64( type, quality );
	return { info, data };

}

window.__film = { setup, pick, frame, shotFrame, renderFrame, renderShotFrame, still, locate, timeline, cameraTrack, probe, shots, get duration() {

	return duration;

}, opts };
