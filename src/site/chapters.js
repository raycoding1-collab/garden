import { Shot } from '../film/rig.js';
import { SHOT_DEFS } from '../film/shots.js';

// The website's perspectives. Each chapter plays one of the film's camera moves
// (src/film/shots.js: paths already checked for clearance and line of sight)
// as the page scrolls through it, at that shot's time of day.

const def = ( name ) => {

	const d = SHOT_DEFS.find( s => s.name === name );
	if ( ! d ) throw new Error( 'unknown shot ' + name );
	return d;

};

const DEFS = {
	dawn: { shot: 'first-light', tod: 'dawn' },
	arrival: { shot: 'threshold', tod: 'golden' },
	lagoon: { shot: 'between-the-falls', tod: 'golden' },
	falls: { shot: 'ascent', tod: 'golden' },
	beneath: { shot: 'beneath', tod: 'golden', exposure: 0.86 },
	skywalk: { shot: 'skywalk', tod: 'golden' },
	hall: { shot: 'the-hall', tod: 'golden' },
	dusk: { shot: 'dusk', tod: 'golden', todTo: 'night', todSpan: [ 0.12, 0.82 ] },
	night: { shot: 'night-lagoon', tod: 'night' },
	isle: { shot: 'night-isle', tod: 'night' },
	farewell: { shot: 'farewell', tod: 'night' },
	// the call to explore: the floating isle from the beds, at golden hour
	explore: { def: { name: 'explore', dur: 10, p: [ [ - 25, 5, 17 ], [ - 23.5, 5.8, 20 ] ], t: [ [ 0, 13.5, 2 ], [ 0, 14, 3 ] ], fov: 52, ease: [ 0.3, 0.3 ], drift: 0.02 }, tod: 'golden' }
};

export function makeChapter( id ) {

	const c = DEFS[ id ];
	if ( ! c ) return null;
	const d = c.def || def( c.shot );
	return {
		id,
		shot: new Shot( d ),
		tod: c.tod,
		todTo: c.todTo || null,
		todSpan: c.todSpan || null,
		exposure: c.exposure === undefined ? null : c.exposure,
		// the frame shown with reduced motion (and the poster when 3D is unavailable)
		still: 0.0
	};

}

export const CHAPTER_IDS = Object.keys( DEFS );
