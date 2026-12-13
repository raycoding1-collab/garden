// Packs the production build into one self-contained HTML file that opens
// straight from disk (double-click) or from any static host, with no server.
//   npm run build:standalone  ->  standalone/Lumen-Grove.html and docs/index.html
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';

const html = readFileSync( 'dist/index.html', 'utf8' );
const assets = readdirSync( 'dist/assets' );
if ( assets.length !== 1 || assets[ 0 ] !== 'lumen-grove.js' ) throw new Error( 'unexpected build assets: ' + assets.join( ', ' ) );
const js = readFileSync( 'dist/assets/lumen-grove.js', 'utf8' ).replace( /<\/(script)/gi, '<\\/$1' );
const tag = /<script type="module" crossorigin src="\.\/assets\/lumen-grove\.js"><\/script>/;
if ( ! tag.test( html ) ) throw new Error( 'module script tag not found in dist/index.html' );
const out = html.replace( tag, () => '<script type="module">\n' + js + '\n</script>' );

mkdirSync( 'standalone', { recursive: true } );
mkdirSync( 'docs', { recursive: true } );
writeFileSync( 'standalone/Lumen-Grove.html', out );
writeFileSync( 'docs/index.html', out );
writeFileSync( 'docs/.nojekyll', '' );
console.log( `standalone: ${( out.length / 1024 ).toFixed( 0 )} KB` );
