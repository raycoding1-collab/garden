// Writes the Hugging Face Space page (web/space/index.html): a tiny loader that
// shows the first still and real download progress while it fetches the
// single-file build (docs/index.html) from this repository at a pinned commit,
// then hands the page over to it.
//   npm run build:standalone && git commit ... && node scripts/space.mjs <40-char sha>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const sha = process.argv[ 2 ] || '';
if ( ! /^[0-9a-f]{40}$/.test( sha ) ) throw new Error( 'usage: node scripts/space.mjs <40-char commit sha>' );
const media = /MEDIA_SHA = '([0-9a-f]{40})'/.exec( readFileSync( 'src/site/media.js', 'utf8' ) );
if ( ! media ) throw new Error( 'src/site/media.js has no pinned MEDIA_SHA' );
const size = readFileSync( 'docs/index.html' ).length;
const raw = `https://raw.githubusercontent.com/raycoding1-collab/garden`;

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Lumen Grove — a conservatory of light, water and forest</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="description" content="Lumen Grove: a real-time 3D botanical conservatory with seven waterfalls, a floating island, a terraced cloud forest and volumetric light, rendered live in your browser.">
<meta name="theme-color" content="#060a08">
<link rel="preload" as="image" href="${raw}/${media[ 1 ]}/site/media/posters/dawn-960.jpg" imagesrcset="${raw}/${media[ 1 ]}/site/media/posters/dawn-960.jpg 960w, ${raw}/${media[ 1 ]}/site/media/posters/dawn-1600.jpg 1600w" imagesizes="100vw">
<style>
html,body{margin:0;height:100%;background:#060a08;color:#eef5ee;font-family:"Inter","SF Pro Text","Segoe UI",system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
#bg{position:fixed;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .8s ease}
#bg.on{opacity:1}
#m{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:radial-gradient(60% 46% at 50% 50%,rgba(3,8,5,.5),rgba(3,8,5,.15) 70%,rgba(3,8,5,0))}
h1{font-family:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif;font-weight:400;font-size:clamp(46px,9vw,120px);margin:0 0 26px;text-shadow:0 1px 18px rgba(0,0,0,.45)}
.bar{width:min(300px,70vw);height:2px;background:rgba(255,255,255,.16);border-radius:2px;overflow:hidden}
.bar i{display:block;height:100%;width:100%;transform-origin:0 50%;transform:scaleX(0);background:linear-gradient(90deg,#7fe0a6,#d8ffe3);transition:transform .3s ease}
p{margin:12px 0 0;font-size:12px;letter-spacing:.06em;color:rgba(232,242,234,.75);min-height:1.3em}
</style>
</head>
<body>
<img id="bg" alt="" src="${raw}/${media[ 1 ]}/site/media/posters/dawn-960.jpg" srcset="${raw}/${media[ 1 ]}/site/media/posters/dawn-960.jpg 960w, ${raw}/${media[ 1 ]}/site/media/posters/dawn-1600.jpg 1600w" sizes="100vw" onload="this.classList.add('on')">
<div id="m"><h1>Lumen Grove</h1><div class="bar"><i id="b"></i></div><p id="s">Loading the page</p></div>
<script>
// Fetches the single-file build of the website (pinned commit) with progress,
// then replaces this page with it.
( async () => {
	const s = document.getElementById( 's' ), b = document.getElementById( 'b' );
	try {
		const r = await fetch( '${raw}/${sha}/docs/index.html' );
		if ( ! r.ok ) throw new Error( 'HTTP ' + r.status );
		let html;
		if ( r.body && r.body.getReader ) {
			const reader = r.body.getReader(), parts = [];
			let got = 0;
			for ( ;; ) {
				const { done, value } = await reader.read();
				if ( done ) break;
				parts.push( value ); got += value.length;
				const k = Math.min( 0.99, got / ${size} );
				b.style.transform = 'scaleX(' + k + ')';
				s.textContent = 'Loading the page · ' + Math.round( k * 100 ) + '%';
			}
			html = new TextDecoder().decode( await new Blob( parts ).arrayBuffer() );
		} else html = await r.text();
		document.open(); document.write( html ); document.close();
	} catch ( e ) {
		s.textContent = 'Could not load Lumen Grove (' + e.message + '). Reload to try again.';
	}
} )();
</script>
</body>
</html>
`;
mkdirSync( 'web/space', { recursive: true } );
writeFileSync( 'web/space/index.html', html );
console.log( `web/space/index.html -> docs/index.html @ ${sha} (${( size / 1024 ).toFixed( 0 )} KB), media @ ${media[ 1 ]}` );
