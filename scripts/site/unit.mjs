// Unit tests for the frame clock and the adaptive quality controller (Node).
//   node scripts/site/unit.mjs
import { FrameClock } from '../../src/engine/clock.js';
import { QualityController, chooseLevel, LADDER } from '../../src/engine/quality.js';

let fails = 0;
const ok = ( c, msg ) => {

	console.log( ( c ? 'PASS ' : 'FAIL ' ) + msg );
	if ( ! c ) fails ++;

};

// --- clock: jittery 60 Hz timestamps give a perfectly regular step
{

	const c = new FrameClock();
	let t = 1000, rnd = 1;
	const r = () => ( ( rnd = ( rnd * 16807 ) % 2147483647 ) / 2147483647 );
	const steps = [];
	for ( let i = 0; i < 600; i ++ ) {

		t += 1000 / 60 + ( r() - 0.5 ) * 3; // +-1.5 ms jitter
		if ( c.tick( t ) ) steps.push( c.dt );

	}

	const tail = steps.slice( 100 );
	const dev = Math.max( ...tail.map( s => Math.abs( s - 1 / 60 ) ) );
	ok( dev < 1e-9, `60 Hz with +-1.5 ms jitter: every step is exactly 1/60 s (max deviation ${dev.toExponential( 2 )})` );

	// a dropped frame advances by exactly two periods, a tab switch by one
	c.tick( t += 2 * 1000 / 60 + 0.7 );
	ok( Math.abs( c.dt - 2 / 60 ) < 1e-9, `dropped frame: step = 2/60 (${c.dt.toFixed( 5 )})` );
	c.tick( t += 5000 );
	ok( Math.abs( c.dt - 1 / 60 ) < 1e-9, `5 s gap (background tab): step = one frame (${c.dt.toFixed( 5 )}), no jump` );

}

// --- clock: 120 Hz display renders every second refresh at an even 60 fps
{

	const c = new FrameClock();
	let t = 0, drawn = 0, sum = 0;
	for ( let i = 0; i < 1200; i ++ ) {

		t += 1000 / 120;
		if ( c.tick( t ) ) {

			drawn ++; sum += c.dt;

		}

	}

	ok( c.refreshHz === 120 && c.stride === 2, `120 Hz detected (${c.refreshHz}), stride ${c.stride}` );
	ok( Math.abs( sum - 10 ) < 0.05, `animation time matches real time over 10 s (${sum.toFixed( 3 )} s, ${drawn} frames drawn)` );

}

// --- clock: 30 fps cadence on a 60 Hz display
{

	const c = new FrameClock();
	let t = 0;
	for ( let i = 0; i < 120; i ++ ) c.tick( t += 1000 / 60 );
	c.setTarget( 30 );
	const steps = [];
	for ( let i = 0; i < 120; i ++ ) if ( c.tick( t += 1000 / 60 ) ) steps.push( c.dt );
	ok( steps.length === 60 && steps.every( s => Math.abs( s - 1 / 30 ) < 1e-9 ), `30 fps cadence: ${steps.length} frames of exactly 1/30 s` );

}

// --- quality: a GPU that misses frames steps down quickly, then holds
{

	let now = 0;
	const changes = [];
	const q = new QualityController( { now: () => now, onChange: ( l, r ) => changes.push( [ l, r ] ) } );
	// cost model: 26 ms at level 0, scaling with pixels
	const cost = ( l ) => 26 * LADDER[ l ].scale * LADDER[ l ].scale + 2;
	for ( let i = 0; i < 1800; i ++ ) {

		const ms = cost( q.level );
		const interval = Math.ceil( ms / 16.667 - 1e-9 ) * 16.667;
		now += interval;
		q.frame( interval / 1000, 1 / 60 );

	}

	const final = q.level;
	ok( cost( final ) <= 16.667, `slow GPU settles at level ${final} (${cost( final ).toFixed( 1 )} ms <= 16.7 ms) after ${changes.length} changes` );
	ok( changes.length <= 12, `no oscillation: ${changes.length} level changes in 30 s (${changes.map( c => c[ 0 ] ).join( ' ' )})` );

}

// --- quality: probes back up when headroom returns, backs off when a probe fails
{

	let now = 0;
	const q = new QualityController( { now: () => now } );
	q.level = 4;
	let cap = 2; // the device can hold level 2 and up
	const changes = [];
	q.onChange = ( l ) => changes.push( l );
	for ( let i = 0; i < 60 * 120; i ++ ) {

		const slow = q.level < cap;
		const interval = slow ? 33.3 : 16.667;
		now += interval;
		q.frame( interval / 1000, 1 / 60 );

	}

	ok( q.level === cap, `recovers to the best sustainable level (${q.level}, best ${cap})` );
	const ups = changes.filter( ( l, i ) => i > 0 && l < changes[ i - 1 ] ).length;
	ok( ups <= 6, `failed probes back off: ${ups} probes up in 2 minutes (${changes.join( ' ' )})` );

}

// --- benchmark model picks the best level within budget
{

	const px = ( i ) => 1920 * 1080 * LADDER[ i ].scale * LADDER[ i ].scale;
	const fast = chooseLevel( { a: 2, b: 4 / 2073600 }, px, LADDER.length, 16.667, 33.3 );
	ok( fast.level === 0 && fast.fps === 60, `fast GPU: level ${fast.level} at ${fast.fps} fps` );
	const mid = chooseLevel( { a: 3, b: 20 / 2073600 }, px, LADDER.length, 16.667, 33.3 );
	ok( mid.fps === 60 && mid.level > 0 && mid.predicted <= 13.4, `mid GPU: level ${mid.level} at ${mid.fps} fps (${mid.predicted.toFixed( 1 )} ms)` );
	const slow = chooseLevel( { a: 6, b: 90 / 2073600 }, px, LADDER.length, 16.667, 33.3 );
	ok( slow.fps === 30, `slow GPU: ${slow.fps} fps cadence at level ${slow.level} (${slow.predicted.toFixed( 1 )} ms)` );

}

console.log( fails ? `${fails} FAILED` : 'all passed' );
process.exit( fails ? 1 : 0 );
