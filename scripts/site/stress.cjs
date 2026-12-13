// Stress test of the live site: rapid perspective switching (with dissolves
// interrupted mid-way), explore mode in and out, interrupted time-of-day
// transitions, WebGL context loss and restore (also mid-dissolve), a long
// session for leaks, per-frame allocations and main-thread frame cost.
//   NODE_PATH=$(npm root -g) node scripts/site/stress.cjs --out stress
const fs = require( 'fs' );
const path = require( 'path' );
const L = require( './lib.cjs' );

const args = process.argv.slice( 2 );
const OUT = args.includes( '--out' ) ? args[ args.indexOf( '--out' ) + 1 ] : 'stress';
const LONG = args.includes( '--long' ) ? + args[ args.indexOf( '--long' ) + 1 ] : 300;

const snapshot = ( page ) => page.evaluate( () => {

	if ( window.gc ) window.gc();
	const a = window.__app, r = a.renderer.info;
	return {
		heapMB: + ( performance.memory.usedJSHeapSize / 1048576 ).toFixed( 2 ),
		programs: r.programs.length, geometries: r.memory.geometries, textures: r.memory.textures,
		frame: a.state.frame, ready: a.state.ready, lost: a.state.lost, freeze: a.pipeline.finalMat.uniforms.uFreeze.value,
		cam: a.camera.position.toArray().map( v => + v.toFixed( 3 ) ), finite: a.camera.position.toArray().every( Number.isFinite ),
		time: a.state.time, envMaps: a.env.maps.size
	};

} );

async function frames( page, n ) {

	const f0 = await page.evaluate( () => window.__app.state.frame );
	await page.waitForFunction( ( f ) => window.__app.state.frame >= f, f0 + n, { polling: 100, timeout: 600000 } );

}

