import * as THREE from 'three';
import { RNG } from './rng.js';

// ---------------------------------------------------------------------------
// Canvas helpers
// ---------------------------------------------------------------------------

function cv( w, h ) {

	const c = document.createElement( 'canvas' );
	c.width = w; c.height = h;
	return [ c, c.getContext( '2d', { willReadFrequently: true } ) ];

}

let maxAniso = 8;
export function setMaxAnisotropy( a ) {

	maxAniso = a;

}

/**
 * Convert a canvas into a DataTexture with v=0 at the bottom of the canvas.
 * Transparent pixels are colour-dilated so mipmaps don't bleed black fringes.
 */
export function canvasToTexture( c, { dilate = true, srgb = true, repeat = false, grain = 0, seed = 7 } = {} ) {

	const w = c.width, h = c.height;
	const img = c.getContext( '2d' ).getImageData( 0, 0, w, h );
	const d = img.data;

	if ( grain > 0 ) {

		const rng = new RNG( seed );
		for ( let i = 0; i < d.length; i += 4 ) {

			const n = ( rng.next() - 0.5 ) * grain;
			d[ i ] = Math.max( 0, Math.min( 255, d[ i ] + n ) );
			d[ i + 1 ] = Math.max( 0, Math.min( 255, d[ i + 1 ] + n ) );
			d[ i + 2 ] = Math.max( 0, Math.min( 255, d[ i + 2 ] + n * 0.8 ) );

		}

	}

	if ( dilate ) dilateColors( d, w, h );

	const out = new Uint8Array( d.length );
	const row = w * 4;
	for ( let y = 0; y < h; y ++ ) out.set( d.subarray( ( h - 1 - y ) * row, ( h - y ) * row ), y * row );

	const t = new THREE.DataTexture( out, w, h, THREE.RGBAFormat );
	t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
	t.generateMipmaps = true;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.magFilter = THREE.LinearFilter;
	t.anisotropy = maxAniso;
	t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
	t.needsUpdate = true;
	return t;

}

function dilateColors( d, w, h ) {

	// mean colour of opaque texels
	let r = 0, g = 0, b = 0, n = 0;
	for ( let i = 0; i < d.length; i += 4 ) {

		if ( d[ i + 3 ] > 200 ) {

			r += d[ i ]; g += d[ i + 1 ]; b += d[ i + 2 ]; n ++;

		}

	}

	if ( n === 0 ) return;
	r /= n; g /= n; b /= n;

	const filled = new Uint8Array( w * h );
	for ( let p = 0; p < w * h; p ++ ) filled[ p ] = d[ p * 4 + 3 ] > 40 ? 1 : 0;

	// a few passes of neighbour dilation
	for ( let pass = 0; pass < 4; pass ++ ) {

		const next = filled.slice();
		for ( let y = 0; y < h; y ++ ) {

			for ( let x = 0; x < w; x ++ ) {

				const p = y * w + x;
				if ( filled[ p ] ) continue;
				let cr = 0, cg = 0, cb = 0, cn = 0;
				for ( let k = 0; k < 4; k ++ ) {

					const nx = x + ( k === 0 ? 1 : k === 1 ? - 1 : 0 );
					const ny = y + ( k === 2 ? 1 : k === 3 ? - 1 : 0 );
					if ( nx < 0 || ny < 0 || nx >= w || ny >= h ) continue;
					const q = ny * w + nx;
					if ( ! filled[ q ] ) continue;
					cr += d[ q * 4 ]; cg += d[ q * 4 + 1 ]; cb += d[ q * 4 + 2 ]; cn ++;

				}

				if ( cn ) {

					d[ p * 4 ] = cr / cn; d[ p * 4 + 1 ] = cg / cn; d[ p * 4 + 2 ] = cb / cn;
					next[ p ] = 1;

				}

			}

		}

		filled.set( next );

	}

	for ( let p = 0; p < w * h; p ++ ) {

		if ( ! filled[ p ] ) {

			d[ p * 4 ] = r; d[ p * 4 + 1 ] = g; d[ p * 4 + 2 ] = b;

		}

	}

}

/**
 * Height canvas (grey) -> tangent-space normal map texture.
 */
export function heightToNormal( c, strength = 2.0 ) {

	const w = c.width, h = c.height;
	const src = c.getContext( '2d' ).getImageData( 0, 0, w, h ).data;
	const H = new Float32Array( w * h );
	for ( let i = 0; i < w * h; i ++ ) H[ i ] = src[ i * 4 ] / 255;
	const out = new Uint8Array( w * h * 4 );
	for ( let y = 0; y < h; y ++ ) {

		for ( let x = 0; x < w; x ++ ) {

			const xl = Math.max( 0, x - 1 ), xr = Math.min( w - 1, x + 1 );
			const yu = Math.max( 0, y - 1 ), yd = Math.min( h - 1, y + 1 );
			const dx = ( H[ y * w + xr ] - H[ y * w + xl ] ) * strength;
			const dy = ( H[ yd * w + x ] - H[ yu * w + x ] ) * strength;
			let nx = - dx, ny = dy, nz = 1;
			const l = Math.hypot( nx, ny, nz );
			nx /= l; ny /= l; nz /= l;
			// write flipped vertically (v=0 at bottom)
			const o = ( ( h - 1 - y ) * w + x ) * 4;
			out[ o ] = ( nx * 0.5 + 0.5 ) * 255;
			out[ o + 1 ] = ( ny * 0.5 + 0.5 ) * 255;
			out[ o + 2 ] = ( nz * 0.5 + 0.5 ) * 255;
			out[ o + 3 ] = 255;

		}

	}

	const t = new THREE.DataTexture( out, w, h, THREE.RGBAFormat );
	t.colorSpace = THREE.NoColorSpace;
	t.generateMipmaps = true;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.magFilter = THREE.LinearFilter;
	t.anisotropy = maxAniso;
	t.needsUpdate = true;
	return t;

}

const hsl = ( h, s, l, a = 1 ) => `hsla(${h},${s}%,${l}%,${a})`;

