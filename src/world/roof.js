import * as THREE from 'three';
import { Delaunay } from 'd3-delaunay';
import { A, B, EAVE, ellD, roofH } from '../core/config.js';
import { RNG, fbm2 } from '../core/rng.js';
import { taperedTube } from '../core/geom.js';

// Glass with physically plausible blending: reflection is added, transmission dims what is behind.
export function makeGlassMaterial( { opacity = 0.06, color = 0xffffff, roughness = 0.04, envMapIntensity = 1.0, side = THREE.DoubleSide } = {} ) {

	const m = new THREE.MeshStandardMaterial( {
		color, roughness, metalness: 0, transparent: true, opacity, depthWrite: false, side, envMapIntensity
	} );
	m.blending = THREE.CustomBlending;
	m.blendSrc = THREE.OneFactor;
	m.blendDst = THREE.OneMinusSrcAlphaFactor;
	m.blendSrcAlpha = THREE.OneFactor;
	m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
	m.onBeforeCompile = ( s ) => {

		s.fragmentShader = s.fragmentShader.replace( '#include <opaque_fragment>', `
			vec3 gSpec = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
			vec3 gDiff = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
			gl_FragColor = vec4( gSpec + gDiff * diffuseColor.a, diffuseColor.a );` );

	};

	m.customProgramCacheKey = () => 'glass-v1';
	return m;

}

export const nightMaterials = [];
export function registerNight( mat, intensity, dayIntensity = 0 ) {

	nightMaterials.push( { mat, intensity, dayIntensity } );
	return mat;

}

function clipConvex( poly, clip ) {

	// Sutherland–Hodgman: poly and clip are arrays of [x,z]; clip is CCW convex
	let out = poly;
	for ( let i = 0; i < clip.length; i ++ ) {

		const a = clip[ i ], b = clip[ ( i + 1 ) % clip.length ];
		const inp = out;
		out = [];
		if ( ! inp.length ) break;
		const inside = ( p ) => ( b[ 0 ] - a[ 0 ] ) * ( p[ 1 ] - a[ 1 ] ) - ( b[ 1 ] - a[ 1 ] ) * ( p[ 0 ] - a[ 0 ] ) >= 0;
		const inter = ( p, q ) => {

			const x1 = p[ 0 ], y1 = p[ 1 ], x2 = q[ 0 ], y2 = q[ 1 ], x3 = a[ 0 ], y3 = a[ 1 ], x4 = b[ 0 ], y4 = b[ 1 ];
			const den = ( x1 - x2 ) * ( y3 - y4 ) - ( y1 - y2 ) * ( x3 - x4 );
			const t = ( ( x1 - x3 ) * ( y3 - y4 ) - ( y1 - y3 ) * ( x3 - x4 ) ) / den;
			return [ x1 + t * ( x2 - x1 ), y1 + t * ( y2 - y1 ) ];

		};

		let s = inp[ inp.length - 1 ];
		for ( const e of inp ) {

			if ( inside( e ) ) {

				if ( ! inside( s ) ) out.push( inter( s, e ) );
				out.push( e );

			} else if ( inside( s ) ) out.push( inter( s, e ) );
			s = e;

		}

	}

	return out;

}

function polyArea( p ) {

	let a = 0;
	for ( let i = 0; i < p.length; i ++ ) {

		const q = p[ ( i + 1 ) % p.length ];
		a += p[ i ][ 0 ] * q[ 1 ] - q[ 0 ] * p[ i ][ 1 ];

	}

	return a / 2;

}

function centroid( p ) {

	let cx = 0, cz = 0, a = 0;
	for ( let i = 0; i < p.length; i ++ ) {

		const q = p[ ( i + 1 ) % p.length ];
		const f = p[ i ][ 0 ] * q[ 1 ] - q[ 0 ] * p[ i ][ 1 ];
		cx += ( p[ i ][ 0 ] + q[ 0 ] ) * f; cz += ( p[ i ][ 1 ] + q[ 1 ] ) * f; a += f;

	}

	a *= 0.5;
	if ( Math.abs( a ) < 1e-9 ) return p[ 0 ];
	return [ cx / ( 6 * a ), cz / ( 6 * a ) ];

}

export function roofNormal( x, z, out = new THREE.Vector3() ) {

	const e = 0.25;
	const dx = ( roofH( x + e, z ) - roofH( x - e, z ) ) / ( 2 * e );
	const dz = ( roofH( x, z + e ) - roofH( x, z - e ) ) / ( 2 * e );
	return out.set( - dx, 1, - dz ).normalize();

}

