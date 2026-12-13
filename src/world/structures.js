import * as THREE from 'three';
import { A, B, WALK, ISLAND, roofH, ellD } from '../core/config.js';
import { RNG, fbm2, noise2, noise3 } from '../core/rng.js';
import { taperedTube, cubicPts, merge } from '../core/geom.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeGlassMaterial, registerNight } from './roof.js';
import { GLSL_NOISE } from '../core/glsl.js';
import { U } from '../core/materials.js';

// ---------------------------------------------------------------------------
// Dendriform "tree" columns that branch into the gridshell
// ---------------------------------------------------------------------------
export const COLUMN_SPOTS = [ 15, 72, 108, 165, 206, 334 ].map( deg => {

	const t = THREE.MathUtils.degToRad( deg );
	return [ Math.cos( t ) * 47, Math.sin( t ) * 34 ];

} );

export function buildColumns( heightAt ) {

	const rng = new RNG( 77 );
	const geos = [];
	const caps = [];
	for ( const [ cx, cz ] of COLUMN_SPOTS ) {

		const y0 = heightAt( cx, cz ) - 0.3;
		const S = new THREE.Vector3( cx, 11.5 + rng.range( - 0.6, 0.6 ), cz );
		const base = new THREE.Vector3( cx, y0, cz );
		// trunk with a subtle flare at the foot
		const trunk = cubicPts( base, base.clone().add( new THREE.Vector3( 0, 4, 0 ) ), S.clone().add( new THREE.Vector3( 0, - 4, 0 ) ), S, 18 );
		geos.push( taperedTube( trunk, trunk.map( ( p, i ) => 0.62 - 0.2 * ( i / 18 ) + 0.18 * Math.exp( - i * 0.7 ) ), 20, { capEnd: false } ) );
		const sph = new THREE.SphereGeometry( 0.44, 20, 12 ); sph.translate( S.x, S.y, S.z ); geos.push( sph );
		const phi0 = rng.next() * Math.PI;
		for ( let k = 0; k < 4; k ++ ) {

			const phi = phi0 + k * Math.PI / 2 + rng.range( - 0.15, 0.15 );
			const dir = new THREE.Vector3( Math.cos( phi ), 0, Math.sin( phi ) );
			const P1 = S.clone().addScaledVector( dir, 4.2 ).add( new THREE.Vector3( 0, 6.2, 0 ) );
			const b1 = cubicPts( S, S.clone().add( new THREE.Vector3( 0, 2.6, 0 ) ), P1.clone().addScaledVector( dir, - 1.6 ).add( new THREE.Vector3( 0, - 1.6, 0 ) ), P1, 14 );
			geos.push( taperedTube( b1, b1.map( ( p, i ) => 0.36 - 0.1 * i / 14 ), 14, { capEnd: false } ) );
			const s1 = new THREE.SphereGeometry( 0.27, 14, 10 ); s1.translate( P1.x, P1.y, P1.z ); geos.push( s1 );
			for ( const sgn of [ - 1, 1 ] ) {

				const phi2 = phi + sgn * ( 0.42 + rng.range( - 0.08, 0.08 ) );
				const d2 = new THREE.Vector3( Math.cos( phi2 ), 0, Math.sin( phi2 ) );
				const tx = P1.x + d2.x * 5.2, tz = P1.z + d2.z * 5.2;
				const R = new THREE.Vector3( tx, roofH( tx, tz ) - 0.5, tz );
				const b2 = cubicPts( P1, P1.clone().addScaledVector( dir, 1.6 ).add( new THREE.Vector3( 0, 1.6, 0 ) ), R.clone().add( new THREE.Vector3( 0, - 2.5, 0 ) ), R, 14 );
				geos.push( taperedTube( b2, b2.map( ( p, i ) => 0.24 - 0.09 * i / 14 ), 12, { capEnd: false } ) );
				caps.push( R );

			}

		}

	}

	for ( const R of caps ) {

		const c = new THREE.CylinderGeometry( 0.45, 0.18, 0.4, 16 );
		c.translate( R.x, R.y + 0.25, R.z );
		geos.push( c );

	}

	const g = merge( geos, [ 'position', 'normal' ] );
	const mat = new THREE.MeshStandardMaterial( { color: 0xf1f1ec, roughness: 0.42, metalness: 0.18, envMapIntensity: 1.0 } );
	const mesh = new THREE.Mesh( g, mat );
	mesh.castShadow = true;
	mesh.receiveShadow = true;
	mesh.name = 'columns';
	return mesh;

}

