// Shot list for the Lumen Grove film.
// Each shot: p = camera position keys, t = look-at keys (both splines travel at
// constant speed), fov (one value or keys), ease = [ramp-in, ramp-out] fractions,
// tod = time of day (preset name or { base, ...overrides }), todTo/todSpan for a
// transition inside the shot, xfade = dissolve from the previous shot (seconds).
//
// Arc: first light outside -> arrival -> discovery (lagoon, falls, island, skywalk)
// -> wonder (the whole hall) -> dusk into night -> night details -> farewell.

// at night the glowing crystal and the lit lagoon throw a teal glow onto the island's underside
const NIGHT_FILL = { color: '#3fd6c4', p: [ 0, 9, 3 ], intensity: 400, distance: 24 };

const walk = ( th, y = 13.7 ) => [ + ( 27 * Math.cos( th ) ).toFixed( 2 ), y, + ( 3 + 22 * Math.sin( th ) ).toFixed( 2 ) ];

export const SHOT_DEFS = [
	{
		name: 'first-light', dur: 9, tod: 'dawn', ease: [ 0.45, 0.15 ], drift: 0,
		p: [ [ - 128, 38, 152 ], [ - 104, 27, 128 ], [ - 84, 19, 106 ] ],
		t: [ [ 0, 24, 0 ], [ 0, 14, 0 ] ], fov: [ 40, 38 ]
	},
	{
		// a tilt-up reveal: from the path and the foliage up to the island over the skywalk
		name: 'threshold', dur: 9, xfade: 1.2, tod: 'golden', ease: [ 0.2, 0.3 ],
		p: [ [ 3.2, 1.7, 47 ], [ 1.2, 2.6, 42 ], [ - 0.4, 3.8, 37.5 ] ],
		t: [ [ 0.5, 7.5, 2 ], [ - 0.5, 13, 2 ], [ - 1, 20, 2 ] ], fov: 52
	},
	{
		// skimming the water between two falls, into the backlit curtain
		name: 'between-the-falls', dur: 9, tod: 'golden', ease: [ 0.15, 0.2 ],
		// over the overlook pier's glass rail (top at y 1.15, z 14.0), then down to skim the water
		p: [ [ 1.25, 1.75, 17.6 ], [ 1.05, 1.6, 14.2 ], [ 0.7, 0.85, 12.0 ], [ 0.3, 0.6, 9.2 ] ],
		t: [ [ - 0.5, 6, - 6 ], [ - 2, 8.5, - 9 ] ], fov: 54
	},
	{
		// crane up beside the widest fall until the sun slips out from behind the island
		name: 'ascent', dur: 10, tod: 'golden', ease: [ 0.2, 0.3 ],
		p: [ [ - 0.4, 1.6, 22.2 ], [ - 0.7, 7, 21.9 ], [ - 1.0, 12.5, 21.5 ] ],
		t: [ [ - 3.2, 5.5, 14.5 ], [ - 3.0, 11.5, 13.5 ], [ - 2.8, 17.5, 12.5 ] ], fov: 50
	},
	{
		// straight up beneath the island: the falls fan out like rays, slowly turning
		name: 'beneath', dur: 8, tod: { base: 'golden', exposure: 0.86 }, ease: [ 0.2, 0.2 ], drift: 0.02,
		p: [ [ 2.6, 2.6, 8.4 ], [ 1.4, 5.2, 6 ] ],
		t: [ [ 0, 15, 3 ], [ 0, 16, 3 ] ], fov: 60, roll: ( k ) => - 4 + 22 * k
	},
	{
		// walking the skywalk, the falls sliding past on the inside
		name: 'skywalk', dur: 10, tod: 'golden', ease: [ 0.15, 0.15 ], drift: 0.045,
		p: [ walk( 1.95 ), walk( 1.75 ), walk( 1.55 ) ],
		t: [ [ 4, 12.5, 11 ], [ 9, 12.5, 12 ], [ 14, 12.5, 13 ] ], fov: 55
	},
	{
		name: 'the-hall', dur: 10, tod: 'golden', ease: [ 0.15, 0.2 ], drift: 0.02,
		p: [ [ 31, 26.5, 15 ], [ 26, 27.5, 22 ], [ 19, 28, 27 ] ],
		t: [ [ 0, 9, 1 ], [ - 1, 10, 2 ] ], fov: 50
	},
	{
		name: 'dusk', dur: 12, tod: 'golden', todTo: 'night', todSpan: [ 0.12, 0.82 ], ease: [ 0.2, 0.2 ], drift: 0.015,
		p: [ [ - 30.5, 23.6, 30.5 ], [ - 26.5, 23, 26 ] ],
		t: [ [ 0, 7, - 3 ], [ 0, 8, - 2 ] ], fov: 50
	},
	{
		// gliding over the glowing lagoon between two falls
		name: 'night-lagoon', dur: 9, tod: 'night', fill: NIGHT_FILL, ease: [ 0.15, 0.15 ],
		p: [ [ 12.6, 4.4, 12.1 ], [ 11.1, 4.0, 13.8 ], [ 9.5, 3.6, 15.2 ] ],
		t: [ [ - 2, 7.5, - 1 ], [ - 3, 8, 0 ] ], fov: 54
	},
	{
		name: 'night-isle', dur: 8, tod: 'night', fill: NIGHT_FILL, ease: [ 0.15, 0.2 ],
		p: [ [ - 10.8, 8, 13.4 ], [ - 8.4, 9.5, 12.8 ], [ - 6.2, 10.5, 11.6 ] ],
		t: [ [ 0, 19, 3 ], [ 0.5, 18.5, 3 ] ], fov: 56
	},
	{
		// let go: drift back from the island, then out through the centre of a glass cell
		// (the widest gap between the roof nodes, crossed at speed) to the lit dome under the stars
		name: 'farewell', dur: 14, tod: 'night', fill: NIGHT_FILL, ease: [ 0.25, 0.5 ], drift: 0,
		p: [ [ - 6, 20.5, 24.5 ], [ - 9.5, 22.5, 30.5 ], [ - 14.5, 24.96, 38.5 ], [ - 95, 42, 150 ] ],
		t: [ [ 0, 15, 3 ], [ 0, 15, 2 ], [ 0, 14, 0 ] ], fov: [ 55, 45 ]
	}
];