export function buildRoof() {

	const rng = new RNG( 2024 );
	const group = new THREE.Group();
	group.name = 'roof';

	// --- ellipse clip polygon (CCW)
	const clip = [];
	const NE = 360;
	for ( let i = 0; i < NE; i ++ ) {

		const t = i / NE * Math.PI * 2;
		clip.push( [ Math.cos( t ) * A, Math.sin( t ) * B ] );

	}

	// --- seeds: denser towards the crown
	const seeds = [];
	const minD = ( x, z ) => 2.9 + 2.3 * ellD( x, z );
	let tries = 0;
	while ( tries < 60000 && seeds.length < 1400 ) {

		tries ++;
		const x = rng.range( - A, A ), z = rng.range( - B, B );
		if ( ellD( x, z ) > 0.985 ) continue;
		const r = minD( x, z );
		let ok = true;
		for ( let i = 0; i < seeds.length; i ++ ) {

			const dx = seeds[ i ][ 0 ] - x, dz = seeds[ i ][ 1 ] - z;
			if ( dx * dx + dz * dz < r * r ) {

				ok = false; break;

			}

		}

		if ( ok ) seeds.push( [ x, z ] );

	}

	const nInner = seeds.length;
	// outer guard ring keeps boundary cells well shaped
	for ( let i = 0; i < 96; i ++ ) {

		const t = i / 96 * Math.PI * 2;
		seeds.push( [ Math.cos( t ) * ( A + 3.5 ), Math.sin( t ) * ( B + 3.5 ) ] );

	}

	const bounds = [ - A - 12, - B - 12, A + 12, B + 12 ];
	let cells = [];
	for ( let it = 0; it < 4; it ++ ) {

		const vor = Delaunay.from( seeds ).voronoi( bounds );
		cells = [];
		for ( let i = 0; i < seeds.length; i ++ ) {

			const poly = vor.cellPolygon( i );
			if ( ! poly ) {

				cells.push( null ); continue;

			}

			const p = poly.slice( 0, - 1 ).map( v => [ v[ 0 ], v[ 1 ] ] );
			if ( polyArea( p ) < 0 ) p.reverse();
			const c = clipConvex( p, clip );
			cells.push( c.length >= 3 ? c : null );
			if ( it < 3 && i < nInner && c.length >= 3 ) seeds[ i ] = centroid( c );

		}

	}

	// --- beams (unique edges), nodes, glass
	const edges = new Map();
	const nodes = new Map();
	const key = ( p ) => Math.round( p[ 0 ] * 50 ) + ',' + Math.round( p[ 1 ] * 50 );
	const clearPos = [], fritPos = [];
	for ( let i = 0; i < cells.length; i ++ ) {

		const c = cells[ i ];
		if ( ! c || Math.abs( polyArea( c ) ) < 0.05 ) continue;
		const cen = centroid( c );
		const cy = roofH( cen[ 0 ], cen[ 1 ] );
		// fritted panels cluster in drifts (sun shading) — fewer near the eaves
		const dd = ellD( cen[ 0 ], cen[ 1 ] );
		const pf = 0.05 + 0.36 * Math.pow( Math.max( 0, 1 - dd ), 1.6 ) + 0.1 * fbm2( cen[ 0 ] * 0.05, cen[ 1 ] * 0.05, 2 );
		const frit = rng.next() < pf;
		const target = frit ? fritPos : clearPos;
		for ( let k = 0; k < c.length; k ++ ) {

			const p = c[ k ], q = c[ ( k + 1 ) % c.length ];
			target.push( cen[ 0 ], cy + 0.02, cen[ 1 ], p[ 0 ], roofH( p[ 0 ], p[ 1 ] ) + 0.02, p[ 1 ], q[ 0 ], roofH( q[ 0 ], q[ 1 ] ) + 0.02, q[ 1 ] );
			const onRim = ellD( p[ 0 ], p[ 1 ] ) > 0.997 && ellD( q[ 0 ], q[ 1 ] ) > 0.997;
			if ( ! onRim ) {

				const ka = key( p ), kb = key( q );
				const ek = ka < kb ? ka + '|' + kb : kb + '|' + ka;
				if ( ! edges.has( ek ) ) edges.set( ek, [ p, q ] );

			}

			if ( ellD( p[ 0 ], p[ 1 ] ) < 0.997 ) nodes.set( key( p ), p );

		}

	}

	// beams as instanced boxes oriented to the shell
	const beamGeo = new THREE.BoxGeometry( 1, 1, 1 );
	beamGeo.translate( 0, - 0.5, 0 );
	const beamMat = new THREE.MeshStandardMaterial( { color: 0xeeefea, roughness: 0.38, metalness: 0.25, envMapIntensity: 0.9 } );
	const beams = new THREE.InstancedMesh( beamGeo, beamMat, edges.size );
	const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion();
	const vx = new THREE.Vector3(), vy = new THREE.Vector3(), vz = new THREE.Vector3(), pa = new THREE.Vector3(), pb = new THREE.Vector3(), mid = new THREE.Vector3(), scl = new THREE.Vector3();
	const rot = new THREE.Matrix4();
	let bi = 0;
	for ( const [ p, q ] of edges.values() ) {

		pa.set( p[ 0 ], roofH( p[ 0 ], p[ 1 ] ), p[ 1 ] );
		pb.set( q[ 0 ], roofH( q[ 0 ], q[ 1 ] ), q[ 1 ] );
		mid.addVectors( pa, pb ).multiplyScalar( 0.5 );
		vx.subVectors( pb, pa );
		const len = vx.length();
		vx.normalize();
		roofNormal( mid.x, mid.z, vy );
		vz.crossVectors( vx, vy ).normalize();
		vy.crossVectors( vz, vx ).normalize();
		rot.makeBasis( vx, vy, vz );
		q4.setFromRotationMatrix( rot );
		const d = ellD( mid.x, mid.z );
		scl.set( len + 0.12, 0.34 + 0.22 * d, 0.16 + 0.06 * d );
		m4.compose( mid, q4, scl );
		beams.setMatrixAt( bi ++, m4 );

	}

	beams.castShadow = true;
	beams.receiveShadow = true;
	beams.name = 'roofBeams';
	group.add( beams );

	// node hubs with LED cores (glow at night)
	const hubGeo = new THREE.CylinderGeometry( 0.2, 0.2, 0.36, 10 );
	hubGeo.translate( 0, - 0.16, 0 );
	const hubMat = new THREE.MeshStandardMaterial( { color: 0xf4f4f0, roughness: 0.3, metalness: 0.3, emissive: new THREE.Color( 1.0, 0.82, 0.58 ), emissiveIntensity: 0 } );
	registerNight( hubMat, 7.0 );
	const hubs = new THREE.InstancedMesh( hubGeo, hubMat, nodes.size );
	let hi = 0;
	for ( const p of nodes.values() ) {

		pa.set( p[ 0 ], roofH( p[ 0 ], p[ 1 ] ), p[ 1 ] );
		roofNormal( p[ 0 ], p[ 1 ], vy );
		q4.setFromUnitVectors( new THREE.Vector3( 0, 1, 0 ), vy );
		m4.compose( pa, q4, scl.set( 1, 1, 1 ) );
		hubs.setMatrixAt( hi ++, m4 );

	}

	hubs.castShadow = false;
	hubs.name = 'roofHubs';
	group.add( hubs );

	// glass
	const mkGeo = ( arr ) => {

		const g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.Float32BufferAttribute( arr, 3 ) );
		g.computeVertexNormals();
		// smooth shell normals (from the analytic roof) for soft reflections
		const pos = g.getAttribute( 'position' ), nor = g.getAttribute( 'normal' );
		const n = new THREE.Vector3();
		for ( let i = 0; i < pos.count; i ++ ) {

			roofNormal( pos.getX( i ), pos.getZ( i ), n );
			nor.setXYZ( i, n.x, n.y, n.z );

		}

		return g;

	};

	const glass = new THREE.Mesh( mkGeo( clearPos ), makeGlassMaterial( { opacity: 0.035, roughness: 0.03, envMapIntensity: 0.55 } ) );
	glass.renderOrder = 10;
	glass.name = 'roofGlass';
	glass.userData.noEnv = true;
	group.add( glass );

	const fritMat = new THREE.MeshStandardMaterial( {
		color: 0xf7f6f1, roughness: 0.6, metalness: 0, transparent: true, opacity: 0.78, side: THREE.DoubleSide,
		emissive: new THREE.Color( 1, 0.9, 0.75 ), emissiveIntensity: 0.6, depthWrite: true
	} );
	fritMat.userData.sunLit = 0.5; // emissive follows the sun (translucent glow)
	const frit = new THREE.Mesh( mkGeo( fritPos ), fritMat );
	frit.castShadow = true;
	frit.receiveShadow = false;
	frit.renderOrder = 9;
	frit.name = 'roofFrit';
	group.add( frit );

	// --- ring beam at the eave + facade
	const ring = [];
	for ( let i = 0; i <= 256; i ++ ) {

		const t = i / 256 * Math.PI * 2;
		ring.push( new THREE.Vector3( Math.cos( t ) * A, EAVE, Math.sin( t ) * B ) );

	}

	const ringGeo = taperedTube( ring, 0.42, 12, { capEnd: false } );
	const whiteMat = new THREE.MeshStandardMaterial( { color: 0xecedea, roughness: 0.4, metalness: 0.2 } );
	const ringMesh = new THREE.Mesh( ringGeo, whiteMat );
	ringMesh.castShadow = true;
	group.add( ringMesh );

	const facade = buildFacade( whiteMat );
	group.add( facade );

	return { group, beams, glass, frit, fritMat, hubMat, cellCount: cells.filter( Boolean ).length };

}