// ---------------------------------------------------------------------------
// Halo skywalk: a floating elliptical walkway with glass balustrades
// ---------------------------------------------------------------------------
export function walkPoint( t, off = 0 ) {

	const c = Math.cos( t ), s = Math.sin( t );
	const x = WALK.x + WALK.rx * c, z = WALK.z + WALK.rz * s;
	// outward normal of the ellipse
	let nx = c / WALK.rx, nz = s / WALK.rz;
	const l = Math.hypot( nx, nz ); nx /= l; nz /= l;
	return [ x + nx * off, z + nz * off, nx, nz ];

}

export function buildSkywalk() {

	const group = new THREE.Group();
	group.name = 'skywalk';
	const N = 480;
	const w = WALK.width, y = WALK.y;
	// profile in (offset, height) around the deck, clockwise from top-outer
	const prof = [ [ w / 2, 0 ], [ w / 2 + 0.06, - 0.12 ], [ w / 2, - 0.3 ], [ w * 0.25, - 0.62 ], [ 0, - 0.7 ], [ - w * 0.25, - 0.62 ], [ - w / 2, - 0.3 ], [ - w / 2 - 0.06, - 0.12 ], [ - w / 2, 0 ] ];
	const bodyGeos = [];
	for ( let k = 0; k < prof.length - 1; k ++ ) {

		const pos = [], idx = [];
		for ( let i = 0; i <= N; i ++ ) {

			const t = i / N * Math.PI * 2;
			for ( const pp of [ prof[ k ], prof[ k + 1 ] ] ) {

				const [ x, z ] = walkPoint( t, pp[ 0 ] );
				pos.push( x, y + pp[ 1 ], z );

			}

		}

		for ( let i = 0; i < N; i ++ ) {

			const a = i * 2;
			idx.push( a, a + 1, a + 2, a + 1, a + 3, a + 2 );

		}

		const g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
		g.setIndex( idx );
		g.computeVertexNormals();
		bodyGeos.push( g );

	}

	const white = new THREE.MeshStandardMaterial( { color: 0xf2f2ee, roughness: 0.35, metalness: 0.1, side: THREE.DoubleSide } );
	const body = new THREE.Mesh( merge( bodyGeos, [ 'position', 'normal' ] ), white );
	body.castShadow = true; body.receiveShadow = true;
	group.add( body );

	// timber deck
	const dpos = [], duv = [], didx = [];
	for ( let i = 0; i <= N; i ++ ) {

		const t = i / N * Math.PI * 2;
		const a = walkPoint( t, - w / 2 ), b = walkPoint( t, w / 2 );
		dpos.push( a[ 0 ], y + 0.005, a[ 1 ], b[ 0 ], y + 0.005, b[ 1 ] );
		const s = i / N * 155;
		duv.push( s, 0, s, w );

	}

	for ( let i = 0; i < N; i ++ ) {

		const a = i * 2;
		didx.push( a, a + 2, a + 1, a + 1, a + 2, a + 3 );

	}

	const dg = new THREE.BufferGeometry();
	dg.setAttribute( 'position', new THREE.Float32BufferAttribute( dpos, 3 ) );
	dg.setAttribute( 'uv', new THREE.Float32BufferAttribute( duv, 2 ) );
	dg.setIndex( didx );
	dg.computeVertexNormals();
	const deckMat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.55 } );
	deckMat.onBeforeCompile = ( s ) => {

		s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nvarying vec2 vDeckUv;' )
			.replace( '#include <uv_vertex>', '#include <uv_vertex>\nvDeckUv = uv;' );
		s.fragmentShader = s.fragmentShader.replace( '#include <common>', '#include <common>\nvarying vec2 vDeckUv;\n' + GLSL_NOISE )
			.replace( '#include <map_fragment>', `
				float board = floor( vDeckUv.y / 0.16 );
				float along = vDeckUv.x * 0.45 + hash12( vec2( board, 3.0 ) ) * 10.0;
				float grain = vnoise( vec2( along * 6.0, vDeckUv.y * 40.0 ) ) * 0.5 + vnoise( vec2( along * 1.3, board ) ) * 0.5;
				float gap = smoothstep( 0.0, 0.012, abs( fract( vDeckUv.y / 0.16 ) - 0.5 ) - 0.47 );
				vec3 wood = mix( vec3( 0.42, 0.29, 0.17 ), vec3( 0.60, 0.44, 0.28 ), grain ) * ( 0.85 + 0.3 * hash12( vec2( board, floor( along / 3.0 ) ) ) );
				diffuseColor.rgb = wood * ( 1.0 - gap * 0.6 );` );

	};

	const deck = new THREE.Mesh( dg, deckMat );
	deck.receiveShadow = true;
	group.add( deck );

	// glass balustrades & handrails
	const glassGeos = [];
	const railPts = { in: [], out: [] };
	for ( const side of [ - 1, 1 ] ) {

		const pos = [], idx = [];
		const off = side * ( w / 2 - 0.08 );
		for ( let i = 0; i <= N; i ++ ) {

			const t = i / N * Math.PI * 2;
			const [ x, z ] = walkPoint( t, off );
			pos.push( x, y + 0.04, z, x, y + 1.08, z );
			if ( i % 2 === 0 ) ( side < 0 ? railPts.in : railPts.out ).push( new THREE.Vector3( x, y + 1.1, z ) );

		}

		for ( let i = 0; i < N; i ++ ) {

			const a = i * 2;
			idx.push( a, a + 2, a + 1, a + 1, a + 2, a + 3 );

		}

		const g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
		g.setIndex( idx );
		g.computeVertexNormals();
		glassGeos.push( g );

	}

	const bal = new THREE.Mesh( merge( glassGeos, [ 'position', 'normal' ] ), makeGlassMaterial( { opacity: 0.09, roughness: 0.02, envMapIntensity: 1.0, color: 0xe8fff6 } ) );
	bal.renderOrder = 11;
	bal.userData.noEnv = true;
	group.add( bal );
	const steel = new THREE.MeshStandardMaterial( { color: 0xd8dad8, roughness: 0.22, metalness: 0.85 } );
	for ( const k of [ 'in', 'out' ] ) {

		const r = new THREE.Mesh( taperedTube( railPts[ k ], 0.035, 8, { capEnd: false } ), steel );
		r.castShadow = true;
		group.add( r );

	}

	// LED light lines under both lips
	const ledMat = new THREE.MeshStandardMaterial( { color: 0x111111, emissive: new THREE.Color( 1.0, 0.86, 0.66 ), emissiveIntensity: 0.4 } );
	registerNight( ledMat, 9, 0.6 );
	for ( const side of [ - 1, 1 ] ) {

		const pts = [];
		for ( let i = 0; i <= N; i += 2 ) {

			const t = i / N * Math.PI * 2;
			const [ x, z ] = walkPoint( t, side * ( w / 2 + 0.02 ) );
			pts.push( new THREE.Vector3( x, y - 0.2, z ) );

		}

		group.add( new THREE.Mesh( taperedTube( pts, 0.035, 6, { capEnd: false } ), ledMat ) );

	}

	// hangers to the roof
	const hangGeos = [];
	const M = 34;
	for ( let i = 0; i < M; i ++ ) {

		const t = ( i + 0.5 ) / M * Math.PI * 2;
		for ( const side of [ - 1, 1 ] ) {

			const [ x, z ] = walkPoint( t, side * ( w / 2 + 0.05 ) );
			const top = roofH( x, z ) - 0.35;
			const c = new THREE.CylinderGeometry( 0.022, 0.022, top - y + 0.2, 5, 1, true );
			c.translate( x, ( top + y ) / 2 - 0.1, z );
			hangGeos.push( c );

		}

	}

	const hangers = new THREE.Mesh( merge( hangGeos, [ 'position', 'normal' ] ), steel );
	group.add( hangers );

	return group;

}