// Filled leaf-like lens shape between p0 and p1 with bend (perpendicular offset of the midpoint).
function lens( ctx, x0, y0, x1, y1, width, bend = 0, sharp = 0.7 ) {

	const dx = x1 - x0, dy = y1 - y0;
	const len = Math.hypot( dx, dy ) || 1;
	const nx = - dy / len, ny = dx / len;
	const N = 14;
	const left = [], right = [];
	for ( let i = 0; i <= N; i ++ ) {

		const s = i / N;
		const bendOff = bend * 4 * s * ( 1 - s );
		const cx = x0 + dx * s + nx * bendOff, cy = y0 + dy * s + ny * bendOff;
		const wv = width * Math.pow( Math.sin( Math.PI * Math.pow( s, sharp ) ), 0.9 ) * 0.5;
		left.push( [ cx + nx * wv, cy + ny * wv ] );
		right.push( [ cx - nx * wv, cy - ny * wv ] );

	}

	ctx.beginPath();
	ctx.moveTo( left[ 0 ][ 0 ], left[ 0 ][ 1 ] );
	for ( const p of left ) ctx.lineTo( p[ 0 ], p[ 1 ] );
	for ( let i = right.length - 1; i >= 0; i -- ) ctx.lineTo( right[ i ][ 0 ], right[ i ][ 1 ] );
	ctx.closePath();

}

// ---------------------------------------------------------------------------
// Palm frond (pinnate) 256 x 1024, rachis vertical, base at the bottom.
// ---------------------------------------------------------------------------
export function palmFrondTexture( seed = 11 ) {

	const W = 256, H = 1024;
	const [ c, ctx ] = cv( W, H );
	const rng = new RNG( seed );
	const n = 56;
	for ( let i = 0; i < n; i ++ ) {

		const t = 0.05 + 0.93 * ( i / n );
		const y = H - t * H;
		const env = Math.pow( Math.sin( Math.PI * Math.min( 1, t * 0.97 + 0.03 ) ), 0.55 );
		for ( const side of [ - 1, 1 ] ) {

			const hx = ( W * 0.5 - 5 ) * env * ( 0.86 + 0.14 * rng.next() );
			const a = ( 24 + 14 * t + 8 * rng.next() ) * Math.PI / 180;
			const tipX = W / 2 + side * hx, tipY = y - hx * Math.tan( a ) * 0.8;
			const lum = 20 + 10 * rng.next() + 6 * t;
			const hue = 92 + 16 * rng.next() - 8 * t;
			const grad = ctx.createLinearGradient( W / 2, y, tipX, tipY );
			grad.addColorStop( 0, hsl( hue, 48, lum ) );
			grad.addColorStop( 0.7, hsl( hue - 4, 55, lum + 7 ) );
			grad.addColorStop( 1, hsl( hue - 14, 50, lum + 10 ) );
			ctx.fillStyle = grad;
			lens( ctx, W / 2, y + 2, tipX, tipY, 8 + 5 * env + 2 * rng.next(), side * ( 6 + 6 * rng.next() ), 0.55 );
			ctx.fill();
			// midrib of the leaflet
			ctx.strokeStyle = hsl( hue - 10, 40, lum + 16, 0.5 );
			ctx.lineWidth = 1;
			ctx.beginPath(); ctx.moveTo( W / 2, y + 2 ); ctx.lineTo( tipX, tipY ); ctx.stroke();

		}

	}

	// rachis
	ctx.strokeStyle = hsl( 70, 35, 42 );
	for ( let i = 0; i < 40; i ++ ) {

		const t0 = i / 40, t1 = ( i + 1 ) / 40;
		ctx.lineWidth = 6 * ( 1 - t0 ) + 1.2;
		ctx.beginPath(); ctx.moveTo( W / 2, H - t0 * H ); ctx.lineTo( W / 2, H - t1 * H ); ctx.stroke();

	}

	return canvasToTexture( c, { grain: 10, seed } );

}

// ---------------------------------------------------------------------------
// Fern frond (bipinnate) 512 x 1024
// ---------------------------------------------------------------------------
export function fernFrondTexture( seed = 21, { hue = 98, sat = 52, lum = 30 } = {} ) {

	const W = 512, H = 1024;
	const [ c, ctx ] = cv( W, H );
	const rng = new RNG( seed );
	const n = 38;
	for ( let i = 0; i < n; i ++ ) {

		const t = 0.04 + 0.94 * ( i / n );
		for ( const side of [ - 1, 1 ] ) {

			const tt = t + ( side > 0 ? 0.5 / n : 0 );
			const y = H - tt * H;
			const env = Math.pow( Math.sin( Math.PI * Math.min( 1, tt * 0.95 + 0.04 ) ), 0.8 ) * ( 1 - 0.25 * tt );
			const L = ( W * 0.5 - 8 ) * env;
			const a = ( 18 + 18 * tt ) * Math.PI / 180;
			const ex = W / 2 + side * L * Math.cos( a ), ey = y - L * Math.sin( a );
			// pinna axis
			const h0 = hue + ( rng.next() - 0.5 ) * 10;
			const l0 = lum + ( rng.next() - 0.5 ) * 8 + tt * 6;
			const m = Math.max( 4, Math.floor( L / 8 ) );
			for ( let k = 0; k < m; k ++ ) {

				const s = ( k + 0.5 ) / m;
				const px = W / 2 + ( ex - W / 2 ) * s, py = y + ( ey - y ) * s;
				const size = ( 1 - s * 0.75 ) * ( 7 + 6 * env );
				for ( const ps of [ - 1, 1 ] ) {

					const ang = Math.atan2( ey - y, ex - W / 2 ) + ps * ( 1.05 + 0.1 * rng.next() ) * - 1;
					const qx = px + Math.cos( ang ) * size * 0.9, qy = py + Math.sin( ang ) * size * 0.9;
					ctx.fillStyle = hsl( h0, sat, l0 + s * 8 + ( rng.next() - 0.5 ) * 4 );
					lens( ctx, px, py, qx, qy, size * 0.75, 0, 0.6 );
					ctx.fill();

				}

			}

			ctx.strokeStyle = hsl( h0 - 15, 40, l0 + 10, 0.9 );
			ctx.lineWidth = 1.6;
			ctx.beginPath(); ctx.moveTo( W / 2, y ); ctx.lineTo( ex, ey ); ctx.stroke();

		}

	}

	ctx.strokeStyle = hsl( 60, 30, 30 );
	for ( let i = 0; i < 40; i ++ ) {

		const t0 = i / 40, t1 = ( i + 1 ) / 40;
		ctx.lineWidth = 5 * ( 1 - t0 ) + 1.2;
		ctx.beginPath(); ctx.moveTo( W / 2, H - t0 * H ); ctx.lineTo( W / 2, H - t1 * H ); ctx.stroke();

	}

	return canvasToTexture( c, { grain: 8, seed } );

}