function buildFacade( whiteMat ) {

	const g = new THREE.Group();
	g.name = 'facade';
	const N = 220;
	const per = [];
	// perimeter sample points (arc-length approx)
	for ( let i = 0; i < 4000; i ++ ) {

		const t = i / 4000 * Math.PI * 2;
		per.push( [ Math.cos( t ) * A, Math.sin( t ) * B ] );

	}

	let L = 0;
	const cum = [ 0 ];
	for ( let i = 1; i < per.length; i ++ ) {

		L += Math.hypot( per[ i ][ 0 ] - per[ i - 1 ][ 0 ], per[ i ][ 1 ] - per[ i - 1 ][ 1 ] );
		cum.push( L );

	}

	const at = ( s ) => {

		let lo = 0, hi = cum.length - 1;
		while ( lo < hi - 1 ) {

			const m = ( lo + hi ) >> 1;
			if ( cum[ m ] < s ) lo = m; else hi = m;

		}

		return per[ lo ];

	};

	// mullions
	const mullGeo = new THREE.BoxGeometry( 0.12, EAVE, 0.55 );
	mullGeo.translate( 0, EAVE / 2, 0 );
	const mulls = new THREE.InstancedMesh( mullGeo, whiteMat, N );
	const m4 = new THREE.Matrix4();
	for ( let i = 0; i < N; i ++ ) {

		const p = at( i / N * L );
		const ang = Math.atan2( p[ 0 ] / ( A * A ), p[ 1 ] / ( B * B ) ); // outward normal -> local +z
		m4.makeRotationY( ang );
		m4.setPosition( p[ 0 ], 0, p[ 1 ] );
		mulls.setMatrixAt( i, m4 );

	}

	mulls.castShadow = true;
	g.add( mulls );

	// glazing band + transoms
	const pos = [], idx = [];
	const segs = 512;
	for ( let i = 0; i <= segs; i ++ ) {

		const t = i / segs * Math.PI * 2;
		const x = Math.cos( t ) * A, z = Math.sin( t ) * B;
		pos.push( x, 0, z, x, EAVE, z );

	}

	for ( let i = 0; i < segs; i ++ ) {

		const a = i * 2;
		idx.push( a, a + 2, a + 1, a + 1, a + 2, a + 3 );

	}

	const gg = new THREE.BufferGeometry();
	gg.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	gg.setIndex( idx );
	gg.computeVertexNormals();
	const glass = new THREE.Mesh( gg, makeGlassMaterial( { opacity: 0.05, roughness: 0.02, envMapIntensity: 0.7 } ) );
	glass.renderOrder = 10;
	glass.userData.noEnv = true;
	g.add( glass );

	for ( const y of [ 3.4, 6.6 ] ) {

		const pts = [];
		for ( let i = 0; i <= 256; i ++ ) {

			const t = i / 256 * Math.PI * 2;
			pts.push( new THREE.Vector3( Math.cos( t ) * A, y, Math.sin( t ) * B ) );

		}

		const tr = new THREE.Mesh( taperedTube( pts, 0.07, 6, { capEnd: false } ), whiteMat );
		g.add( tr );

	}

	// plinth
	const plinthPts = [];
	for ( let i = 0; i <= 256; i ++ ) {

		const t = i / 256 * Math.PI * 2;
		plinthPts.push( new THREE.Vector3( Math.cos( t ) * A, 0.1, Math.sin( t ) * B ) );

	}

	const stone = new THREE.MeshStandardMaterial( { color: 0x8d8a82, roughness: 0.7 } );
	const plinth = new THREE.Mesh( taperedTube( plinthPts, 0.35, 8, { capEnd: false } ), stone );
	plinth.receiveShadow = true;
	g.add( plinth );

	// entrance canopy (front, +z)
	const can = new THREE.Mesh( new THREE.BoxGeometry( 16, 0.35, 7 ), whiteMat );
	can.position.set( 0, 4.6, B + 2.6 );
	can.castShadow = true; can.receiveShadow = true;
	g.add( can );
	const ledMat = new THREE.MeshStandardMaterial( { color: 0x222222, emissive: new THREE.Color( 1, 0.85, 0.62 ), emissiveIntensity: 0 } );
	registerNight( ledMat, 6, 0.0 );
	const led = new THREE.Mesh( new THREE.BoxGeometry( 15.6, 0.05, 6.6 ), ledMat );
	led.position.set( 0, 4.41, B + 2.6 );
	g.add( led );
	for ( const s of [ - 1, 1 ] ) {

		const col = new THREE.Mesh( new THREE.CylinderGeometry( 0.12, 0.12, 4.6, 10 ), whiteMat );
		col.position.set( s * 7.4, 2.3, B + 5.6 );
		col.castShadow = true;
		g.add( col );

	}

	return g;

}
