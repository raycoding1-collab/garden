// Lumen Grove website: a scroll-driven journey through the live scene.
//
// The page paints at once (text, the first still), then loads the 3D engine
// (src/main.js) in the background with real progress. Each chapter plays one of
// the film's camera moves as you scroll through it; moving between chapters
// dissolves from the last frame (no camera ever flies through the scenery). The
// stills stand in while the scene loads, if the GPU is lost, or if WebGL is not
// available at all. A free "explore" mode hands the camera to the visitor.
import { makeChapter } from './chapters.js';
import { posterSet, filmSources, MEDIA_SHA, REPO } from './media.js';

const $ = ( id ) => document.getElementById( id );
const body = document.body;
const app = () => window.__app;
const params = new URLSearchParams( location.search );
const reducedMQ = window.matchMedia( '(prefers-reduced-motion: reduce)' );
const finePointer = window.matchMedia( '(pointer: fine)' );
let reduced = reducedMQ.matches;
reducedMQ.addEventListener && reducedMQ.addEventListener( 'change', e => {

	reduced = e.matches;

} );

const smooth = ( a, b, x ) => {

	const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) );
	return t * t * ( 3 - 2 * t );

};
const clamp01 = ( x ) => Math.min( 1, Math.max( 0, x ) );

// ---------------------------------------------------------------------------
// Chapters
// ---------------------------------------------------------------------------
const sections = [ ...document.querySelectorAll( '#story .chapter' ) ];
const chapters = sections.map( ( el, i ) => {

	const c = makeChapter( el.dataset.chapter );
	c.el = el;
	c.index = i;
	c.label = el.dataset.label;
	c.card = el.querySelector( '.card' );
	c.vis = - 1;
	c.top = 0; c.height = 1;
	return c;

} );

const S = {
	scrollY: window.scrollY,
	vh: window.innerHeight,
	active: 0,
	p: 0,            // progress through the active chapter (target)
	ps: 0,           // smoothed progress the camera uses
	shown: - 1,      // chapter the camera last showed
	live: false,
	failed: false,
	lost: false,
	exploring: false,
	filmCover: false,
	mx: 0, my: 0, pmx: 0, pmy: 0,
	loadP: 0
};

function layout() {

	S.vh = window.innerHeight;
	for ( const c of chapters ) {

		const r = c.el.getBoundingClientRect();
		c.top = r.top + window.scrollY;
		c.height = Math.max( 1, r.height );

	}

	S.storyEnd = chapters[ chapters.length - 1 ].top + chapters[ chapters.length - 1 ].height;

}

// the chapter whose section holds the middle of the screen, and how far through it
function locate() {

	const mid = S.scrollY + S.vh * 0.5;
	let i = 0;
	while ( i < chapters.length - 1 && mid >= chapters[ i + 1 ].top ) i ++;
	const c = chapters[ i ];
	let p;
	if ( i === 0 ) p = S.scrollY / Math.max( 1, c.height - S.vh * 0.5 );
	else p = ( mid - c.top ) / c.height;
	S.active = i;
	S.p = clamp01( p );

}

// ---------------------------------------------------------------------------
// Rail, menu, jumps
// ---------------------------------------------------------------------------
const rail = $( 'rail' );
const menuList = $( 'menu-list' );
chapters.forEach( ( c, i ) => {

	const b = document.createElement( 'button' );
	b.type = 'button';
	b.innerHTML = '<span></span><i></i>';
	b.querySelector( 'span' ).textContent = c.label;
	b.setAttribute( 'aria-label', c.label );
	b.addEventListener( 'click', () => jump( i ) );
	rail.appendChild( b );
	c.railBtn = b;
	const li = document.createElement( 'li' );
	const m = document.createElement( 'button' );
	m.type = 'button';
	m.innerHTML = '<small></small><span></span>';
	m.querySelector( 'small' ).textContent = i === 0 ? '' : String( i ).padStart( 2, '0' );
	m.querySelector( 'span' ).textContent = c.label;
	m.addEventListener( 'click', () => {

		closeSheets(); jump( i );

	} );
	li.appendChild( m );
	menuList.appendChild( li );
	c.menuBtn = m;

} );
{

	const li = document.createElement( 'li' );
	const m = document.createElement( 'button' );
	m.type = 'button';
	m.innerHTML = '<small></small><span>The film</span>';
	m.addEventListener( 'click', () => {

		closeSheets(); jumpFilm();

	} );
	li.appendChild( m );
	menuList.appendChild( li );

}