// ---------------------------------------------------------------------------
// Monstera leaf 512x512 (attach point at canvas (256, 452)) + normal map
// ---------------------------------------------------------------------------
function monsteraOutline( ctx ) {

	ctx.beginPath();
	ctx.moveTo( 256, 448 );
	ctx.bezierCurveTo( 300, 488, 430, 492, 482, 392 );
	ctx.bezierCurveTo( 520, 300, 470, 130, 400, 72 );
	ctx.bezierCurveTo( 350, 30, 300, 18, 262, 10 );
	ctx.bezierCurveTo( 212, 18, 162, 30, 112, 72 );
	ctx.bezierCurveTo( 42, 130, - 8, 300, 30, 392 );
	ctx.bezierCurveTo( 82, 492, 212, 488, 256, 448 );
	ctx.closePath();

}

export function monsteraTextures( seed = 31 ) {

	const S = 512;
	const rng = new RNG( seed );
	const [ c, ctx ] = cv( S, S );
	const [ hc, hctx ] = cv( S, S );

	// blade
	const g = ctx.createRadialGradient( 256, 300, 20, 256, 260, 300 );
	g.addColorStop( 0, '#3f8a3a' );
	g.addColorStop( 0.6, '#256b2c' );
	g.addColorStop( 1, '#17451f' );
	ctx.fillStyle = g;
	monsteraOutline( ctx ); ctx.fill();

	hctx.fillStyle = '#000'; hctx.fillRect( 0, 0, S, S );
	const hg = hctx.createRadialGradient( 256, 260, 10, 256, 260, 260 );
	hg.addColorStop( 0, '#a0a0a0' ); hg.addColorStop( 1, '#606060' );
	hctx.fillStyle = hg; monsteraOutline( hctx ); hctx.fill();

	// veins (lateral) + slits
	const veins = [];
	for ( const side of [ - 1, 1 ] ) {

		for ( let i = 0; i < 7; i ++ ) {

			const t = 0.12 + i * 0.12;
			const sy = 448 - t * 420;
			const ang = ( - 60 + i * 7 ) * Math.PI / 180; // more upward near the tip
			const len = 240 * Math.sin( Math.PI * ( 0.15 + t * 0.8 ) );
			const ex = 256 + side * Math.cos( ang ) * len, ey = sy + Math.sin( ang ) * len * 0.6 - 20;
			veins.push( [ 256, sy, ex, ey, side, i ] );

		}

	}

	for ( const [ x0, y0, x1, y1 ] of veins ) {

		ctx.strokeStyle = 'rgba(160,210,140,0.35)'; ctx.lineWidth = 3;
		ctx.beginPath(); ctx.moveTo( x0, y0 ); ctx.quadraticCurveTo( ( x0 + x1 ) / 2, y0 - 10, x1, y1 ); ctx.stroke();
		hctx.strokeStyle = '#303030'; hctx.lineWidth = 5; hctx.filter = 'blur(2px)';
		hctx.beginPath(); hctx.moveTo( x0, y0 ); hctx.quadraticCurveTo( ( x0 + x1 ) / 2, y0 - 10, x1, y1 ); hctx.stroke();
		hctx.filter = 'none';

	}

	// slits between veins, from the margin inwards
	ctx.globalCompositeOperation = 'destination-out';
	hctx.globalCompositeOperation = 'source-over';
	for ( let k = 0; k < veins.length - 1; k ++ ) {

		const a = veins[ k ], b = veins[ k + 1 ];
		if ( a[ 4 ] !== b[ 4 ] || a[ 5 ] < 1 ) continue;
		const mx = ( a[ 2 ] + b[ 2 ] ) / 2, my = ( a[ 3 ] + b[ 3 ] ) / 2;
		const ix = 256 + ( mx - 256 ) * 0.42, iy = ( a[ 1 ] + b[ 1 ] ) / 2 + ( my - ( a[ 1 ] + b[ 1 ] ) / 2 ) * 0.42;
		const ox = mx + ( mx - 256 ) * 0.2, oy = my + ( my - 250 ) * 0.2;
		ctx.fillStyle = '#000';
		lens( ctx, ix, iy, ox, oy, 12 + 6 * rng.next(), 0, 0.35 );
		ctx.fill();
		// fenestration holes near the midrib
		if ( rng.next() < 0.8 ) {

			const hx = 256 + ( mx - 256 ) * 0.22, hy = ( a[ 1 ] + b[ 1 ] ) / 2 + ( my - ( a[ 1 ] + b[ 1 ] ) / 2 ) * 0.22;
			ctx.beginPath(); ctx.ellipse( hx, hy, 9 + 5 * rng.next(), 5 + 3 * rng.next(), Math.atan2( my - hy, mx - hx ), 0, Math.PI * 2 ); ctx.fill();

		}

	}

	ctx.globalCompositeOperation = 'source-over';
	// midrib
	ctx.strokeStyle = 'rgba(190,225,150,0.75)'; ctx.lineWidth = 6;
	ctx.beginPath(); ctx.moveTo( 256, 452 ); ctx.quadraticCurveTo( 250, 230, 262, 14 ); ctx.stroke();
	hctx.strokeStyle = '#d0d0d0'; hctx.lineWidth = 8; hctx.filter = 'blur(2px)';
	hctx.beginPath(); hctx.moveTo( 256, 452 ); hctx.quadraticCurveTo( 250, 230, 262, 14 ); hctx.stroke();
	hctx.filter = 'none';

	// stem colour strip at the very left (used by petioles)
	ctx.fillStyle = '#3f7a2e'; ctx.fillRect( 0, 0, 10, S );

	return { map: canvasToTexture( c, { grain: 6, seed } ), normalMap: heightToNormal( hc, 3.0 ), attach: [ 0.5, 1 - 452 / 512 ] };

}

