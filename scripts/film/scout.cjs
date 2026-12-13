// Scouting: render candidate stills in parallel browsers.
//   node scripts/film/scout.cjs --list stills.json --out dir [--workers 4 --w 960 --h 540]
// stills.json: [{ name, p:[x,y,z], t:[x,y,z], fov, tod, time }]
// With --shots, renders frames of the real shot list instead: --shots "0:1.5,3:2" (shot index:local time)
const fs = require( 'fs' );
const path = require( 'path' );
const { openFilm, argv } = require( './browser.cjs' );

const o = argv( { url: 'http://localhost:4174/film.html', out: 'scout', workers: 4, w: 960, h: 540, sub: 1, msaa: 4, mb: 6, list: '', sf: '', times: '' } );
fs.mkdirSync( o.out, { recursive: true } );

async function worker( k, jobs ) {

	const mine = jobs.filter( ( _, i ) => i % o.workers === k );
	if ( ! mine.length ) return;
	const { browser, page } = await openFilm( o.url, { w: o.w, h: o.h, sub: o.sub, msaa: o.msaa, mb: o.mb, shutter: 0.5 / 30, waterShutter: 1 / 30 }, ( s ) => console.log( `w${k} ${s}` ) );
	try {

		for ( const j of mine ) {

			const t0 = Date.now();
			let data;
			if ( j.T !== undefined ) data = ( await page.evaluate( ( T ) => window.__film.renderFrame( T, 'image/jpeg', 0.92 ), j.T ) ).data;
			else if ( j.si !== undefined ) data = ( await page.evaluate( ( [ i, u ] ) => window.__film.renderShotFrame( i, u, 'image/jpeg', 0.92 ), [ j.si, j.u ] ) ).data;
			else data = await page.evaluate( ( s ) => window.__film.still( s ), j );
			fs.writeFileSync( path.join( o.out, j.name + '.jpg' ), Buffer.from( data, 'base64' ) );
			console.log( `w${k} ${j.name} ${( ( Date.now() - t0 ) / 1000 ).toFixed( 1 )} s` );

		}

	} finally {

		await browser.close();

	}

}

( async () => {

	let jobs;
	if ( o.list ) jobs = JSON.parse( fs.readFileSync( o.list, 'utf8' ) );
	else if ( o.times ) jobs = String( o.times ).split( ',' ).map( x => ( { name: 't' + ( + x ).toFixed( 2 ).padStart( 7, '0' ), T: + x } ) );
	else if ( o.sf ) jobs = String( o.sf ).split( ',' ).map( x => {

		const [ i, u ] = x.split( ':' ).map( Number );
		return { name: 's' + String( i ).padStart( 2, '0' ) + '_' + u.toFixed( 2 ).padStart( 5, '0' ), si: i, u };

	} );
	else throw new Error( 'need --list, --times or --sf' );
	await Promise.all( [ ...Array( o.workers ).keys() ].map( k => worker( k, jobs ) ) );

} )();
