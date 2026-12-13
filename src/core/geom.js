import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const _v = new THREE.Vector3(), _t = new THREE.Vector3(), _n = new THREE.Vector3(), _b = new THREE.Vector3();

export function ensureAttr( g, name, size, fill = 0 ) {

	if ( g.getAttribute( name ) ) return g;
	const n = g.getAttribute( 'position' ).count;
	const a = new Float32Array( n * size ).fill( fill );
	g.setAttribute( name, new THREE.BufferAttribute( a, size ) );
	return g;

}

/**
 * Merge geometries after normalising their attribute sets.
 * keep: attribute names to keep (others are dropped)
 */
export function merge( list, keep = [ 'position', 'normal', 'uv', 'aFlex' ] ) {

	const prepared = [];
	const anyIndexed = list.some( g => g.index );
	for ( let g of list ) {

		if ( ! g ) continue;
		if ( anyIndexed && ! g.index ) {

			const n = g.getAttribute( 'position' ).count;
			const idx = new Uint32Array( n );
			for ( let i = 0; i < n; i ++ ) idx[ i ] = i;
			g.setIndex( new THREE.BufferAttribute( idx, 1 ) );

		}

		for ( const k of Object.keys( g.attributes ) ) if ( ! keep.includes( k ) ) g.deleteAttribute( k );
		if ( keep.includes( 'aFlex' ) ) ensureAttr( g, 'aFlex', 1, 0 );
		if ( keep.includes( 'uv' ) ) ensureAttr( g, 'uv', 2, 0 );
		if ( keep.includes( 'color' ) ) ensureAttr( g, 'color', 3, 1 );
		if ( keep.includes( 'normal' ) && ! g.getAttribute( 'normal' ) ) g.computeVertexNormals();
		g.morphAttributes = {};
		prepared.push( g );

	}

	return mergeGeometries( prepared, false );

}

/**
 * Tube with varying radius along a polyline. Parallel-transport frames.
 * radius: number[] (per point) ; returns indexed geometry with uv.y in metres.
 */
export function taperedTube( pts, radius, radial = 8, { flex = null, capEnd = true, uScale = 1, vScale = 1, color = null } = {} ) {

	const n = pts.length;
	const pos = [], nor = [], uv = [], fl = [], col = [];
	const tangents = [], normals = [], binormals = [];
	for ( let i = 0; i < n; i ++ ) {

		const t = new THREE.Vector3();
		if ( i === 0 ) t.subVectors( pts[ 1 ], pts[ 0 ] );
		else if ( i === n - 1 ) t.subVectors( pts[ n - 1 ], pts[ n - 2 ] );
		else t.subVectors( pts[ i + 1 ], pts[ i - 1 ] );
		tangents.push( t.normalize() );

	}

	// initial normal
	const t0 = tangents[ 0 ];
	const up = Math.abs( t0.y ) < 0.9 ? new THREE.Vector3( 0, 1, 0 ) : new THREE.Vector3( 1, 0, 0 );
	let N = new THREE.Vector3().crossVectors( t0, up ).normalize();
	for ( let i = 0; i < n; i ++ ) {

		if ( i > 0 ) {

			const axis = _v.crossVectors( tangents[ i - 1 ], tangents[ i ] );
			const s = axis.length();
			if ( s > 1e-6 ) {

				axis.divideScalar( s );
				const ang = Math.acos( THREE.MathUtils.clamp( tangents[ i - 1 ].dot( tangents[ i ] ), - 1, 1 ) );
				N = N.clone().applyAxisAngle( axis, ang );

			}

		}

		normals.push( N.clone() );
		binormals.push( new THREE.Vector3().crossVectors( tangents[ i ], N ).normalize() );

	}

	let len = 0;
	for ( let i = 0; i < n; i ++ ) {

		if ( i > 0 ) len += pts[ i ].distanceTo( pts[ i - 1 ] );
		const r = Array.isArray( radius ) ? radius[ i ] : radius;
		for ( let j = 0; j <= radial; j ++ ) {

			const a = j / radial * Math.PI * 2;
			const ca = Math.cos( a ), sa = Math.sin( a );
			_n.copy( normals[ i ] ).multiplyScalar( ca ).addScaledVector( binormals[ i ], sa );
			pos.push( pts[ i ].x + _n.x * r, pts[ i ].y + _n.y * r, pts[ i ].z + _n.z * r );
			nor.push( _n.x, _n.y, _n.z );
			uv.push( j / radial * uScale, len * vScale );
			fl.push( flex ? flex[ i ] : 0 );
			if ( color ) col.push( ...color[ i ] );

		}

	}

	const idx = [];
	for ( let i = 0; i < n - 1; i ++ ) {

		for ( let j = 0; j < radial; j ++ ) {

			const a = i * ( radial + 1 ) + j, b = a + radial + 1;
			idx.push( a, b, a + 1, b, b + 1, a + 1 );

		}

	}

	if ( capEnd ) {

		const r = Array.isArray( radius ) ? radius[ n - 1 ] : radius;
		if ( r > 0.001 ) {

			const c = pos.length / 3;
			const p = pts[ n - 1 ], t = tangents[ n - 1 ];
			pos.push( p.x, p.y, p.z ); nor.push( t.x, t.y, t.z ); uv.push( 0.5, len * vScale ); fl.push( flex ? flex[ n - 1 ] : 0 );
			if ( color ) col.push( ...color[ n - 1 ] );
			const base = ( n - 1 ) * ( radial + 1 );
			for ( let j = 0; j < radial; j ++ ) idx.push( base + j, base + j + 1, c );

		}

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'normal', new THREE.Float32BufferAttribute( nor, 3 ) );
	g.setAttribute( 'uv', new THREE.Float32BufferAttribute( uv, 2 ) );
	g.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( fl, 1 ) );
	if ( color ) g.setAttribute( 'color', new THREE.Float32BufferAttribute( col, 3 ) );
	g.setIndex( idx );
	return g;

}