// ---------------------------------------------------------------------------
// Alocasia (arrowhead leaf, white veins) 512x512, attach at (256, 372)
// ---------------------------------------------------------------------------
export function alocasiaTextures( seed = 41 ) {

	const S = 512;
	const [ c, ctx ] = cv( S, S );
	const [ hc, hctx ] = cv( S, S );
	const outline = ( k ) => {

		k.beginPath();
		k.moveTo( 256, 8 );
		const pts = [];
		// right margin: tip -> right lobe -> sinus
		for ( let i = 0; i <= 40; i ++ ) {

			const s = i / 40;
			const x = 256 + 200 * Math.sin( Math.PI * 0.5 * s ) * ( 0.25 + 0.75 * s ) + 8 * Math.sin( s * 40 );
			const y = 8 + 470 * Math.pow( s, 1.05 ) + 4 * Math.cos( s * 37 );
			pts.push( [ x, y ] );

		}

		for ( const p of pts ) k.lineTo( p[ 0 ], p[ 1 ] );
		k.quadraticCurveTo( 380, 470, 256, 372 );
		k.quadraticCurveTo( 132, 470, 512 - pts[ pts.length - 1 ][ 0 ], pts[ pts.length - 1 ][ 1 ] );
		for ( let i = pts.length - 1; i >= 0; i -- ) k.lineTo( 512 - pts[ i ][ 0 ], pts[ i ][ 1 ] );
		k.closePath();

	};

	const g = ctx.createLinearGradient( 0, 0, 0, S );
	g.addColorStop( 0, '#123a24' ); g.addColorStop( 1, '#0c2a1a' );
	ctx.fillStyle = g; outline( ctx ); ctx.fill();
	hctx.fillStyle = '#000'; hctx.fillRect( 0, 0, S, S );
	hctx.fillStyle = '#8a8a8a'; outline( hctx ); hctx.fill();

	// margin highlight
	ctx.save(); outline( ctx ); ctx.clip();
	ctx.strokeStyle = 'rgba(200,235,200,0.55)'; ctx.lineWidth = 7; outline( ctx ); ctx.stroke();
	// veins
	const vein = ( x0, y0, cx, cy, x1, y1, w ) => {

		ctx.strokeStyle = 'rgba(215,240,205,0.92)'; ctx.lineWidth = w;
		ctx.beginPath(); ctx.moveTo( x0, y0 ); ctx.quadraticCurveTo( cx, cy, x1, y1 ); ctx.stroke();
		hctx.strokeStyle = '#2a2a2a'; hctx.lineWidth = w + 4; hctx.filter = 'blur(1.5px)';
		hctx.beginPath(); hctx.moveTo( x0, y0 ); hctx.quadraticCurveTo( cx, cy, x1, y1 ); hctx.stroke();
		hctx.filter = 'none';

	};

	vein( 256, 372, 256, 200, 256, 14, 6 );
	for ( const side of [ - 1, 1 ] ) {

		for ( let i = 0; i < 5; i ++ ) {

			const sy = 330 - i * 62;
			const ex = 256 + side * ( 150 - i * 22 ), ey = sy - 60 - i * 6;
			vein( 256, sy, 256 + side * ( 60 - i * 6 ), sy - 10, ex, ey, 3.2 - i * 0.3 );

		}

		// basal lobe veins
		vein( 256, 372, 256 + side * 70, 400, 256 + side * 175, 455, 3.2 );
		vein( 256, 372, 256 + side * 80, 380, 256 + side * 190, 360, 2.4 );

	}

	ctx.restore();
	ctx.fillStyle = '#3b6b33'; ctx.fillRect( 0, 0, 10, S );
	return { map: canvasToTexture( c, { grain: 5, seed } ), normalMap: heightToNormal( hc, 3.0 ), attach: [ 0.5, 1 - 372 / 512 ] };

}

// ---------------------------------------------------------------------------
// Leaf cluster card 512x512 (used by tree canopies / shrubs)
// ---------------------------------------------------------------------------
export function leafClusterTexture( seed = 51, { hue = 105, sat = 45, lum = 26, spread = 1, flowers = null, leafLen = 1, wide = 1, twigLum = 22 } = {} ) {

	const S = 512;
	const [ c, ctx ] = cv( S, S );
	const rng = new RNG( seed );
	const twigs = [];
	for ( let i = 0; i < 5; i ++ ) {

		const a = - Math.PI / 2 + ( i - 2 ) * 0.55 * spread + ( rng.next() - 0.5 ) * 0.3;
		twigs.push( { x: 256 + ( rng.next() - 0.5 ) * 40, y: 470, a, len: 260 + rng.next() * 140 } );

	}

	const leaves = [];
	for ( const tw of twigs ) {

		const steps = 9;
		let x = tw.x, y = tw.y, a = tw.a;
		ctx.strokeStyle = hsl( 30, 25, twigLum ); ctx.lineWidth = 3;
		for ( let s = 0; s < steps; s ++ ) {

			const nx = x + Math.cos( a ) * tw.len / steps, ny = y + Math.sin( a ) * tw.len / steps;
			ctx.beginPath(); ctx.moveTo( x, y ); ctx.lineTo( nx, ny ); ctx.stroke();
			x = nx; y = ny; a += ( rng.next() - 0.5 ) * 0.25;
			if ( s > 1 ) {

				for ( const side of [ - 1, 1 ] ) {

					const la = a + side * ( 0.6 + rng.next() * 0.5 );
					const L = ( 62 + rng.next() * 40 ) * leafLen * ( 1 - s / steps * 0.35 );
					leaves.push( [ x, y, x + Math.cos( la ) * L, y + Math.sin( la ) * L, L * ( 0.38 + rng.next() * 0.1 ) * wide, side * L * 0.08 ] );

				}

			}

		}

		leaves.push( [ x, y, x + Math.cos( a ) * 70 * leafLen, y + Math.sin( a ) * 70 * leafLen, 28 * leafLen * wide, 0 ] );

	}

	// draw leaves back to front with varying tones
	for ( const [ x0, y0, x1, y1, w, bend ] of leaves ) {

		const h = hue + ( rng.next() - 0.5 ) * 18;
		const l = lum + ( rng.next() - 0.5 ) * 12;
		const gr = ctx.createLinearGradient( x0, y0, x1, y1 );
		gr.addColorStop( 0, hsl( h, sat, l - 3 ) );
		gr.addColorStop( 1, hsl( h - 6, sat + 6, l + 8 ) );
		ctx.fillStyle = gr;
		lens( ctx, x0, y0, x1, y1, w, bend, 0.7 );
		ctx.fill();
		ctx.strokeStyle = hsl( h - 10, sat - 10, l + 18, 0.45 ); ctx.lineWidth = 1.2;
		ctx.beginPath(); ctx.moveTo( x0, y0 ); ctx.lineTo( x0 + ( x1 - x0 ) * 0.92, y0 + ( y1 - y0 ) * 0.92 ); ctx.stroke();

	}

	if ( flowers ) drawFlowers( ctx, rng, flowers );
	return canvasToTexture( c, { grain: 8, seed } );

}

