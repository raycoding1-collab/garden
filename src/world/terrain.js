import * as THREE from 'three';
import { A, B, LAGOON, MOUNTAIN, WALK, ellD, lagoonR, lagoonSD } from '../core/config.js';
import { fbm2, noise2, smoothstep, clamp } from '../core/rng.js';
import { GLSL_NOISE, GLSL_BUMP } from '../core/glsl.js';
import { U } from '../core/materials.js';

// ---------------------------------------------------------------------------
// Path mask (top-down canvas of walkable paving)
// ---------------------------------------------------------------------------
const MW = 2048, MH = Math.round( 2048 * B / A );
let maskData = null;

const toPx = ( x, z ) => [ ( x + A ) / ( 2 * A ) * MW, ( z + B ) / ( 2 * B ) * MH ];
const pxPerM = MW / ( 2 * A );

export const PATH_FRONT_PLAZA = { x: 0, z: 22.5, rx: 10, rz: 4.2 };

function lagoonOffsetPoint( th, off ) {

	const r = lagoonR( th ) + off;
	return [ LAGOON.x + Math.cos( th ) * r, LAGOON.z + Math.sin( th ) * r ];

}

function buildPathMask() {

	const c = document.createElement( 'canvas' );
	c.width = MW; c.height = MH;
	const ctx = c.getContext( '2d', { willReadFrequently: true } );
	ctx.fillStyle = '#000'; ctx.fillRect( 0, 0, MW, MH );
	ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
	ctx.lineCap = 'round'; ctx.lineJoin = 'round';

	// perimeter promenade
	ctx.lineWidth = 3.8 * pxPerM;
	ctx.beginPath();
	const [ cx, cz ] = toPx( 0, 0 );
	ctx.ellipse( cx, cz, ( A - 3.4 ) * pxPerM, ( B - 3.4 ) * pxPerM, 0, 0, Math.PI * 2 );
	ctx.stroke();

	// entrance axis (front, +z)
	ctx.lineWidth = 6.5 * pxPerM;
	ctx.beginPath();
	ctx.moveTo( ...toPx( 0, B ) ); ctx.lineTo( ...toPx( 0, PATH_FRONT_PLAZA.z ) );
	ctx.stroke();
	// side entrances (east / west)
	ctx.lineWidth = 4.5 * pxPerM;
	for ( const s of [ - 1, 1 ] ) {

		ctx.beginPath();
		ctx.moveTo( ...toPx( s * A, 6 ) );
		ctx.bezierCurveTo( ...toPx( s * 52, 6 ), ...toPx( s * 36, 14 ), ...toPx( ...lagoonOffsetPoint( s > 0 ? 0.25 : Math.PI - 0.25, 3.6 ) ) );
		ctx.stroke();

	}

	// front plaza at the lagoon
	ctx.beginPath();
	ctx.ellipse( ...toPx( PATH_FRONT_PLAZA.x, PATH_FRONT_PLAZA.z ), PATH_FRONT_PLAZA.rx * pxPerM, PATH_FRONT_PLAZA.rz * pxPerM, 0, 0, Math.PI * 2 );
	ctx.fill();

	// lagoon ring path (open at the back where the terraces meet the water)
	ctx.lineWidth = 3.2 * pxPerM;
	ctx.beginPath();
	const a0 = - Math.PI * 0.2, a1 = Math.PI * 1.2; // from right-back, around the front, to left-back
	for ( let i = 0; i <= 160; i ++ ) {

		const th = a0 + ( a1 - a0 ) * i / 160;
		const p = toPx( ...lagoonOffsetPoint( th, 3.6 ) );
		if ( i === 0 ) ctx.moveTo( ...p ); else ctx.lineTo( ...p );

	}

	ctx.stroke();

	// radial connectors from the ring to the promenade
	ctx.lineWidth = 2.8 * pxPerM;
	const radials = [ 0.65, Math.PI - 0.65, 1.25, Math.PI - 1.25, - 0.2, Math.PI + 0.2 ];
	for ( const th of radials ) {

		const p0 = lagoonOffsetPoint( th, 3.6 );
		const ex = Math.cos( th ) * ( A - 3.4 ), ez = Math.sin( th ) * ( B - 3.4 );
		const mx = ( p0[ 0 ] + ex ) / 2 + Math.sin( th * 3 ) * 6, mz = ( p0[ 1 ] + ez ) / 2 + Math.cos( th * 2 ) * 5;
		ctx.beginPath();
		ctx.moveTo( ...toPx( ...p0 ) );
		ctx.quadraticCurveTo( ...toPx( mx, mz ), ...toPx( ex, ez ) );
		ctx.stroke();

	}

	// soften edges
	const c2 = document.createElement( 'canvas' );
	c2.width = MW; c2.height = MH;
	const ctx2 = c2.getContext( '2d', { willReadFrequently: true } );
	ctx2.filter = 'blur(3px)';
	ctx2.drawImage( c, 0, 0 );
	const img = ctx2.getImageData( 0, 0, MW, MH ).data;
	maskData = new Float32Array( MW * MH );
	for ( let i = 0; i < MW * MH; i ++ ) maskData[ i ] = img[ i * 4 ] / 255;

	const tex = new THREE.DataTexture( new Uint8Array( MW * MH ).map( ( _, i ) => img[ i * 4 ] ), MW, MH, THREE.RedFormat );
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.magFilter = THREE.LinearFilter;
	tex.generateMipmaps = true;
	tex.needsUpdate = true;
	return tex;

}

