import * as THREE from 'three';
import { splitInstanced, sectorKey } from '../engine/cull.js';
import { A, B, WALK, ISLAND, roofH, ellD } from '../core/config.js';
import { RNG, fbm2, noise2, noise3 } from '../core/rng.js';
import { taperedTube, cubicPts, merge } from '../core/geom.js';
import { mergeVertices, mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeGlassMaterial, registerNight } from './roof.js';
import { GLSL_NOISE, GLSL_BUMP } from '../core/glsl.js';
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
	const NT = 160;
	const cx = ISLAND.x, cz = ISLAND.z;
	const rng = new RNG( 9001 );

	// Eroded rock: tilted strata that step in and out, vertical gullies, and
	// crags at two scales. Returns a radial offset in metres.
	const layerP = ( i ) => {

		const h = Math.sin( i * 127.1 + 311.7 ) * 43758.5453;
		return h - Math.floor( h ) - 0.5;

	};

	const rockOffset = ( x, y, z, th, amp ) => {

		const ct = Math.cos( th ), st = Math.sin( th );
		// strata: layers ~0.8 m thick, gently dipping, each protruding by its own amount
		const yW = y + 0.07 * ( x - cx ) + 0.55 * noise3( ct * 1.3, st * 1.3, 0.4 );
		const lay = yW / 0.8, li = Math.floor( lay ), u = lay - li;
		const e = u < 0.2 ? ( u / 0.2 ) * ( u / 0.2 ) * ( 3 - 2 * u / 0.2 ) : 1;
		const ledge = ( layerP( li - 1 ) * ( 1 - e ) + layerP( li ) * e ) * 1.05 * ( 0.4 + 0.6 * ( noise3( x * 0.11, y * 0.05, z * 0.11 ) * 0.5 + 0.5 ) );
		// vertical erosion ribs and gullies
		const rib = 1 - Math.abs( noise3( x * 0.32, y * 0.16, z * 0.32 ) );
		const rib2 = 1 - Math.abs( noise3( x * 0.8 + 3, y * 0.3 + 5, z * 0.8 ) );
		// crags
		const big = noise3( x * 0.2, y * 0.2, z * 0.2 ) + 0.55 * noise3( x * 0.45 + 3, y * 0.45, z * 0.45 );
		const fine = noise3( x * 0.85 + 7, y * 0.85, z * 0.85 ) * 0.6 + noise3( x * 2.1, y * 2.1 + 3, z * 2.1 ) * 0.25;
		return amp * ( ledge + ( rib * rib * 0.35 + rib2 * rib2 * 0.08 - 0.2 ) + big * 0.85 + fine * 0.32 );

	};

	// A hanging rock mass: rings from top to tip, displaced radially.
	const rockMass = ( { ox, oz, yTop, yTip, rTop, nt, nr, topRing = null, seam = true, lobe = 0 } ) => {

		const pos = [], idx = [];
		for ( let k = 0; k <= nr; k ++ ) {

			const f = 1 - k / nr; // 1 at the top, 0 at the tip
			for ( let i = 0; i <= nt; i ++ ) {

				const th = ( i % nt ) / nt * Math.PI * 2;
				const ct = Math.cos( th ), st = Math.sin( th );
				if ( k === 0 && topRing ) {

					const [ r0, y0 ] = topRing( th );
					pos.push( ox + ct * r0, y0, oz + st * r0 );
					continue;

				}

				const rt = typeof rTop === 'function' ? rTop( th ) : rTop;
				const lobes = 1 + lobe * Math.max( 0, Math.sin( 3 * th + 0.7 ) ) * Math.sin( Math.PI * Math.min( 1, ( 1 - f ) * 1.15 ) );
				let r = rt * Math.pow( f, 0.55 ) * lobes;
				let y = yTip + ( yTop - yTip ) * Math.pow( f, 0.9 );
				const x = ox + ct * r, z = oz + st * r;
				y += 0.7 * noise3( x * 0.3, 4.0, z * 0.3 ) * ( 1 - f ) * ( 1 - f );
				const amp = Math.min( 1, Math.pow( f, 0.6 ) * 1.25 ) * ( k <= 2 ? k / 3 : 1 );
				r = Math.max( 0.02, r + rockOffset( x, y, z, th, amp ) * Math.min( 1, r / 1.5 ) );
				pos.push( ox + ct * r, y, oz + st * r );

			}

		}

		for ( let k = 0; k < nr; k ++ ) {

			for ( let i = 0; i < nt; i ++ ) {

				const a = k * ( nt + 1 ) + i, b = a + nt + 1;
				idx.push( a, a + 1, b, a + 1, b + 1, b );

			}

		}

		const g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
		g.setIndex( idx );
		g.computeVertexNormals();
		if ( seam ) {

			// weld the normals along the 0 / 2π seam
			const n = g.attributes.normal;
			for ( let k = 0; k <= nr; k ++ ) {

				const a = k * ( nt + 1 ), b = a + nt;
				const sx = n.getX( a ) + n.getX( b ), sy = n.getY( a ) + n.getY( b ), sz = n.getZ( a ) + n.getZ( b );
				const l = Math.hypot( sx, sy, sz ) || 1;
				n.setXYZ( a, sx / l, sy / l, sz / l ); n.setXYZ( b, sx / l, sy / l, sz / l );

			}

		}

		return g;

	};

	const yTop0 = ISLAND.top, yTip0 = ISLAND.tip - 0.4;
	const parts = [ rockMass( {
		ox: cx, oz: cz, yTop: yTop0, yTip: yTip0, rTop: islandRim, nt: 400, nr: 210, lobe: 0.3,
		topRing: ( th ) => [ islandRim( th ), islandTopY( islandRim( th ), th ) - 0.05 ]
	} ) ];
	// secondary spires hanging beside the main mass
	const SPIRES = [ [ 2.2, 5.6, 2.5, 6.8 ], [ 4.15, 5.2, 2.1, 5.2 ], [ 5.95, 6.0, 1.8, 4.4 ] ];
	for ( const [ a, rs, R, H ] of SPIRES ) {

		const ox = cx + Math.cos( a ) * rs, oz = cz + Math.sin( a ) * rs;
		const yTop = yTip0 + ( yTop0 - yTip0 ) * 0.62;
		parts.push( rockMass( { ox, oz, yTop, yTip: yTop - H, rTop: R, nt: 96, nr: 90 } ) );

	}

	const ug = mergeGeometries( parts );

	const veinI = { value: 0.5 };
	const rockMat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.85, metalness: 0.0, emissive: new THREE.Color( 1, 1, 1 ) } );
	rockMat.onBeforeCompile = ( s ) => {

		s.uniforms.uVein = veinI;
		s.uniforms.uTime = U.uTime;
		s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWP;\nvarying vec3 vWN;' )
			.replace( '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvWN = normalize( mat3( modelMatrix ) * objectNormal );' );
		s.fragmentShader = s.fragmentShader.replace( '#include <common>', `#include <common>
				varying vec3 vWP;
				varying vec3 vWN;
				uniform float uVein;
				uniform float uTime;
				float rH = 0.0, rRough = 0.85, rFis = 0.0, rHalo = 0.0, rZone = 0.0, rId = 0.0;
				${GLSL_NOISE}
				${GLSL_BUMP}
				vec3 hash33( vec3 p3 ) {
					p3 = fract( p3 * vec3( 0.1031, 0.1030, 0.0973 ) );
					p3 += dot( p3, p3.yxz + 33.33 );
					return fract( ( p3.xxy + p3.yxx ) * p3.zyx );
				}
				// cellular edge distance (F2 - F1) and cell id
				vec2 voronoiEdge( vec3 x ) {
					vec3 n = floor( x ), f = fract( x );
					float d1 = 8.0, d2 = 8.0, id = 0.0;
					for ( int k = - 1; k <= 1; k ++ ) for ( int j = - 1; j <= 1; j ++ ) for ( int i = - 1; i <= 1; i ++ ) {
						vec3 g = vec3( float( i ), float( j ), float( k ) );
						vec3 r = g + hash33( n + g ) - f;
						float d = dot( r, r );
						if ( d < d1 ) { d2 = d1; d1 = d; id = hash13( n + g ); } else if ( d < d2 ) { d2 = d; }
					}
					return vec2( sqrt( d2 ) - sqrt( d1 ), id );
				}` )
			.replace( '#include <map_fragment>', /* glsl */`
				vec3 p = vWP;
				vec3 q = p - vec3( ${cx.toFixed( 2 )}, 0.0, ${cz.toFixed( 2 )} );
				float d1 = vnoise3( p * 1.1 ), d2 = vnoise3( p * 3.7 + 5.0 ), d3 = vnoise3( p * 11.0 + 9.0 );
				float det = d1 * 0.5 + d2 * 0.33 + d3 * 0.17;
				// strata, matching the geometry's dipping layers
				float yW = p.y + 0.07 * q.x + 0.55 * ( vnoise3( vec3( normalize( q.xz ) * 1.3, 0.4 ) ) * 2.0 - 1.0 );
				float lay = yW / 0.8;
				float li = floor( lay );
				float lh = hash12( vec2( li, 3.7 ) );
				vec3 rock = mix( vec3( 0.06, 0.057, 0.054 ), vec3( 0.2, 0.175, 0.15 ), lh );
				rock = mix( rock, vec3( 0.26, 0.19, 0.12 ), step( 0.8, lh ) * 0.75 );
				float lam = sin( lay * 25.13 + vnoise3( p * 1.3 ) * 5.0 ) * 0.5 + 0.5;
				rock *= 0.94 + 0.1 * lam;
				// iron-oxide and dark weathering patches
				float tint = vnoise3( p * 0.09 + 2.0 );
				rock *= mix( vec3( 1.0 ), vec3( 1.22, 0.92, 0.72 ), smoothstep( 0.55, 0.8, tint ) );
				rock *= mix( 1.0, 0.7, smoothstep( 0.55, 0.85, vnoise3( p * 0.16 + 9.0 ) ) );
				rock *= 0.65 + 0.7 * det;
				// vertical water and mineral stains
				float ang = atan( q.z, q.x );
				float streak = smoothstep( 0.6, 0.85, vnoise( vec2( ang * 13.0, p.y * 0.09 ) ) );
				float pale = smoothstep( 0.7, 0.9, vnoise( vec2( ang * 21.0 + 7.0, p.y * 0.07 ) ) );
				rock *= 1.0 - 0.3 * streak;
				rock = mix( rock, vec3( 0.36, 0.34, 0.3 ), pale * 0.35 );
				// lichen
				float lich = smoothstep( 0.76, 0.85, vnoise3( p * 5.0 + 2.0 ) ) * smoothstep( 0.35, 0.7, d1 );
				rock = mix( rock, vec3( 0.34, 0.35, 0.25 ), lich * 0.45 );
				// moss on ledges facing up and in a band below the rim
				float rimBand = smoothstep( ${( ISLAND.top - 3.5 ).toFixed( 2 )}, ${( ISLAND.top - 0.5 ).toFixed( 2 )}, p.y );
				float mossM = clamp( smoothstep( 0.2, 0.6, vWN.y + ( d2 - 0.5 ) * 0.6 ) + rimBand * smoothstep( 0.3, 0.62, d1 + 0.2 * d3 ), 0.0, 1.0 );
				vec3 moss = mix( vec3( 0.035, 0.07, 0.016 ), vec3( 0.12, 0.19, 0.04 ), d3 );
				rock = mix( rock, moss, mossM );
				// crevices: darker where the micro-relief is low
				float cav = smoothstep( 0.22, 0.58, det );
				rock *= 0.5 + 0.5 * cav;
				rH = det * 0.07 + lam * 0.006;
				rRough = mix( mix( 0.86, 0.6, streak * 0.8 ), 0.95, mossM );
				// thin luminous fissures, recessed, in a few zones of the lower rock
				vec3 wq = p * 0.3 + vec3( vnoise3( p * 0.22 ), vnoise3( p * 0.22 + 3.0 ), vnoise3( p * 0.22 + 7.0 ) ) * 1.6;
				vec2 ve = voronoiEdge( wq );
				rZone = smoothstep( 0.5, 0.66, vnoise3( p * 0.11 + 4.0 ) ) * smoothstep( 0.42, 0.6, vnoise3( p * 0.55 + 11.0 ) ) * smoothstep( ${( ISLAND.top - 1.5 ).toFixed( 2 )}, ${( ISLAND.top - 6.0 ).toFixed( 2 )}, p.y ) * ( 1.0 - mossM * 0.8 );
				float fw = fwidth( ve.x ) * 0.75 + 1e-4;
				rFis = ( 1.0 - smoothstep( 0.016 - fw, 0.016 + fw, ve.x ) ) * rZone;
				rHalo = ( 1.0 - smoothstep( 0.0, 0.1, ve.x ) ) * rZone;
				rId = ve.y;
				rH -= rHalo * rHalo * 0.035;
				rock *= 1.0 - rHalo * 0.35;
				diffuseColor.rgb = rock;` )
			.replace( '#include <roughnessmap_fragment>', 'float roughnessFactor = rRough;' )
			.replace( '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
				normal = perturbNormalH( - vViewPosition, normal, rH );` )
			.replace( '#include <emissivemap_fragment>', `
				float pulse = 0.78 + 0.22 * sin( uTime * 0.7 - vWP.y * 0.45 + rId * 6.2831 );
				totalEmissiveRadiance = vec3( 0.32, 1.0, 0.8 ) * ( rFis * 1.8 + rHalo * rHalo * 0.1 ) * uVein * pulse;` );

	};

	rockMat.customProgramCacheKey = () => 'island-rock-v2';
	const under = new THREE.Mesh( ug, rockMat );
	under.castShadow = true; under.receiveShadow = true;
	group.add( under );

	// aerial roots hanging from the underside
	const rootGeos = [];
	const surf = ( f, th ) => {

		const rim = islandRim( th );
		const r = rim * Math.pow( f, 0.55 );
		const y = yTip0 + ( yTop0 - yTip0 ) * Math.pow( f, 0.9 );
		return [ r, y ];

	};

	for ( let c = 0; c < 34; c ++ ) {

		const thc = rng.next() * Math.PI * 2;
		const fc = 0.4 + 0.55 * Math.pow( rng.next(), 0.7 );
		const nRoots = 3 + Math.floor( rng.next() * 5 );
		for ( let i = 0; i < nRoots; i ++ ) {

			const th = thc + ( rng.next() - 0.5 ) * 0.12;
			const f = Math.min( 0.97, fc + ( rng.next() - 0.5 ) * 0.06 );
			const [ r, y ] = surf( f, th );
			const ct = Math.cos( th ), st = Math.sin( th );
			const rIn = Math.max( 0.3, r - 1.0 );
			const L = 0.8 + 3.6 * Math.pow( rng.next(), 1.6 ) * ( 0.6 + 0.6 * f );
			const p0 = new THREE.Vector3( cx + ct * rIn, y + 0.25, cz + st * rIn );
			const out = 0.25 + rng.next() * 0.35;
			const p1 = new THREE.Vector3( cx + ct * ( r + out ), y - 0.22 * L, cz + st * ( r + out ) );
			const pts = [ p0 ];
			const seg = 14;
			let px = p1.x, pz = p1.z;
			const ph = rng.next() * 6.28, amp = 0.06 + rng.next() * 0.1;
			for ( let k = 1; k <= seg; k ++ ) {

				const t = k / seg;
				// slight curl outward then hanging, with a gentle wander
				px += Math.sin( ph + t * 7 ) * amp * 0.35;
				pz += Math.cos( ph * 1.3 + t * 6 ) * amp * 0.35;
				pts.push( new THREE.Vector3( px + ct * out * ( 1 - t ) * 0.4, p1.y - ( L * 0.78 ) * Math.pow( t, 1.05 ), pz + st * out * ( 1 - t ) * 0.4 ) );

			}

			const r0 = 0.03 + 0.045 * rng.next();
			const radii = pts.map( ( _, k ) => r0 * Math.pow( 1 - k / pts.length, 0.7 ) + 0.005 );
			rootGeos.push( taperedTube( pts, radii, 6, { capEnd: true } ) );

		}

	}

	const rootMat = new THREE.MeshStandardMaterial( { color: 0x3b3027, roughness: 0.92 } );
	const roots = new THREE.Mesh( merge( rootGeos, [ 'position', 'normal' ] ), rootMat );
	roots.castShadow = true; roots.receiveShadow = true;
	group.add( roots );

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

// Aerial perspective for the distant landscape (set per time of day)
export const HAZE = { uHaze: { value: new THREE.Color( 0.5, 0.6, 0.75 ) }, uSunHaze: { value: new THREE.Color( 0.3, 0.2, 0.1 ) } };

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

	// surrounding landscape: rolling parkland rising to forested hills and ridges
	const NTH = 360, NRH = 72, R0 = 230, R1 = 1700;
	const hp = [], hi = [];
	const hillH = ( x, z, r ) => {

		const k = THREE.MathUtils.smoothstep( r, R0 + 40, 900 );
		const roll = 6 * fbm2( x * 0.006, z * 0.006, 3 );
		const ridge = 1 - Math.abs( noise2( x * 0.0016 + 3, z * 0.0016 ) );
		const mount = 40 + 260 * Math.max( 0, fbm2( x * 0.0011 + 7, z * 0.0011, 5 ) + 0.25 ) * ( 0.55 + 0.45 * ridge * ridge );
		return THREE.MathUtils.smoothstep( r, R0, R0 + 60 ) * ( roll * ( 1 - k ) + mount * k * k );

	};

	for ( let j = 0; j <= NRH; j ++ ) {

		const r = R0 + ( R1 - R0 ) * Math.pow( j / NRH, 1.6 );
		for ( let i = 0; i <= NTH; i ++ ) {

			const t = ( i % NTH ) / NTH * Math.PI * 2;
			const x = Math.cos( t ) * r, z = Math.sin( t ) * r;
			hp.push( x, hillH( x, z, r ) - 0.5, z );

		}

	}

	for ( let j = 0; j < NRH; j ++ ) {

		for ( let i = 0; i < NTH; i ++ ) {

			const a = j * ( NTH + 1 ) + i, b = a + NTH + 1;
			hi.push( a, a + 1, b, a + 1, b + 1, b );

		}

	}

	const hg = new THREE.BufferGeometry();
	hg.setAttribute( 'position', new THREE.Float32BufferAttribute( hp, 3 ) );
	hg.setIndex( hi );
	hg.computeVertexNormals();
	const hillMat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.95 } );
	hillMat.onBeforeCompile = ( s ) => {

		s.uniforms.uHaze = HAZE.uHaze;
		s.uniforms.uSunHaze = HAZE.uSunHaze;
		s.uniforms.uSunDirW = U.uSunDirW;
		s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nvarying vec3 vWP;\nvarying vec3 vWN;' )
			.replace( '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvWN = normalize( mat3( modelMatrix ) * objectNormal );' );
		s.fragmentShader = s.fragmentShader.replace( '#include <common>', `#include <common>
				varying vec3 vWP;
				varying vec3 vWN;
				uniform vec3 uHaze;
				uniform vec3 uSunHaze;
				uniform vec3 uSunDirW;
				float hH = 0.0;
				${GLSL_NOISE}
				${GLSL_BUMP}` )
			.replace( '#include <map_fragment>', /* glsl */`
				vec2 w = vWP.xz;
				float slope = 1.0 - clamp( vWN.y, 0.0, 1.0 );
				float n1 = fbm3( w * 0.004 ), n2 = vnoise( w * 0.03 ), n3 = vnoise( w * 0.12 );
				// forest canopy: clumped, dark and mottled
				float clump = smoothstep( 0.3, 0.75, vnoise( w * 0.05 ) * 0.6 + n3 * 0.4 );
				vec3 forest = mix( vec3( 0.018, 0.035, 0.016 ), vec3( 0.05, 0.085, 0.03 ), clump );
				forest = mix( forest, vec3( 0.07, 0.075, 0.03 ), smoothstep( 0.6, 0.8, n2 ) * 0.5 );
				// meadows on the gentle lower slopes
				vec3 meadow = mix( vec3( 0.05, 0.09, 0.028 ), vec3( 0.1, 0.135, 0.045 ), n2 );
				float meadowAmt = smoothstep( 0.42, 0.28, n1 + vWP.y * 0.002 ) * ( 1.0 - smoothstep( 0.15, 0.3, slope ) );
				vec3 c = mix( forest, meadow, meadowAmt );
				// rock on steep ground and high ridges
				vec3 rockC = mix( vec3( 0.12, 0.115, 0.105 ), vec3( 0.26, 0.24, 0.21 ), n3 );
				float rockAmt = smoothstep( 0.42, 0.62, slope + n3 * 0.15 ) + smoothstep( 190.0, 260.0, vWP.y + n2 * 40.0 ) * 0.8;
				c = mix( c, rockC, clamp( rockAmt, 0.0, 1.0 ) );
				diffuseColor.rgb = c;
				hH = ( clump * 0.6 + n3 * 0.4 ) * 2.5 * ( 1.0 - meadowAmt );` )
			.replace( '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
				normal = perturbNormalH( - vViewPosition, normal, hH );` )
			.replace( '#include <opaque_fragment>', `
				vec3 vdir = vWP - cameraPosition;
				float vdist = length( vdir ); vdir /= vdist;
				float hz = 1.0 - exp( - max( vdist - 150.0, 0.0 ) * 0.00042 );
				hz *= 1.0 - 0.25 * smoothstep( 80.0, 300.0, vWP.y );
				vec3 hazeC = uHaze + uSunHaze * pow( max( dot( vdir, uSunDirW ), 0.0 ), 4.0 );
				outgoingLight = mix( outgoingLight, hazeC, hz );
				#include <opaque_fragment>` );

	};

	hillMat.customProgramCacheKey = () => 'hills-v3';
	const hills = new THREE.Mesh( hg, hillMat );
	hills.name = 'hills';
	hills.receiveShadow = true;
	group.add( hills );

	// parkland trees around the conservatory: multi-lobed crowns
	const rng = new RNG( 777 );
	const crownVariant = ( seed ) => {

		const r2 = new RNG( seed );
		const lobes = [];
		const nL = 4 + Math.floor( r2.next() * 3 );
		for ( let i = 0; i < nL; i ++ ) {

			const a = i / nL * 6.283 + r2.next();
			const rr = i === 0 ? 0 : 0.42 + r2.next() * 0.2;
			const s = i === 0 ? 0.85 : 0.5 + r2.next() * 0.22;
			const lg = new THREE.IcosahedronGeometry( s, 4 );
			lg.translate( Math.cos( a ) * rr, ( i === 0 ? 0.1 : - 0.05 + r2.next() * 0.35 ), Math.sin( a ) * rr );
			lobes.push( lg.deleteAttribute( 'uv' ) );

		}

		const cg = mergeVertices( mergeGeometries( lobes ).deleteAttribute( 'normal' ) );
		const p = cg.getAttribute( 'position' );
		const v = new THREE.Vector3();
		for ( let i = 0; i < p.count; i ++ ) {

			v.fromBufferAttribute( p, i );
			// clumped foliage masses: ridged bumps over the lobes
			const c1 = 1 - Math.abs( noise3( v.x * 3.4 + seed, v.y * 3.4, v.z * 3.4 ) );
			const c2 = 1 - Math.abs( noise3( v.x * 7.5, v.y * 7.5 + seed, v.z * 7.5 ) );
			const k = 1 + 0.1 * noise3( v.x * 2.2 + seed, v.y * 2.2, v.z * 2.2 ) + 0.11 * c1 * c1 + 0.045 * c2 * c2 - 0.08;
			v.multiplyScalar( k );
			if ( v.y < - 0.25 ) v.y = - 0.25 + ( v.y + 0.25 ) * 0.45;
			p.setXYZ( i, v.x, v.y, v.z );

		}

		cg.computeVertexNormals();
		return cg;

	};

	const crownGeos = [ 11, 23, 37 ].map( crownVariant );
	const trunkGeo = new THREE.CylinderGeometry( 0.12, 0.2, 1, 7 );
	trunkGeo.translate( 0, 0.5, 0 );
	const crownMat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.9 } );
	crownMat.onBeforeCompile = ( s ) => {

		s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nvarying vec3 vOP;\nvarying vec3 vWP2;' )
			.replace( '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvOP = position;\nvWP2 = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;' );
		s.fragmentShader = s.fragmentShader.replace( '#include <common>', `#include <common>
				varying vec3 vOP;
				varying vec3 vWP2;
				float cH = 0.0;
				${GLSL_NOISE}
				${GLSL_BUMP}` )
			.replace( '#include <map_fragment>', /* glsl */`
				#include <map_fragment>
				float l1 = vnoise3( vWP2 * 1.6 ), l2 = vnoise3( vWP2 * 4.5 + 3.0 ), l3 = vnoise3( vWP2 * 11.0 + 7.0 );
				float leafy = l1 * 0.5 + l2 * 0.32 + l3 * 0.18;
				// self-shadowing: darker low in the crown and in the leaf clumps' hollows
				float ao = mix( 0.35, 1.0, smoothstep( - 0.35, 0.75, vOP.y ) ) * ( 0.6 + 0.4 * smoothstep( 0.25, 0.7, leafy ) );
				diffuseColor.rgb *= ao * ( 0.75 + 0.35 * l2 + 0.2 * l3 );
				diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.35, 1.2, 0.7 ), smoothstep( 0.72, 0.9, l1 ) * 0.5 );
				cH = leafy * 0.32 + l3 * 0.06;` )
			.replace( '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
				normal = perturbNormalH( - vViewPosition, normal, cH );` );

	};

	crownMat.customProgramCacheKey = () => 'park-crown-v2';
	const trunkMat = new THREE.MeshStandardMaterial( { color: 0x3a2f26, roughness: 0.9 } );
	const spots = [];
	for ( let i = 0; i < 24000 && spots.length < 620; i ++ ) {

		const ang = rng.next() * Math.PI * 2;
		const ring = 1.42 + Math.pow( rng.next(), 1.5 ) * 3.6;
		const x = Math.cos( ang ) * A * ring, z = Math.sin( ang ) * B * ring;
		if ( z > 0 && Math.abs( x ) < 14 ) continue; // approach avenue
		if ( spots.some( ( [ sx, sz, sr ] ) => ( sx - x ) ** 2 + ( sz - z ) ** 2 < ( sr + 3 ) ** 2 ) ) continue;
		spots.push( [ x, z, rng.range( 2.6, 5.8 ) ] );

	}

	const counts = [ 0, 0, 0 ];
	const which = spots.map( () => {

		const k = Math.floor( rng.next() * 3 ); counts[ k ] ++; return k;

	} );
	const crowns = crownGeos.map( ( g, k ) => new THREE.InstancedMesh( g, crownMat, counts[ k ] ) );
	const trunks = new THREE.InstancedMesh( trunkGeo, trunkMat, spots.length );
	// soft contact shadows that ground each tree
	const shadowTex = ( () => {

		const c = document.createElement( 'canvas' ); c.width = c.height = 128;
		const x = c.getContext( '2d' );
		x.fillStyle = '#000'; x.fillRect( 0, 0, 128, 128 );
		const gr = x.createRadialGradient( 64, 64, 4, 64, 64, 64 );
		gr.addColorStop( 0, 'rgb(170,170,170)' ); gr.addColorStop( 0.55, 'rgb(80,80,80)' ); gr.addColorStop( 1, 'rgb(0,0,0)' );
		x.fillStyle = gr; x.fillRect( 0, 0, 128, 128 );
		return new THREE.CanvasTexture( c );

	} )();
	const blobGeo = new THREE.PlaneGeometry( 1, 1 ).rotateX( - Math.PI / 2 );
	const blobs = new THREE.InstancedMesh( blobGeo, new THREE.MeshBasicMaterial( { alphaMap: shadowTex, transparent: true, depthWrite: false, color: 0x000000 } ), spots.length );
	blobs.userData.noEnv = true;
	blobs.renderOrder = - 1;
	const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), col = new THREE.Color();
	const idx2 = [ 0, 0, 0 ];
	spots.forEach( ( [ x, z, r ], i ) => {

		const th = r * rng.range( 0.55, 0.9 );
		q.setFromAxisAngle( new THREE.Vector3( 0, 1, 0 ), rng.next() * 6.28 );
		trunks.setMatrixAt( i, m.compose( ps.set( x, 0, z ), q, sc.set( 1 + r * 0.1, th + r * 0.4, 1 + r * 0.1 ) ) );
		const k = which[ i ];
		crowns[ k ].setMatrixAt( idx2[ k ], m.compose( ps.set( x, th + r * 0.6, z ), q, sc.set( r, r * rng.range( 0.8, 1.05 ), r ) ) );
		const g = rng.next(), hue = rng.next();
		col.setRGB( 0.05 + 0.04 * g, 0.1 + 0.07 * g, 0.035 + 0.02 * g );
		if ( hue > 0.85 ) col.setRGB( 0.11 + 0.05 * g, 0.12 + 0.04 * g, 0.04 ); // a few yellow-green crowns
		else if ( hue < 0.08 ) col.setRGB( 0.035, 0.07, 0.045 ); // dark conifer-green
		crowns[ k ].setColorAt( idx2[ k ], col );
		idx2[ k ] ++;
		blobs.setMatrixAt( i, m.compose( ps.set( x + 0.8, 0.02, z + 0.6 ), q.identity(), sc.set( r * 2.6, 1, r * 2.6 ) ) );

	} );
	// angular sectors: from inside the hall, the reflection and the sun's shadow
	// frustum only a few sectors of the ring are ever in view
	const sectors = sectorKey( 8 );
	crowns.forEach( c => {

		c.castShadow = true; c.receiveShadow = true; c.name = 'parkTrees';
		c.computeBoundingSphere();
		for ( const part of splitInstanced( c, sectors, { margin: 1 } ) ) group.add( part );

	} );
	trunks.castShadow = true;
	trunks.name = 'parkTrunks';
	for ( const part of splitInstanced( trunks, sectors, { margin: 1 } ) ) group.add( part );
	group.add( blobs );
	return group;

}