function drawFlowers( ctx, rng, f ) {

	const { count = 30, petals = 5, size = 22, colors, center = '#ffd84a', shape = 'round', clusters = 6 } = f;
	const centres = [];
	for ( let i = 0; i < clusters; i ++ ) centres.push( [ 90 + rng.next() * 330, 60 + rng.next() * 330 ] );
	for ( let i = 0; i < count; i ++ ) {

		const cc = centres[ i % centres.length ];
		const x = cc[ 0 ] + rng.gauss() * 34, y = cc[ 1 ] + rng.gauss() * 34;
		const r = size * ( 0.7 + rng.next() * 0.5 );
		const rot = rng.next() * Math.PI * 2;
		const col = colors[ Math.floor( rng.next() * colors.length ) ];
		for ( let p = 0; p < petals; p ++ ) {

			const a = rot + p * Math.PI * 2 / petals;
			const px = x + Math.cos( a ) * r * 0.55, py = y + Math.sin( a ) * r * 0.55;
			const g = ctx.createRadialGradient( x, y, 1, x, y, r );
			g.addColorStop( 0, col[ 0 ] ); g.addColorStop( 1, col[ 1 ] );
			ctx.fillStyle = g;
			ctx.beginPath();
			if ( shape === 'round' ) ctx.ellipse( px, py, r * 0.55, r * 0.4, a, 0, Math.PI * 2 );
			else ctx.ellipse( px, py, r * 0.6, r * 0.22, a, 0, Math.PI * 2 );
			ctx.fill();

		}

		ctx.fillStyle = center;
		ctx.beginPath(); ctx.arc( x, y, r * 0.16, 0, Math.PI * 2 ); ctx.fill();

	}

}

export const FLOWER_SETS = {
	blossom: { count: 64, petals: 5, size: 24, clusters: 7, colors: [ [ '#fff1f6', '#ff8fbf' ], [ '#ffe3ef', '#f76aa8' ], [ '#fff6fa', '#ffb3d1' ] ], center: '#ffe066' },
	magenta: { count: 46, petals: 3, size: 26, clusters: 6, colors: [ [ '#ff6fbf', '#c3127a' ], [ '#ff86c8', '#d81b84' ] ], center: '#fff3b0' },
	orange: { count: 70, petals: 4, size: 15, clusters: 8, colors: [ [ '#ffd06b', '#ff5a1f' ], [ '#ffb347', '#ef3b1b' ] ], center: '#ffe8a0', shape: 'narrow' },
	white: { count: 40, petals: 6, size: 24, clusters: 6, colors: [ [ '#ffffff', '#f2efe6' ], [ '#ffffff', '#e8f0ff' ] ], center: '#ffd23f' },
	violet: { count: 52, petals: 5, size: 18, clusters: 7, colors: [ [ '#e6d4ff', '#8a5cf0' ], [ '#f1e6ff', '#a77bff' ] ], center: '#fff0a8' }
};

// ---------------------------------------------------------------------------
// Hanging vine strip 128 x 1024 (top = attachment)
// ---------------------------------------------------------------------------
export function vineTexture( seed = 61 ) {

	const W = 128, H = 1024;
	const [ c, ctx ] = cv( W, H );
	const rng = new RNG( seed );
	ctx.strokeStyle = hsl( 85, 35, 28 ); ctx.lineWidth = 2.5;
	ctx.beginPath();
	for ( let y = 0; y <= H; y += 8 ) {

		const x = 64 + 10 * Math.sin( y / H * Math.PI * 6 );
		if ( y === 0 ) ctx.moveTo( x, y ); else ctx.lineTo( x, y );

	}

	ctx.stroke();
	let side = 1;
	for ( let y = 14; y < H - 10; y += 26 + rng.next() * 12 ) {

		const x = 64 + 10 * Math.sin( y / H * Math.PI * 6 );
		const s = 26 + rng.next() * 16;
		const ang = Math.PI / 2 + side * ( 0.7 + rng.next() * 0.4 );
		const tx = x + Math.cos( ang ) * s * 1.25, ty = y + Math.sin( ang ) * s * 1.25;
		const h = 95 + ( rng.next() - 0.5 ) * 16, l = 26 + rng.next() * 12;
		ctx.fillStyle = hsl( h, 50, l );
		// heart-shaped leaf as two lenses
		lens( ctx, x, y, tx, ty, s * 0.95, side * 4, 0.45 ); ctx.fill();
		if ( rng.next() < 0.35 ) {

			ctx.strokeStyle = hsl( 60, 60, 62, 0.55 ); ctx.lineWidth = 2;
			ctx.beginPath(); ctx.moveTo( x, y ); ctx.lineTo( ( x + tx ) / 2 + 4, ( y + ty ) / 2 ); ctx.stroke();

		}

		ctx.strokeStyle = hsl( h, 40, l + 14, 0.5 ); ctx.lineWidth = 1;
		ctx.beginPath(); ctx.moveTo( x, y ); ctx.lineTo( tx, ty ); ctx.stroke();
		side = - side;

	}

	return canvasToTexture( c, { grain: 8, seed, repeat: true } );

}