export function pathAt( x, z ) {

	if ( ! maskData ) return 0;
	const fx = ( x + A ) / ( 2 * A ) * MW - 0.5, fz = ( z + B ) / ( 2 * B ) * MH - 0.5;
	const ix = Math.floor( fx ), iz = Math.floor( fz );
	if ( ix < 0 || iz < 0 || ix >= MW - 1 || iz >= MH - 1 ) return 0;
	const tx = fx - ix, tz = fz - iz;
	const i = iz * MW + ix;
	return ( maskData[ i ] * ( 1 - tx ) + maskData[ i + 1 ] * tx ) * ( 1 - tz ) + ( maskData[ i + MW ] * ( 1 - tx ) + maskData[ i + MW + 1 ] * tx ) * tz;

}

// ---------------------------------------------------------------------------
// Cascade (stream down the terraces into the lagoon)
// ---------------------------------------------------------------------------
export const CASCADE_XZ = [
	[ 8.5, - 33 ], [ 7.6, - 29.5 ], [ 5.8, - 26.2 ], [ 6.4, - 22.8 ], [ 4.6, - 19.6 ], [ 3.2, - 16.4 ], [ 2.4, - 13.6 ], [ 2.0, - 10.5 ]
];
let cascadePts = null; // dense polyline [x,z]

function buildCascadePolyline() {

	const curve = new THREE.CatmullRomCurve3( CASCADE_XZ.map( p => new THREE.Vector3( p[ 0 ], 0, p[ 1 ] ) ) );
	const pts = curve.getSpacedPoints( 160 );
	cascadePts = pts.map( p => [ p.x, p.z ] );

}

export function distToCascade( x, z ) {

	let best = 1e9, bt = 0;
	for ( let i = 0; i < cascadePts.length - 1; i ++ ) {

		const [ ax, az ] = cascadePts[ i ], [ bx, bz ] = cascadePts[ i + 1 ];
		const vx = bx - ax, vz = bz - az;
		const t = clamp( ( ( x - ax ) * vx + ( z - az ) * vz ) / ( vx * vx + vz * vz ), 0, 1 );
		const dx = ax + vx * t - x, dz = az + vz * t - z;
		const d = dx * dx + dz * dz;
		if ( d < best ) {

			best = d; bt = ( i + t ) / ( cascadePts.length - 1 );

		}

	}

	return [ Math.sqrt( best ), bt ];

}

