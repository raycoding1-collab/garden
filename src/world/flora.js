import * as THREE from 'three';
import { A, B, LAGOON, ISLAND, WALK, ellD, lagoonSD, lagoonR, roofH } from '../core/config.js';
import { RNG, SpatialHash, fbm2, noise2, noise3, smoothstep, shuffle } from '../core/rng.js';
import { GLSL_NOISE, GLSL_BUMP } from '../core/glsl.js';
import { makeFoliage, setupFoliageMesh, registerFoliage } from '../core/materials.js';
import { taperedTube, frondGeometry, bladeGeometry, cubicPts, merge } from '../core/geom.js';
import * as TX from '../core/textures.js';
import { heightAt, slopeAt, pathAt, mountainRaw, distToCascade } from './terrain.js';
import { COLUMN_SPOTS, islandRim, islandTopY, walkPoint, STREAM_ANGLES } from './structures.js';
import { BACK_GAP } from './water.js';
import { splitInstanced, gridKey } from '../engine/cull.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _c = new THREE.Color();

// ---------------------------------------------------------------------------
// Tree fern trunk: fibrous root mantle with a lattice of old frond-base scars
// ---------------------------------------------------------------------------
function treeFernTrunkMaterial( map ) {

	const mat = new THREE.MeshStandardMaterial( { map, roughness: 0.95 } );
	mat.onBeforeCompile = ( s ) => {

		s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nvarying vec3 vTP;' )
			.replace( '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;' );
		s.fragmentShader = s.fragmentShader.replace( '#include <common>', `#include <common>
				varying vec3 vTP;
				float tH = 0.0;
				${GLSL_NOISE}
				${GLSL_BUMP}` )
			.replace( '#include <map_fragment>', /* glsl */`
				vec2 tu = vMapUv;
				vec2 g = vec2( tu.x * 6.0 + tu.y * 2.6, tu.x * 6.0 - tu.y * 2.6 );
				vec2 gf = fract( g ) - 0.5;
				float present = step( 0.3, hash12( floor( g ) ) );
				vec2 jit = ( hash22( floor( g ) + 3.0 ) - 0.5 ) * 0.22;
				float sc = length( ( gf + jit + ( vec2( vnoise( g * 2.3 ), vnoise( g * 2.3 + 5.0 ) ) - 0.5 ) * 0.25 ) * vec2( 1.25, 0.85 ) );
				float scar = ( 1.0 - smoothstep( 0.12, 0.22, sc ) ) * present;
				float rim = smoothstep( 0.1, 0.18, sc ) * ( 1.0 - smoothstep( 0.2, 0.3, sc ) ) * present;
				float hairN = vnoise( vec2( tu.x * 90.0, tu.y * 22.0 ) ) * 0.6 + vnoise( vec2( tu.x * 230.0, tu.y * 55.0 ) ) * 0.4;
				vec3 col = mix( vec3( 0.014, 0.01, 0.008 ), vec3( 0.075, 0.045, 0.025 ), hairN * hairN );
				col *= 0.7 + 0.6 * vnoise3( vTP * 1.3 );
				col = mix( col, vec3( 0.085, 0.07, 0.055 ), scar * 0.6 );
				col = mix( col, vec3( 0.02, 0.015, 0.011 ), rim * 0.35 );
				float mo = smoothstep( 0.55, 0.75, vnoise3( vTP * 2.5 ) ) * ( 1.0 - smoothstep( 0.6, 2.4, tu.y ) );
				col = mix( col, vec3( 0.055, 0.09, 0.022 ), mo * 0.75 );
				diffuseColor.rgb = col;
				tH = scar * 0.012 - rim * 0.006 + hairN * 0.014 + vnoise3( vTP * 7.0 ) * 0.02;` )
			.replace( '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
				normal = perturbNormalH( - vViewPosition, normal, tH );` );

	};

	mat.customProgramCacheKey = () => 'treefern-trunk-v1';
	return mat;

}

// ---------------------------------------------------------------------------
// Instanced batch helper
// ---------------------------------------------------------------------------
class Batch {

	constructor( name, geo, foliage, { cast = true, receive = true } = {} ) {

		this.name = name; this.geo = geo; this.f = foliage; this.items = [];
		this.cast = cast; this.receive = receive;

	}

	add( pos, yaw = 0, scale = 1, { roll = 0, tilt = 0, color = null, sy = null } = {} ) {

		this.items.push( [ pos.x, pos.y, pos.z, yaw, scale, roll, tilt, color ? color.r : 1, color ? color.g : 1, color ? color.b : 1, sy === null ? scale : sy ] );

	}

	build( rng ) {

		if ( ! this.items.length ) return null;
		shuffle( this.items, rng );
		const mesh = new THREE.InstancedMesh( this.geo, this.f.mat, this.items.length );
		let hasColor = false;
		this.items.forEach( ( it, i ) => {

			_e.set( it[ 5 ], it[ 3 ], it[ 6 ], 'YZX' );
			_q.setFromEuler( _e );
			_s.set( it[ 4 ], it[ 10 ], it[ 4 ] );
			_m.compose( _p.set( it[ 0 ], it[ 1 ], it[ 2 ] ), _q, _s );
			mesh.setMatrixAt( i, _m );
			if ( it[ 7 ] !== 1 || it[ 8 ] !== 1 || it[ 9 ] !== 1 ) hasColor = true;

		} );
		if ( hasColor ) this.items.forEach( ( it, i ) => mesh.setColorAt( i, _c.setRGB( it[ 7 ], it[ 8 ], it[ 9 ] ) ) );
		setupFoliageMesh( mesh, this.f, { cast: this.cast, receive: this.receive } );
		mesh.name = this.name;
		mesh.userData.fullCount = this.items.length;
		mesh.computeBoundingSphere();
		return mesh;

	}

}

// ---------------------------------------------------------------------------
// Placement rules
// ---------------------------------------------------------------------------
function walkwayDist( x, z ) {

	const q = Math.sqrt( ( ( x - WALK.x ) / WALK.rx ) ** 2 + ( ( z - WALK.z ) / WALK.rz ) ** 2 );
	return Math.abs( q - 1 ) * ( WALK.rx + WALK.rz ) * 0.5;

}

function nearColumn( x, z, r ) {

	for ( const [ cx, cz ] of COLUMN_SPOTS ) if ( ( x - cx ) ** 2 + ( z - cz ) ** 2 < r * r ) return true;
	return false;

}

function bedOK( x, z, { path = 0.22, lagoon = 1.1, slope = 0.55, edge = 0.955, col = 1.6, casc = 1.6 } = {} ) {

	if ( ellD( x, z ) > edge ) return false;
	if ( pathAt( x, z ) > path ) return false;
	if ( lagoonSD( x, z ) < lagoon ) return false;
	if ( slopeAt( x, z ) > slope ) return false;
	if ( nearColumn( x, z, col ) ) return false;
	if ( distToCascade( x, z )[ 0 ] < casc ) return false;
	// pier / front plaza area
	if ( Math.abs( x ) < 3.6 && z > 12 && z < 24 ) return false;
	return true;

}

function scatter( rng, count, tries, accept, minDist, hash = new SpatialHash( 2 ) ) {

	const it = scatterSteps( rng, count, tries, accept, minDist, hash );
	let r = it.next();
	while ( ! r.done ) r = it.next();
	return r.value;

}

// the same, yielding every few thousand tries (the big beds take 100k+ tries)
function* scatterSteps( rng, count, tries, accept, minDist, hash = new SpatialHash( 2 ) ) {

	const out = [];
	for ( let t = 0; t < tries && out.length < count; t ++ ) {

		if ( ( t & 4095 ) === 4095 ) yield;
		const x = rng.range( - A, A ), z = rng.range( - B, B );
		const r = typeof minDist === 'function' ? minDist( x, z ) : minDist;
		if ( ! accept( x, z ) ) continue;
		if ( ! hash.free( x, z, r ) ) continue;
		hash.add( x, z, r );
		out.push( [ x, z ] );

	}

	return out;

}

function islandScatter( rng, count, rMin, rMax, minDist, hash ) {

	const out = [];
	for ( let t = 0; t < count * 40 && out.length < count; t ++ ) {

		const th = rng.next() * Math.PI * 2;
		const rim = islandRim( th );
		const r = Math.sqrt( rng.range( ( rMin / rim ) ** 2, ( Math.min( rMax, rim - 0.5 ) / rim ) ** 2 ) ) * rim;
		const x = ISLAND.x + Math.cos( th ) * r, z = ISLAND.z + Math.sin( th ) * r;
		if ( ! hash.free( x, z, minDist ) ) continue;
		hash.add( x, z, minDist );
		out.push( [ x, z, islandTopY( r, th ), th, r ] );

	}

	return out;

}

// ---------------------------------------------------------------------------
// Geometry generators
// ---------------------------------------------------------------------------
function fernClumpGeo( rng, { fronds = 14, start = [ 0.8, 1.3 ], droop = [ 1.6, 2.3 ], width = 0.13, len = [ 0.75, 1.1 ], segs = 9 } = {} ) {

	const geos = [];
	for ( let i = 0; i < fronds; i ++ ) {

		const g = frondGeometry( { segs, width, start: rng.range( ...start ), droop: rng.range( ...droop ), fold: 0.3, twist: rng.range( - 0.3, 0.3 ) } );
		const L = rng.range( ...len );
		g.scale( L, L, L );
		g.rotateY( i / fronds * Math.PI * 2 + rng.range( - 0.2, 0.2 ) );
		geos.push( g );

	}

	return merge( geos );

}

function bushGeo( rng, { cards = 40, rx = 1, ry = 0.8, size = [ 0.5, 0.8 ], lift = 0.15 } = {} ) {

	const pos = [], nor = [], uv = [], fl = [], idx = [];
	for ( let i = 0; i < cards; i ++ ) {

		// point inside the upper half ellipsoid, biased to the shell
		const u = rng.next() * Math.PI * 2, v = Math.acos( rng.range( - 0.25, 1 ) );
		const rr = Math.pow( rng.next(), 0.35 );
		const cx = Math.cos( u ) * Math.sin( v ) * rx * rr, cy = Math.cos( v ) * ry * rr + ry * lift, cz = Math.sin( u ) * Math.sin( v ) * rx * rr;
		const out = new THREE.Vector3( cx / rx, ( cy - ry * 0.1 ) / ry, cz / rx ).normalize();
		const s = rng.range( ...size );
		const q = new THREE.Quaternion().setFromEuler( new THREE.Euler( rng.range( - 1.2, 1.2 ), rng.range( 0, 6.28 ), rng.range( - 1.2, 1.2 ) ) );
		const ax = new THREE.Vector3( 1, 0, 0 ).applyQuaternion( q ).multiplyScalar( s / 2 );
		const ay = new THREE.Vector3( 0, 1, 0 ).applyQuaternion( q ).multiplyScalar( s / 2 );
		const base = pos.length / 3;
		const corners = [ [ - 1, - 1, 0, 0 ], [ 1, - 1, 1, 0 ], [ 1, 1, 1, 1 ], [ - 1, 1, 0, 1 ] ];
		for ( const [ a, b, tu, tv ] of corners ) {

			pos.push( cx + ax.x * a + ay.x * b, Math.max( 0.02, cy + ax.y * a + ay.y * b ), cz + ax.z * a + ay.z * b );
			nor.push( out.x, out.y, out.z );
			uv.push( tu, tv );
			fl.push( 0.25 + 0.5 * Math.min( 1, cy / ( ry * 1.2 ) ) );

		}

		idx.push( base, base + 1, base + 2, base, base + 2, base + 3 );

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'normal', new THREE.Float32BufferAttribute( nor, 3 ) );
	g.setAttribute( 'uv', new THREE.Float32BufferAttribute( uv, 2 ) );
	g.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( fl, 1 ) );
	g.setIndex( idx );
	return g;

}

function bigLeafPlantGeo( rng, { leaves = 7, attachV = 0.12, aspect = 0.95, size = [ 0.45, 0.8 ], height = [ 0.35, 1.1 ], curl = 0.7, cup = - 0.1, elevR = [ - 0.05, 0.45 ] } = {} ) {

	const geos = [];
	for ( let i = 0; i < leaves; i ++ ) {

		const yaw = i / leaves * Math.PI * 2 + rng.range( - 0.35, 0.35 );
		const hgt = rng.range( ...height );
		const out = rng.range( 0.15, 0.55 ) + hgt * 0.25;
		const D = new THREE.Vector3( Math.cos( yaw ), 0, Math.sin( yaw ) );
		const P = new THREE.Vector3( D.x * out, hgt, D.z * out );
		// petiole
		const pts = cubicPts( new THREE.Vector3( D.x * 0.03, 0, D.z * 0.03 ), new THREE.Vector3( D.x * 0.05, hgt * 0.6, D.z * 0.05 ), new THREE.Vector3( D.x * out * 0.6, hgt * 1.05, D.z * out * 0.6 ), P, 6 );
		const pet = taperedTube( pts, pts.map( ( _, k ) => 0.022 - 0.008 * k / 6 ), 5, { flex: pts.map( ( _, k ) => 0.35 * k / 6 ), capEnd: false } );
		const puv = pet.getAttribute( 'uv' );
		for ( let k = 0; k < puv.count; k ++ ) puv.setXY( k, 0.008, 0.5 );
		geos.push( pet );
		// blade
		const s = rng.range( ...size );
		const bl = bladeGeometry( { w: s * aspect, h: s, sx: 6, sy: 8, attachV, curl: curl * rng.range( 0.7, 1.3 ), cup, flexBase: 0.35 } );
		const elev = rng.range( ...elevR );
		bl.rotateX( - elev );
		bl.rotateZ( rng.range( - 0.25, 0.25 ) );
		bl.rotateY( Math.atan2( D.x, D.z ) );
		bl.translate( P.x, P.y, P.z );
		geos.push( bl );

	}

	return merge( geos );

}

// Banana / Musa: pseudo-stem with a rosette of long arching, wind-torn blades.
function bananaPlantGeo( rng, { leaves = 9, stemH = 2.2, len = [ 1.8, 2.6 ] } = {} ) {

	const geos = [];
	const lean = new THREE.Vector3( rng.range( - 1, 1 ), 0, rng.range( - 1, 1 ) ).normalize().multiplyScalar( stemH * 0.06 );
	const top = new THREE.Vector3( lean.x, stemH, lean.z );
	const sp = cubicPts( new THREE.Vector3(), new THREE.Vector3( 0, stemH * 0.4, 0 ), top.clone().add( new THREE.Vector3( - lean.x * 0.3, - stemH * 0.25, - lean.z * 0.3 ) ), top, 8 );
	const stem = taperedTube( sp, sp.map( ( _, i ) => 0.17 - 0.07 * i / 8 + 0.05 * Math.exp( - i * 1.5 ) ), 9, { flex: sp.map( ( _, i ) => 0.12 * i / 8 ), capEnd: true } );
	const suv = stem.getAttribute( 'uv' );
	for ( let k = 0; k < suv.count; k ++ ) suv.setXY( k, 0.014, 0.5 );
	geos.push( stem );
	const ga = 2.39996, yaw0 = rng.next() * 6.28;
	for ( let i = 0; i < leaves; i ++ ) {

		const age = i / ( leaves - 1 ); // 0 = youngest (upright), 1 = oldest (drooping)
		const yaw = yaw0 + i * ga;
		const D = new THREE.Vector3( Math.cos( yaw ), 0, Math.sin( yaw ) );
		const elev = THREE.MathUtils.lerp( 1.25, 0.25, age ) + rng.range( - 0.12, 0.12 );
		const pl = THREE.MathUtils.lerp( 0.25, 0.55, age );
		const P = top.clone().addScaledVector( D, pl * Math.cos( elev ) ).add( new THREE.Vector3( 0, pl * Math.sin( elev ) - age * 0.25, 0 ) );
		const pts = cubicPts( top.clone().add( new THREE.Vector3( 0, - age * 0.25, 0 ) ), top.clone().addScaledVector( D, pl * 0.3 ).add( new THREE.Vector3( 0, pl * 0.4, 0 ) ), P.clone().addScaledVector( D, - pl * 0.3 ), P, 4 );
		const pet = taperedTube( pts, pts.map( ( _, k ) => 0.05 - 0.02 * k / 4 ), 5, { flex: pts.map( ( _, k ) => 0.2 + 0.2 * k / 4 ), capEnd: false } );
		const puv = pet.getAttribute( 'uv' );
		for ( let k = 0; k < puv.count; k ++ ) puv.setXY( k, 0.014, 0.5 );
		geos.push( pet );
		const L = rng.range( ...len ) * ( 1 - age * 0.15 );
		const bl = bladeGeometry( { w: L * rng.range( 0.28, 0.34 ), h: L, sx: 6, sy: 12, attachV: 0.0, curl: THREE.MathUtils.lerp( 0.55, 1.6, age ) * rng.range( 0.85, 1.15 ), cup: - 0.1, flexBase: 0.35 } );
		bl.rotateZ( rng.range( - 0.3, 0.3 ) );
		bl.rotateX( - elev );
		bl.rotateY( Math.atan2( D.x, D.z ) );
		bl.translate( P.x, P.y, P.z );
		geos.push( bl );

	}

	return merge( geos );

}

// Clumping bamboo: arching culms with leaf sprays on the upper half.
function bambooClumpGeo( rng, { culms = 13, H = 9 } = {} ) {

	const pos = [], nor = [], uv = [], fl = [], idx = [];
	const geos = [];
	for ( let c = 0; c < culms; c ++ ) {

		const a = rng.next() * Math.PI * 2, r0 = Math.sqrt( rng.next() ) * 0.55;
		const base = new THREE.Vector3( Math.cos( a ) * r0, 0, Math.sin( a ) * r0 );
		const out = new THREE.Vector3( Math.cos( a ), 0, Math.sin( a ) );
		const h = H * rng.range( 0.65, 1.0 );
		const arch = h * rng.range( 0.1, 0.24 ) * ( 0.4 + r0 );
		const top = base.clone().addScaledVector( out, arch ).add( new THREE.Vector3( 0, h, 0 ) );
		const pts = cubicPts( base, base.clone().add( new THREE.Vector3( 0, h * 0.45, 0 ) ), top.clone().addScaledVector( out, - arch * 0.6 ).add( new THREE.Vector3( 0, - h * 0.12, 0 ) ), top, 12 );
		const rad = rng.range( 0.045, 0.07 );
		const tube = taperedTube( pts, pts.map( ( _, i ) => rad * ( 1 - 0.55 * i / 12 ) ), 6, { flex: pts.map( ( _, i ) => 0.75 * Math.pow( i / 12, 1.6 ) ), capEnd: true } );
		const tuv = tube.getAttribute( 'uv' );
		for ( let k = 0; k < tuv.count; k ++ ) tuv.setXY( k, 0.015, 0.5 );
		geos.push( tube );
		// leaf sprays
		for ( let i = 5; i <= 12; i ++ ) {

			const P = pts[ i ];
			const t = i / 12;
			for ( let k = 0; k < 3; k ++ ) {

				const yaw = rng.next() * Math.PI * 2;
				const sideD = new THREE.Vector3( Math.cos( yaw ), 0, Math.sin( yaw ) ).addScaledVector( out, 0.8 ).normalize();
				const droop = rng.range( - 0.35, 0.55 );
				const dir = sideD.clone().multiplyScalar( Math.cos( droop ) ).add( new THREE.Vector3( 0, - Math.sin( droop ), 0 ) ).normalize();
				const sz = rng.range( 0.75, 1.15 ) * ( 0.8 + 0.3 * t );
				const w = sz * 0.55, hh = sz * 1.1;
				const q = new THREE.Quaternion().setFromUnitVectors( new THREE.Vector3( 0, 1, 0 ), dir );
				q.multiply( new THREE.Quaternion().setFromAxisAngle( new THREE.Vector3( 0, 1, 0 ), rng.range( 0, Math.PI ) ) );
				const ax = new THREE.Vector3( 1, 0, 0 ).applyQuaternion( q ).multiplyScalar( w / 2 );
				const ay = dir.clone().multiplyScalar( hh );
				const n = sideD.clone().add( new THREE.Vector3( 0, 0.7, 0 ) ).normalize();
				const b0 = pos.length / 3;
				const fBase = 0.75 * Math.pow( t, 1.6 );
				for ( const [ sx, sy, tu, tv ] of [ [ - 1, 0, 0, 0 ], [ 1, 0, 1, 0 ], [ 1, 1, 1, 1 ], [ - 1, 1, 0, 1 ] ] ) {

					pos.push( P.x + ax.x * sx + ay.x * sy, P.y + ax.y * sx + ay.y * sy, P.z + ax.z * sx + ay.z * sy );
					nor.push( n.x, n.y, n.z );
					uv.push( tu, tv );
					fl.push( fBase + 0.35 * sy );

				}

				idx.push( b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3 );

			}

		}

	}

	const cg = new THREE.BufferGeometry();
	cg.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	cg.setAttribute( 'normal', new THREE.Float32BufferAttribute( nor, 3 ) );
	cg.setAttribute( 'uv', new THREE.Float32BufferAttribute( uv, 2 ) );
	cg.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( fl, 1 ) );
	cg.setIndex( idx );
	geos.push( cg );
	return merge( geos );

}

function grassClumpGeo( rng, { blades = 26, h = [ 0.35, 0.8 ], w = [ 0.02, 0.04 ], spread = 0.18, bend = 0.5, base = [ 0.06, 0.12, 0.03 ], tip = [ 0.45, 0.55, 0.18 ] } = {} ) {

	const pos = [], col = [], fl = [], idx = [];
	for ( let b = 0; b < blades; b ++ ) {

		const ang = rng.next() * Math.PI * 2;
		const r0 = rng.next() * spread;
		const H = rng.range( ...h ), W = rng.range( ...w );
		const lean = rng.range( 0.1, bend );
		const dx = Math.cos( ang ), dz = Math.sin( ang );
		const sx = - dz, sz = dx;
		const segs = 5;
		const i0 = pos.length / 3;
		const tipVar = rng.range( 0.8, 1.15 );
		for ( let k = 0; k <= segs; k ++ ) {

			const t = k / segs;
			const off = lean * H * t * t;
			const x = dx * ( r0 + off ), z = dz * ( r0 + off ), y = H * t * ( 1 - 0.25 * lean * t );
			const ww = W * ( 1 - t * 0.92 );
			pos.push( x - sx * ww, y, z - sz * ww, x + sx * ww, y, z + sz * ww );
			const cr = base[ 0 ] + ( tip[ 0 ] * tipVar - base[ 0 ] ) * t, cg = base[ 1 ] + ( tip[ 1 ] * tipVar - base[ 1 ] ) * t, cb = base[ 2 ] + ( tip[ 2 ] - base[ 2 ] ) * t;
			col.push( cr, cg, cb, cr, cg, cb );
			fl.push( t, t );

		}

		for ( let k = 0; k < segs; k ++ ) {

			const a = i0 + k * 2;
			idx.push( a, a + 1, a + 2, a + 1, a + 3, a + 2 );

		}

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'color', new THREE.Float32BufferAttribute( col, 3 ) );
	g.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( fl, 1 ) );
	g.setIndex( idx );
	g.computeVertexNormals();
	// soften normals upward for grass
	const n = g.getAttribute( 'normal' );
	for ( let i = 0; i < n.count; i ++ ) {

		const v = new THREE.Vector3( n.getX( i ), n.getY( i ) + 1.2, n.getZ( i ) ).normalize();
		n.setXYZ( i, v.x, v.y, v.z );

	}

	return g;

}

function papyrusGeo( rng ) {

	const pos = [], col = [], fl = [], idx = [];
	const stems = 14;
	const quad = ( a, b, c, d, ca, cb, fa, fb ) => {

		const i0 = pos.length / 3;
		pos.push( ...a, ...b, ...c, ...d );
		col.push( ...ca, ...ca, ...cb, ...cb );
		fl.push( fa, fa, fb, fb );
		idx.push( i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3 );

	};

	for ( let s = 0; s < stems; s ++ ) {

		const ang = rng.next() * Math.PI * 2;
		const H = rng.range( 1.3, 2.4 );
		const lean = rng.range( 0.05, 0.3 );
		const top = [ Math.cos( ang ) * lean * H * 0.4, H, Math.sin( ang ) * lean * H * 0.4 ];
		const b0 = [ Math.cos( ang ) * 0.05, 0, Math.sin( ang ) * 0.05 ];
		const w = 0.012;
		quad( [ b0[ 0 ] - w, 0, b0[ 2 ] ], [ b0[ 0 ] + w, 0, b0[ 2 ] ], [ top[ 0 ] + w * 0.5, top[ 1 ], top[ 2 ] ], [ top[ 0 ] - w * 0.5, top[ 1 ], top[ 2 ] ], [ 0.12, 0.2, 0.06 ], [ 0.3, 0.45, 0.12 ], 0, 0.8 );
		quad( [ b0[ 0 ], 0, b0[ 2 ] - w ], [ b0[ 0 ], 0, b0[ 2 ] + w ], [ top[ 0 ], top[ 1 ], top[ 2 ] + w * 0.5 ], [ top[ 0 ], top[ 1 ], top[ 2 ] - w * 0.5 ], [ 0.12, 0.2, 0.06 ], [ 0.3, 0.45, 0.12 ], 0, 0.8 );
		// umbel rays
		const rays = 34;
		for ( let r = 0; r < rays; r ++ ) {

			const ra = rng.next() * Math.PI * 2;
			const el = rng.range( - 0.3, 0.9 );
			const L = rng.range( 0.22, 0.4 );
			const dx = Math.cos( ra ) * Math.cos( el ), dy = Math.sin( el ), dz = Math.sin( ra ) * Math.cos( el );
			const e = [ top[ 0 ] + dx * L, top[ 1 ] + dy * L - L * L * 0.6, top[ 2 ] + dz * L ];
			const sx = - dz * 0.008, sz = dx * 0.008;
			quad( [ top[ 0 ] - sx, top[ 1 ], top[ 2 ] - sz ], [ top[ 0 ] + sx, top[ 1 ], top[ 2 ] + sz ], [ e[ 0 ] + sx * 0.3, e[ 1 ], e[ 2 ] + sz * 0.3 ], [ e[ 0 ] - sx * 0.3, e[ 1 ], e[ 2 ] - sz * 0.3 ], [ 0.35, 0.5, 0.14 ], [ 0.55, 0.68, 0.22 ], 0.8, 1.0 );

		}

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'color', new THREE.Float32BufferAttribute( col, 3 ) );
	g.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( fl, 1 ) );
	g.setIndex( idx );
	g.computeVertexNormals();
	return g;

}

function vineGeo( len, width = 0.32 ) {

	const segs = Math.max( 4, Math.round( len * 2 ) );
	const geos = [];
	for ( const rot of [ 0, Math.PI / 2 ] ) {

		const pos = [], uv = [], fl = [], idx = [];
		for ( let k = 0; k <= segs; k ++ ) {

			const t = k / segs;
			const y = - t * len;
			const sway = 0.08 * Math.sin( t * 5 ) * t;
			pos.push( - width / 2 + sway, y, 0, width / 2 + sway, y, 0 );
			const v = ( len - t * len ) / 2.0;
			uv.push( 0, v, 1, v );
			const f = Math.pow( t, 1.3 ) * Math.min( 1.6, len / 3 );
			fl.push( f, f );

		}

		for ( let k = 0; k < segs; k ++ ) {

			const a = k * 2;
			idx.push( a, a + 1, a + 2, a + 1, a + 3, a + 2 );

		}

		const g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
		g.setAttribute( 'uv', new THREE.Float32BufferAttribute( uv, 2 ) );
		g.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( fl, 1 ) );
		g.setIndex( idx );
		g.computeVertexNormals();
		g.rotateY( rot );
		geos.push( g );

	}

	return merge( geos );

}

function lotusGeo( rng ) {

	const geos = [];
	for ( let ring = 0; ring < 2; ring ++ ) {

		const n = ring ? 7 : 9;
		for ( let i = 0; i < n; i ++ ) {

			const b = bladeGeometry( { w: 0.11, h: 0.2, sx: 3, sy: 4, attachV: 0, curl: - 0.5, cup: 0.25, flexBase: 0.1 } );
			b.rotateX( - ( ring ? 1.0 : 0.6 ) );
			b.rotateY( i / n * Math.PI * 2 + ring * 0.3 );
			geos.push( b );

		}

	}

	return merge( geos );

}

function rockGeo( rng ) {

	const g = new THREE.IcosahedronGeometry( 1, 3 );
	const p = g.getAttribute( 'position' );
	const o = rng.range( 0, 100 );
	for ( let i = 0; i < p.count; i ++ ) {

		const v = new THREE.Vector3( p.getX( i ), p.getY( i ), p.getZ( i ) );
		const n = noise2( v.x * 1.3 + o, v.z * 1.3 + v.y ) * 0.25 + noise2( v.x * 3 + o, v.y * 3 - v.z ) * 0.1;
		v.multiplyScalar( 1 + n );
		v.y *= 0.62;
		if ( v.y < - 0.25 ) v.y = - 0.25 + ( v.y + 0.25 ) * 0.3;
		p.setXYZ( i, v.x, v.y, v.z );

	}

	g.computeVertexNormals();
	return g;

}

// ---------------------------------------------------------------------------
// Trees (broadleaf canopy / blossom): branches merged, leaf cards merged
// ---------------------------------------------------------------------------
function growTree( rng, base, opts, barkGeos, cardSets ) {

	const { height = 12, trunkR = 0.38, limbs = 4, spread = 0.75, cards = 380, cardSize = [ 1.3, 2.1 ], set = 0, canopyFlat = 0.65, island = false } = opts;
	const trunkH = height * rng.range( 0.34, 0.44 );
	const lean = new THREE.Vector3( rng.range( - 1, 1 ), 0, rng.range( - 1, 1 ) ).normalize().multiplyScalar( height * 0.04 );
	const top = base.clone().add( new THREE.Vector3( lean.x, trunkH, lean.z ) );
	const tpts = cubicPts( base, base.clone().add( new THREE.Vector3( 0, trunkH * 0.4, 0 ) ), top.clone().add( new THREE.Vector3( - lean.x * 0.5, - trunkH * 0.3, - lean.z * 0.5 ) ), top, 10 );
	barkGeos.push( taperedTube( tpts, tpts.map( ( _, i ) => trunkR * ( 1 + 0.9 * Math.exp( - i * 0.9 ) ) * ( 1 - 0.25 * i / 10 ) ), 12, { vScale: 0.5, uScale: 2 } ) );
	// buttress roots
	for ( let k = 0; k < 5; k ++ ) {

		const a = k / 5 * Math.PI * 2 + rng.next();
		const d = new THREE.Vector3( Math.cos( a ), 0, Math.sin( a ) );
		const rp = cubicPts( base.clone().add( new THREE.Vector3( 0, trunkH * 0.18, 0 ) ), base.clone().addScaledVector( d, trunkR * 1.2 ).add( new THREE.Vector3( 0, trunkH * 0.08, 0 ) ), base.clone().addScaledVector( d, trunkR * 2.6 ), base.clone().addScaledVector( d, trunkR * 3.4 ).add( new THREE.Vector3( 0, - 0.15, 0 ) ), 5 );
		barkGeos.push( taperedTube( rp, rp.map( ( _, i ) => trunkR * 0.45 * ( 1 - i / 6 ) ), 6, { vScale: 0.5 } ) );

	}

	const tips = [];
	const branch = ( from, dir, len, r, depth ) => {

		const to = from.clone().addScaledVector( dir, len );
		const c1 = from.clone().addScaledVector( dir, len * 0.35 ).add( new THREE.Vector3( rng.range( - 1, 1 ), rng.range( - 0.2, 0.5 ), rng.range( - 1, 1 ) ).multiplyScalar( len * 0.12 ) );
		const c2 = from.clone().addScaledVector( dir, len * 0.7 ).add( new THREE.Vector3( rng.range( - 1, 1 ), rng.range( - 0.3, 0.3 ), rng.range( - 1, 1 ) ).multiplyScalar( len * 0.12 ) );
		const pts = cubicPts( from, c1, c2, to, depth > 1 ? 7 : 4 );
		barkGeos.push( taperedTube( pts, pts.map( ( _, i ) => r * ( 1 - 0.35 * i / ( pts.length - 1 ) ) ), depth > 1 ? 8 : 5, { vScale: 0.5, capEnd: depth <= 1 } ) );
		if ( depth <= 1 ) {

			tips.push( { a: from, b: to } );
			return;

		}

		const n = depth === 3 ? 3 : rng.int( 2, 3 );
		for ( let i = 0; i < n; i ++ ) {

			const yaw = rng.range( 0, Math.PI * 2 );
			const side = new THREE.Vector3( Math.cos( yaw ), 0, Math.sin( yaw ) );
			const nd = dir.clone().multiplyScalar( 0.75 ).addScaledVector( side, spread * 0.8 ).add( new THREE.Vector3( 0, 0.18, 0 ) ).normalize();
			// flatten the crown: push branches outward rather than up
			nd.y *= canopyFlat; nd.normalize();
			branch( to, nd, len * rng.range( 0.62, 0.78 ), r * 0.62, depth - 1 );

		}

	};

	const ph = rng.next() * Math.PI * 2;
	for ( let i = 0; i < limbs; i ++ ) {

		const a = ph + i / limbs * Math.PI * 2 + rng.range( - 0.3, 0.3 );
		const d = new THREE.Vector3( Math.cos( a ) * spread, 1.0, Math.sin( a ) * spread ).normalize();
		branch( top, d, height * rng.range( 0.26, 0.32 ), trunkR * 0.68, 4 );

	}

	// canopy centre
	const cen = new THREE.Vector3();
	tips.forEach( t => cen.add( t.b ) );
	cen.divideScalar( tips.length );
	cen.y -= height * 0.08;
	const cset = cardSets[ set ];
	for ( let i = 0; i < cards; i ++ ) {

		const t = tips[ i % tips.length ];
		const p = t.a.clone().lerp( t.b, rng.range( 0.25, 1.15 ) ).add( new THREE.Vector3( rng.range( - 1, 1 ), rng.range( - 0.6, 0.9 ), rng.range( - 1, 1 ) ).multiplyScalar( 1.1 ) );
		const out = p.clone().sub( cen );
		out.y *= 1.6;
		out.normalize();
		const nrm = out.clone().add( new THREE.Vector3( 0, 0.45, 0 ) ).normalize();
		const s = rng.range( ...cardSize );
		const q = new THREE.Quaternion().setFromEuler( new THREE.Euler( rng.range( - 1.3, 1.3 ), rng.range( 0, 6.28 ), rng.range( - 1.3, 1.3 ) ) );
		const ax = new THREE.Vector3( 1, 0, 0 ).applyQuaternion( q ).multiplyScalar( s / 2 );
		const ay = new THREE.Vector3( 0, 1, 0 ).applyQuaternion( q ).multiplyScalar( s / 2 );
		const hRatio = THREE.MathUtils.clamp( ( p.y - base.y ) / height, 0, 1 );
		const shade = 0.55 + 0.45 * THREE.MathUtils.clamp( out.dot( new THREE.Vector3( 0, 1, 0 ) ) * 0.5 + 0.5, 0, 1 );
		const b0 = cset.pos.length / 3;
		for ( const [ a, b, tu, tv ] of [ [ - 1, - 1, 0, 0 ], [ 1, - 1, 1, 0 ], [ 1, 1, 1, 1 ], [ - 1, 1, 0, 1 ] ] ) {

			cset.pos.push( p.x + ax.x * a + ay.x * b, p.y + ax.y * a + ay.y * b, p.z + ax.z * a + ay.z * b );
			cset.nor.push( nrm.x, nrm.y, nrm.z );
			cset.uv.push( tu, tv );
			cset.fl.push( 0.25 + 0.35 * hRatio );
			cset.col.push( shade * opts.tint[ 0 ], shade * opts.tint[ 1 ], shade * opts.tint[ 2 ] );

		}

		cset.idx.push( b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3 );

	}

	return { cen, radius: height * 0.45 };

}

function cardSetToGeo( cs ) {

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( cs.pos, 3 ) );
	g.setAttribute( 'normal', new THREE.Float32BufferAttribute( cs.nor, 3 ) );
	g.setAttribute( 'uv', new THREE.Float32BufferAttribute( cs.uv, 2 ) );
	g.setAttribute( 'aFlex', new THREE.Float32BufferAttribute( cs.fl, 1 ) );
	g.setAttribute( 'color', new THREE.Float32BufferAttribute( cs.col, 3 ) );
	g.setIndex( cs.idx );
	return g;

}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------
// Runs the whole build at once (the film renderer and tools use this).
export function buildFlora( opts = {} ) {

	const it = buildFloraSteps( opts );
	let r = it.next();
	while ( ! r.done ) r = it.next();
	return r.value;

}

// The build as a generator: it yields its progress (0..1) between sections so
// the page can hand control back to the browser and keep the loader live.
export function* buildFloraSteps( { density = 1 } = {} ) {

	let _y = 0; // loop counter for the periodic yields below

	const rng = new RNG( 8080 );
	const group = new THREE.Group();
	group.name = 'flora';
	const meshes = [];
	const D = ( n ) => Math.max( 1, Math.round( n * density ) );

	// ---------------- textures & materials
	// painted on canvases: yield every few so the page stays responsive
	const T = {};
	const TEX = [
		[ 'palm', () => TX.palmFrondTexture() ],
		[ 'fern', () => TX.fernFrondTexture( 21, { hue: 100, sat: 50, lum: 30 } ) ],
		[ 'fernDark', () => TX.fernFrondTexture( 23, { hue: 112, sat: 44, lum: 22 } ) ],
		[ 'fernDead', () => TX.fernFrondTexture( 27, { hue: 33, sat: 36, lum: 23 } ) ],
		[ 'monstera', () => TX.monsteraTextures() ],
		[ 'alocasia', () => TX.alocasiaTextures() ],
		[ 'leafA', () => TX.leafClusterTexture( 51, { hue: 108, sat: 48, lum: 24 } ) ],
		[ 'leafB', () => TX.leafClusterTexture( 52, { hue: 96, sat: 52, lum: 30, leafLen: 0.85 } ) ],
		[ 'leafSmall', () => TX.leafClusterTexture( 53, { hue: 118, sat: 40, lum: 20, leafLen: 0.6, spread: 1.3 } ) ],
		[ 'blossom', () => TX.leafClusterTexture( 54, { hue: 100, sat: 40, lum: 26, leafLen: 0.7, flowers: TX.FLOWER_SETS.blossom } ) ],
		[ 'magenta', () => TX.leafClusterTexture( 55, { hue: 105, sat: 45, lum: 24, leafLen: 0.75, flowers: TX.FLOWER_SETS.magenta } ) ],
		[ 'orange', () => TX.leafClusterTexture( 56, { hue: 110, sat: 45, lum: 22, leafLen: 0.7, flowers: TX.FLOWER_SETS.orange } ) ],
		[ 'white', () => TX.leafClusterTexture( 57, { hue: 115, sat: 40, lum: 21, leafLen: 0.75, flowers: TX.FLOWER_SETS.white } ) ],
		[ 'violet', () => TX.leafClusterTexture( 58, { hue: 112, sat: 40, lum: 22, leafLen: 0.7, flowers: TX.FLOWER_SETS.violet } ) ],
		[ 'vine', () => TX.vineTexture() ],
		[ 'lily', () => TX.lilyPadTexture() ],
		[ 'bark', () => TX.barkTexture( 81 ) ],
		[ 'barkDark', () => TX.barkTexture( 82, { base: [ 52, 40, 30 ], dark: [ 20, 14, 10 ] } ) ],
		[ 'palmTrunk', () => TX.palmTrunkTexture() ],
		[ 'banana', () => TX.bananaLeafTexture( 111 ) ],
		[ 'bamboo', () => TX.bambooLeafTexture( 121 ) ],
	];
	for ( let i = 0; i < TEX.length; i ++ ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		T[ TEX[ i ][ 0 ] ] = TEX[ i ][ 1 ]();
		yield 0.15 * i / TEX.length;

	}

	yield 0.15;

	const F = {
		palm: registerFoliage( makeFoliage( { map: T.palm, sway: 0.22, flutter: 0.015, transl: 0.7, roughness: 0.55 } ) ),
		treeFern: registerFoliage( makeFoliage( { map: T.fernDark, sway: 0.16, flutter: 0.012, transl: 0.8, roughness: 0.7 } ) ),
		treeFernDead: registerFoliage( makeFoliage( { map: T.fernDead, sway: 0.04, flutter: 0.003, transl: 0.3, roughness: 0.85 } ) ),
		fern: registerFoliage( makeFoliage( { map: T.fern, sway: 0.08, flutter: 0.01, transl: 0.85, roughness: 0.7 } ) ),
		monstera: registerFoliage( makeFoliage( { map: T.monstera.map, normalMap: T.monstera.normalMap, sway: 0.05, flutter: 0.008, transl: 0.45, roughness: 0.38, normalScale: 0.9 } ) ),
		alocasia: registerFoliage( makeFoliage( { map: T.alocasia.map, normalMap: T.alocasia.normalMap, sway: 0.05, flutter: 0.008, transl: 0.35, roughness: 0.35, normalScale: 1.0 } ) ),
		leafA: registerFoliage( makeFoliage( { map: T.leafA, sway: 0.1, flutter: 0.012, transl: 0.7, roughness: 0.6, vertexColors: true } ) ),
		leafB: registerFoliage( makeFoliage( { map: T.leafB, sway: 0.1, flutter: 0.012, transl: 0.75, roughness: 0.6, vertexColors: true } ) ),
		blossomCards: registerFoliage( makeFoliage( { map: T.blossom, sway: 0.1, flutter: 0.012, transl: 0.6, roughness: 0.6, vertexColors: true } ) ),
		bushGreen: registerFoliage( makeFoliage( { map: T.leafSmall, sway: 0.04, flutter: 0.008, transl: 0.6, roughness: 0.65 } ) ),
		bushMagenta: registerFoliage( makeFoliage( { map: T.magenta, sway: 0.04, flutter: 0.008, transl: 0.6, roughness: 0.6 } ) ),
		bushOrange: registerFoliage( makeFoliage( { map: T.orange, sway: 0.04, flutter: 0.008, transl: 0.6, roughness: 0.6 } ) ),
		bushWhite: registerFoliage( makeFoliage( { map: T.white, sway: 0.04, flutter: 0.008, transl: 0.6, roughness: 0.6 } ) ),
		bushViolet: registerFoliage( makeFoliage( { map: T.violet, sway: 0.04, flutter: 0.008, transl: 0.6, roughness: 0.6 } ) ),
		cover: registerFoliage( makeFoliage( { map: T.leafB, sway: 0.03, flutter: 0.006, transl: 0.6, roughness: 0.7 } ) ),
		grass: registerFoliage( makeFoliage( { vertexColors: true, sway: 0.12, flutter: 0.01, transl: 0.9, roughness: 0.65 } ) ),
		papyrus: registerFoliage( makeFoliage( { vertexColors: true, sway: 0.18, flutter: 0.015, transl: 0.9, roughness: 0.6 } ) ),
		vine: registerFoliage( makeFoliage( { map: T.vine, sway: 0.25, flutter: 0.01, transl: 0.7, roughness: 0.6 } ) ),
		lily: registerFoliage( makeFoliage( { map: T.lily, sway: 0.0, flutter: 0.0, transl: 0.3, roughness: 0.3 } ) ),
		lotus: registerFoliage( makeFoliage( { color: 0xff9cc8, sway: 0.0, flutter: 0.0, transl: 1.0, roughness: 0.5 } ) ),
		banana: registerFoliage( makeFoliage( { map: T.banana.map, normalMap: T.banana.normalMap, sway: 0.12, flutter: 0.014, transl: 0.8, roughness: 0.42, normalScale: 0.7 } ) ),
		bamboo: registerFoliage( makeFoliage( { map: T.bamboo, sway: 0.2, flutter: 0.016, transl: 0.8, roughness: 0.55 } ) )
	};

	const barkMat = new THREE.MeshStandardMaterial( { map: T.bark, roughness: 0.9, color: 0xc8bca8 } );
	const barkDarkMat = new THREE.MeshStandardMaterial( { map: T.barkDark, roughness: 0.95 } );
	const palmTrunkMat = new THREE.MeshStandardMaterial( { map: T.palmTrunk, roughness: 0.8, color: 0xd8d0c0 } );
	const crownMat = new THREE.MeshStandardMaterial( { color: 0x5d7a3a, roughness: 0.45 } );

	// shared spatial hash for large plants
	const bigHash = new SpatialHash( 3 );
	const treeHash = new SpatialHash( 8 ); // tree-to-tree spacing only
	const addTree = ( x, z, r ) => {

		treeHash.add( x, z, r );
		bigHash.add( x, z, 2.2 );

	};

	// ---------------- broadleaf & blossom trees
	const barkGeos = [];
	const cardSets = [ 0, 1, 2 ].map( () => ( { pos: [], nor: [], uv: [], fl: [], col: [], idx: [] } ) );
	const treeSpots = [];
	// hand-placed blossom trees for composition
	const blossomSpots = [ [ - 15.5, 25 ], [ 16, 26 ], [ - 30, - 6 ], [ 31, - 4 ] ];
	for ( const [ x, z ] of blossomSpots ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		treeSpots.push( { x, z, kind: 'blossom' } );
		addTree( x, z, 6 );

	}

	const big = yield* scatterSteps( rng, D( 20 ), 30000, ( x, z ) => {

		const r = Math.hypot( x - LAGOON.x, z - LAGOON.z );
		return r > 20 && ellD( x, z ) < 0.88 && walkwayDist( x, z ) > 6 && bedOK( x, z, { path: 0.15, col: 7, casc: 4, slope: 0.4 } ) && mountainRaw( x, z ) < 3 && ! ( Math.abs( x ) < 12 && z > 14 );

	}, 9.5, treeHash );
	big.forEach( ( [ x, z ] ) => {

		treeSpots.push( { x, z, kind: 'canopy' } ); bigHash.add( x, z, 2.2 );

	} );
	// small trees on the upper terraces
	const mtTrees = yield* scatterSteps( rng, D( 12 ), 20000, ( x, z ) => mountainRaw( x, z ) > 9 && slopeAt( x, z ) < 0.35 && walkwayDist( x, z ) > 5 && distToCascade( x, z )[ 0 ] > 3 && roofH( x, z ) - heightAt( x, z ) > 12, 7, treeHash );
	mtTrees.forEach( ( [ x, z ] ) => {

		treeSpots.push( { x, z, kind: 'mountain' } ); bigHash.add( x, z, 1.6 );

	} );

	for ( const t of treeSpots ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const y = heightAt( t.x, t.z ) - 0.1;
		const base = new THREE.Vector3( t.x, y, t.z );
		const room = roofH( t.x, t.z ) - y - 3;
		if ( t.kind === 'blossom' ) {

			growTree( rng, base, { height: Math.min( room, rng.range( 8.5, 10.5 ) ), trunkR: 0.3, limbs: 4, spread: 1.1, cards: 480, cardSize: [ 1.3, 2.0 ], set: 2, canopyFlat: 0.5, tint: [ 1, 1, 1 ] }, barkGeos, cardSets );

		} else if ( t.kind === 'canopy' ) {

			growTree( rng, base, { height: Math.min( room, rng.range( 13, 20 ) ), trunkR: rng.range( 0.42, 0.6 ), limbs: rng.int( 4, 5 ), spread: 0.95, cards: 900, cardSize: [ 1.8, 2.8 ], set: rng.chance( 0.5 ) ? 0 : 1, canopyFlat: 0.6, tint: [ 1, 1, 1 ] }, barkGeos, cardSets );

		} else {

			growTree( rng, base, { height: Math.min( room, rng.range( 6.5, 9 ) ), trunkR: 0.26, limbs: 3, spread: 1.0, cards: 380, cardSize: [ 1.3, 2.0 ], set: 1, canopyFlat: 0.55, tint: [ 0.95, 1.02, 0.9 ] }, barkGeos, cardSets );

		}

	}

	// island centrepiece: a blossom tree
	{

		const y = islandTopY( 0, 0 ) - 0.2;
		growTree( rng, new THREE.Vector3( ISLAND.x + 0.6, y, ISLAND.z - 0.4 ), { height: 8.2, trunkR: 0.3, limbs: 4, spread: 1.15, cards: 340, cardSize: [ 1.2, 1.8 ], set: 2, canopyFlat: 0.45, tint: [ 1, 1, 1 ] }, barkGeos, cardSets );
		bigHash.add( ISLAND.x, ISLAND.z, 3 );

	}

	yield 0.35;
	const bark = new THREE.Mesh( merge( barkGeos ), barkMat );
	bark.castShadow = true; bark.receiveShadow = true; bark.name = 'bark';
	group.add( bark );
	const cardMats = [ F.leafA, F.leafB, F.blossomCards ];
	cardSets.forEach( ( cs, i ) => {

		if ( ! cs.idx.length ) return;
		const m = new THREE.Mesh( cardSetToGeo( cs ), cardMats[ i ].mat );
		setupFoliageMesh( m, cardMats[ i ] );
		m.name = 'canopy' + i;
		group.add( m );

	} );

	// ---------------- palms
	const palmTrunks = [], crowns = [];
	const frondGeos = [
		frondGeometry( { segs: 16, width: 0.17, start: 1.15, droop: 1.1, fold: 0.5 } ),
		frondGeometry( { segs: 16, width: 0.18, start: 0.7, droop: 1.7, fold: 0.45 } ),
		frondGeometry( { segs: 16, width: 0.17, start: 0.15, droop: 1.6, fold: 0.4 } )
	];
	const frondB = frondGeos.map( ( g, i ) => new Batch( 'palmFronds' + i, g, F.palm ) );
	const palmHash = new SpatialHash( 4 );
	const palmSpots = yield* scatterSteps( rng, D( 36 ), 30000, ( x, z ) => {

		const r = Math.hypot( x - LAGOON.x, z - LAGOON.z );
		const nearWater = r < 26;
		return bedOK( x, z, { path: 0.18, col: 4, casc: 3, slope: 0.35, lagoon: 1.4 } ) && bigHash.free( x, z, 1.2 ) && walkwayDist( x, z ) > 4.5 && mountainRaw( x, z ) < 1 && ( nearWater || ellD( x, z ) > 0.7 || rng.chance( 0.25 ) );

	}, 4.2, palmHash );
	for ( const [ x, z ] of palmSpots ) bigHash.add( x, z, 1.2 );
	const addPalm = ( x, y, z, H, crownScale = 1 ) => {

		const lean = new THREE.Vector3( rng.range( - 1, 1 ), 0, rng.range( - 1, 1 ) ).normalize().multiplyScalar( H * rng.range( 0.04, 0.14 ) );
		const base = new THREE.Vector3( x, y - 0.2, z );
		const topP = base.clone().add( new THREE.Vector3( lean.x, H, lean.z ) );
		const pts = cubicPts( base, base.clone().add( new THREE.Vector3( 0, H * 0.4, 0 ) ), topP.clone().add( new THREE.Vector3( - lean.x * 0.2, - H * 0.3, - lean.z * 0.2 ) ), topP, 14 );
		palmTrunks.push( taperedTube( pts, pts.map( ( _, i ) => 0.2 + 0.07 * ( 1 - i / 14 ) + 0.14 * Math.exp( - i * 1.2 ) ), 12, { vScale: 1 / 1.2, capEnd: false } ) );
		const tan = topP.clone().sub( pts[ 12 ] ).normalize();
		const cs = topP.clone().addScaledVector( tan, 1.3 * crownScale );
		const cpts = cubicPts( topP, topP.clone().addScaledVector( tan, 0.4 ), cs.clone().addScaledVector( tan, - 0.4 ), cs, 6 );
		crowns.push( taperedTube( cpts, cpts.map( ( _, i ) => 0.25 - 0.08 * i / 6 ), 12, { capEnd: true } ) );
		const nF = rng.int( 15, 20 );
		const ga = 2.39996;
		const yaw0 = rng.next() * 6.28;
		for ( let i = 0; i < nF; i ++ ) {

			const tier = i < nF * 0.25 ? 0 : i < nF * 0.7 ? 1 : 2;
			const L = rng.range( 3.6, 5.0 ) * crownScale * ( tier === 0 ? 0.8 : 1 );
			const p = cs.clone().addScaledVector( tan, - tier * 0.18 );
			const old = tier === 2 && rng.chance( 0.35 );
			const col = old ? _c.setRGB( 1.1, 1.0, 0.55 ).clone() : _c.setRGB( rng.range( 0.85, 1.1 ), rng.range( 0.92, 1.08 ), rng.range( 0.85, 1.0 ) ).clone();
			frondB[ tier ].add( p, yaw0 + i * ga, L, { roll: rng.range( - 0.25, 0.25 ), tilt: rng.range( - 0.15, 0.1 ), color: col } );

		}

	};

	for ( const [ x, z ] of palmSpots ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const room = roofH( x, z ) - 7;
		addPalm( x, heightAt( x, z ), z, Math.min( room, rng.range( 8, 17 ) ) );

	}

	// island palms
	const islandHash = new SpatialHash( 2 );
	islandHash.add( ISLAND.x, ISLAND.z, 3.2 );
	for ( const [ x, z, y ] of islandScatter( rng, 3, 4, 7.5, 3.5, islandHash ) ) addPalm( x, y, z, rng.range( 5.5, 7.5 ), 0.8 );

	const pt = new THREE.Mesh( merge( palmTrunks ), palmTrunkMat );
	pt.castShadow = true; pt.receiveShadow = true; pt.name = 'palmTrunks';
	group.add( pt );
	const cr = new THREE.Mesh( merge( crowns ), crownMat );
	cr.castShadow = true; cr.name = 'palmCrowns';
	group.add( cr );
	frondB.forEach( b => meshes.push( b ) );
	yield 0.5;

	// ---------------- tree ferns (cloud forest on the terraces + shady beds + island)
	const tfGeos = [
		frondGeometry( { segs: 14, width: 0.15, start: 0.55, droop: 1.35, fold: 0.22 } ),
		frondGeometry( { segs: 14, width: 0.14, start: 1.0, droop: 1.0, fold: 0.25 } )
	];
	const tfB = tfGeos.map( ( g, i ) => new Batch( 'treeFernFronds' + i, g, F.treeFern ) );
	// the skirt of dead fronds that hangs below a tree fern's crown
	const tfDead = new Batch( 'treeFernDead', frondGeometry( { segs: 12, width: 0.09, start: - 0.85, droop: 0.65, fold: 0.95, twist: 0.7 } ), F.treeFernDead );
	const tfTrunks = [];
	const rngDead = new RNG( 4242 );
	const addTreeFern = ( x, y, z, H ) => {

		const lean = new THREE.Vector3( rng.range( - 1, 1 ), 0, rng.range( - 1, 1 ) ).normalize().multiplyScalar( H * rng.range( 0.05, 0.15 ) );
		const base = new THREE.Vector3( x, y - 0.1, z );
		const topP = base.clone().add( new THREE.Vector3( lean.x, H, lean.z ) );
		const tip = topP.clone().add( new THREE.Vector3( 0, 0.12, 0 ) );
		const pts = cubicPts( base, base.clone().add( new THREE.Vector3( 0, H * 0.5, 0 ) ), topP.clone().add( new THREE.Vector3( 0, - H * 0.3, 0 ) ), tip, 16 );
		// flared root mantle at the base, slight thinning with height, rounding into the crown
		const radii = pts.map( ( _, i ) => {

			const t = i / 16;
			const r = 0.16 - 0.03 * t + 0.11 * Math.exp( - t * 9 );
			return r * ( 1 - 0.55 * THREE.MathUtils.smoothstep( t, 0.86, 1 ) );

		} );
		tfTrunks.push( taperedTube( pts, radii, 14, { vScale: 0.7 } ) );
		// crown: a hairy knob with the stubs of old frond stalks
		const knob = new THREE.IcosahedronGeometry( 0.2, 2 );
		knob.scale( 1, 0.85, 1 ); knob.translate( topP.x, topP.y + 0.02, topP.z );
		tfTrunks.push( knob );
		const nStub = rngDead.int( 6, 10 );
		for ( let i = 0; i < nStub; i ++ ) {

			const a = i / nStub * 6.28 + rngDead.range( - 0.3, 0.3 );
			const ca = Math.cos( a ), sa = Math.sin( a );
			const dy = - rngDead.range( 0.05, 0.45 );
			const L = rngDead.range( 0.18, 0.4 );
			const p0 = topP.clone().add( new THREE.Vector3( ca * 0.08, dy, sa * 0.08 ) );
			const p1 = p0.clone().add( new THREE.Vector3( ca * L, - L * rngDead.range( 0.1, 0.6 ), sa * L ) );
			tfTrunks.push( taperedTube( [ p0, p0.clone().lerp( p1, 0.5 ), p1 ], [ 0.035, 0.03, 0.018 ], 6, { vScale: 0.7 } ) );

		}

		// (own random stream, so the rest of the planting keeps its layout)
		const nd = rngDead.int( 9, 14 );
		for ( let i = 0; i < nd; i ++ ) {

			const k = rngDead.range( 0.75, 1.15 );
			tfDead.add( topP.clone().add( new THREE.Vector3( 0, - 0.08, 0 ) ), i / nd * 6.28 + rngDead.range( - 0.3, 0.3 ), rngDead.range( 1.0, 1.7 ) * Math.min( 1, H / 4 ), { roll: rngDead.range( - 0.6, 0.6 ), tilt: rngDead.range( - 0.1, 0.25 ), color: _c.setRGB( k, k * rngDead.range( 0.9, 1.0 ), k * rngDead.range( 0.8, 1.0 ) ).clone() } );

		}

		const n = rng.int( 10, 14 );
		for ( let i = 0; i < n; i ++ ) {

			const tier = i < 3 ? 1 : 0;
			tfB[ tier ].add( topP, i / n * 6.28 + rng.range( - 0.2, 0.2 ), rng.range( 2.3, 3.4 ) * ( tier ? 0.75 : 1 ), { roll: rng.range( - 0.3, 0.3 ), tilt: rng.range( - 0.2, 0.15 ), color: _c.setRGB( rng.range( 0.85, 1.1 ), rng.range( 0.9, 1.1 ), rng.range( 0.85, 1.05 ) ).clone() } );

		}

	};

	const tfSpots = yield* scatterSteps( rng, D( 75 ), 50000, ( x, z ) => {

		const m = mountainRaw( x, z );
		const ok = bedOK( x, z, { path: 0.2, col: 3, casc: 1.8, slope: 0.6 } ) && walkwayDist( x, z ) > 2.8;
		return ok && ( m > 1.2 || rng.chance( 0.18 ) );

	}, 1.7, bigHash );
	for ( const [ x, z ] of tfSpots ) {

		if ( ( ++ _y & 7 ) === 0 ) yield;
		addTreeFern( x, heightAt( x, z ), z, Math.min( roofH( x, z ) - heightAt( x, z ) - 4, rng.range( 2.8, 6.5 ) ) );

	}
	for ( const [ x, z, y ] of islandScatter( rng, 5, 3, 8.5, 2.2, islandHash ) ) addTreeFern( x, y, z, rng.range( 2, 3.6 ) );
	const tftGeo = merge( tfTrunks );
	{

		// knobbly, irregular trunk surface
		const P = tftGeo.attributes.position, Nn = tftGeo.attributes.normal;
		for ( let i = 0; i < P.count; i ++ ) {

			const x = P.getX( i ), y = P.getY( i ), z = P.getZ( i );
			const d = 0.045 * noise3( x * 2.6, y * 1.8, z * 2.6 ) + 0.02 * noise3( x * 9, y * 9 + 3, z * 9 );
			P.setXYZ( i, x + Nn.getX( i ) * d, y + Nn.getY( i ) * d, z + Nn.getZ( i ) * d );

		}

	}

	const tft = new THREE.Mesh( tftGeo, treeFernTrunkMaterial( T.barkDark ) );
	tft.castShadow = true; tft.receiveShadow = true; tft.name = 'treeFernTrunks';
	group.add( tft );
	tfB.forEach( b => meshes.push( b ) );
	meshes.push( tfDead );
	yield 0.6;

	// ---------------- bananas: big paddle leaves along paths and the lagoon
	const banGeos = [ 0, 1, 2 ].map( ( i ) => bananaPlantGeo( rng, { leaves: rng.int( 8, 11 ), stemH: [ 1.6, 2.4, 3.2 ][ i ], len: [ 1.8, 2.7 ] } ) );
	const banB = banGeos.map( ( g, i ) => new Batch( 'banana' + i, g, F.banana ) );
	const banSpots = yield* scatterSteps( rng, D( 90 ), 60000, ( x, z ) => bedOK( x, z, { path: 0.2, slope: 0.4, lagoon: 1.6, col: 2.5 } ) && mountainRaw( x, z ) < 5 && walkwayDist( x, z ) > 3, 1.7, bigHash );
	for ( const [ x, z ] of banSpots ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const k = rng.int( 0, 2 );
		banB[ k ].add( new THREE.Vector3( x, heightAt( x, z ) - 0.05, z ), rng.range( 0, 6.28 ), rng.range( 0.85, 1.25 ), { color: _c.setRGB( rng.range( 0.9, 1.08 ), rng.range( 0.95, 1.08 ), rng.range( 0.85, 1.0 ) ).clone() } );

	}

	meshes.push( ...banB );

	yield 0.63;

	// ---------------- bamboo groves near the glass walls
	const bamGeos = [ bambooClumpGeo( rng, { culms: 14, H: 10 } ), bambooClumpGeo( rng, { culms: 11, H: 7.5 } ) ];
	const bamB = bamGeos.map( ( g, i ) => new Batch( 'bamboo' + i, g, F.bamboo ) );
	const groves = yield* scatterSteps( rng, D( 9 ), 30000, ( x, z ) => {

		const d = ellD( x, z );
		return d > 0.7 && d < 0.9 && bedOK( x, z, { path: 0.15, slope: 0.4, col: 4 } ) && mountainRaw( x, z ) < 1 && z > - 30 && walkwayDist( x, z ) > 5;

	}, 14, new SpatialHash( 8 ) );
	for ( const [ gx, gz ] of groves ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const n = rng.int( 3, 6 );
		for ( let i = 0; i < n * 6 && n > 0; i ++ ) {

			const x = gx + rng.range( - 3.5, 3.5 ), z = gz + rng.range( - 3.5, 3.5 );
			if ( ! bedOK( x, z, { path: 0.18, slope: 0.45, col: 3 } ) || ! bigHash.free( x, z, 1.4 ) ) continue;
			const room = roofH( x, z ) - heightAt( x, z ) - 1.5;
			const k = room > 11 && rng.chance( 0.6 ) ? 0 : 1;
			const sc = Math.min( rng.range( 0.85, 1.2 ), room / ( k ? 7.5 : 10 ) );
			if ( sc < 0.5 ) continue;
			bigHash.add( x, z, 1.4 );
			bamB[ k ].add( new THREE.Vector3( x, heightAt( x, z ) - 0.05, z ), rng.range( 0, 6.28 ), sc );

		}

	}

	meshes.push( ...bamB );

	yield 0.66;

	// ---------------- understory: big leaves, ferns, bushes, grasses, ground cover
	const smallHash = new SpatialHash( 1.5 );
	const monGeos = [ 0, 1, 2 ].map( () => bigLeafPlantGeo( rng, { leaves: rng.int( 6, 9 ), attachV: T.monstera.attach[ 1 ], aspect: 0.95, size: [ 0.45, 0.85 ], height: [ 0.35, 1.2 ], elevR: [ 0.05, 0.6 ], curl: 0.9 } ) );
	const aloGeos = [ 0, 1 ].map( () => bigLeafPlantGeo( rng, { leaves: rng.int( 4, 6 ), attachV: T.alocasia.attach[ 1 ], aspect: 0.82, size: [ 0.45, 0.75 ], height: [ 0.6, 1.4 ], curl: 0.35, cup: 0.05, elevR: [ - 0.95, - 0.45 ] } ) );
	const monB = monGeos.map( ( g, i ) => new Batch( 'monstera' + i, g, F.monstera ) );
	const aloB = aloGeos.map( ( g, i ) => new Batch( 'alocasia' + i, g, F.alocasia ) );
	const bigLeafSpots = yield* scatterSteps( rng, D( 520 ), 80000, ( x, z ) => bedOK( x, z, { path: 0.2, slope: 0.45 } ) && mountainRaw( x, z ) < 6 && pathAt( x, z ) > 0.005, 1.05, smallHash );
	const bigLeafSpots2 = yield* scatterSteps( rng, D( 240 ), 60000, ( x, z ) => bedOK( x, z, { path: 0.2, slope: 0.45 } ) && mountainRaw( x, z ) < 4, 1.15, smallHash );
	for ( const [ x, z ] of [ ...bigLeafSpots, ...bigLeafSpots2 ] ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const y = heightAt( x, z ) - 0.03;
		const s = rng.range( 1.0, 1.7 ) * ( rng.chance( 0.25 ) ? 1.5 : 1 );
		if ( rng.chance( 0.62 ) ) monB[ rng.int( 0, 2 ) ].add( _p.set( x, y, z ).clone(), rng.range( 0, 6.28 ), s );
		else aloB[ rng.int( 0, 1 ) ].add( _p.set( x, y, z ).clone(), rng.range( 0, 6.28 ), s * 1.05 );

	}

	meshes.push( ...monB, ...aloB );

	// bushes
	const bushGeos = [ bushGeo( rng, { cards: 46, rx: 1.0, ry: 0.85 } ), bushGeo( rng, { cards: 36, rx: 0.8, ry: 1.0 } ) ];
	const bushKinds = [ [ F.bushGreen, 0.45 ], [ F.bushMagenta, 0.17 ], [ F.bushOrange, 0.13 ], [ F.bushWhite, 0.13 ], [ F.bushViolet, 0.12 ] ];
	const bushB = bushKinds.map( ( [ f ], i ) => bushGeos.map( ( g, j ) => new Batch( 'bush' + i + '_' + j, g, f ) ) );
	yield 0.68;
	const bushSpots = yield* scatterSteps( rng, D( 1100 ), 120000, ( x, z ) => bedOK( x, z, { path: 0.2, slope: 0.6, lagoon: 1.0 } ), 0.85, smallHash );
	const pickKind = ( x, z ) => {

		// colour drifts: flowering kinds cluster in sweeps
		const n = fbm2( x * 0.03 + 5, z * 0.03 - 2, 2 ) * 0.5 + 0.5;
		const r = rng.next();
		if ( r < 0.42 ) return 0;
		return 1 + Math.min( 3, Math.floor( n * 4 + ( rng.next() - 0.5 ) * 0.8 ) );

	};

	for ( const [ x, z ] of bushSpots ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const k = Math.max( 0, Math.min( 4, pickKind( x, z ) ) );
		const s = rng.range( 0.75, 1.6 );
		bushB[ k ][ rng.int( 0, 1 ) ].add( new THREE.Vector3( x, heightAt( x, z ) - 0.08, z ), rng.range( 0, 6.28 ), s, { sy: s * rng.range( 0.8, 1.2 ) } );

	}

	for ( const [ x, z, y ] of islandScatter( rng, D( 36 ), 2, 9.4, 1.0, islandHash ) ) bushB[ rng.chance( 0.5 ) ? 1 : 3 ][ rng.int( 0, 1 ) ].add( new THREE.Vector3( x, y - 0.05, z ), rng.range( 0, 6.28 ), rng.range( 0.6, 1.0 ) );
	bushB.forEach( arr => meshes.push( ...arr ) );

	const fernGeos = [
		fernClumpGeo( rng, { fronds: 16, len: [ 0.8, 1.15 ] } ),
		fernClumpGeo( rng, { fronds: 12, len: [ 0.6, 0.9 ], start: [ 1.0, 1.4 ] } ),
		fernClumpGeo( rng, { fronds: 18, len: [ 0.9, 1.3 ], droop: [ 2.0, 2.6 ] } )
	];
	const fernB = fernGeos.map( ( g, i ) => new Batch( 'ferns' + i, g, F.fern ) );
	yield 0.69;
	const fernSpots = yield* scatterSteps( rng, D( 2600 ), 200000, ( x, z ) => bedOK( x, z, { path: 0.25, slope: 0.62, casc: 1.2, lagoon: 0.9 } ), 0.62, smallHash );
	for ( const [ x, z ] of fernSpots ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const m = mountainRaw( x, z );
		const s = rng.range( 0.85, 1.55 ) * ( m > 2 ? 1.2 : 1 );
		fernB[ rng.int( 0, 2 ) ].add( new THREE.Vector3( x, heightAt( x, z ) - 0.05, z ), rng.range( 0, 6.28 ), s, { color: _c.setRGB( rng.range( 0.85, 1.1 ), rng.range( 0.9, 1.1 ), rng.range( 0.8, 1.0 ) ).clone() } );

	}

	for ( const [ x, z, y ] of islandScatter( rng, D( 70 ), 1.5, 9.6, 0.7, islandHash ) ) fernB[ rng.int( 0, 2 ) ].add( new THREE.Vector3( x, y - 0.05, z ), rng.range( 0, 6.28 ), rng.range( 0.8, 1.3 ) );
	meshes.push( ...fernB );
	yield 0.7;

	// ground cover (low, dense) to hide soil
	const coverGeo = bushGeo( rng, { cards: 18, rx: 0.75, ry: 0.28, size: [ 0.35, 0.55 ], lift: 0.05 } );
	const coverB = new Batch( 'cover', coverGeo, F.cover, { cast: false } );
	const coverHash = new SpatialHash( 1 );
	const coverSpots = yield* scatterSteps( rng, D( 6500 ), 260000, ( x, z ) => bedOK( x, z, { path: 0.3, slope: 0.85, lagoon: 0.7, casc: 1.0, col: 1.0 } ), 0.4, coverHash );
	for ( const [ x, z ] of coverSpots ) coverB.add( new THREE.Vector3( x, heightAt( x, z ) - 0.04, z ), rng.range( 0, 6.28 ), rng.range( 0.8, 1.5 ), { color: _c.setRGB( rng.range( 0.75, 1.1 ), rng.range( 0.85, 1.1 ), rng.range( 0.7, 1.0 ) ).clone() } );
	for ( const [ x, z, y ] of islandScatter( rng, D( 120 ), 0.5, 9.8, 0.5, new SpatialHash( 1 ) ) ) coverB.add( new THREE.Vector3( x, y - 0.03, z ), rng.range( 0, 6.28 ), rng.range( 0.8, 1.4 ) );
	meshes.push( coverB );
	yield 0.8;

	// grasses: path edges, lagoon shore, terraces
	const grassGeos = [
		grassClumpGeo( rng, { blades: 30, h: [ 0.3, 0.65 ] } ),
		grassClumpGeo( rng, { blades: 34, h: [ 0.9, 1.7 ], w: [ 0.015, 0.03 ], bend: 0.35, base: [ 0.05, 0.1, 0.03 ], tip: [ 0.5, 0.58, 0.22 ] } ),
		grassClumpGeo( rng, { blades: 24, h: [ 0.5, 0.9 ], w: [ 0.03, 0.05 ], bend: 0.7, base: [ 0.05, 0.09, 0.04 ], tip: [ 0.34, 0.48, 0.2 ] } )
	];
	const grassB = grassGeos.map( ( g, i ) => new Batch( 'grass' + i, g, F.grass, { cast: i === 1 } ) );
	const grassHash = new SpatialHash( 1 );
	const gSpots = yield* scatterSteps( rng, D( 1800 ), 140000, ( x, z ) => {

		const p = pathAt( x, z );
		const sd = lagoonSD( x, z );
		const edge = p > 0.02 && p < 0.3;
		const shore = sd > 0.7 && sd < 4;
		return ( edge || shore || mountainRaw( x, z ) > 1 || rng.chance( 0.2 ) ) && bedOK( x, z, { path: 0.3, slope: 0.7, lagoon: 0.7, casc: 0.9, col: 1.0 } );

	}, 0.5, grassHash );
	for ( const [ x, z ] of gSpots ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const sd = lagoonSD( x, z );
		const k = sd < 4 && rng.chance( 0.6 ) ? 1 : rng.chance( 0.7 ) ? 0 : 2;
		grassB[ k ].add( new THREE.Vector3( x, heightAt( x, z ) - 0.03, z ), rng.range( 0, 6.28 ), rng.range( 0.7, 1.3 ) );

	}

	// island rim grasses
	for ( let i = 0; i < D( 90 ); i ++ ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const th = rng.next() * Math.PI * 2;
		const r = islandRim( th ) - rng.range( 0.2, 0.9 );
		grassB[ rng.chance( 0.5 ) ? 0 : 2 ].add( new THREE.Vector3( ISLAND.x + Math.cos( th ) * r, islandTopY( r, th ) - 0.03, ISLAND.z + Math.sin( th ) * r ), rng.range( 0, 6.28 ), rng.range( 0.8, 1.3 ) );

	}

	meshes.push( ...grassB );

	// papyrus at the water's edge
	const papB = new Batch( 'papyrus', papyrusGeo( rng ), F.papyrus );
	for ( let i = 0; i < D( 46 ); i ++ ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const th = rng.next() * Math.PI * 2;
		if ( th > Math.PI * 0.35 && th < Math.PI * 0.65 ) continue; // keep the pier view clear
		const r = lagoonR( th ) - rng.range( 0.4, 1.6 );
		const x = LAGOON.x + Math.cos( th ) * r, z = LAGOON.z + Math.sin( th ) * r;
		papB.add( new THREE.Vector3( x, LAGOON.level - 0.3, z ), rng.range( 0, 6.28 ), rng.range( 0.8, 1.25 ) );

	}

	meshes.push( papB );

	// ---------------- vines
	const vineLens = [ 1.6, 3, 5, 8 ];
	const vineB = vineLens.map( ( L, i ) => new Batch( 'vines' + i, vineGeo( L ), F.vine ) );
	// island rim curtains
	for ( let i = 0; i < D( 150 ); i ++ ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const th = rng.next() * Math.PI * 2;
		let nearStream = false;
		for ( const a of STREAM_ANGLES ) if ( Math.abs( ( ( th - a + Math.PI * 3 ) % ( Math.PI * 2 ) ) - Math.PI ) < 0.09 ) nearStream = true;
		if ( nearStream ) continue;
		const r = islandRim( th ) + 0.05;
		const k = rng.chance( 0.45 ) ? 3 : rng.chance( 0.6 ) ? 2 : 1;
		vineB[ k ].add( new THREE.Vector3( ISLAND.x + Math.cos( th ) * r, islandTopY( r - 0.1, th ) - 0.2, ISLAND.z + Math.sin( th ) * r ), - th + Math.PI / 2 + rng.range( - 0.4, 0.4 ), rng.range( 0.75, 1.15 ), { sy: rng.range( 0.75, 1.25 ) } );

	}

	// skywalk edges
	for ( let i = 0; i < D( 260 ); i ++ ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const t = rng.next() * Math.PI * 2;
		const side = rng.chance( 0.6 ) ? 1 : - 1;
		const [ x, z ] = walkPoint( t, side * ( WALK.width / 2 + 0.06 ) );
		const k = rng.chance( 0.6 ) ? 0 : 1;
		vineB[ k ].add( new THREE.Vector3( x, WALK.y - 0.08, z ), rng.range( 0, 6.28 ), rng.range( 0.8, 1.2 ), { sy: rng.range( 0.6, 1.2 ) } );

	}

	// terrace risers: drape from ledges where the ground falls away
	let placed = 0;
	for ( let i = 0; i < 120000 && placed < D( 1000 ); i ++ ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const x = rng.range( - 38, 38 ), z = rng.range( - 50, - 12 );
		if ( mountainRaw( x, z ) < 2 ) continue;
		const h0 = heightAt( x, z );
		// find the downhill direction
		const gx = heightAt( x + 0.6, z ) - heightAt( x - 0.6, z ), gz = heightAt( x, z + 0.6 ) - heightAt( x, z - 0.6 );
		const gl = Math.hypot( gx, gz );
		if ( gl < 0.05 ) continue;
		const dx = - gx / gl, dz = - gz / gl;
		const drop = h0 - heightAt( x + dx * 1.0, z + dz * 1.0 );
		if ( drop < 1.2 || slopeAt( x, z ) > 0.5 ) continue;
		if ( distToCascade( x, z )[ 0 ] < 1.8 ) continue;
		vineB[ rng.chance( 0.6 ) ? 0 : 1 ].add( new THREE.Vector3( x + dx * 0.3, h0 + 0.05, z + dz * 0.3 ), Math.atan2( dx, dz ) + rng.range( - 0.5, 0.5 ), rng.range( 0.8, 1.2 ), { sy: rng.range( 0.6, 1.1 ) } );
		placed ++;

	}

	meshes.push( ...vineB );

	// ---------------- lily pads & lotus
	const lilyGeo = new THREE.CircleGeometry( 0.5, 18 );
	lilyGeo.rotateX( - Math.PI / 2 );
	const lilyB = new Batch( 'lilies', lilyGeo, F.lily, { cast: false } );
	const lotusB = new Batch( 'lotus', lotusGeo( rng ), F.lotus, { cast: false } );
	const lilyHash = new SpatialHash( 1 );
	const impacts = STREAM_ANGLES.map( th => [ ISLAND.x + Math.cos( th ) * 12.2, ISLAND.z + Math.sin( th ) * 12.2 ] );
	let lilies = 0;
	for ( let i = 0; i < 20000 && lilies < D( 120 ); i ++ ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const th = rng.next() * Math.PI * 2;
		const r = lagoonR( th ) - rng.range( 0.6, 4.5 );
		const x = LAGOON.x + Math.cos( th ) * r, z = LAGOON.z + Math.sin( th ) * r;
		if ( impacts.some( ( [ ix, iz ] ) => ( ix - x ) ** 2 + ( iz - z ) ** 2 < 16 ) ) continue;
		if ( fbm2( x * 0.12, z * 0.12, 2 ) < 0.0 ) continue; // drifts
		if ( Math.abs( x ) < 3.8 && z > 12 ) continue;
		const s = rng.range( 0.55, 1.15 );
		if ( ! lilyHash.free( x, z, s * 0.5 ) ) continue;
		lilyHash.add( x, z, s * 0.5 );
		lilyB.add( new THREE.Vector3( x, LAGOON.level + 0.015 + rng.next() * 0.004, z ), rng.range( 0, 6.28 ), s );
		if ( rng.chance( 0.12 ) ) lotusB.add( new THREE.Vector3( x + 0.1, LAGOON.level + 0.05, z ), rng.range( 0, 6.28 ), rng.range( 0.9, 1.3 ) );
		lilies ++;

	}

	meshes.push( lilyB, lotusB );
	yield 0.9;

	// ---------------- rocks
	const rockMat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.85 } );
	rockMat.onBeforeCompile = ( s ) => {

		s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWN; varying vec3 vWP2;' )
			.replace( '#include <worldpos_vertex>', `#include <worldpos_vertex>
				#ifdef USE_INSTANCING
				vWN = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * objectNormal );
				vWP2 = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
				#else
				vWN = normalize( mat3( modelMatrix ) * objectNormal );
				vWP2 = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
				#endif` );
		s.fragmentShader = s.fragmentShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWN; varying vec3 vWP2;\nfloat rh( vec3 p ) { p = fract( p * 0.3183 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }\nfloat rn( vec3 x ) { vec3 i = floor( x ); vec3 f = fract( x ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( mix( rh( i ), rh( i + vec3( 1, 0, 0 ) ), f.x ), mix( rh( i + vec3( 0, 1, 0 ) ), rh( i + vec3( 1, 1, 0 ) ), f.x ), f.y ), mix( mix( rh( i + vec3( 0, 0, 1 ) ), rh( i + vec3( 1, 0, 1 ) ), f.x ), mix( rh( i + vec3( 0, 1, 1 ) ), rh( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z ); }' )
			.replace( '#include <map_fragment>', `
				float rn1 = rn( vWP2 * 1.3 ) * 0.6 + rn( vWP2 * 4.1 ) * 0.4;
				vec3 rc = mix( vec3( 0.12, 0.115, 0.105 ), vec3( 0.36, 0.34, 0.31 ), rn1 );
				float mossy = smoothstep( 0.35, 0.8, vWN.y + rn( vWP2 * 2.0 ) * 0.4 );
				rc = mix( rc, vec3( 0.07, 0.13, 0.035 ) * ( 0.7 + rn1 * 0.6 ), mossy );
				float wetR = smoothstep( 0.8, - 0.1, vWP2.y );
				diffuseColor.rgb = rc * ( 1.0 - wetR * 0.35 );` );

	};

	rockMat.customProgramCacheKey = () => 'rock-v1';
	const rockGeos = [ 0, 1, 2, 3 ].map( () => rockGeo( rng ) );
	const rockItems = rockGeos.map( () => [] );
	// natural back edge of the lagoon + cascade foot
	for ( let i = 0; i < 46; i ++ ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const th = rng.range( BACK_GAP[ 0 ] - 0.1, BACK_GAP[ 1 ] + 0.1 );
		const r = lagoonR( th ) + rng.range( - 0.8, 1.2 );
		const x = LAGOON.x + Math.cos( th ) * r, z = LAGOON.z + Math.sin( th ) * r;
		if ( distToCascade( x, z )[ 0 ] < 1.3 ) continue;
		rockItems[ rng.int( 0, 3 ) ].push( [ x, Math.max( heightAt( x, z ), LAGOON.level ) - 0.1, z, rng.range( 0.5, 1.6 ) ] );

	}

	// scattered boulders in the beds and on the terraces
	const rockSpots = yield* scatterSteps( rng, D( 60 ), 30000, ( x, z ) => bedOK( x, z, { path: 0.1, slope: 0.6 } ), 2.5, new SpatialHash( 2 ) );
	for ( const [ x, z ] of rockSpots ) rockItems[ rng.int( 0, 3 ) ].push( [ x, heightAt( x, z ) - 0.15, z, rng.range( 0.35, 1.1 ) ] );
	rockGeos.forEach( ( g, gi ) => {

		const items = rockItems[ gi ];
		if ( ! items.length ) return;
		const m = new THREE.InstancedMesh( g, rockMat, items.length );
		items.forEach( ( [ x, y, z, s ], i ) => {

			_q.setFromEuler( _e.set( 0, rng.range( 0, 6.28 ), 0 ) );
			_m.compose( _p.set( x, y, z ), _q, _s.set( s * rng.range( 0.9, 1.5 ), s, s * rng.range( 0.9, 1.3 ) ) );
			m.setMatrixAt( i, _m );

		} );
		m.castShadow = true; m.receiveShadow = true;
		m.name = 'rocks' + gi;
		group.add( m );

	} );

	// ---------------- build instanced batches
	const instanced = [];
	for ( const b of meshes ) {

		if ( ( ++ _y & 7 ) === 0 ) yield; // hand control back to the page now and then

		const m = b.build( rng );
		if ( ! m ) continue;
		// big batches are split into grid chunks so each view, the reflection and
		// the shadow pass only draw the chunks they can see
		const g = m.geometry;
		const tris = ( g.index ? g.index.count : g.attributes.position.count ) / 3 * m.count;
		// (only the heaviest batches, in quadrants: every chunk costs a draw call in
		// each pass, so finer chunks would trade GPU time for CPU time)
		const parts = tris > 80000 ? splitInstanced( m, gridKey( 46 ), { margin: 2.5, minPerChunk: 24 } ) : [ m ];
		if ( parts.length === 1 ) {

			// wind moves the leaves a little: pad the bounds, then let it be culled
			m.boundingSphere.radius += 2.5;
			m.frustumCulled = true;

		}

		for ( const part of parts ) {

			group.add( part );
			instanced.push( part );

		}

		if ( parts.length > 1 ) m.dispose();

	}

	yield 1;
	return {
		group, instanced,
		setDensity( d ) {

			for ( const m of instanced ) m.count = Math.max( 1, Math.round( m.userData.fullCount * d ) );

		}
	};

}
