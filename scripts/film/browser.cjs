// Shared headless-Chromium setup for the film scripts (SwiftShader WebGL).
const { chromium } = require( 'playwright' );

const ARGS = [ '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist' ];

async function openFilm( url, setupOpts, log = console.log ) {

	const browser = await chromium.launch( { args: ARGS } );
	const page = await browser.newPage( { viewport: { width: 640, height: 360 } } );
	page.on( 'console', m => {

		const t = m.text();
		if ( ! /GPU stall|ReadPixels/.test( t ) ) log( 'console: ' + t );

	} );
	page.on( 'pageerror', e => log( 'pageerror: ' + e.message ) );
	page.setDefaultTimeout( 0 );
	await page.goto( url );
	await page.waitForFunction( () => window.__ready === true && !! window.__film, null, { timeout: 900000 } );
	const info = await page.evaluate( ( o ) => window.__film.setup( o ), setupOpts );
	return { browser, page, info };

}

function argv( defaults ) {

	const out = Object.assign( {}, defaults );
	const a = process.argv.slice( 2 );
	for ( let i = 0; i < a.length; i ++ ) {

		if ( ! a[ i ].startsWith( '--' ) ) continue;
		const k = a[ i ].slice( 2 ), v = a[ i + 1 ];
		if ( v === undefined || v.startsWith( '--' ) ) out[ k ] = true;
		else {

			out[ k ] = isNaN( + v ) ? v : + v; i ++;

		}

	}

	return out;

}

module.exports = { openFilm, argv, ARGS };