export function getCascadePolyline() {

	return cascadePts;

}

// ---------------------------------------------------------------------------
// Height function
// ---------------------------------------------------------------------------
function terrace( h, step ) {

	const k = h / step, i = Math.floor( k ), f = k - i;
	return ( i + smoothstep( 0.6, 0.93, f ) ) * step;

}

export function mountainRaw( x, z ) {

	const dx = ( x - MOUNTAIN.x ) / MOUNTAIN.rx, dz = ( z - MOUNTAIN.z ) / MOUNTAIN.rz;
	let m = 1 - dx * dx - dz * dz + 0.16 * fbm2( x * 0.045 + 3, z * 0.045 - 7, 3 );
	if ( m <= 0 ) return 0;
	const d = ellD( x, z );
	const fall = 1 - smoothstep( 0.8, 0.97, d );
	let h = MOUNTAIN.peak * smoothstep( 0, 1, Math.min( 1, m * 1.05 ) ) * fall;
	h += 1.1 * fbm2( x * 0.11, z * 0.11, 3 ) * smoothstep( 0, 0.25, m );
	return Math.max( 0, h );

}

function walkwayDist( x, z ) {

	const q = Math.sqrt( ( ( x - WALK.x ) / WALK.rx ) ** 2 + ( ( z - WALK.z ) / WALK.rz ) ** 2 );
	return Math.abs( q - 1 ) * ( WALK.rx + WALK.rz ) * 0.5;

}

export function computeHeight( x, z ) {

	const d = ellD( x, z );
	const pm = pathAt( x, z );
	const bed = 1 - smoothstep( 0.05, 0.55, pm );
	// gentle planting mounds in the beds
	let h = bed * ( 0.28 + 0.4 * ( 0.5 + 0.5 * fbm2( x * 0.07, z * 0.07, 3 ) ) ) * ( 1 - smoothstep( 0.9, 0.985, d ) );
	h += bed * 0.12 * noise2( x * 0.6, z * 0.6 );

	// terraced mountain
	const mr = mountainRaw( x, z );
	if ( mr > 0.01 ) {

		let mt = terrace( mr + 0.5 * noise2( x * 0.18, z * 0.18 ), MOUNTAIN.step );
		mt = mt * ( 1 - pm * 0.0 );
		// the halo walkway threads through the terraces: carve a level cut
		const wd = walkwayDist( x, z );
		if ( wd < 4.5 ) mt = Math.min( mt, THREE.MathUtils.lerp( WALK.y - 0.75, mt, smoothstep( 2.6, 4.5, wd ) ) );
		h = Math.max( h, mt );

	}

	// cascade channel
	const [ dc ] = distToCascade( x, z );
	if ( dc < 2.4 ) h -= 0.55 * ( 1 - ( dc / 2.4 ) ** 2 ) * smoothstep( 0.2, 1.5, h );

	// lagoon basin
	const sd = lagoonSD( x, z );
	if ( sd < 0 ) {

		const depth = Math.min( 2.2, 0.45 + ( - sd ) * 0.3 );
		h = LAGOON.level - depth;

	} else if ( sd < 2.0 && mr < 0.5 ) {

		h = THREE.MathUtils.lerp( 0.05, h, smoothstep( 0.6, 2.0, sd ) );

	}

	return h;

}

// ---------------------------------------------------------------------------
// Height grid (for fast lookups) + mesh
// ---------------------------------------------------------------------------
let grid = null, gres = 0.3, gnx = 0, gnz = 0;