// Jump straight to a chapter: an instant scroll, covered by the dissolve the
// camera makes on any change of chapter.
function jump( i, at = 0.04 ) {

	if ( S.exploring ) exitExplore( false );
	layout();
	const c = chapters[ Math.max( 0, Math.min( chapters.length - 1, i ) ) ];
	const y = c.index === 0 ? 0 : c.top + c.height * at - S.vh * 0.5;
	window.scrollTo( { top: Math.max( 0, Math.round( y ) ), behavior: 'instant' } );
	S.scrollY = window.scrollY;
	locate();
	updatePage();

}

function jumpFilm() {

	if ( S.exploring ) exitExplore( false );
	$( 'film' ).scrollIntoView( { behavior: reduced ? 'instant' : 'smooth', block: 'start' } );

}

document.querySelectorAll( '[data-jump]' ).forEach( el => el.addEventListener( 'click', ( e ) => {

	e.preventDefault();
	jump( + el.dataset.jump );

} ) );
document.querySelectorAll( '[data-jump-film]' ).forEach( el => el.addEventListener( 'click', ( e ) => {

	e.preventDefault();
	jumpFilm();

} ) );
document.querySelectorAll( '[data-explore]' ).forEach( el => el.addEventListener( 'click', ( e ) => {

	e.preventDefault();
	enterExplore();

} ) );
$( 'btn-explore' ).addEventListener( 'click', () => enterExplore() );
$( 'btn-menu' ).addEventListener( 'click', () => {

	$( 'menu' ).classList.add( 'open' );
	const on = menuList.querySelector( 'button.on' );
	( on || menuList.querySelector( 'button' ) ).focus( { preventScroll: true } );

} );

function closeSheets() {

	document.querySelectorAll( '.sheet.open' ).forEach( s => s.classList.remove( 'open' ) );

}

document.querySelectorAll( '.sheet' ).forEach( s => s.addEventListener( 'click', ( e ) => {

	if ( e.target === s || e.target.hasAttribute( 'data-close' ) ) s.classList.remove( 'open' );

} ) );

// ---------------------------------------------------------------------------
// Stills: shown while the scene loads, while the GPU recovers, or instead of it
// ---------------------------------------------------------------------------
const posters = $( 'posters' );
const posterImgs = new Map();
let posterOn = null;

function poster( i ) {

	const c = chapters[ i ];
	if ( ! c ) return null;
	let img = posterImgs.get( c.id );
	if ( ! img ) {

		img = new Image();
		img.alt = '';
		img.decoding = 'async';
		img.sizes = '100vw';
		const ps = posterSet( c.id );
		img.srcset = ps.srcset;
		img.src = ps.src;
		img.addEventListener( 'error', () => img.remove() );
		posters.appendChild( img );
		posterImgs.set( c.id, img );

	}

	return img;

}

function showPoster( i ) {

	const img = poster( i );
	if ( img === posterOn ) return;
	if ( posterOn ) posterOn.classList.remove( 'on' );
	posterOn = img;
	if ( img ) {

		if ( img.complete ) img.classList.add( 'on' );
		else img.addEventListener( 'load', () => {

			if ( posterOn === img ) img.classList.add( 'on' );

		}, { once: true } );

	}

	// fetch the neighbours too, so scrolling on finds them ready
	if ( ! S.live ) {

		poster( i + 1 );

	}

}

