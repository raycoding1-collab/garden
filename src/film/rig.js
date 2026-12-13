import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Camera rig for the film: smooth splines with constant perceived speed,
// eased starts and stops, and a faint organic drift.
// ---------------------------------------------------------------------------

const v3 = ( a ) => new THREE.Vector3( a[ 0 ], a[ 1 ], a[ 2 ] );

// Velocity profile: smooth (cosine) ramp-in over `ein`, ramp-out over `eout`,
// constant in between. The returned function maps 0..1 time to 0..1 distance.
export function makeEase( ein = 0.25, eout = 0.25 ) {

	const N = 2048, cum = new Float64Array( N + 1 );
	const vel = ( k ) => {

		let v = 1;
		if ( ein > 0 && k < ein ) v *= 0.5 - 0.5 * Math.cos( Math.PI * k / ein );
		if ( eout > 0 && k > 1 - eout ) v *= 0.5 - 0.5 * Math.cos( Math.PI * ( 1 - k ) / eout );
		return v;

	};

	for ( let i = 1; i <= N; i ++ ) cum[ i ] = cum[ i - 1 ] + ( vel( ( i - 0.5 ) / N ) ) / N;
	const total = cum[ N ];
	return ( k ) => {

		k = Math.min( 1, Math.max( 0, k ) );
		const x = k * N, i = Math.min( N - 1, Math.floor( x ) ), f = x - i;
		return ( cum[ i ] + ( cum[ i + 1 ] - cum[ i ] ) * f ) / total;

	};

}

function curve( pts ) {

	if ( pts.length === 1 ) return { getPointAt: ( _, out ) => out.copy( pts[ 0 ] ), getLength: () => 0 };
	if ( pts.length === 2 ) return new THREE.LineCurve3( pts[ 0 ], pts[ 1 ] );
	const c = new THREE.CatmullRomCurve3( pts, false, 'centripetal' );
	c.arcLengthDivisions = 2000;
	return c;

}

// smooth deterministic noise from a few incommensurate sines
const drift = ( t, seed ) =>
	Math.sin( t * 0.37 + seed * 1.7 ) * 0.5 + Math.sin( t * 0.61 + seed * 3.1 ) * 0.3 + Math.sin( t * 1.13 + seed * 5.3 ) * 0.2;

/**
 * A shot: keyframes of camera position (p), look-at target (t) and optional fov.
 * Positions and targets each travel at constant speed along their own spline.
 */
export class Shot {

	constructor( def ) {

		Object.assign( this, def );
		this.pos = curve( def.p.map( v3 ) );
		this.tgt = curve( def.t.map( v3 ) );
		this.ease = makeEase( ...( def.ease || [ 0.2, 0.2 ] ) );
		this.fovs = def.fov === undefined ? [ 50 ] : ( Array.isArray( def.fov ) ? def.fov : [ def.fov ] );
		this.driftAmp = def.drift === undefined ? 0.035 : def.drift;
		this.roll = def.roll || 0;
		this.seed = def.seed || 1;

	}

	// camera pose at local time u (seconds into the shot)
	pose( u, out = {} ) {

		const k = u / this.dur;
		const e = this.ease( k );
		out.p = out.p || new THREE.Vector3();
		out.t = out.t || new THREE.Vector3();
		this.pos.getPointAt( e, out.p );
		this.tgt.getPointAt( e, out.t );
		// fov: smooth interpolation between keys over the eased parameter
		const f = this.fovs;
		if ( f.length === 1 ) out.fov = f[ 0 ];
		else {

			const x = e * ( f.length - 1 ), i = Math.min( f.length - 2, Math.floor( x ) ), w = x - i;
			const s = w * w * ( 3 - 2 * w );
			out.fov = f[ i ] + ( f[ i + 1 ] - f[ i ] ) * s;

		}

		// faint operator drift (scaled by the distance to the target so wides stay steady)
		const a = this.driftAmp;
		if ( a > 0 ) {

			const T = u + this.seed * 17.0;
			out.p.x += a * drift( T, 1 + this.seed );
			out.p.y += a * 0.7 * drift( T, 2 + this.seed );
			out.p.z += a * drift( T, 3 + this.seed );
			const d = out.p.distanceTo( out.t );
			const r = a * 0.6 * d / 10;
			out.t.x += r * drift( T * 0.8, 4 + this.seed );
			out.t.y += r * 0.6 * drift( T * 0.8, 5 + this.seed );
			out.t.z += r * drift( T * 0.8, 6 + this.seed );

		}

		out.roll = typeof this.roll === 'function' ? this.roll( k ) : this.roll;
		return out;

	}

}

// Halton sequence for sub-pixel jitter
export function halton( i, b ) {

	let f = 1, r = 0;
	while ( i > 0 ) {

		f /= b; r += f * ( i % b ); i = Math.floor( i / b );

	}

	return r;

}