export function heightAt( x, z ) {

	const fx = ( x + A ) / gres, fz = ( z + B ) / gres;
	const ix = Math.floor( fx ), iz = Math.floor( fz );
	if ( ix < 0 || iz < 0 || ix >= gnx - 1 || iz >= gnz - 1 ) return 0;
	const tx = fx - ix, tz = fz - iz;
	const i = iz * gnx + ix;
	return ( grid[ i ] * ( 1 - tx ) + grid[ i + 1 ] * tx ) * ( 1 - tz ) + ( grid[ i + gnx ] * ( 1 - tx ) + grid[ i + gnx + 1 ] * tx ) * tz;

}

export function slopeAt( x, z ) {

	const e = 0.35;
	const dx = heightAt( x + e, z ) - heightAt( x - e, z );
	const dz = heightAt( x, z + e ) - heightAt( x, z - e );
	return Math.hypot( dx, dz ) / ( 2 * e );

}

export function buildTerrain( opts = {} ) {

	const it = buildTerrainSteps( opts );
	let r = it.next();
	while ( ! r.done ) r = it.next();
	return r.value;

}

// generator form: yields progress (0..1) so the loader can hand control back
export function* buildTerrainSteps( { res = 0.3 } = {} ) {

	const pathTex = buildPathMask();
	yield 0.3;
	buildCascadePolyline();

	gres = res;
	gnx = Math.floor( 2 * A / res ) + 1;
	gnz = Math.floor( 2 * B / res ) + 1;
	grid = new Float32Array( gnx * gnz );
	for ( let j = 0; j < gnz; j ++ ) {

		for ( let i = 0; i < gnx; i ++ ) {

			grid[ j * gnx + i ] = computeHeight( - A + i * res, - B + j * res );

		}

		if ( j % 64 === 63 ) yield 0.3 + 0.6 * j / gnz;

	}

	const pos = new Float32Array( gnx * gnz * 3 );
	for ( let j = 0; j < gnz; j ++ ) {

		for ( let i = 0; i < gnx; i ++ ) {

			const k = j * gnx + i;
			pos[ k * 3 ] = - A + i * res;
			pos[ k * 3 + 1 ] = grid[ k ];
			pos[ k * 3 + 2 ] = - B + j * res;

		}

	}

	const idx = [];
	for ( let j = 0; j < gnz - 1; j ++ ) {

		for ( let i = 0; i < gnx - 1; i ++ ) {

			const x = - A + ( i + 0.5 ) * res, z = - B + ( j + 0.5 ) * res;
			if ( ellD( x, z ) > 1.004 ) continue;
			const a = j * gnx + i, b = a + 1, c = a + gnx, d = c + 1;
			idx.push( a, c, b, b, c, d );

		}

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.BufferAttribute( pos, 3 ) );
	g.setIndex( idx );
	g.computeVertexNormals();

	const mat = makeTerrainMaterial( pathTex );
	const mesh = new THREE.Mesh( g, mat );
	mesh.receiveShadow = true;
	mesh.castShadow = true;
	mesh.name = 'terrain';
	return { mesh, pathTex };

}