// ---------------------------------------------------------------------------
// Per-frame page updates (cards, rail, progress): style writes only on change
// ---------------------------------------------------------------------------
let lastActive = - 1, lastProg = - 1, lastCue = - 1;
function updatePage() {

	locate();
	const vh = S.vh;
	for ( const c of chapters ) {

		// card visibility through its own section (the card is pinned while it scrolls)
		const q = ( S.scrollY - c.top ) / Math.max( 1, c.height - vh );
		let v;
		if ( c.index === 0 ) v = 1 - smooth( 0.25, 0.75, q );
		else v = smooth( - 0.32, - 0.05, q ) * ( 1 - smooth( 0.72, 1.0, q ) );
		v = Math.round( v * 200 ) / 200;
		if ( v !== c.vis ) {

			c.vis = v;
			c.card.style.setProperty( '--vis', v );
			c.card.style.visibility = v > 0 ? 'visible' : 'hidden';

		}

	}

	if ( S.active !== lastActive ) {

		for ( const c of chapters ) {

			const on = c.index === S.active;
			c.railBtn.classList.toggle( 'on', on );
			c.menuBtn.classList.toggle( 'on', on );
			if ( on ) c.railBtn.setAttribute( 'aria-current', 'step' ); else c.railBtn.removeAttribute( 'aria-current' );

		}

		lastActive = S.active;
		if ( ! S.live || S.lost ) showPoster( S.active );
		// the address follows the chapter, so any moment can be shared
		if ( ! S.exploring && S.hashReady ) {

			const id = S.active === 0 ? '' : '#' + chapters[ S.active ].id;
			if ( location.hash !== id ) history.replaceState( null, '', location.pathname + location.search + id );

		}

	}

	const total = Math.max( 1, S.storyEnd - vh );
	const prog = Math.round( clamp01( S.scrollY / total ) * 1000 ) / 1000;
	if ( prog !== lastProg ) {

		document.documentElement.style.setProperty( '--prog', prog );
		lastProg = prog;

	}

	const cue = Math.round( ( 1 - smooth( 0, 0.25, S.scrollY / vh ) ) * 100 ) / 100;
	if ( cue !== lastCue ) {

		chapters[ 0 ].el.style.setProperty( '--cue', cue );
		lastCue = cue;

	}

	// past the story (film, footer): the chapter rail steps aside
	const past = S.scrollY > S.storyEnd - vh * 0.6;
	if ( past !== S.past ) {

		S.past = past;
		body.classList.toggle( 'past-story', past );

	}

	// loading chip once the hero (and its progress bar) is out of view
	const chip = $( 'load-chip' );
	const showChip = ! S.live && ! S.failed && S.scrollY > vh * 0.6;
	if ( chip.classList.contains( 'show' ) !== showChip ) chip.classList.toggle( 'show', showChip );

	// the Ken Burns drift of a still (when there is no live scene)
	if ( posterOn && ( ! S.live || S.lost ) && ! reduced ) posterOn.style.setProperty( '--kb', ( 1.02 + 0.05 * S.p ).toFixed( 4 ) );

}

let scrollPending = false;
window.addEventListener( 'scroll', () => {

	S.scrollY = window.scrollY;
	if ( ! scrollPending ) {

		scrollPending = true;
		requestAnimationFrame( () => {

			scrollPending = false;
			updatePage();

		} );

	}

}, { passive: true } );

let layoutTimer = 0;
function onResize() {

	clearTimeout( layoutTimer );
	layoutTimer = setTimeout( () => {

		layout(); updatePage();
		const a = app();
		if ( S.exploring && a ) {

			a.state.exploreFov = fovFor( 52, a.camera.aspect );
			a.setFov( a.state.exploreFov );

		}

	}, 200 );

}

window.addEventListener( 'resize', onResize );
window.addEventListener( 'orientationchange', onResize );
if ( window.ResizeObserver ) new ResizeObserver( onResize ).observe( $( 'story' ) );

// pointer parallax (mouse only): the gaze follows the cursor a little
window.addEventListener( 'pointermove', ( e ) => {

	if ( e.pointerType !== 'mouse' ) return;
	S.mx = ( e.clientX / window.innerWidth ) * 2 - 1;
	S.my = ( e.clientY / window.innerHeight ) * 2 - 1;

}, { passive: true } );

// ---------------------------------------------------------------------------
// Camera director: runs inside the engine's frame loop (before rendering)
// ---------------------------------------------------------------------------
const pz = {};
let P = null, T = null;
let breathe = 0;

