// Export the film's timeline, camera track (one sample per frame of the edit) and
// the waterfall geometry, for the soundtrack and the assembly.
//   node scripts/film/track.cjs out.json [--fps 30]
const fs = require( 'fs' );
const { openFilm, argv } = require( './browser.cjs' );
const o = argv( { url: 'http://localhost:4174/film.html', fps: 30 } );
const out = process.argv[ 2 ];
( async () => {

	const { browser, page, info } = await openFilm( o.url, { w: 320, h: 180, sub: 1 } );
	const data = await page.evaluate( ( fps ) => {

		const a = window.__app;
		const falls = a.world.water.defs.map( d => ( { top: [ d.sx, d.sy, d.sz ], impact: [ d.ix, - 0.35, d.iz ], width: d.width } ) );
		return { fps, timeline: window.__film.timeline(), falls, track: window.__film.cameraTrack( fps ) };

	}, o.fps );
	fs.writeFileSync( out, JSON.stringify( data ) );
	console.log( `duration ${info.duration.toFixed( 2 )} s, ${data.track.length} frames -> ${out}` );
	await browser.close();

} )();
