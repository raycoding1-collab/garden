// Device-profile test of the website: phone, tablet, desktop and low-end
// profiles (Playwright device descriptors + spoofed GPU limits), plus the
// no-float-target and no-WebGL-2 fallbacks. For each: load, quality chosen,
// GPU memory against the budget, every kind of section on screen, explore mode,
// orientation change, shader compiles while switching, errors.
//   npx vite build && npx vite preview --port 4173 &
//   NODE_PATH=$(npm root -g) node scripts/site/devices.cjs --out shots [--only iphone,desktop]
const fs = require( 'fs' );
const path = require( 'path' );
const L = require( './lib.cjs' );

const args = process.argv.slice( 2 );
const arg = ( k, d ) => {

	const i = args.indexOf( '--' + k );
	return i >= 0 ? args[ i + 1 ] : d;

};

const OUT = arg( 'out', 'shots' );
const ONLY = arg( 'only', '' ).split( ',' ).filter( Boolean );

// GPU limits are spoofed through the WebGL getters the engine reads, before the
// page's own scripts run. Values never exceed what SwiftShader really supports.
function gpuInit( g ) {

	const P = WebGL2RenderingContext.prototype;
	const gp = P.getParameter, ge = P.getExtension, gse = P.getSupportedExtensions;
	const removed = new Set( g.removeExt || [] );
	P.getParameter = function ( p ) {

		if ( p === 0x9246 && g.renderer ) return g.renderer;        // UNMASKED_RENDERER_WEBGL
		if ( p === 0x9245 && g.vendor ) return g.vendor;            // UNMASKED_VENDOR_WEBGL
		if ( p === this.MAX_SAMPLES && g.maxSamples !== undefined ) return Math.min( g.maxSamples, gp.call( this, p ) );
		if ( p === this.MAX_TEXTURE_SIZE && g.maxTex ) return Math.min( g.maxTex, gp.call( this, p ) );
		if ( p === this.MAX_RENDERBUFFER_SIZE && g.maxTex ) return Math.min( g.maxTex, gp.call( this, p ) );
		return gp.call( this, p );

	};
	P.getExtension = function ( n ) {

		return removed.has( n ) ? null : ge.call( this, n );

	};
	P.getSupportedExtensions = function () {

		return gse.call( this ).filter( n => ! removed.has( n ) );

	};
	// null = the browser does not expose it (Safari, Firefox)
	if ( 'deviceMemory' in g ) Object.defineProperty( Navigator.prototype, 'deviceMemory', { get: () => g.deviceMemory === null ? undefined : g.deviceMemory, configurable: true } );
	if ( g.cores ) Object.defineProperty( Navigator.prototype, 'hardwareConcurrency', { get: () => g.cores, configurable: true } );
	if ( g.noWebGL2 ) {

		const gc = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = function ( type, o ) {

			return type === 'webgl2' ? null : gc.call( this, type, o );

		};

	}

}