function director( dt, t ) {

	const a = app();
	if ( ! P ) {

		P = a.camera.position.clone(); T = P.clone();

	}

	const c = chapters[ S.active ];
	if ( S.active !== S.shown ) {

		// a new perspective: dissolve from the frame on screen, start on the spot
		if ( S.shown >= 0 ) a.dissolve( 0.8 );
		S.shown = S.active;
		S.ps = S.p;

	} else {

		// smooth the scroll (wheel steps, touch flings) into a gliding camera
		S.ps += ( S.p - S.ps ) * ( 1 - Math.exp( - dt / 0.2 ) );
		if ( Math.abs( S.p - S.ps ) < 1e-5 ) S.ps = S.p;

	}

	const k = reduced ? c.still : S.ps;
	c.shot.pose( k * c.shot.dur, pz );
	P.copy( pz.p ); T.copy( pz.t );

	if ( ! reduced ) {

		// a faint, slow breathing so a still page is never frozen
		breathe += dt;
		const d = P.distanceTo( T );
		const amp = 0.025 + 0.0025 * Math.min( d, 40 );
		P.x += Math.sin( breathe * 0.21 + 1.3 ) * amp;
		P.y += Math.sin( breathe * 0.17 + 0.4 ) * amp * 0.6;
		T.x += Math.sin( breathe * 0.13 + 2.1 ) * amp * 1.5;
		// the gaze follows the mouse a little
		const f = 1 - Math.exp( - dt / 0.6 );
		S.pmx += ( ( finePointer.matches ? S.mx : 0 ) - S.pmx ) * f;
		S.pmy += ( ( finePointer.matches ? S.my : 0 ) - S.pmy ) * f;
		const s = d * 0.022;
		T.x += S.pmx * s;
		T.y -= S.pmy * s * 0.6;

	}

	a.setPose( P, T, fovFor( pz.fov, a.camera.aspect ), pz.roll || 0 );

	// time of day (dusk follows the scroll from golden hour into night)
	if ( c.todTo ) {

		const [ k0, k1 ] = c.todSpan;
		let kk = clamp01( ( k - k0 ) / ( k1 - k0 ) );
		kk = kk * kk * ( 3 - 2 * kk );
		a.setTod( c.tod, c.todTo, kk );

	} else a.setTod( c.tod, c.tod, 0, c.exposure );

}

// Portrait screens keep a usable horizontal view: widen the vertical field of
// view until the horizontal one is at least 70% of the shot's.
function fovFor( fov, aspect ) {

	if ( aspect >= 1 ) return fov;
	const rad = Math.PI / 180;
	const h = 2 * Math.atan( Math.tan( fov * rad / 2 ) * aspect );
	const hMin = fov * 0.7 * rad;
	if ( h >= hMin ) return fov;
	const v = 2 * Math.atan( Math.tan( hMin / 2 ) / aspect ) / rad;
	return Math.min( 76, v );

}

// the poses the engine visits while loading (uploads and shader warm-up)
function warmPoses() {

	const out = [];
	const pp = {};
	for ( const c of chapters ) {

		for ( const k of [ 0, 0.6 ] ) {

			c.shot.pose( k * c.shot.dur, pp );
			out.push( { p: pp.p.toArray(), t: pp.t.toArray(), fov: pp.fov, roll: pp.roll || 0, tod: c.tod } );

		}

	}

	const a = app();
	if ( a && a.caps && a.caps.software ) return out.filter( ( _, i ) => i % 8 === 0 );
	return out;

}

window.__site = { warmPoses, chapters, S, jump, setPlay: ( on ) => setPlay( on ), enterExplore: ( v ) => enterExplore( v ), exitExplore: () => exitExplore(), layout, locate };

// ---------------------------------------------------------------------------
// Play: scroll the story hands-free, each chapter at its camera move's own
// pace (the film's timing); any input from the visitor hands control back
// ---------------------------------------------------------------------------
const auto = { on: false, last: 0, carry: 0 };
const playBtn = $( 'btn-play' );
function setPlay( on ) {

	if ( on === auto.on ) return;
	auto.on = on;
	playBtn.setAttribute( 'aria-pressed', on );
	playBtn.querySelector( 'svg' ).innerHTML = on ? '<path d="M8 6v12M16 6v12"/>' : '<path d="M8 5.5v13l10-6.5z"/>';
	playBtn.querySelector( '.lbl' ).textContent = on ? 'Pause' : 'Play';
	if ( on ) {

		if ( S.exploring ) exitExplore( false );
		layout();
		// from the film or the end, start again at the beginning
		if ( S.scrollY >= S.storyEnd - S.vh * 1.2 ) jump( 0 );
		auto.last = 0; auto.carry = 0;
		requestAnimationFrame( autoStep );

	}

}

