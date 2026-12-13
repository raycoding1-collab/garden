// Layout screenshots at many sizes (text, cards, header, menu, film, footer),
// with the chapter stills behind them; the 3D scene is not needed for this.
//   NODE_PATH=$(npm root -g) node scripts/site/layout.cjs --out layout
const fs = require( 'fs' );
const path = require( 'path' );
const L = require( './lib.cjs' );

const OUT = process.argv.includes( '--out' ) ? process.argv[ process.argv.indexOf( '--out' ) + 1 ] : 'layout';
const SIZES = [
	[ 'phone-se', 320, 568, 2, true ], [ 'phone', 390, 844, 3, true ], [ 'phone-land', 844, 390, 3, true ],
	[ 'tablet', 768, 1024, 2, true ], [ 'tablet-land', 1024, 768, 2, true ], [ 'laptop', 1366, 768, 1, false ],
	[ 'desktop', 1920, 1080, 1, false ], [ 'qhd', 2560, 1440, 1, false ]
];

( async () => {

	fs.mkdirSync( OUT, { recursive: true } );
	const browser = await L.launch();
	const issues = [];
	for ( const [ name, w, h, dpr, touch ] of SIZES ) {

		const ctx = await browser.newContext( { viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch } );
		const page = await ctx.newPage();
		// keep the engine out of the way: these shots are about the page itself
		await page.addInitScript( () => {

			HTMLCanvasElement.prototype.getContext = ( ( gc ) => function ( t, o ) {

				return t === 'webgl2' ? null : gc.call( this, t, o );

			} )( HTMLCanvasElement.prototype.getContext );

		} );
		await L.routeMedia( page );
		await page.goto( L.BASE );
		await page.waitForSelector( '#posters img.on', { timeout: 30000 } ).catch( () => {} );
		await page.evaluate( () => document.getElementById( 'notice' ).classList.remove( 'show' ) );
		const shot = async ( n ) => page.screenshot( { path: path.join( OUT, `${name}-${n}.png` ) } );
		await shot( '1-hero' );
		// horizontal overflow and header fit
		const fit = await page.evaluate( () => {

			const top = document.getElementById( 'top' ).getBoundingClientRect();
			const items = [ ...document.querySelectorAll( '#top .pill, #top .brand' ) ].filter( e => e.offsetParent ).map( e => e.getBoundingClientRect() );
			return { scrollW: document.documentElement.scrollWidth, w: innerWidth, headerOverflow: items.some( r => r.right > innerWidth + 0.5 || r.left < -0.5 ), headerH: top.height };

		} );
		if ( fit.scrollW > fit.w || fit.headerOverflow ) issues.push( { name, ...fit } );
		await page.evaluate( () => window.__site.jump( 2, 0.3 ) );
		await L.sleep( 900 );
		await shot( '2-chapter' );
		await page.evaluate( () => document.getElementById( 'btn-menu' ).click() );
		await L.sleep( 500 );
		await shot( '3-menu' );
		await page.keyboard.press( 'Escape' );
		await page.evaluate( () => document.getElementById( 'film' ).scrollIntoView() );
		await L.sleep( 900 );
		await shot( '4-film' );
		await page.evaluate( () => document.querySelector( 'footer' ).scrollIntoView() );
		await L.sleep( 500 );
		await shot( '5-footer' );
		await ctx.close();

	}

	console.log( JSON.stringify( { sizes: SIZES.length, issues } ) );
	await browser.close();

} )();