// ---------------------------------------------------------------------------
// Banana / heliconia leaf 256 x 1024: oblong blade, pale midrib, parallel
// lateral veins and a few wind tears. Base at the bottom. A strip at x<10 holds
// the pseudo-stem colour.
// ---------------------------------------------------------------------------
export function bananaLeafTexture( seed = 111, { hue = 92, sat = 52, lum = 30 } = {} ) {

	const W = 256, H = 1024;
	const [ c, ctx ] = cv( W, H );
	const [ hc, hctx ] = cv( W, H );
	const rng = new RNG( seed );
	const half = ( t ) => ( W * 0.5 - 14 ) * Math.pow( Math.sin( Math.PI * Math.min( 1, 0.04 + t * 0.98 ) ), 0.45 ) * ( t > 0.9 ? 1 - ( t - 0.9 ) * 4 : 1 );
	const outline = ( k ) => {

		k.beginPath();
		for ( let i = 0; i <= 60; i ++ ) {

			const t = i / 60; k.lineTo( W / 2 + half( t ), H - 6 - t * ( H - 14 ) );

		}

		for ( let i = 60; i >= 0; i -- ) {

			const t = i / 60; k.lineTo( W / 2 - half( t ), H - 6 - t * ( H - 14 ) );

		}

		k.closePath();

	};

	const g = ctx.createLinearGradient( 0, 0, W, 0 );
	g.addColorStop( 0, hsl( hue, sat, lum - 4 ) );
	g.addColorStop( 0.5, hsl( hue - 4, sat + 6, lum + 6 ) );
	g.addColorStop( 1, hsl( hue, sat, lum - 4 ) );
	ctx.fillStyle = g; outline( ctx ); ctx.fill();
	hctx.fillStyle = '#000'; hctx.fillRect( 0, 0, W, H );
	hctx.fillStyle = '#808080'; outline( hctx ); hctx.fill();
	ctx.save(); outline( ctx ); ctx.clip();
	hctx.save(); outline( hctx ); hctx.clip();
	// tonal mottling
	for ( let i = 0; i < 90; i ++ ) {

		ctx.fillStyle = hsl( hue + ( rng.next() - 0.5 ) * 16, sat, lum + ( rng.next() - 0.5 ) * 10, 0.18 );
		ctx.beginPath(); ctx.ellipse( rng.next() * W, rng.next() * H, 10 + rng.next() * 30, 30 + rng.next() * 80, 0, 0, 6.29 ); ctx.fill();

	}

	// lateral veins (fine, parallel, slanting towards the tip)
	for ( let y = H - 20; y > 20; y -= 5 + rng.next() * 3 ) {

		for ( const side of [ - 1, 1 ] ) {

			const t = 1 - y / H;
			const x1 = W / 2 + side * ( half( t ) + 4 ), y1 = y - 90;
			ctx.strokeStyle = hsl( hue - 8, sat - 10, lum + 12 + rng.next() * 6, 0.35 );
			ctx.lineWidth = 1;
			ctx.beginPath(); ctx.moveTo( W / 2, y ); ctx.quadraticCurveTo( W / 2 + side * 20, y - 30, x1, y1 ); ctx.stroke();
			hctx.strokeStyle = 'rgba(40,40,40,0.5)'; hctx.lineWidth = 1.4;
			hctx.beginPath(); hctx.moveTo( W / 2, y ); hctx.quadraticCurveTo( W / 2 + side * 20, y - 30, x1, y1 ); hctx.stroke();

		}

	}

	// sun-bleached margins
	ctx.strokeStyle = hsl( 70, 40, 46, 0.5 ); ctx.lineWidth = 6; outline( ctx ); ctx.stroke();
	ctx.restore(); hctx.restore();
	// wind tears: cut thin slivers from the margin towards the midrib
	ctx.globalCompositeOperation = 'destination-out';
	for ( let i = 0; i < 9; i ++ ) {

		const y = H * ( 0.2 + rng.next() * 0.7 ), side = rng.next() < 0.5 ? - 1 : 1;
		const depth = 0.35 + rng.next() * 0.55;
		const t = 1 - y / H;
		const xEdge = W / 2 + side * ( half( t ) + 6 ), xIn = W / 2 + side * ( 10 + ( 1 - depth ) * half( t ) );
		ctx.beginPath(); ctx.moveTo( xEdge, y - 70 ); ctx.lineTo( xIn, y + 1.5 ); ctx.lineTo( xIn, y + 3.5 ); ctx.lineTo( xEdge, y - 64 ); ctx.closePath(); ctx.fill();

	}

	ctx.globalCompositeOperation = 'source-over';
	// midrib
	const mg = ctx.createLinearGradient( 0, H, 0, 0 );
	mg.addColorStop( 0, hsl( 70, 35, 56 ) ); mg.addColorStop( 1, hsl( 80, 35, 44 ) );
	ctx.strokeStyle = mg; ctx.lineWidth = 7;
	ctx.beginPath(); ctx.moveTo( W / 2, H - 4 ); ctx.lineTo( W / 2, 14 ); ctx.stroke();
	hctx.strokeStyle = '#c0c0c0'; hctx.lineWidth = 9; hctx.filter = 'blur(2px)';
	hctx.beginPath(); hctx.moveTo( W / 2, H - 4 ); hctx.lineTo( W / 2, 14 ); hctx.stroke(); hctx.filter = 'none';
	// pseudo-stem strip
	ctx.fillStyle = hsl( 78, 30, 40 ); ctx.fillRect( 0, 0, 8, H );
	return { map: canvasToTexture( c, { grain: 6, seed } ), normalMap: heightToNormal( hc, 2.0 ) };

}