function autoStep( ts ) {

	if ( ! auto.on ) return;
	const dt = auto.last ? Math.min( 0.1, ( ts - auto.last ) / 1000 ) : 0;
	auto.last = ts;
	const c = chapters[ S.active ];
	const span = c.index === 0 ? c.height - S.vh * 0.5 : c.height;
	auto.carry += span / Math.max( 4, c.shot.dur ) * dt;
	const step = Math.floor( auto.carry );
	if ( step >= 1 ) {

		auto.carry -= step;
		window.scrollTo( 0, window.scrollY + step );

	}

	// stop where the story ends (the call to explore)
	const last = chapters[ chapters.length - 1 ];
	if ( window.scrollY + S.vh * 0.5 >= last.top + last.height * 0.45 ) setPlay( false );
	else requestAnimationFrame( autoStep );

}

playBtn.addEventListener( 'click', () => setPlay( ! auto.on ) );
for ( const ev of [ 'wheel', 'touchstart', 'keydown' ] ) window.addEventListener( ev, ( e ) => {

	if ( auto.on && ! ( e.type === 'keydown' && ( e.key === 'Tab' || e.key === 'Shift' ) ) ) setPlay( false );

}, { passive: true } );
window.addEventListener( 'pointerdown', ( e ) => {

	if ( auto.on && ! playBtn.contains( e.target ) ) setPlay( false );

}, { passive: true } );

// ---------------------------------------------------------------------------
// Explore mode: free camera, viewpoints, time of day, 4K stills
// ---------------------------------------------------------------------------
const VIEW_ORDER = [ [ 'arrival', 'Arrival' ], [ 'lagoon', 'Lagoon' ], [ 'skywalk', 'Skywalk' ], [ 'isle', 'Floating Isle' ], [ 'terraces', 'Cloud Terraces' ], [ 'canopy', 'Canopy' ], [ 'exterior', 'Exterior' ] ];
const xViews = $( 'x-views' );
VIEW_ORDER.forEach( ( [ k, label ], i ) => {

	const b = document.createElement( 'button' );
	b.className = 'chip'; b.type = 'button'; b.dataset.view = k;
	b.innerHTML = '<span class="n">' + ( i + 1 ) + '</span>';
	b.appendChild( document.createTextNode( label ) );
	b.addEventListener( 'click', () => app() && app().state.ready && app().flyTo( k ) );
	xViews.appendChild( b );

} );
document.querySelectorAll( '#x-times button' ).forEach( b => b.addEventListener( 'click', () => app() && app().setTime( b.dataset.time ) ) );
$( 'x-back' ).addEventListener( 'click', () => exitExplore() );
$( 'x-hide' ).addEventListener( 'click', () => body.classList.add( 'ui-hidden' ) );
$( 'x-show' ).addEventListener( 'click', () => body.classList.remove( 'ui-hidden' ) );
$( 'x-shot' ).addEventListener( 'click', () => app() && app().capture() );

let hintTimer = 0;
function enterExplore( view ) {

	const a = app();
	if ( ! a || ! a.state.ready || S.failed || S.exploring ) {

		if ( S.failed ) notice( 'Free exploration needs WebGL 2, which this browser does not provide.', 5000 );
		else if ( ! S.exploring ) notice( 'The live scene is still loading…', 2500 );
		return;

	}

	setPlay( false );
	S.exploring = true;
	S.savedY = window.scrollY;
	closeSheets();
	body.classList.add( 'exploring' );
	a.setPaused( false );
	// start from exactly what is on screen: orbit around the current gaze
	a.controls.target.copy( T || a.controls.target );
	a.state.exploreFov = fovFor( 52, a.camera.aspect );
	a.setFov( a.state.exploreFov );
	a.setMode( 'explore' );
	a.controls.update();
	if ( view ) a.flyTo( view );
	a.setTime( a.state.time, { instant: true } );
	$( 'x-hint' ).classList.add( 'show' );
	clearTimeout( hintTimer );
	hintTimer = setTimeout( () => $( 'x-hint' ).classList.remove( 'show' ), 4200 );
	$( 'scene' ).focus( { preventScroll: true } );
	history.replaceState( null, '', '#explore' );

}