/**
 * Arching frond strip (palm / fern). Base at origin, grows along +X, arching under gravity.
 * Cross-section is a shallow V (fold). uv: u across (0..1), v along (0..1).
 */
export function frondGeometry( { segs = 14, length = 1, width = 0.22, start = 0.9, droop = 1.6, fold = 0.35, twist = 0.0, widthPow = 0.7, flexPow = 1.4 } = {} ) {

	const pos = [], uv = [], fl = [];
	let x = 0, y = 0;
	const ds = length / segs;
	for ( let i = 0; i <= segs; i ++ ) {

		const t = i / segs;
		const a = start - droop * Math.pow( t, 1.6 );
		if ( i > 0 ) {

			const am = start - droop * Math.pow( ( i - 0.5 ) / segs, 1.6 );
			x += Math.cos( am ) * ds; y += Math.sin( am ) * ds;

		}

		const w = width * Math.pow( Math.sin( Math.PI * Math.min( 1, 0.04 + t * 0.98 ) ), widthPow );
		const upx = - Math.sin( a ), upy = Math.cos( a );
		const tw = twist * t;
		const ct = Math.cos( fold + tw ), st = Math.sin( fold + tw );
		const ct2 = Math.cos( fold - tw ), st2 = Math.sin( fold - tw );
		// left, spine, right
		pos.push( x + upx * w * st, y + upy * w * st, - w * ct );
		pos.push( x, y, 0 );
		pos.push( x + upx * w * st2, y + upy * w * st2, w * ct2 );
		uv.push( 0, t, 0.5, t, 1, t );
		const f = Math.pow( t, flexPow );
		fl.push( f, f, f );

	}

	const idx = [];
	for ( let i = 0; i < segs; i ++ ) {

		const a = i * 3;
		idx.push( a, a + 3, a + 1, a + 1, a + 3, a + 4 );
		idx.push( a + 1, a + 4, a + 2, a + 2, a + 4, a + 5 );

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'uv', new THREE.Float32BufferAttribute( uv, 2 ) );
	g.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( fl, 1 ) );
	g.setIndex( idx );
	g.computeVertexNormals();
	return g;

}

/**
 * Leaf blade grid. Spine along +Z from the attach point, blade width along X, facing +Y.
 * attachV: texture v of the petiole attach point. curl: downward bend (rad) over the length.
 */