// ---------------------------------------------------------------------------
// Floating sky island
// ---------------------------------------------------------------------------
export const STREAM_ANGLES = [ 0.35, 1.2, 1.85, 2.65, 3.55, 4.45, 5.4 ];

export function islandRim( th ) {

	return ISLAND.radius * ( 1 + 0.055 * Math.sin( 5 * th + 1 ) + 0.035 * Math.sin( 9 * th + 2 ) + 0.02 * Math.sin( 17 * th ) );

}

export function islandTopY( r, th ) {

	const rim = islandRim( th );
	const f = Math.min( 1, r / rim );
	let y = ISLAND.top + 0.9 * ( 1 - f * f ) + 0.25 * noise2( Math.cos( th ) * r * 0.3, Math.sin( th ) * r * 0.3 );
	// spillway notches where the falls leave the island
	for ( const a of STREAM_ANGLES ) {

		let d = Math.abs( ( ( th - a + Math.PI * 3 ) % ( Math.PI * 2 ) ) - Math.PI );
		y -= 0.35 * Math.exp( - d * d * 300 ) * f * f;

	}

	return y;

}

export function buildIsland() {

	const group = new THREE.Group();
	group.name = 'island';
	const NT = 160, NR = 64;
	const cx = ISLAND.x, cz = ISLAND.z;
	// underside: from rim (k=0) down to the tip (k=NR)
	const pos = [], idx = [];
	for ( let k = 0; k <= NR; k ++ ) {

		const f = 1 - k / NR; // 1 at rim, 0 at tip
		for ( let i = 0; i <= NT; i ++ ) {

			const th = i / NT * Math.PI * 2;
			const ct = Math.cos( th ), st = Math.sin( th );
			const rim = islandRim( th );
			const lobes = 1 + 0.35 * Math.max( 0, Math.sin( 3 * th + 0.7 ) ) * ( 1 - f );
			let r = rim * Math.pow( f, 0.58 ) * lobes;
			const strata = 0.22 * Math.sin( f * 34 + 2.2 * noise2( ct * 1.5, st * 1.5 ) );
			const lumps = 0.9 * noise3( ct * 2.2, st * 2.2, f * 3.0 ) + 0.35 * noise3( ct * 6, st * 6, f * 8 );
			r = Math.max( 0, r + ( strata + lumps ) * Math.pow( f, 0.5 ) * ( f < 0.98 ? 1 : 0.2 ) );
			let y = ISLAND.tip + ( ISLAND.top - ISLAND.tip ) * Math.pow( f, 0.85 ) - 0.55;
			y += 0.8 * noise3( ct * 3, st * 3, 4.0 ) * ( 1 - f ) * ( 1 - f );
			if ( k === 0 ) {

				y = islandTopY( rim, th ) - 0.05; r = rim;

			}
			pos.push( cx + ct * r, y, cz + st * r );

		}

	}

	for ( let k = 0; k < NR; k ++ ) {

		for ( let i = 0; i < NT; i ++ ) {

			const a = k * ( NT + 1 ) + i, b = a + NT + 1;
			idx.push( a, a + 1, b, a + 1, b + 1, b );

		}

	}

	const ug = new THREE.BufferGeometry();
	ug.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	ug.setIndex( idx );
	ug.computeVertexNormals();

	const veinI = { value: 0.5 };
	const rockMat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.78, metalness: 0.05, emissive: new THREE.Color( 1, 1, 1 ) } );
	rockMat.onBeforeCompile = ( s ) => {

		s.uniforms.uVein = veinI;
		s.uniforms.uTime = U.uTime;
		s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWP;' )
			.replace( '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;' );
		s.fragmentShader = s.fragmentShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWP;\nuniform float uVein;\nuniform float uTime;\n' + GLSL_NOISE )
			.replace( '#include <map_fragment>', `
				float n = vnoise3( vWP * 0.45 ) * 0.6 + vnoise3( vWP * 1.7 ) * 0.4;
				float band = sin( vWP.y * 3.0 + n * 4.0 ) * 0.5 + 0.5;
				vec3 rock = mix( vec3( 0.07, 0.065, 0.06 ), vec3( 0.21, 0.19, 0.16 ), n * 0.7 + band * 0.3 );
				float moss = smoothstep( ${( ISLAND.top - 2.5 ).toFixed( 2 )}, ${( ISLAND.top - 0.3 ).toFixed( 2 )}, vWP.y ) * smoothstep( 0.4, 0.7, n );
				rock = mix( rock, vec3( 0.08, 0.13, 0.04 ), moss );
				diffuseColor.rgb = rock;` )
			.replace( '#include <emissivemap_fragment>', `
				float vn = vnoise3( vWP * vec3( 0.32, 0.12, 0.32 ) + vec3( 0.0, uTime * 0.02, 0.0 ) );
				float vein = 1.0 - smoothstep( 0.0, 0.035, abs( vn - 0.5 ) );
				float vn2 = vnoise3( vWP * 0.9 + 7.0 );
				vein = max( vein, ( 1.0 - smoothstep( 0.0, 0.025, abs( vn2 - 0.5 ) ) ) * 0.5 );
				float pulse = 0.75 + 0.25 * sin( uTime * 0.8 - vWP.y * 0.5 );
				totalEmissiveRadiance = vec3( 0.35, 1.0, 0.82 ) * vein * uVein * pulse * smoothstep( ${( ISLAND.top - 1.0 ).toFixed( 2 )}, ${( ISLAND.top - 4.0 ).toFixed( 2 )}, vWP.y );` );

	};

	rockMat.customProgramCacheKey = () => 'island-rock-v1';
	const under = new THREE.Mesh( ug, rockMat );
	under.castShadow = true; under.receiveShadow = true;
	group.add( under );

	// top surface (soil / moss)
	const tpos = [], tidx = [];
	const RR = 18;
	tpos.push( cx, islandTopY( 0, 0 ), cz );
	for ( let k = 1; k <= RR; k ++ ) {

		for ( let i = 0; i <= NT; i ++ ) {

			const th = i / NT * Math.PI * 2;
			const r = islandRim( th ) * k / RR;
			tpos.push( cx + Math.cos( th ) * r, islandTopY( r, th ), cz + Math.sin( th ) * r );

		}

	}

	for ( let i = 0; i < NT; i ++ ) tidx.push( 0, 1 + i + 1, 1 + i );
	for ( let k = 1; k < RR; k ++ ) {

		for ( let i = 0; i < NT; i ++ ) {

			const a = 1 + ( k - 1 ) * ( NT + 1 ) + i, b = a + NT + 1;
			tidx.push( a, a + 1, b, a + 1, b + 1, b );

		}

	}

	const tg = new THREE.BufferGeometry();
	tg.setAttribute( 'position', new THREE.Float32BufferAttribute( tpos, 3 ) );
	tg.setIndex( tidx );
	tg.computeVertexNormals();
	const soilMat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.95 } );
	soilMat.onBeforeCompile = ( s ) => {

		s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWP;' )
			.replace( '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;' );
		s.fragmentShader = s.fragmentShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWP;\n' + GLSL_NOISE )
			.replace( '#include <map_fragment>', `
				float n = fbm3( vWP.xz * 0.5 );
				diffuseColor.rgb = mix( vec3( 0.05, 0.035, 0.02 ), vec3( 0.09, 0.15, 0.035 ), smoothstep( 0.35, 0.6, n ) );` );

	};

	const top = new THREE.Mesh( tg, soilMat );
	top.receiveShadow = true; top.castShadow = true;
	group.add( top );

	// suspension cables
	const steel = new THREE.MeshStandardMaterial( { color: 0xcfd2d2, roughness: 0.25, metalness: 0.9 } );
	const cg = [];
	for ( let i = 0; i < 8; i ++ ) {

		const th = i / 8 * Math.PI * 2 + 0.2;
		const x0 = cx + Math.cos( th ) * 7.2, z0 = cz + Math.sin( th ) * 7.2;
		const x1 = cx + Math.cos( th ) * 12.5, z1 = cz + Math.sin( th ) * 12.5;
		const p0 = new THREE.Vector3( x0, ISLAND.top + 0.4, z0 ), p1 = new THREE.Vector3( x1, roofH( x1, z1 ) - 0.4, z1 );
		cg.push( taperedTube( [ p0, p1 ], 0.028, 5, { capEnd: false } ) );

	}

	const cables = new THREE.Mesh( merge( cg, [ 'position', 'normal' ] ), steel );
	group.add( cables );

	// a faceted crystal pendant of light at the tip, with a few satellite shards
	const lanternMat = new THREE.MeshStandardMaterial( {
		color: 0x16302c, roughness: 0.12, metalness: 0.35, flatShading: true,
		emissive: new THREE.Color( 0.45, 1.0, 0.85 ), emissiveIntensity: 0.6
	} );
	registerNight( lanternMat, 12, 0.6 );
	const crystals = [];
	const shard = ( r, h, x, y, z, tilt, yaw ) => {

		const g = new THREE.OctahedronGeometry( 1, 0 );
		g.scale( r, h, r );
		g.rotateZ( tilt );
		g.rotateY( yaw );
		g.translate( x, y, z );
		crystals.push( g );

	};

	const ty = ISLAND.tip - 0.35;
	shard( 0.42, 1.55, 0, - 1.25, 0, 0, 0.3 );
	shard( 0.2, 0.75, 0.42, - 0.55, 0.1, 0.45, 1.1 );
	shard( 0.16, 0.6, - 0.36, - 0.5, 0.22, - 0.5, 2.0 );
	shard( 0.14, 0.5, 0.05, - 0.45, - 0.4, 0.3, - 1.2 );
	const lantern = new THREE.Mesh( merge( crystals, [ 'position', 'normal' ] ), lanternMat );
	lantern.position.set( cx, ty, cz );
	lantern.castShadow = true;
	group.add( lantern );

	return { group, veinI };

}