function exitExplore( restoreScroll = true ) {

	const a = app();
	if ( ! S.exploring ) return;
	S.exploring = false;
	body.classList.remove( 'exploring', 'ui-hidden' );
	if ( a ) {

		a.setMode( 'site' );
		a.dissolve( 0.7 );
		a.setPaused( S.filmCover );

	}

	if ( restoreScroll && S.savedY !== undefined ) window.scrollTo( { top: S.savedY, behavior: 'instant' } );
	S.scrollY = window.scrollY;
	lastActive = - 1;
	updatePage();

}

window.addEventListener( 'keydown', ( e ) => {

	if ( e.metaKey || e.ctrlKey || e.altKey ) return;
	const k = e.key.toLowerCase();
	if ( k === 'escape' ) {

		if ( document.querySelector( '.sheet.open' ) ) closeSheets();
		else if ( body.classList.contains( 'ui-hidden' ) ) body.classList.remove( 'ui-hidden' );
		else if ( S.exploring ) exitExplore();
		return;

	}

	if ( ! S.exploring ) return;
	const a = app();
	if ( ! a || ! a.state.ready ) return;
	if ( k === 'h' ) body.classList.toggle( 'ui-hidden' );
	else if ( k === 'p' ) a.capture();
	else if ( k >= '1' && k <= '7' ) a.flyTo( VIEW_ORDER[ + k - 1 ][ 0 ] );

} );

// ---------------------------------------------------------------------------
// Film: loaded only when it is about to be seen
// ---------------------------------------------------------------------------
const video = $( 'film-video' );
const player = $( 'player' );
let filmReady = false, filmBlobTried = false;

function setupFilm() {

	if ( filmReady ) return;
	filmReady = true;
	const src = filmSources();
	player.style.backgroundImage = `url("${src.poster}")`;
	video.poster = src.poster;
	// the full 1080p master on large screens and good connections, 720p otherwise
	const conn = navigator.connection || {};
	// (by the screen's size, not its pixel density: 720p is plenty on a phone)
	const big = window.screen && Math.max( screen.width, screen.height ) >= 1280 && ( window.devicePixelRatio || 1 ) * Math.max( screen.width, screen.height ) >= 1700;
	const slow = conn.saveData || /(^|-)2g|3g/.test( conn.effectiveType || '' );
	const list = [];
	if ( big && ! slow ) list.push( [ src.mp4_1080, 'video/mp4; codecs="avc1.640028, mp4a.40.2"' ] );
	list.push( [ src.mp4_720, 'video/mp4; codecs="avc1.640020, mp4a.40.2"' ] );
	list.push( [ src.webm_720, 'video/webm; codecs="vp9, opus"' ] );
	for ( const [ u, type ] of list ) {

		const s = document.createElement( 'source' );
		s.src = u; s.type = type;
		video.appendChild( s );

	}

	// the last <source> failing means no format played: re-type it through a Blob
	const sources = video.querySelectorAll( 'source' );
	sources[ sources.length - 1 ].addEventListener( 'error', () => blobFallback() );
	video.addEventListener( 'error', () => blobFallback() );
	video.preload = 'metadata';

}

async function blobFallback() {

	if ( filmBlobTried ) return;
	filmBlobTried = true;
	const src = filmSources();
	const canMp4 = video.canPlayType( 'video/mp4; codecs="avc1.640020"' );
	const url = canMp4 ? src.mp4_720 : src.webm_720;
	const type = canMp4 ? 'video/mp4' : 'video/webm';
	const status = $( 'film-status' );
	try {

		const r = await fetch( url );
		if ( ! r.ok || ! r.body ) throw new Error( 'HTTP ' + r.status );
		const total = + r.headers.get( 'content-length' ) || 0;
		const reader = r.body.getReader();
		const parts = [];
		let got = 0;
		for ( ;; ) {

			const { done, value } = await reader.read();
			if ( done ) break;
			parts.push( value ); got += value.length;
			status.textContent = 'Loading the film… ' + ( total ? Math.round( got / total * 100 ) + '%' : ( got / 1048576 ).toFixed( 0 ) + ' MB' );

		}

		status.textContent = '';
		video.querySelectorAll( 'source' ).forEach( s => s.remove() );
		video.src = URL.createObjectURL( new Blob( parts, { type } ) );
		video.load();
		if ( player.classList.contains( 'playing' ) ) video.play().catch( () => {} );

	} catch ( e ) {

		status.textContent = 'The film could not be loaded here. Open the full-quality file instead.';

	}

}

