// Loading on a slow network: the page is throttled (CDP network emulation) and
// so is the media. Measures first paint, the first still, the engine download,
// progress, readiness, long tasks while building, and whether scrolling still
// answers while the scene is being built.
//   NODE_PATH=$(npm root -g) node scripts/site/network.cjs [--url http://localhost:4173/] [--kbps 1600]
const L = require( './lib.cjs' );

const args = process.argv.slice( 2 );
const arg = ( k, d ) => args.includes( '--' + k ) ? args[ args.indexOf( '--' + k ) + 1 ] : d;
const KBPS = + arg( 'kbps', 1600 );     // "fast 3G"-like
const LAT = + arg( 'latency', 150 );
const URL = arg( 'url', L.BASE );

( async () => {

	const browser = await L.launch();
	const ctx = await browser.newContext( { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true } );
	const page = await ctx.newPage();
	const logs = [];
	page.on( 'pageerror', e => logs.push( 'pageerror ' + e.message ) );
	page.on( 'console', m => {

		if ( m.type() === 'error' ) logs.push( 'error ' + m.text() );

	} );
	const cdp = await ctx.newCDPSession( page );
	await cdp.send( 'Network.enable' );
	await cdp.send( 'Network.emulateNetworkConditions', { offline: false, latency: LAT, downloadThroughput: KBPS * 125, uploadThroughput: KBPS * 60 } );
	await page.addInitScript( () => {

		window.__net = { long: [], progress: [], t0: performance.now() };
		new PerformanceObserver( l => {

			for ( const e of l.getEntries() ) window.__net.long.push( [ Math.round( e.startTime ), Math.round( e.duration ) ] );

		} ).observe( { type: 'longtask', buffered: true } );
		const iv = setInterval( () => {

			if ( window.__ui && ! window.__ui.__w ) {

				const o = window.__ui.progress;
				window.__ui.progress = ( p, l ) => {

					window.__net.progress.push( [ Math.round( performance.now() ), + p.toFixed( 3 ) ] );
					return o( p, l );

				};
				window.__ui.__w = 1; clearInterval( iv );

			}

		}, 5 );

	} );
	await L.routeMedia( page, { kbps: KBPS } );
	const t0 = Date.now();
	await page.goto( URL, { waitUntil: 'commit' } );
	await page.waitForSelector( 'h1', { state: 'visible', timeout: 120000 } );
	const textMs = Date.now() - t0;
	await page.waitForSelector( '#posters img.on', { timeout: 120000 } ).catch( () => {} );
	const stillMs = Date.now() - t0;
	await page.waitForFunction( () => !! window.__app, null, { timeout: 600000, polling: 100 } );
	const engineMs = Date.now() - t0;

	// scroll while the scene builds: the page must follow at once
	const probes = [];
	for ( let i = 0; i < 4; i ++ ) {

		const before = await page.evaluate( () => window.scrollY );
		const s = Date.now();
		await page.mouse.wheel( 0, 300 );
		await page.waitForFunction( ( b ) => window.scrollY !== b, before, { polling: 16, timeout: 30000 } ).catch( () => {} );
		probes.push( Date.now() - s );
		await L.sleep( 700 );

	}

	await page.evaluate( () => window.scrollTo( 0, 0 ) );
	await L.ready( page );
	const readyMs = Date.now() - t0;
	const net = await page.evaluate( () => ( {
		fcp: Math.round( ( performance.getEntriesByName( 'first-contentful-paint' )[ 0 ] || {} ).startTime || - 1 ),
		long: window.__net.long, progress: window.__net.progress, loadMs: window.__app.state.loadMs
	} ) );
	const mono = net.progress.every( ( p, i ) => i === 0 || p[ 1 ] >= net.progress[ i - 1 ][ 1 ] );
	// the world build (to 66%) is pure JavaScript; after it the GPU work starts
	// (shader compiles, lighting captures), which a software rasteriser stalls on
	const gpuFrom = ( net.progress.find( p => p[ 1 ] >= 0.68 ) || [ 1e12 ] )[ 0 ];
	const buildLong = net.long.filter( l => l[ 0 ] < gpuFrom );
	const at = ( t ) => {

		let lab = 0;
		for ( const p of net.progress ) if ( p[ 0 ] <= t ) lab = p[ 1 ];
		return lab;

	};
	const longest = net.long.reduce( ( m, l ) => Math.max( m, l[ 1 ] ), 0 );
	console.log( JSON.stringify( {
		kbps: KBPS, latencyMs: LAT, textVisibleMs: textMs, firstStillMs: stillMs, engineEvaluatedMs: engineMs, readyMs,
		fcpMs: net.fcp, buildMs: net.loadMs, progressSteps: net.progress.length, progressMonotonic: mono,
		longTasks: net.long.length, longestTaskMs: longest, longTasksOver200ms: net.long.filter( l => l[ 1 ] > 200 ).length,
		jsBuildLongTasks: buildLong.map( l => [ l[ 1 ], 'after ' + Math.round( at( l[ 0 ] ) * 100 ) + '%' ] ),
		scrollResponseMs: probes, errors: logs
	}, null, 1 ) );
	await browser.close();

} )();