// ---------------------------------------------------------------------------
// Bamboo leaf spray 256 x 512 (narrow lanceolate leaves on a thin twig);
// strip at x<8 holds the culm colour.
// ---------------------------------------------------------------------------
export function bambooLeafTexture( seed = 121 ) {

	const W = 256, H = 512;
	const [ c, ctx ] = cv( W, H );
	const rng = new RNG( seed );
	ctx.strokeStyle = hsl( 60, 30, 34 ); ctx.lineWidth = 2;
	const pts = [];
	let x = W / 2, y = H - 4, a = - Math.PI / 2;
	ctx.beginPath(); ctx.moveTo( x, y );
	for ( let i = 0; i < 14; i ++ ) {

		x += Math.cos( a ) * 34; y += Math.sin( a ) * 34; a += ( rng.next() - 0.5 ) * 0.2;
		ctx.lineTo( x, y ); pts.push( [ x, y, a ] );

	}

	ctx.stroke();
	let side = 1;
	for ( let i = 2; i < pts.length; i ++ ) {

		for ( let k = 0; k < 2; k ++ ) {

			const [ px, py, pa ] = pts[ i ];
			const la = pa + side * ( 0.55 + rng.next() * 0.5 ) + Math.PI * 0.08 * side;
			const L = 110 + rng.next() * 70;
			const tx = px + Math.cos( la ) * L, ty = py + Math.sin( la ) * L + L * 0.35;
			const h = 88 + ( rng.next() - 0.5 ) * 14, l = 30 + ( rng.next() - 0.5 ) * 12;
			const gr = ctx.createLinearGradient( px, py, tx, ty );
			gr.addColorStop( 0, hsl( h, 50, l - 4 ) ); gr.addColorStop( 1, hsl( h - 6, 55, l + 8 ) );
			ctx.fillStyle = gr;
			lens( ctx, px, py, tx, ty, L * 0.16, side * L * 0.12, 0.35 ); ctx.fill();
			ctx.strokeStyle = hsl( h - 10, 30, l + 18, 0.4 ); ctx.lineWidth = 1;
			ctx.beginPath(); ctx.moveTo( px, py ); ctx.lineTo( ( px + tx ) / 2, ( py + ty ) / 2 ); ctx.stroke();
			side = - side;

		}

	}

	ctx.fillStyle = hsl( 72, 38, 42 ); ctx.fillRect( 0, 0, 8, H );
	return canvasToTexture( c, { grain: 6, seed } );

}

// ---------------------------------------------------------------------------
// Lily pad 256x256
// ---------------------------------------------------------------------------
export function lilyPadTexture( seed = 71 ) {

	const S = 256;
	const [ c, ctx ] = cv( S, S );
	const g = ctx.createRadialGradient( 128, 128, 4, 128, 128, 122 );
	g.addColorStop( 0, '#4f8f35' ); g.addColorStop( 0.85, '#2e6a24' ); g.addColorStop( 1, '#6b3a2a' );
	ctx.fillStyle = g;
	ctx.beginPath(); ctx.moveTo( 128, 128 ); ctx.arc( 128, 128, 122, - Math.PI / 2 + 0.16, - Math.PI / 2 - 0.16 + Math.PI * 2 ); ctx.closePath(); ctx.fill();
	ctx.strokeStyle = 'rgba(170,215,130,0.35)'; ctx.lineWidth = 1.5;
	for ( let i = 0; i < 22; i ++ ) {

		const a = - Math.PI / 2 + 0.3 + i * ( Math.PI * 2 - 0.6 ) / 21;
		ctx.beginPath(); ctx.moveTo( 128, 128 ); ctx.lineTo( 128 + Math.cos( a ) * 115, 128 + Math.sin( a ) * 115 ); ctx.stroke();

	}

	return canvasToTexture( c, { grain: 8, seed } );

}

// ---------------------------------------------------------------------------
// Bark & trunk textures (tileable)
// ---------------------------------------------------------------------------
export function barkTexture( seed = 81, { base = [ 92, 78, 64 ], dark = [ 40, 32, 26 ] } = {} ) {

	const W = 512, H = 512;
	const [ c, ctx ] = cv( W, H );
	const rng = new RNG( seed );
	ctx.fillStyle = `rgb(${base})`; ctx.fillRect( 0, 0, W, H );
	for ( let i = 0; i < 260; i ++ ) {

		const x = rng.next() * W, y = rng.next() * H, len = 40 + rng.next() * 200;
		const w = 1 + rng.next() * 4;
		const shade = rng.next();
		ctx.strokeStyle = shade < 0.6 ? `rgba(${dark},${0.35 + rng.next() * 0.4})` : `rgba(255,250,240,${0.05 + rng.next() * 0.08})`;
		ctx.lineWidth = w;
		for ( const ox of [ - W, 0, W ] ) for ( const oy of [ - H, 0, H ] ) {

			ctx.beginPath();
			let px = x + ox, py = y + oy;
			ctx.moveTo( px, py );
			for ( let s = 0; s < 8; s ++ ) {

				px += ( rng.next() - 0.5 ) * 6; py += len / 8;
				ctx.lineTo( px, py );

			}

			ctx.stroke();

		}

	}

	return canvasToTexture( c, { dilate: false, repeat: true, grain: 18, seed } );

}

export function palmTrunkTexture( seed = 91 ) {

	const W = 256, H = 256;
	const [ c, ctx ] = cv( W, H );
	const rng = new RNG( seed );
	ctx.fillStyle = 'rgb(150,140,124)'; ctx.fillRect( 0, 0, W, H );
	for ( let y = 0; y < H; y += 32 ) {

		ctx.fillStyle = 'rgba(70,62,52,0.55)';
		ctx.beginPath(); ctx.moveTo( 0, y );
		for ( let x = 0; x <= W; x += 16 ) ctx.lineTo( x, y + 3 * Math.sin( x / W * Math.PI * 2 * 2 + y ) );
		for ( let x = W; x >= 0; x -= 16 ) ctx.lineTo( x, y + 7 + 3 * Math.sin( x / W * Math.PI * 2 * 2 + y ) );
		ctx.fill();
		ctx.fillStyle = 'rgba(255,250,235,0.12)';
		ctx.fillRect( 0, y + 8, W, 3 );

	}

	for ( let i = 0; i < 400; i ++ ) {

		ctx.fillStyle = `rgba(60,55,45,${rng.next() * 0.2})`;
		ctx.fillRect( rng.next() * W, rng.next() * H, 1 + rng.next() * 2, 4 + rng.next() * 18 );

	}

	return canvasToTexture( c, { dilate: false, repeat: true, grain: 16, seed } );

}