function makeTerrainMaterial( pathTex ) {

	const mat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.9, metalness: 0 } );
	mat.onBeforeCompile = ( shader ) => {

		shader.uniforms.uPath = { value: pathTex };
		shader.uniforms.uTime = U.uTime;
		shader.uniforms.uNight = U.uNight;
		shader.vertexShader = shader.vertexShader
			.replace( '#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNorm;' )
			.replace( '#include <worldpos_vertex>', `#include <worldpos_vertex>
				vWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
				vWNorm = normalize( mat3( modelMatrix ) * objectNormal );` );
		shader.fragmentShader = shader.fragmentShader
			.replace( '#include <common>', `#include <common>
				uniform sampler2D uPath;
				uniform float uTime;
				uniform float uNight;
				varying vec3 vWPos;
				varying vec3 vWNorm;
				float tRough = 0.9;
				float tBump = 0.0;
				${GLSL_NOISE}
				${GLSL_BUMP}` )
			.replace( '#include <map_fragment>', /* glsl */`
				vec2 wp = vWPos.xz;
				float pm = texture2D( uPath, ( wp + vec2( ${A.toFixed( 1 )}, ${B.toFixed( 1 )} ) ) / vec2( ${( 2 * A ).toFixed( 1 )}, ${( 2 * B ).toFixed( 1 )} ) ).r;
				float slope = 1.0 - clamp( vWNorm.y, 0.0, 1.0 );
				float n1 = fbm3( wp * 0.22 );
				float n2 = vnoise( wp * 1.7 + 3.1 );
				float n3 = vnoise( wp * 6.0 );
				// planting beds: dark soil, moss, leaf litter
				vec3 soil = mix( vec3( 0.035, 0.026, 0.018 ), vec3( 0.07, 0.05, 0.033 ), n2 );
				vec3 moss = mix( vec3( 0.045, 0.08, 0.02 ), vec3( 0.12, 0.18, 0.045 ), n3 * 0.6 + n2 * 0.4 );
				float mossAmt = smoothstep( 0.38, 0.6, n1 + 0.12 * n3 );
				vec3 bed = mix( soil, moss, mossAmt );
				bed = mix( bed, vec3( 0.14, 0.085, 0.04 ), smoothstep( 0.8, 0.9, vnoise( wp * 9.0 ) ) * 0.5 );
				// stratified rock on terrace risers
				float strata = sin( vWPos.y * 6.0 + fbm3( wp * 0.6 ) * 5.0 ) * 0.5 + 0.5;
				vec3 rock = mix( vec3( 0.13, 0.12, 0.11 ), vec3( 0.32, 0.30, 0.27 ), strata * 0.55 + n2 * 0.45 );
				rock = mix( rock, moss * 0.9, smoothstep( 0.35, 0.75, n3 * 0.5 + n1 * 0.7 ) * 0.85 );
				float rockAmt = smoothstep( 0.42, 0.62, slope );
				// living green wall on the terrace faces: overlapping leaf cells
				float gwMask = smoothstep( - 13.0, - 19.0, vWPos.z ) * smoothstep( 0.8, 2.2, vWPos.y ) * smoothstep( 0.25, 0.55, fbm3( wp * 0.15 + vWPos.y * 0.07 ) + 0.25 );
				vec2 gq = vec2( vWPos.x * 0.8 + vWPos.z * 0.6, vWPos.y * 1.25 );
				vec2 vc = voronoi2( gq * 3.2 );
				vec2 vc2 = voronoi2( gq * 7.5 + 3.7 );
				float leafT = vc.y * 0.6 + vc2.y * 0.4;
				// planted drifts of species, swept diagonally across the wall (Blanc-style vertical garden)
				float band = fbm3( vec2( gq.x * 0.05 + gq.y * 0.09, gq.y * 0.06 - gq.x * 0.02 ) + 11.0 );
				vec3 sA = mix( vec3( 0.03, 0.075, 0.022 ), vec3( 0.12, 0.22, 0.05 ), leafT );   // deep green
				vec3 sB = mix( vec3( 0.1, 0.17, 0.03 ), vec3( 0.3, 0.4, 0.08 ), leafT );       // lime
				vec3 sC = mix( vec3( 0.06, 0.03, 0.025 ), vec3( 0.2, 0.08, 0.07 ), leafT );    // copper-burgundy
				vec3 sD = mix( vec3( 0.07, 0.1, 0.075 ), vec3( 0.22, 0.28, 0.21 ), leafT );    // silver
				vec3 gw = sA;
				gw = mix( gw, sB, smoothstep( 0.47, 0.5, band ) * ( 1.0 - smoothstep( 0.56, 0.59, band ) ) );
				gw = mix( gw, sC, smoothstep( 0.635, 0.655, band ) * ( 1.0 - smoothstep( 0.675, 0.695, band ) ) );
				gw = mix( gw, sD, smoothstep( 0.34, 0.37, band ) * ( 1.0 - smoothstep( 0.41, 0.44, band ) ) );
				// sparse blooms
				float bloom = step( 0.965, fract( vc2.y * 7.31 ) ) * step( 0.5, band ) * step( vc2.x, 0.32 );
				gw = mix( gw, mix( vec3( 0.75, 0.25, 0.45 ), vec3( 0.85, 0.8, 0.7 ), step( 0.6, fract( band * 13.0 ) ) ), bloom * 0.85 );
				gw *= 0.55 + 0.45 * smoothstep( 0.75, 0.15, vc.x );
				gw *= 0.75 + 0.25 * smoothstep( 0.8, 0.2, vc2.x );
				rock = mix( rock, gw, gwMask );
				vec3 col = mix( bed, rock, rockAmt );
				tRough = mix( 0.96, 0.8, rockAmt );
				tBump = mix( n3 * 0.015, mix( fbm3( wp * 2.2 + vWPos.y ) * 0.09 + strata * 0.05, ( 1.0 - vc.x ) * 0.07 + ( 1.0 - vc2.x ) * 0.03, gwMask ), rockAmt );
				// paths: pale terrazzo with seams
				vec2 tl = wp / vec2( 1.8, 0.9 );
				tl.x += floor( tl.y ) * 0.5;
				vec2 tf = abs( fract( tl ) - 0.5 );
				float seam = smoothstep( 0.482, 0.496, max( tf.x * 1.0, tf.y ) );
				float sp = hash12( floor( wp * 70.0 ) );
				vec3 stone = vec3( 0.22, 0.205, 0.185 ) * ( 0.94 + 0.1 * n2 );
				stone = mix( stone, vec3( 0.1, 0.1, 0.095 ), step( 0.965, sp ) );
				stone = mix( stone, vec3( 0.55, 0.54, 0.5 ), step( 0.93, sp ) * step( sp, 0.965 ) );
				stone *= 1.0 - seam * 0.4;
				float pAmt = smoothstep( 0.4, 0.62, pm ) * ( 1.0 - rockAmt );
				// curb line along path edges
				float curb = smoothstep( 0.22, 0.32, pm ) * ( 1.0 - smoothstep( 0.32, 0.42, pm ) ) * ( 1.0 - rockAmt );
				col = mix( col, stone, pAmt );
				col = mix( col, vec3( 0.5, 0.49, 0.46 ), curb * 0.9 );
				tRough = mix( tRough, 0.55, max( pAmt, curb ) );
				tBump = mix( tBump, - seam * 0.004, pAmt );
				// lagoon basin: dark slate, wet shore
				float uw = smoothstep( ${( LAGOON.level + 0.06 ).toFixed( 3 )}, ${( LAGOON.level - 0.35 ).toFixed( 3 )}, vWPos.y );
				col = mix( col, vec3( 0.05, 0.07, 0.07 ) + n2 * 0.03, uw );
				// caustics on the basin floor
				vec2 cw = wp * 0.55 + vec2( uTime * 0.05, uTime * 0.03 );
				float ca = 1.0 - voronoi2( cw ).x;
				float cb = 1.0 - voronoi2( cw * 1.31 + vec2( - uTime * 0.04, uTime * 0.05 ) + 5.0 ).x;
				col += vec3( 0.35, 0.6, 0.55 ) * pow( min( ca, cb ), 6.0 ) * uw * 0.55;
				float wet = smoothstep( 1.2, 0.0, vWPos.y - ${LAGOON.level.toFixed( 2 )} ) * ( 1.0 - uw );
				col *= 1.0 - wet * 0.35;
				tRough = mix( tRough, 0.25, max( wet * 0.7, uw ) );
				diffuseColor.rgb = col;
			` )
			.replace( '#include <roughnessmap_fragment>', 'float roughnessFactor = tRough;' )
			.replace( '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
				normal = perturbNormalH( - vViewPosition, normal, tBump );` );

	};

	mat.customProgramCacheKey = () => 'terrain-v1';
	return mat;

}
