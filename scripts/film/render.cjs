// Deterministic, resumable frame renderer for the Lumen Grove film.
//   NODE_PATH=$(npm root -g) node scripts/film/render.cjs --out frames --fps 30 --worker 0 --workers 4 [--shots 0,3]
// Each shot is rendered on its own (frames/NN_name/f_LLLL.png, local frame index), so dissolves
// are made at assembly and any shot can be re-rendered alone. Frames already on disk are
// skipped, so a crashed or stopped run can simply be restarted. Worker k takes jobs k, k+N, ...
const fs = require( 'fs' );
const path = require( 'path' );
const { openFilm, argv } = require( './browser.cjs' );

const o = argv( {
	url: 'http://localhost:4174/film.html', out: 'frames', fps: 30, worker: 0, workers: 1,
	w: 1920, h: 1080, sub: 4, mb: 6, msaa: 0, shots: '', shutter: 0.5, waterShutter: 1.0
} );

const logFile = path.join( o.out, `worker${o.worker}.log` );
fs.mkdirSync( o.out, { recursive: true } );
const log = ( s ) => {

	const line = `[${new Date().toISOString().slice( 11, 19 )}] w${o.worker} ${s}`;
	console.log( line );
	fs.appendFileSync( logFile, line + '\n' );

};

const shotDir = ( i, s ) => path.join( o.out, `${String( i ).padStart( 2, '0' )}_${s.name}` );
const name = ( j ) => path.join( j.dir, `f_${String( j.n ).padStart( 4, '0' )}.png` );

async function run() {

	const setup = {
		w: o.w, h: o.h, sub: o.sub, mb: o.mb, msaa: o.msaa,
		shutter: o.shutter / o.fps, waterShutter: o.waterShutter / o.fps
	};
	const { browser, page, info } = await openFilm( o.url, setup, log );
	try {

		const only = o.shots === '' || o.shots === undefined ? null : String( o.shots ).split( ',' ).map( Number );
		const jobs = [];
		info.shots.forEach( ( s, i ) => {

			if ( only && ! only.includes( i ) ) return;
			const dir = shotDir( i, s );
			fs.mkdirSync( dir, { recursive: true } );
			const n = Math.round( s.dur * o.fps );
			for ( let f = 0; f < n; f ++ ) jobs.push( { i, n: f, u: f / o.fps, dir, shot: s.name } );

		} );
		const list = jobs.filter( ( _, j ) => j % o.workers === o.worker );
		const todo = list.filter( j => ! fs.existsSync( name( j ) ) );
		log( `film ${info.duration.toFixed( 2 )} s, ${jobs.length} shot frames; this worker: ${list.length}, to render: ${todo.length}` );
		for ( const j of todo ) {

			const t0 = Date.now();
			const r = await page.evaluate( ( [ i, u ] ) => window.__film.renderShotFrame( i, u, 'image/png' ), [ j.i, j.u ] );
			const tmp = name( j ) + '.tmp';
			fs.writeFileSync( tmp, Buffer.from( r.data, 'base64' ) );
			fs.renameSync( tmp, name( j ) );
			log( `${j.shot} ${j.n} ${( ( Date.now() - t0 ) / 1000 ).toFixed( 1 )} s` );

		}

		log( 'done' );
		return true;

	} finally {

		await browser.close().catch( () => {} );

	}

}

( async () => {

	for ( let attempt = 0; attempt < 20; attempt ++ ) {

		try {

			if ( await run() ) process.exit( 0 );

		} catch ( e ) {

			log( 'error: ' + ( e && e.stack || e ) + ' — restarting' );

		}

	}

	process.exit( 1 );

} )();