export function bladeGeometry( { w = 1, h = 1, sx = 6, sy = 8, attachV = 0.12, curl = 0.8, cup = - 0.12, flexBase = 0.3 } = {} ) {

	const pos = [], uv = [], fl = [];
	for ( let j = 0; j <= sy; j ++ ) {

		const v = j / sy;
		const s = ( v - attachV ) * h; // signed distance along the spine
		// spine position: bends downward as s grows (positive side) and slightly down for the basal lobes
		const k = s >= 0 ? curl / Math.max( 0.01, h * ( 1 - attachV ) ) : 0.6 / Math.max( 0.01, h * attachV );
		const ang = k * Math.abs( s );
		let zz, yy;
		if ( ang < 1e-4 ) {

			zz = s; yy = 0;

		} else {

			const R = Math.abs( s ) / ang;
			zz = Math.sign( s ) * R * Math.sin( ang );
			yy = - R * ( 1 - Math.cos( ang ) );

		}

		for ( let i = 0; i <= sx; i ++ ) {

			const u = i / sx;
			const xx = ( u - 0.5 ) * w;
			const c = cup * ( ( u - 0.5 ) * 2 ) * ( ( u - 0.5 ) * 2 ) * w * 0.5;
			pos.push( xx, yy + c, zz );
			uv.push( u, v );
			fl.push( flexBase + ( 1 - flexBase ) * Math.min( 1, Math.abs( s ) / h * 1.4 ) );

		}

	}

	const idx = [];
	for ( let j = 0; j < sy; j ++ ) {

		for ( let i = 0; i < sx; i ++ ) {

			const a = j * ( sx + 1 ) + i, b = a + sx + 1;
			idx.push( a, a + 1, b, a + 1, b + 1, b );

		}

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'uv', new THREE.Float32BufferAttribute( uv, 2 ) );
	g.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( fl, 1 ) );
	g.setIndex( idx );
	g.computeVertexNormals();
	return g;

}

/**
 * Simple quad card centred at origin in the XY plane (normal +Z), bottom at y=0 if bottom=true.
 */
export function cardGeometry( w = 1, h = 1, { bottom = false, flex = [ 0, 1 ] } = {} ) {

	const y0 = bottom ? 0 : - h / 2, y1 = y0 + h;
	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( [ - w / 2, y0, 0, w / 2, y0, 0, w / 2, y1, 0, - w / 2, y1, 0 ], 3 ) );
	g.setAttribute( 'normal', new THREE.Float32BufferAttribute( [ 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1 ], 3 ) );
	g.setAttribute( 'uv', new THREE.Float32BufferAttribute( [ 0, 0, 1, 0, 1, 1, 0, 1 ], 2 ) );
	g.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( [ flex[ 0 ], flex[ 0 ], flex[ 1 ], flex[ 1 ] ], 1 ) );
	g.setIndex( [ 0, 1, 2, 0, 2, 3 ] );
	return g;

}

// Quadratic bezier sampled into n+1 points
export function bezierPts( p0, p1, p2, n ) {

	const out = [];
	for ( let i = 0; i <= n; i ++ ) {

		const t = i / n, a = ( 1 - t ) * ( 1 - t ), b = 2 * ( 1 - t ) * t, c = t * t;
		out.push( new THREE.Vector3(
			a * p0.x + b * p1.x + c * p2.x,
			a * p0.y + b * p1.y + c * p2.y,
			a * p0.z + b * p1.z + c * p2.z ) );

	}

	return out;

}

export function cubicPts( p0, p1, p2, p3, n ) {

	const out = [];
	for ( let i = 0; i <= n; i ++ ) {

		const t = i / n, it = 1 - t;
		const a = it * it * it, b = 3 * it * it * t, c = 3 * it * t * t, d = t * t * t;
		out.push( new THREE.Vector3(
			a * p0.x + b * p1.x + c * p2.x + d * p3.x,
			a * p0.y + b * p1.y + c * p2.y + d * p3.y,
			a * p0.z + b * p1.z + c * p2.z + d * p3.z ) );

	}

	return out;

}

export { _t, _b };