// ---------------------------------------------------------------------------
// Exterior: plaza, reflecting moat, lawns and distant hills
// ---------------------------------------------------------------------------
export function buildExterior() {

	const group = new THREE.Group();
	group.name = 'exterior';
	const g = new THREE.CircleGeometry( 1800, 96, 0, Math.PI * 2 );
	g.rotateX( - Math.PI / 2 );
	const mat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.9 } );
	mat.onBeforeCompile = ( s ) => {

		s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWP;' )
			.replace( '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;' );
		s.fragmentShader = s.fragmentShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWP;\nfloat eRough = 0.9;\n' + GLSL_NOISE )
			.replace( '#include <map_fragment>', `
				vec2 q = vWP.xz / vec2( ${A.toFixed( 1 )}, ${B.toFixed( 1 )} );
				float d = length( q );
				if ( d < 0.985 ) discard;
				float dist = ( d - 1.0 ) * ${( ( A + B ) / 2 ).toFixed( 1 )};
				float n = fbm3( vWP.xz * 0.08 );
				vec3 lawn = mix( vec3( 0.035, 0.075, 0.025 ), vec3( 0.075, 0.13, 0.04 ), n );
				lawn = mix( lawn, vec3( 0.1, 0.12, 0.05 ), smoothstep( 0.6, 0.8, vnoise( vWP.xz * 0.02 ) ) * 0.4 );
				vec2 tl = vWP.xz / 1.2; vec2 tf = abs( fract( tl ) - 0.5 );
				float seam = smoothstep( 0.48, 0.495, max( tf.x, tf.y ) );
				vec3 stone = vec3( 0.55, 0.54, 0.51 ) * ( 0.95 + 0.1 * n ) * ( 1.0 - seam * 0.35 );
				float plaza = 1.0 - smoothstep( 9.0, 9.3, dist );
				float moat = smoothstep( 10.0, 10.3, dist ) * ( 1.0 - smoothstep( 19.0, 19.3, dist ) );
				vec3 c = mix( lawn, stone, plaza );
				eRough = mix( 0.92, 0.5, plaza );
				// approach path to the entrance
				float path = ( 1.0 - smoothstep( 3.2, 3.4, abs( vWP.x ) ) ) * step( 0.0, vWP.z );
				c = mix( c, stone, path * ( 1.0 - moat ) );
				eRough = mix( eRough, 0.5, path * ( 1.0 - moat ) );
				c = mix( c, vec3( 0.012, 0.02, 0.022 ), moat );
				eRough = mix( eRough, 0.03, moat );
				diffuseColor.rgb = c;` )
			.replace( '#include <roughnessmap_fragment>', 'float roughnessFactor = eRough;' );

	};

	mat.customProgramCacheKey = () => 'exterior-ground-v1';
	const ground = new THREE.Mesh( g, mat );
	ground.position.y = - 0.03;
	ground.receiveShadow = true;
	group.add( ground );

	// bridge over the moat at the entrance
	const bridge = new THREE.Mesh( new THREE.BoxGeometry( 7, 0.3, 11 ), new THREE.MeshStandardMaterial( { color: 0xb9b6ae, roughness: 0.6 } ) );
	bridge.position.set( 0, 0.05, B + 15 );
	bridge.receiveShadow = true;
	group.add( bridge );

	// distant hills
	const hp = [], hi = [];
	const NH = 256;
	for ( let i = 0; i <= NH; i ++ ) {

		const t = i / NH * Math.PI * 2;
		const h = 60 + 120 * Math.max( 0, fbm2( Math.cos( t ) * 2.2, Math.sin( t ) * 2.2, 4 ) + 0.35 );
		const r = 1300;
		hp.push( Math.cos( t ) * r, - 5, Math.sin( t ) * r, Math.cos( t ) * r, h, Math.sin( t ) * r );

	}

	for ( let i = 0; i < NH; i ++ ) {

		const a = i * 2;
		hi.push( a, a + 1, a + 2, a + 1, a + 3, a + 2 );

	}

	const hg = new THREE.BufferGeometry();
	hg.setAttribute( 'position', new THREE.Float32BufferAttribute( hp, 3 ) );
	hg.setIndex( hi );
	hg.computeVertexNormals();
	const hills = new THREE.Mesh( hg, new THREE.MeshStandardMaterial( { color: 0x14241b, roughness: 1, side: THREE.DoubleSide } ) );
	group.add( hills );

	// parkland trees around the conservatory (simple rounded crowns)
	const rng = new RNG( 777 );
	const crownGeo = mergeVertices( new THREE.IcosahedronGeometry( 1, 3 ).deleteAttribute( 'normal' ).deleteAttribute( 'uv' ) );
	{

		const p = crownGeo.getAttribute( 'position' );
		const v = new THREE.Vector3();
		for ( let i = 0; i < p.count; i ++ ) {

			v.fromBufferAttribute( p, i );
			const k = 1 + 0.22 * noise3( v.x * 1.7, v.y * 1.7, v.z * 1.7 ) + 0.08 * noise3( v.x * 4, v.y * 4, v.z * 4 );
			v.multiplyScalar( k );
			if ( v.y < - 0.2 ) v.y = - 0.2 + ( v.y + 0.2 ) * 0.4;
			p.setXYZ( i, v.x, v.y, v.z );

		}

		crownGeo.computeVertexNormals();

	}

	const trunkGeo = new THREE.CylinderGeometry( 0.12, 0.2, 1, 6 );
	trunkGeo.translate( 0, 0.5, 0 );
	const crownMat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.95 } );
	const trunkMat = new THREE.MeshStandardMaterial( { color: 0x3a2f26, roughness: 0.9 } );
	const spots = [];
	for ( let i = 0; i < 20000 && spots.length < 520; i ++ ) {

		const ang = rng.next() * Math.PI * 2;
		const ring = 1.42 + Math.pow( rng.next(), 1.6 ) * 3.2;
		const x = Math.cos( ang ) * A * ring, z = Math.sin( ang ) * B * ring;
		if ( z > 0 && Math.abs( x ) < 14 ) continue; // approach avenue
		if ( spots.some( ( [ sx, sz, sr ] ) => ( sx - x ) ** 2 + ( sz - z ) ** 2 < ( sr + 4 ) ** 2 ) ) continue;
		spots.push( [ x, z, rng.range( 2.6, 5.5 ) ] );

	}

	const crowns = new THREE.InstancedMesh( crownGeo, crownMat, spots.length );
	const trunks = new THREE.InstancedMesh( trunkGeo, trunkMat, spots.length );
	const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), col = new THREE.Color();
	spots.forEach( ( [ x, z, r ], i ) => {

		const th = r * rng.range( 0.55, 0.9 );
		q.setFromAxisAngle( new THREE.Vector3( 0, 1, 0 ), rng.next() * 6.28 );
		trunks.setMatrixAt( i, m.compose( ps.set( x, 0, z ), q, sc.set( 1 + r * 0.1, th + r * 0.4, 1 + r * 0.1 ) ) );
		crowns.setMatrixAt( i, m.compose( ps.set( x, th + r * 0.55, z ), q, sc.set( r, r * rng.range( 0.75, 1.0 ), r ) ) );
		const g = rng.next();
		crowns.setColorAt( i, col.setRGB( 0.05 + 0.04 * g, 0.1 + 0.07 * g, 0.035 + 0.02 * g ) );

	} );
	crowns.castShadow = true; crowns.receiveShadow = true;
	trunks.castShadow = true;
	crowns.name = 'parkTrees';
	group.add( crowns, trunks );
	return group;

}