// ---------------------------------------------------------------------------
// Butterfly wings atlas 512x256: left = morpho blue, right = sunset orange
// ---------------------------------------------------------------------------
export function butterflyTexture() {

	const W = 512, H = 256;
	const [ c, ctx ] = cv( W, H );
	const wing = ( ox, inner, outer, edge, spots ) => {

		ctx.save(); ctx.translate( ox, 0 );
		const path = () => {

			ctx.beginPath();
			ctx.moveTo( 6, 120 );
			ctx.bezierCurveTo( 40, 10, 200, - 10, 246, 30 );
			ctx.bezierCurveTo( 250, 80, 200, 120, 150, 128 );
			ctx.bezierCurveTo( 210, 160, 220, 230, 150, 246 );
			ctx.bezierCurveTo( 90, 250, 30, 200, 6, 136 );
			ctx.closePath();

		};

		path();
		const g = ctx.createRadialGradient( 20, 128, 8, 60, 128, 230 );
		g.addColorStop( 0, inner ); g.addColorStop( 0.7, outer ); g.addColorStop( 1, edge );
		ctx.fillStyle = g; ctx.fill();
		ctx.save(); path(); ctx.clip();
		ctx.strokeStyle = edge; ctx.lineWidth = 22; path(); ctx.stroke();
		ctx.fillStyle = spots;
		for ( let i = 0; i < 7; i ++ ) {

			ctx.beginPath(); ctx.arc( 200 - i * 8 + ( i % 2 ) * 18, 40 + i * 28, 5, 0, Math.PI * 2 ); ctx.fill();

		}

		ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2;
		for ( let i = 0; i < 6; i ++ ) {

			ctx.beginPath(); ctx.moveTo( 8, 128 ); ctx.lineTo( 240 - i * 14, 30 + i * 40 ); ctx.stroke();

		}

		ctx.restore(); ctx.restore();

	};

	wing( 0, '#7fe9ff', '#1f7bff', '#05122e', 'rgba(255,255,255,0.85)' );
	wing( 256, '#ffd27a', '#ff7a1a', '#1d0d05', 'rgba(255,255,255,0.9)' );
	return canvasToTexture( c, { grain: 4 } );

}

// ---------------------------------------------------------------------------
// Water normal map (tileable, analytic sum of waves)
// ---------------------------------------------------------------------------
export function waterNormalTexture( seed = 101, S = 512 ) {

	const it = waterNormalTextureSteps( seed, S );
	let r = it.next();
	while ( ! r.done ) r = it.next();
	return r.value;

}

// generator form: yields every 128 rows (the page stays responsive while it runs)
export function* waterNormalTextureSteps( seed = 101, S = 512 ) {

	const rng = new RNG( seed );
	const waves = [];
	for ( let i = 0; i < 28; i ++ ) {

		const kx = rng.int( - 9, 9 ), ky = rng.int( - 9, 9 );
		if ( kx === 0 && ky === 0 ) continue;
		const k = Math.hypot( kx, ky );
		waves.push( [ kx, ky, 1 / Math.pow( k, 1.3 ), rng.next() * Math.PI * 2 ] );

	}

	// flat arrays instead of destructuring in the inner loop (same arithmetic,
	// same result, several times faster: this runs 512 x 512 x 27 times)
	const nw = waves.length;
	const W = new Float64Array( nw * 4 );
	waves.forEach( ( w, i ) => W.set( w, i * 4 ) );
	const data = new Uint8Array( S * S * 4 );
	for ( let y = 0; y < S; y ++ ) {

		for ( let x = 0; x < S; x ++ ) {

			let dx = 0, dy = 0;
			const u = x / S * Math.PI * 2, v = y / S * Math.PI * 2;
			for ( let i = 0; i < nw * 4; i += 4 ) {

				const kx = W[ i ], ky = W[ i + 1 ];
				const c = Math.cos( kx * u + ky * v + W[ i + 3 ] ) * W[ i + 2 ];
				dx += c * kx; dy += c * ky;

			}

			const s = 0.11;
			let nx = - dx * s, ny = - dy * s, nz = 1;
			const l = Math.hypot( nx, ny, nz );
			const o = ( y * S + x ) * 4;
			data[ o ] = ( nx / l * 0.5 + 0.5 ) * 255;
			data[ o + 1 ] = ( ny / l * 0.5 + 0.5 ) * 255;
			data[ o + 2 ] = ( nz / l * 0.5 + 0.5 ) * 255;
			data[ o + 3 ] = 255;

		}

		if ( ( y & 127 ) === 127 ) yield;

	}

	const t = new THREE.DataTexture( data, S, S, THREE.RGBAFormat );
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.generateMipmaps = true;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.magFilter = THREE.LinearFilter;
	t.anisotropy = maxAniso;
	t.needsUpdate = true;
	return t;

}

// Soft round sprite for particles
export function softSpriteTexture( S = 128 ) {

	const [ c, ctx ] = cv( S, S );
	const g = ctx.createRadialGradient( S / 2, S / 2, 0, S / 2, S / 2, S / 2 );
	g.addColorStop( 0, 'rgba(255,255,255,1)' );
	g.addColorStop( 0.35, 'rgba(255,255,255,0.55)' );
	g.addColorStop( 1, 'rgba(255,255,255,0)' );
	ctx.fillStyle = g; ctx.fillRect( 0, 0, S, S );
	const t = new THREE.CanvasTexture( c );
	t.colorSpace = THREE.NoColorSpace;
	return t;

}
