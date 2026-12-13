// Renders the website's chapter stills from the exact start of each chapter's
// camera move, with the offline film renderer (sub-frame anti-aliasing, water
// integrated over the shutter). Run the film preview first:
//   npx vite build -c vite.film.config.js && npx vite preview -c vite.film.config.js --port 4174 &
//   NODE_PATH=$(npm root -g) node scripts/site/posters.cjs --out site/media/posters/raw --worker 0 --workers 3
const fs = require( 'fs' );
const path = require( 'path' );
const { openFilm, argv } = require( '../film/browser.cjs' );

const o = argv( { url: 'http://localhost:4174/film.html', out: 'site/media/posters/raw', worker: 0, workers: 1, w: 1920, h: 1080, sub: 4, only: '' } );
// chapter id -> film shot (local time 0) or a free pose
const JOBS = [
	[ 'dawn', 'first-light' ], [ 'arrival', 'threshold' ], [ 'lagoon', 'between-the-falls' ], [ 'falls', 'ascent' ],
	[ 'beneath', 'beneath' ], [ 'skywalk', 'skywalk' ], [ 'hall', 'the-hall' ], [ 'dusk', 'dusk' ],
	[ 'night', 'night-lagoon' ], [ 'isle', 'night-isle' ], [ 'farewell', 'farewell' ],
	[ 'explore', { p: [ - 25, 5, 17 ], t: [ 0, 13.5, 2 ], fov: 52, tod: 'golden', time: 40 } ]
];

( async () => {

	fs.mkdirSync( o.out, { recursive: true } );
	const { browser, page } = await openFilm( o.url, { w: o.w, h: o.h, sub: o.sub, mb: 6, msaa: 0 } );
	try {

		const only = o.only ? String( o.only ).split( ',' ) : null;
		const list = JOBS.filter( ( _, j ) => j % o.workers === o.worker ).filter( ( [ id ] ) => ! only || only.includes( id ) );
		for ( const [ id, src ] of list ) {

			const t0 = Date.now();
			let data;
			if ( typeof src === 'string' ) {

				const i = await page.evaluate( ( n ) => window.__film.shots.findIndex( s => s.name === n ), src );
				data = ( await page.evaluate( ( i ) => window.__film.renderShotFrame( i, 0, 'image/png' ), i ) ).data;

			} else data = await page.evaluate( ( s ) => window.__film.still( s, 'image/png' ), src );
			fs.writeFileSync( path.join( o.out, id + '.png' ), Buffer.from( data, 'base64' ) );
			console.log( id, ( ( Date.now() - t0 ) / 1000 ).toFixed( 1 ) + ' s' );

		}

	} finally {

		await browser.close();

	}

} )();
