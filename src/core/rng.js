import { createNoise2D, createNoise3D } from 'simplex-noise';

// Deterministic PRNG so the garden grows identically on every load.
export function mulberry32( seed ) {

	let s = seed >>> 0;
	return function () {

		s = ( s + 0x6D2B79F5 ) | 0;
		let t = Math.imul( s ^ ( s >>> 15 ), 1 | s );
		t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t;
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	};

}

export class RNG {

	constructor( seed = 1 ) {

		this.f = mulberry32( seed );

	}

	next() {

		return this.f();

	}

	range( a, b ) {

		return a + ( b - a ) * this.f();

	}

	int( a, b ) {

		return Math.floor( this.range( a, b + 1 ) );

	}

	pick( arr ) {

		return arr[ Math.floor( this.f() * arr.length ) ];

	}

	sign() {

		return this.f() < 0.5 ? - 1 : 1;

	}

	chance( p ) {

		return this.f() < p;

	}

	gauss() {

		let u = 0, v = 0;
		while ( u === 0 ) u = this.f();
		while ( v === 0 ) v = this.f();
		return Math.sqrt( - 2.0 * Math.log( u ) ) * Math.cos( 2.0 * Math.PI * v );

	}

}

const noiseRng = mulberry32( 1337 );
export const noise2 = createNoise2D( noiseRng );
export const noise3 = createNoise3D( noiseRng );

export function fbm2( x, z, oct = 4, lac = 2.0, gain = 0.5 ) {

	let a = 1, f = 1, s = 0, n = 0;
	for ( let i = 0; i < oct; i ++ ) {

		s += a * noise2( x * f, z * f );
		n += a;
		a *= gain;
		f *= lac;

	}

	return s / n;

}

export const clamp = ( x, a, b ) => Math.min( b, Math.max( a, x ) );
export const lerp = ( a, b, t ) => a + ( b - a ) * t;
export const smoothstep = ( a, b, x ) => {

	const t = clamp( ( x - a ) / ( b - a ), 0, 1 );
	return t * t * ( 3 - 2 * t );

};

// Fisher-Yates shuffle (deterministic with rng)
export function shuffle( arr, rng ) {

	for ( let i = arr.length - 1; i > 0; i -- ) {

		const j = Math.floor( rng.next() * ( i + 1 ) );
		const t = arr[ i ]; arr[ i ] = arr[ j ]; arr[ j ] = t;

	}

	return arr;

}

// Simple spatial hash for Poisson-like rejection sampling.
export class SpatialHash {

	constructor( cell = 2 ) {

		this.cell = cell;
		this.map = new Map();
		this.maxR = 0;

	}

	key( ix, iz ) {

		return ix * 73856093 ^ iz * 19349663;

	}

	add( x, z, r ) {

		const ix = Math.floor( x / this.cell ), iz = Math.floor( z / this.cell );
		const k = this.key( ix, iz );
		this.maxR = Math.max( this.maxR, r );
		let list = this.map.get( k );
		if ( ! list ) this.map.set( k, list = [] );
		list.push( x, z, r );

	}

	// true if a point at (x,z) with radius r would not overlap anything
	free( x, z, r ) {

		const reach = Math.ceil( ( r + this.maxR ) / this.cell );
		const ix = Math.floor( x / this.cell ), iz = Math.floor( z / this.cell );
		for ( let a = - reach; a <= reach; a ++ ) {

			for ( let b = - reach; b <= reach; b ++ ) {

				const list = this.map.get( this.key( ix + a, iz + b ) );
				if ( ! list ) continue;
				for ( let i = 0; i < list.length; i += 3 ) {

					const dx = list[ i ] - x, dz = list[ i + 1 ] - z, rr = list[ i + 2 ] + r;
					if ( dx * dx + dz * dz < rr * rr ) return false;

				}

			}

		}

		return true;

	}

}