$( 'film-play' ).addEventListener( 'click', () => {

	setupFilm();
	player.classList.add( 'playing' );
	const p = video.play();
	if ( p && p.catch ) p.catch( ( e ) => {

		if ( e && e.name === 'NotAllowedError' ) player.classList.remove( 'playing' );

	} );

} );
video.addEventListener( 'play', () => player.classList.add( 'playing' ) );

// the 3D scene rests while the film or the footer covers the screen
if ( window.IntersectionObserver ) {

	new IntersectionObserver( ( entries ) => {

		for ( const e of entries ) if ( e.isIntersecting ) setupFilm();

	}, { rootMargin: '600px 0px' } ).observe( $( 'film' ) );

	const covering = new Set();
	const io = new IntersectionObserver( ( entries ) => {

		for ( const e of entries ) {

			if ( e.intersectionRatio > 0.9 || ( e.isIntersecting && e.intersectionRect.height >= window.innerHeight * 0.98 ) ) covering.add( e.target );
			else covering.delete( e.target );

		}

		S.filmCover = covering.size > 0;
		const a = app();
		if ( a ) a.setPaused( S.filmCover && ! S.exploring );

	}, { threshold: [ 0, 0.5, 0.9, 0.95, 1 ] } );
	io.observe( $( 'film' ) );
	io.observe( document.querySelector( 'footer' ) );

}

// ---------------------------------------------------------------------------
// Notices
// ---------------------------------------------------------------------------
let noticeTimer = 0;
function notice( html, ms = 0, button = null ) {

	const n = $( 'notice' );
	n.textContent = html;
	if ( button ) {

		const b = document.createElement( 'button' );
		b.type = 'button'; b.textContent = button.label;
		b.addEventListener( 'click', button.onClick );
		n.appendChild( b );

	}

	n.classList.add( 'show' );
	clearTimeout( noticeTimer );
	if ( ms ) noticeTimer = setTimeout( () => n.classList.remove( 'show' ), ms );

}

function hideNotice() {

	$( 'notice' ).classList.remove( 'show' );

}

