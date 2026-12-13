// Shared helpers for the website tests (headless Chromium with SwiftShader).
//   NODE_PATH=$(npm root -g) node scripts/site/<test>.cjs
const fs = require( 'fs' );
const path = require( 'path' );
const { chromium, devices } = require( 'playwright' );

const ROOT = path.resolve( __dirname, '..', '..' );
const ARGS = [ '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc' ];
const BASE = process.env.SITE_URL || 'http://localhost:4173/';
const TYPES = { '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'application/octet-stream', '.webm': 'application/octet-stream', '.json': 'application/json' };

// Serve the pinned media URLs from the working tree, as raw.githubusercontent.com
// would (generic binary for video, CORS, ranges), optionally throttled.
async function routeMedia( page, { kbps = 0, log = null } = {} ) {

	await page.route( /raw\.githubusercontent\.com\/raycoding1-collab\/garden\/[^/]+\/(.*)$/, async ( route ) => {

		const rel = decodeURIComponent( route.request().url().replace( /^.*?\/garden\/[^/]+\//, '' ).split( '?' )[ 0 ] );
		const file = path.join( ROOT, rel );
		if ( log ) log.push( rel );
		if ( ! file.startsWith( ROOT ) || ! fs.existsSync( file ) ) return route.fulfill( { status: 404, body: 'not found' } );
		let buf = fs.readFileSync( file );
		const headers = { 'access-control-allow-origin': '*', 'content-type': TYPES[ path.extname( file ) ] || 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes' };
		let status = 200;
		const range = route.request().headers()[ 'range' ];
		if ( range ) {

			// like a real server, answer an open range with a partial chunk: the
			// browser asks for more as it plays (and the DevTools pipe stays small)
			const m = /bytes=(\d+)-(\d*)/.exec( range );
			const a = + m[ 1 ], b = m[ 2 ] ? Math.min( + m[ 2 ], buf.length - 1 ) : Math.min( buf.length - 1, a + 2 * 1048576 - 1 );
			headers[ 'content-range' ] = `bytes ${a}-${b}/${buf.length}`;
			buf = buf.subarray( a, b + 1 );
			status = 206;

		}

		if ( kbps ) await new Promise( r => setTimeout( r, Math.min( 20000, buf.length * 8 / kbps ) ) );
		route.fulfill( { status, headers, body: buf } );

	} );

}

async function launch() {

	return chromium.launch( { args: ARGS } );

}

async function open( browser, { url = BASE, viewport = { width: 1280, height: 720 }, device = null, init = null, kbps = 0, logs = [] } = {} ) {

	const ctxOpts = device ? { ...devices[ device ] } : { viewport };
	const ctx = await browser.newContext( ctxOpts );
	const page = await ctx.newPage();
	page.on( 'console', m => {

		const t = m.text();
		if ( /GPU stall|ReadPixels|WebGL: CONTEXT_LOST|Automatic fallback to software/.test( t ) ) return;
		logs.push( `[${m.type()}] ${t}` );

	} );
	page.on( 'pageerror', e => logs.push( '[pageerror] ' + e.message ) );
	page.on( 'crash', () => logs.push( '[pageerror] renderer crashed' ) );
	page.on( 'close', () => logs.push( '[info] page closed' ) );
	if ( Array.isArray( init ) ) await page.addInitScript( init[ 0 ], init[ 1 ] );
	else if ( init ) await page.addInitScript( init );
	await routeMedia( page, { kbps } );
	page.setDefaultTimeout( 0 );
	await page.goto( url );
	return { ctx, page, logs };

}

async function ready( page, timeout = 900000 ) {

	await page.waitForFunction( () => window.__ready === true, null, { timeout, polling: 500 } );

}

// render one frame now (the loop is slow under SwiftShader) and save the page
async function snap( page, file ) {

	await page.screenshot( { path: file, timeout: 300000 } );

}

const sleep = ( ms ) => new Promise( r => setTimeout( r, ms ) );

module.exports = { launch, open, ready, snap, sleep, routeMedia, ROOT, BASE, devices };