( async () => {

	fs.mkdirSync( OUT, { recursive: true } );
	const browser = await L.launch();
	const logs = [];
	const rep = {};
	const { page } = await L.open( browser, { viewport: { width: 640, height: 360 }, logs } );
	try {

		await L.ready( page );
		await frames( page, 2 );
		rep.base = await snapshot( page );

		// ---- 1. rapid switching: 80 jumps at 20-250 ms, interrupting dissolves
		const t1 = Date.now();
		await page.evaluate( async () => {

			const s = window.__site;
			let seed = 7;
			const rnd = () => ( seed = ( seed * 16807 ) % 2147483647 ) / 2147483647;
			for ( let i = 0; i < 80; i ++ ) {

				s.jump( Math.floor( rnd() * s.chapters.length ), rnd() );
				await new Promise( r => setTimeout( r, 20 + rnd() * 230 ) );

			}

		} );
		await frames( page, 2 );
		rep.rapid = { ms: Date.now() - t1, after: await snapshot( page ) };

		// ---- 2. explore in/out, viewpoints and interrupted time transitions
		await page.evaluate( async () => {

			const a = window.__app, s = window.__site;
			const times = [ 'dawn', 'day', 'golden', 'night' ];
			const views = Object.keys( a.VIEWS );
			for ( let i = 0; i < 12; i ++ ) {

				s.enterExplore();
				for ( let j = 0; j < 4; j ++ ) {

					a.flyTo( views[ ( i + j ) % views.length ] );
					a.setTime( times[ ( i + j ) % 4 ] );
					a.state.elapsed += 0.7; // part-way through the 2.6 s transition
					await new Promise( r => setTimeout( r, 60 ) );

				}

				s.exitExplore();
				s.jump( i % s.chapters.length, 0.5 );
				await new Promise( r => setTimeout( r, 80 ) );

			}

		} );
		await frames( page, 2 );
		rep.explore = await snapshot( page );

		// ---- 3. context loss and restore, the second time in the middle of a dissolve
		rep.contextLoss = [];
		for ( let round = 0; round < 2; round ++ ) {

			const before = await page.evaluate( ( round ) => {

				const a = window.__app, s = window.__site;
				s.jump( 2 + round * 5, 0.4 );
				if ( round === 1 ) a.dissolve( 0.8 );
				const ext = a.renderer.getContext().getExtension( 'WEBGL_lose_context' );
				window.__lose = ext;
				const st = { chapter: s.S.active, time: a.state.time, elapsed: a.state.elapsed };
				ext.loseContext();
				return st;

			}, round );
			await L.sleep( 1500 );
			const during = await page.evaluate( () => ( { lost: window.__app.state.lost, live: document.body.classList.contains( 'live' ), poster: !! document.querySelector( '#posters img.on' ), notice: document.getElementById( 'notice' ).textContent } ) );
			const tR = Date.now();
			await page.evaluate( () => window.__lose.restoreContext() );
			await page.waitForFunction( () => window.__app.state.ready && ! window.__app.state.lost && ! window.__app.state.restoring, null, { polling: 250, timeout: 900000 } );
			const restoreMs = Date.now() - tR;
			await frames( page, 2 );
			// a frame renders again, with real content
			const px = await page.evaluate( () => {

				const a = window.__app, gl = a.renderer.getContext();
				a.endDissolve();
				a.pipeline.render( a.state.elapsed );
				const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
				const buf = new Uint8Array( w * h * 4 );
				gl.readPixels( 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf );
				let sum = 0, nz = 0;
				for ( let i = 0; i < buf.length; i += 4 ) {

					const l = buf[ i ] + buf[ i + 1 ] + buf[ i + 2 ];
					sum += l; if ( l > 30 ) nz ++;

				}

				return { mean: + ( sum / ( w * h * 3 ) ).toFixed( 1 ), litFraction: + ( nz / ( w * h ) ).toFixed( 3 ) };

			} );
			const after = await page.evaluate( () => ( { chapter: window.__site.S.active, time: window.__app.state.time, live: document.body.classList.contains( 'live' ), envMaps: window.__app.env.maps.size, lostCount: window.__app.state.lostCount } ) );
			rep.contextLoss.push( { round, before, during, restoreMs, after, pixels: px } );

		}

		rep.afterContext = await snapshot( page );

		// ---- 4. per-frame allocations while scrolling the camera (director) and blending the time of day
		const cdp = await page.context().newCDPSession( page );
		await cdp.send( 'HeapProfiler.enable' );
		await page.evaluate( () => {

			window.__site.jump( 7, 0.2 ); // dusk: the time of day follows the scroll
			window.__app.endDissolve();

		} );
		await frames( page, 2 );
		await page.evaluate( () => {

			// glide through the chapter while frames render
			const s = window.__site;
			const c = s.chapters[ 7 ];
			let p = 0.2;
			window.__glide = setInterval( () => {

				p = Math.min( 0.95, p + 0.01 );
				window.scrollTo( 0, Math.round( c.top + c.height * p - s.S.vh * 0.5 ) );

			}, 50 );

		} );
		await cdp.send( 'HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true } );
		const fA = await page.evaluate( () => window.__app.state.frame );
		await frames( page, 12 );
		const prof = await cdp.send( 'HeapProfiler.stopSampling' );
		const fB = await page.evaluate( () => window.__app.state.frame );
		await page.evaluate( () => clearInterval( window.__glide ) );
		const byFn = {};
		const walk = ( n, stack ) => {

			const name = ( n.callFrame.functionName || '(anon)' ) + ' ' + ( n.callFrame.url || '' ).split( '/' ).pop() + ':' + n.callFrame.lineNumber;
			const st = stack.concat( name );
			if ( n.selfSize ) {

				const key = st.slice( - 3 ).join( ' < ' );
				byFn[ key ] = ( byFn[ key ] || 0 ) + n.selfSize;

			}

			for ( const c of n.children ) walk( c, st );

		};

		walk( prof.profile.head, [] );
		const total = Object.values( byFn ).reduce( ( a, b ) => a + b, 0 );
		rep.allocations = {
			frames: fB - fA,
			bytesPerFrame: Math.round( total / Math.max( 1, fB - fA ) ),
			top: Object.entries( byFn ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 12 ).map( ( [ k, v ] ) => [ k, Math.round( v / Math.max( 1, fB - fA ) ) ] )
		};

		// ---- 5. main-thread cost per frame (JS + command submission)
		rep.cpu = await page.evaluate( () => {

			const r = Array.from( window.__app.cpuRing ).filter( v => v > 0 ).sort( ( a, b ) => a - b );
			return { frames: r.length, median: + r[ Math.floor( r.length / 2 ) ].toFixed( 2 ), p95: + r[ Math.floor( r.length * 0.95 ) ].toFixed( 2 ), max: + r[ r.length - 1 ].toFixed( 2 ) };

		} );

		// ---- 6. long session: many switches and time changes, heap trend
		rep.long = [];
		for ( let block = 0; block < 6; block ++ ) {

			await page.evaluate( async ( n ) => {

				const a = window.__app, s = window.__site;
				const times = [ 'dawn', 'day', 'golden', 'night' ];
				for ( let i = 0; i < n; i ++ ) {

					if ( i % 10 === 9 ) {

						s.enterExplore();
						a.setTime( times[ i % 4 ] );
						a.flyTo( Object.keys( a.VIEWS )[ i % 7 ] );
						s.exitExplore();

					} else s.jump( ( i * 7 ) % s.chapters.length, ( i % 5 ) / 5 );
					if ( i % 25 === 0 ) await new Promise( r => setTimeout( r, 30 ) );

				}

			}, Math.round( LONG / 6 ) );
			await frames( page, 1 );
			rep.long.push( await snapshot( page ) );

		}

		rep.leak = {
			heapGrowthMB: + ( rep.long[ rep.long.length - 1 ].heapMB - rep.long[ 0 ].heapMB ).toFixed( 2 ),
			programsGrowth: rep.long[ rep.long.length - 1 ].programs - rep.base.programs,
			geometriesGrowth: rep.long[ rep.long.length - 1 ].geometries - rep.base.geometries,
			texturesGrowth: rep.long[ rep.long.length - 1 ].textures - rep.base.textures
		};

	} catch ( e ) {

		rep.error = String( e && e.stack || e );

	}

	rep.errors = logs.filter( l => /\[(error|pageerror)\]/.test( l ) );
	fs.writeFileSync( path.join( OUT, 'stress.json' ), JSON.stringify( rep, null, 1 ) );
	console.log( JSON.stringify( rep, null, 1 ) );
	await browser.close();

} )();