const PROFILES = {
	iphone: { device: 'iPhone 14 Pro', gpu: { renderer: 'Apple GPU', vendor: 'Apple Inc.', maxSamples: 4, deviceMemory: null, cores: 6 } },
	'android-mid': { device: 'Pixel 7', gpu: { renderer: 'Mali-G710 MC10', vendor: 'ARM', maxSamples: 4, deviceMemory: 8, cores: 8 } },
	'android-low': { device: 'Galaxy S8', gpu: { renderer: 'Adreno (TM) 540', vendor: 'Qualcomm', maxSamples: 2, maxTex: 4096, deviceMemory: 2, cores: 8, removeExt: [ 'EXT_float_blend' ] } },
	ipad: { device: 'iPad Pro 11', gpu: { renderer: 'Apple GPU', vendor: 'Apple Inc.', maxSamples: 4, deviceMemory: null, cores: 8 } },
	desktop: { viewport: { width: 1920, height: 1080 }, gpu: { renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', vendor: 'Google Inc. (NVIDIA)', deviceMemory: 8, cores: 12 } },
	'laptop-low': { viewport: { width: 1366, height: 768 }, gpu: { renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', vendor: 'Google Inc. (Intel)', maxSamples: 4, deviceMemory: 4, cores: 4 } },
	'no-float': { viewport: { width: 1280, height: 720 }, gpu: { renderer: 'Mali-G52', vendor: 'ARM', maxSamples: 4, deviceMemory: 3, removeExt: [ 'EXT_color_buffer_float', 'EXT_color_buffer_half_float', 'EXT_float_blend' ] } },
	'no-webgl2': { viewport: { width: 1280, height: 720 }, gpu: { noWebGL2: true } }
};

async function waitFrames( page, n = 2 ) {

	const f0 = await page.evaluate( () => window.__app ? window.__app.state.frame : 0 );
	await page.waitForFunction( ( f ) => window.__app && window.__app.state.frame >= f, f0 + n, { polling: 200, timeout: 600000 } );

}

async function settle( page ) {

	// let the camera reach the scroll position and finish the dissolve
	await waitFrames( page, 1 );
	await page.evaluate( () => {

		const a = window.__app; a.endDissolve();
		const s = window.__site.S; s.ps = s.p;

	} );
	await waitFrames( page, 1 );

}

async function run( name ) {

	const prof = PROFILES[ name ];
	const dir = path.join( OUT, name );
	fs.mkdirSync( dir, { recursive: true } );
	const browser = await L.launch();
	const logs = [];
	const report = { profile: name, device: prof.device || prof.viewport };
	const t0 = Date.now();
	try {

		const { page } = await L.open( browser, { device: prof.device, viewport: prof.viewport, logs, init: [ gpuInit, prof.gpu ] } );
		// first paint: text and the first still, before the 3D is ready
		await page.waitForSelector( '#posters img.on', { timeout: 60000 } ).catch( () => {} );
		report.firstStillMs = Date.now() - t0;
		await L.snap( page, path.join( dir, '00-loading.png' ) );

		if ( name === 'no-webgl2' ) {

			await page.waitForFunction( () => document.querySelector( '#notice.show' ), null, { timeout: 60000 } );
			report.notice = await page.textContent( '#notice' );
			await page.evaluate( () => window.__site.jump( 2 ) );
			await L.sleep( 1500 );
			await L.snap( page, path.join( dir, '01-still-lagoon.png' ) );
			report.fallbackPoster = await page.evaluate( () => !! document.querySelector( '#posters img.on' ) );
			return report;

		}

		await L.ready( page );
		report.readyMs = Date.now() - t0;
		const info = await page.evaluate( () => {

			const a = window.__app;
			return { q: a.describeQuality(), bench: a.bench.result, caps: { gpu: a.caps.gpu, shadow: a.caps.shadowSize, msaa: a.caps.msaa, half: a.caps.halfFloatRT, budgetMB: a.caps.gpuBudget / 1048576, memGB: a.caps.memoryGB, dpr: a.caps.dpr }, view: a.view, loadMs: a.state.loadMs, programs: a.renderer.info.programs.length };

		} );
		Object.assign( report, info );
		report.memoryMB = await page.evaluate( () => {

			const m = window.__app.memory();
			const o = {};
			for ( const k in m ) o[ k ] = + ( m[ k ] / 1048576 ).toFixed( 1 );
			return o;

		} );
		await settle( page );
		await L.snap( page, path.join( dir, '01-hero.png' ) );

		const visits = [ [ 'lagoon', 0.3 ], [ 'beneath', 0.5 ], [ 'dusk', 0.55 ], [ 'isle', 0.4 ], [ 'farewell', 0.97 ] ];
		let k = 2;
		for ( const [ id, at ] of visits ) {

			await page.evaluate( ( [ id, at ] ) => {

				const s = window.__site;
				s.jump( s.chapters.findIndex( c => c.id === id ), at );

			}, [ id, at ] );
			await settle( page );
			await L.snap( page, path.join( dir, String( k ++ ).padStart( 2, '0' ) + '-' + id + '.png' ) );

		}

		// explore mode, a drag, a viewpoint and a time change
		await page.evaluate( () => window.__site.jump( window.__site.chapters.length - 1, 0.3 ) );
		await settle( page );
		await page.evaluate( () => window.__site.enterExplore() );
		const cam0 = await page.evaluate( () => window.__app.camera.position.toArray() );
		const vp = page.viewportSize();
		if ( prof.device && L.devices[ prof.device ].hasTouch ) {

			const cdp = await page.context().newCDPSession( page );
			const x = vp.width * 0.5, y = vp.height * 0.5;
			await cdp.send( 'Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [ { x, y } ] } );
			for ( let i = 1; i <= 6; i ++ ) await cdp.send( 'Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [ { x: x + i * 20, y } ] } );
			await cdp.send( 'Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] } );

		} else {

			await page.mouse.move( vp.width * 0.5, vp.height * 0.5 );
			await page.mouse.down();
			for ( let i = 1; i <= 6; i ++ ) await page.mouse.move( vp.width * 0.5 + i * 25, vp.height * 0.5 );
			await page.mouse.up();

		}

		await waitFrames( page, 2 );
		const cam1 = await page.evaluate( () => window.__app.camera.position.toArray() );
		report.exploreDragMoved = Math.hypot( cam1[ 0 ] - cam0[ 0 ], cam1[ 1 ] - cam0[ 1 ], cam1[ 2 ] - cam0[ 2 ] ) > 0.05;
		await page.evaluate( () => {

			window.__app.flyTo( 'lagoon' ); window.__app.setTime( 'night' );

		} );
		await waitFrames( page, 2 );
		await page.evaluate( () => {

			const a = window.__app; a.endDissolve(); a.state.elapsed += 3; // finish the settle and the time change
			a.setTime( 'night', { instant: true } );

		} );
		await waitFrames( page, 2 );
		await L.snap( page, path.join( dir, String( k ++ ).padStart( 2, '0' ) + '-explore.png' ) );
		await page.evaluate( () => window.__site.exitExplore() );

		// the film section
		await page.evaluate( () => document.getElementById( 'film' ).scrollIntoView() );
		// (under SwiftShader a frame takes seconds, so wait for the observer rather than sleep)
		report.pausedUnderFilm = await page.waitForFunction( () => window.__app.state.paused, null, { polling: 200, timeout: 60000 } ).then( () => true, () => false );
		await L.snap( page, path.join( dir, String( k ++ ).padStart( 2, '0' ) + '-film.png' ) );
		report.filmSources = await page.evaluate( () => [ ...document.querySelectorAll( '#film-video source' ) ].map( s => s.src.split( '/' ).pop() ) );

		// orientation change / resize
		if ( prof.device ) {

			await page.evaluate( () => window.__site.jump( 3, 0.4 ) );
			await page.setViewportSize( { width: vp.height, height: vp.width } );
			await L.sleep( 800 );
			await settle( page );
			const v = await page.evaluate( () => ( { ow: window.__app.view.ow, oh: window.__app.view.oh, aspect: window.__app.camera.aspect, w: window.__app.view.w, h: window.__app.view.h } ) );
			report.rotated = v;
			await L.snap( page, path.join( dir, String( k ++ ).padStart( 2, '0' ) + '-rotated.png' ) );

		}

		report.programsAfter = await page.evaluate( () => window.__app.renderer.info.programs.length );
		report.newShaderCompiles = report.programsAfter - report.programs;
		return report;

	} catch ( e ) {

		report.error = String( e && e.stack || e );
		return report;

	} finally {

		report.totalMs = Date.now() - t0;
		report.errors = logs.filter( l => /\[(error|pageerror)\]/.test( l ) );
		report.log = logs.filter( l => /page closed|crash/.test( l ) );
		report.warnings = logs.filter( l => /\[warning\]/.test( l ) ).slice( 0, 10 );
		fs.writeFileSync( path.join( dir, 'report.json' ), JSON.stringify( report, null, 1 ) );
		await browser.close();

	}

}

( async () => {

	const names = ONLY.length ? ONLY : Object.keys( PROFILES );
	for ( const n of names ) {

		const r = await run( n );
		console.log( JSON.stringify( r ) );

	}

} )();