// ---------------------------------------------------------------------------
// Engine callbacks
// ---------------------------------------------------------------------------
let shotURL = null;
const loadbar = document.querySelector( '.loadbar' );
window.__ui = {
	progress( p, label ) {

		S.loadP = p;
		const pct = Math.round( p * 100 );
		loadbar.style.setProperty( '--load', p.toFixed( 3 ) );
		loadbar.setAttribute( 'aria-valuenow', pct );
		if ( label ) $( 'load-label' ).textContent = label + ' · ' + pct + '%';
		$( 'load-chip' ).textContent = 'Preparing the live scene · ' + pct + '%';

	},
	ready( q ) {

		S.live = true;
		body.classList.add( 'live' );
		$( 'load-label' ).textContent = 'Live';
		$( 'load-chip' ).classList.remove( 'show' );
		describe( q );
		if ( S.wantExplore ) {

			const v = S.wantExplore; S.wantExplore = null;
			enterExplore( v === true ? undefined : v );

		}

	},
	error( e ) {

		console.error( e );
		fallback( 'error' );

	},
	fallback( kind ) {

		fallback( kind );

	},
	contextLost() {

		S.lost = true;
		body.classList.remove( 'live' );
		lastActive = - 1; updatePage();
		notice( 'Restoring the graphics…' );
		clearTimeout( S.lostTimer );
		S.lostTimer = setTimeout( () => {

			if ( S.lost ) notice( 'The graphics processor stopped responding.', 0, { label: 'Reload the scene', onClick: () => location.reload() } );

		}, 8000 );

	},
	contextRestoring() {

		notice( 'Restoring the graphics…' );

	},
	contextRestored() {

		S.lost = false;
		clearTimeout( S.lostTimer );
		body.classList.add( 'live' );
		hideNotice();

	},
	onQuality( q ) {

		describe( q );

	},
	stats( s ) {

		$( 'live-text' ).textContent = 'Live · ' + s.fps + ' fps';

	},
	onTime( name ) {

		document.querySelectorAll( '#x-times button' ).forEach( b => {

			const on = b.dataset.time === name;
			b.classList.toggle( 'on', on ); b.setAttribute( 'aria-checked', on );

		} );

	},
	onView( name ) {

		document.querySelectorAll( '#x-views .chip' ).forEach( b => b.classList.toggle( 'on', b.dataset.view === name ) );

	},
	onCapture( stage, blob, size ) {

		$( 'busy' ).classList.toggle( 'on', stage === 'start' );
		if ( stage === 'done' && blob ) {

			if ( shotURL ) URL.revokeObjectURL( shotURL );
			shotURL = URL.createObjectURL( blob );
			$( 'shot-img' ).src = shotURL;
			$( 'shot-dl' ).href = shotURL;
			$( 'shot-meta' ).textContent = ( size ? size.w + ' × ' + size.h : '' ) + ' PNG · ' + ( blob.size / 1048576 ).toFixed( 1 ) + ' MB. Long-press or right-click the image to save it.';
			$( 'shot' ).classList.add( 'open' );

		} else if ( stage === 'error' ) notice( 'This device could not render the still.', 4000 );

	}
};

function describe( q ) {

	if ( ! q ) return;
	const line = $( 'quality-line' );
	line.textContent = `Rendering live at ${q.w} × ${q.h} (shown at ${q.ow} × ${q.oh}), ${q.fps} fps target, ${q.msaa ? q.msaa + '× MSAA' : 'no MSAA'}, ${q.volSteps} light-shaft samples, ${q.shadow}² shadows. The resolution adapts to keep the motion smooth.`;

}

function fallback( kind ) {

	if ( S.failed ) return;
	S.failed = true;
	body.classList.remove( 'live' );
	$( 'load-label' ).textContent = 'Showing stills';
	loadbar.style.opacity = 0.5;
	lastActive = - 1; updatePage();
	const msg = kind === 'webgl'
		? 'Live 3D needs WebGL 2, which this browser does not provide. You are seeing stills from the scene; the film plays as normal.'
		: 'The live scene could not start on this device. You are seeing stills from it; the film plays as normal.';
	notice( msg, 9000 );

}

// ---------------------------------------------------------------------------
// Start: lay out, honour a deep link, show the first still, then load the engine
// ---------------------------------------------------------------------------
layout();
const hash = location.hash.slice( 1 );
const LEGACY_EXPLORE = { terraces: 'terraces', canopy: 'canopy', exterior: 'exterior' };
if ( hash === 'film' ) requestAnimationFrame( () => $( 'film' ).scrollIntoView() );
else if ( LEGACY_EXPLORE[ hash ] ) S.wantExplore = LEGACY_EXPLORE[ hash ];
else if ( hash === 'explore' && params.has( 'free' ) ) S.wantExplore = true;
else {

	const i = chapters.findIndex( c => c.id === hash );
	if ( i > 0 ) requestAnimationFrame( () => jump( i ) );

}

S.scrollY = window.scrollY;
updatePage();
showPoster( S.active );
setTimeout( () => {

	S.hashReady = true;

}, 1500 );
$( 'film-hd' ).href = `https://github.com/${REPO}/blob/${MEDIA_SHA.startsWith( '__' ) ? 'claude/lumen-grove-website' : MEDIA_SHA}/film/lumen-grove-1080p.mp4`;

// the engine is a separate module evaluated after the page has painted; if
// WebGL 2 is missing it throws and the page stays on its stills
setTimeout( () => {

	import( '../main.js' ).then( () => {

		const a = app();
		if ( ! a ) return;
		a.setDirector( director );
		a.setMode( 'site' );

	} ).catch( ( e ) => {

		console.error( e );
		fallback( 'webgl' );

	} );

}, 30 );
