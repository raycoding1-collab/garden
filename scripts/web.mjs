// Builds the hosted page: a light index.html that streams the scene code from
// this public repository (pinned to a commit), for static hosts such as a
// Hugging Face static Space.
//   node scripts/web.mjs copy        -> web/lumen-grove.js (commit and push it)
//   node scripts/web.mjs page <sha>  -> web/index.html loading that commit's code
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';

const [ mode, sha ] = process.argv.slice( 2 );
mkdirSync( 'web', { recursive: true } );
if ( mode === 'copy' ) {

	copyFileSync( 'dist/assets/lumen-grove.js', 'web/lumen-grove.js' );
	console.log( 'web/lumen-grove.js written' );

} else if ( mode === 'page' && /^[0-9a-f]{40}$/.test( sha || '' ) ) {

	const html = readFileSync( 'dist/index.html', 'utf8' );
	const tag = /<script type="module" crossorigin src="\.\/assets\/lumen-grove\.js"><\/script>/;
	if ( ! tag.test( html ) ) throw new Error( 'module script tag not found in dist/index.html' );
	const src = `https://raw.githubusercontent.com/raycoding1-collab/garden/${sha}/web/lumen-grove.js`;
	const loader = `<script type="module">
try {
	const r = await fetch( '${src}' );
	if ( ! r.ok ) throw new Error( 'could not load the scene (HTTP ' + r.status + ')' );
	const url = URL.createObjectURL( new Blob( [ await r.text() ], { type: 'text/javascript' } ) );
	await import( url );
} catch ( e ) {
	if ( window.__ui && window.__ui.error ) window.__ui.error( e ); else console.error( e );
}
</script>`;
	writeFileSync( 'web/index.html', html.replace( tag, () => loader ) );
	console.log( 'web/index.html written for ' + sha );

} else throw new Error( 'usage: node scripts/web.mjs copy | page <40-char sha>' );
