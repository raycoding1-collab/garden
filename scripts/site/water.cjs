// Waterfall smoothness: renders consecutive 60 fps frames of a close view of the
// widest fall with the old instantaneous shading and with the live shutter
// integration, and compares their temporal roughness (frame-to-frame jitter
// that is not explained by smooth motion) against a 32-sample reference.
//   NODE_PATH=$(npm root -g) node scripts/site/water.cjs --out water
const fs = require( 'fs' );
const path = require( 'path' );
const L = require( './lib.cjs' );

const args = process.argv.slice( 2 );
const OUT = args.includes( '--out' ) ? args[ args.indexOf( '--out' ) + 1 ] : 'water';
const W = 640, H = 360, N = 8;

( async () => {

	fs.mkdirSync( OUT, { recursive: true } );
	const browser = await L.launch();
	const logs = [];
	const { page } = await L.open( browser, { url: L.BASE + '?q=max', viewport: { width: W, height: H }, logs } );
	await L.ready( page );
	const res = await page.evaluate( async ( N ) => {

		const a = window.__app, U = a.U, gl = a.renderer.getContext();
		a.setPaused( true );
		await new Promise( r => setTimeout( r, 300 ) );
		a.endDissolve();
		a.pipeline.finalMat.uniforms.uGrain.value = 0;
		// beside the widest fall (the film's "ascent" move, a third of the way up)
		const c = window.__site.chapters.find( c => c.id === 'falls' );
		const pz = {};
		c.shot.pose( c.shot.dur * 0.3, pz );
		a.setPose( pz.p, pz.t, pz.fov, 0 );
		a.setTod( 'golden' );
		a.updateTod();
		// screen box of the widest fall
		const d = a.world.water.defs[ 2 ];
		const THREE = { V: a.camera.position.constructor };
		const pts = [];
		for ( let k = 0; k <= 10; k ++ ) {

			const t = d.T * k / 10;
			pts.push( new THREE.V( d.sx + Math.cos( d.th ) * d.v0 * t, d.sy - 4.905 * t * t, d.sz + Math.sin( d.th ) * d.v0 * t ) );

		}

		a.camera.updateMatrixWorld();
		const w = a.renderer.domElement.width, h = a.renderer.domElement.height;
		let x0 = w, x1 = 0, y0 = h, y1 = 0;
		for ( const p of pts ) {

			const s = p.clone().project( a.camera );
			if ( s.z > 1 ) continue;
			const x = ( s.x * 0.5 + 0.5 ) * w, y = ( s.y * 0.5 + 0.5 ) * h;
			x0 = Math.min( x0, x ); x1 = Math.max( x1, x ); y0 = Math.min( y0, y ); y1 = Math.max( y1, y );

		}

		const pad = 0.04 * w;
		x0 = Math.max( 0, Math.floor( x0 - pad ) ); x1 = Math.min( w, Math.ceil( x1 + pad ) );
		y0 = Math.max( 0, Math.floor( y0 ) ); y1 = Math.min( h, Math.ceil( y1 ) );
		const cw = x1 - x0, ch = y1 - y0;
		const configs = { instant: [ 0, 1 ], live4: [ 1 / 60, 4 ], live2: [ 1 / 60, 2 ], reference: [ 1 / 60, 32 ] };
		const frames = {};
		const t0 = 42.0;
		for ( const [ name, [ sh, mb ] ] of Object.entries( configs ) ) {

			frames[ name ] = [];
			for ( let k = 0; k < N; k ++ ) {

				const t = t0 + k / 60;
				U.uTime.value = t; U.uShutter.value = sh; U.uMB.value = mb; U.uWaterOfs.value = 0;
				a.sky.update( t );
				a.pipeline.render( t );
				const px = new Uint8Array( cw * ch * 4 );
				gl.readPixels( x0, y0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, px );
				frames[ name ].push( Array.from( px ) );

			}

		}

		return { box: [ x0, y0, cw, ch ], frames };

	}, N );

	const [ , , cw, ch ] = res.box;
	const lum = ( f ) => {

		const out = new Float32Array( cw * ch );
		for ( let i = 0; i < out.length; i ++ ) out[ i ] = ( 0.2126 * f[ i * 4 ] + 0.7152 * f[ i * 4 + 1 ] + 0.0722 * f[ i * 4 + 2 ] ) / 255;
		return out;

	};

	const L2 = {};
	for ( const k in res.frames ) L2[ k ] = res.frames[ k ].map( lum );
	const rough = ( seq ) => {

		let s = 0, n = 0;
		for ( let k = 1; k < seq.length - 1; k ++ ) for ( let i = 0; i < seq[ k ].length; i ++ ) {

			s += Math.abs( seq[ k ][ i ] - 0.5 * ( seq[ k - 1 ][ i ] + seq[ k + 1 ][ i ] ) ); n ++;

		}

		return s / n;

	};

	const err = ( seq, ref ) => {

		let s = 0, n = 0;
		for ( let k = 0; k < seq.length; k ++ ) for ( let i = 0; i < seq[ k ].length; i ++ ) {

			s += Math.abs( seq[ k ][ i ] - ref[ k ][ i ] ); n ++;

		}

		return s / n;

	};

	const report = { box: res.box, frames: N, fps: 60 };
	for ( const k in L2 ) report[ k ] = { roughness: + rough( L2[ k ] ).toFixed( 5 ), errorVsReference: + err( L2[ k ], L2.reference ).toFixed( 5 ) };
	// roughness the reference also has is real motion; the rest is strobing
	const excess = ( k ) => Math.max( 0, report[ k ].roughness - report.reference.roughness );
	report.strobingRemoved = {
		live4: + ( 1 - excess( 'live4' ) / excess( 'instant' ) ).toFixed( 3 ),
		live2: + ( 1 - excess( 'live2' ) / excess( 'instant' ) ).toFixed( 3 )
	};
	report.closerToReference = + ( report.instant.errorVsReference / report.live4.errorVsReference ).toFixed( 1 );
	fs.writeFileSync( path.join( OUT, 'water.json' ), JSON.stringify( report, null, 1 ) );

	// a strip for the eye: rows = configs, columns = 4 consecutive frames
	const rows = Object.keys( res.frames );
	const cols = 4;
	const img = Buffer.alloc( cw * cols * ch * rows.length * 3 );
	rows.forEach( ( r, ri ) => {

		for ( let c = 0; c < cols; c ++ ) {

			const f = res.frames[ r ][ c ];
			for ( let y = 0; y < ch; y ++ ) for ( let x = 0; x < cw; x ++ ) {

				const si = ( ( ch - 1 - y ) * cw + x ) * 4;
				const di = ( ( ri * ch + y ) * cw * cols + c * cw + x ) * 3;
				img[ di ] = f[ si ]; img[ di + 1 ] = f[ si + 1 ]; img[ di + 2 ] = f[ si + 2 ];

			}

		}

	} );
	fs.writeFileSync( path.join( OUT, 'strip.ppm' ), Buffer.concat( [ Buffer.from( `P6 ${cw * cols} ${ch * rows.length} 255\n` ), img ] ) );
	console.log( JSON.stringify( report ) );
	if ( logs.some( l => /pageerror|\[error\]/.test( l ) ) ) console.log( logs.join( '\n' ) );
	await browser.close();

} )();
