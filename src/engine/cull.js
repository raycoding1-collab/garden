import * as THREE from 'three';

// Split one InstancedMesh into spatial chunks so the renderer can frustum-cull
// them: in the main view, in the lagoon reflection and in the sun's shadow
// pass. A single batch spread over the whole site is never culled, because its
// bounding sphere always intersects the view.
//
// keyOf(x, z) returns the chunk key of an instance position. Instance order is
// kept inside each chunk, so density subsets (mesh.count) stay random samples.
// `margin` pads the bounding spheres for vertex-shader motion such as wind.

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _c = new THREE.Color();

export function splitInstanced( mesh, keyOf, { margin = 1, minPerChunk = 1 } = {} ) {

	const n = mesh.count;
	const groups = new Map();
	for ( let i = 0; i < n; i ++ ) {

		mesh.getMatrixAt( i, _m );
		_p.setFromMatrixPosition( _m );
		const k = keyOf( _p.x, _p.z );
		let g = groups.get( k );
		if ( ! g ) groups.set( k, g = [] );
		g.push( i );

	}

	// tiny chunks are merged into the largest one (fewer draw calls)
	const keys = [ ...groups.keys() ];
	if ( keys.length > 1 && minPerChunk > 1 ) {

		let big = keys[ 0 ];
		for ( const k of keys ) if ( groups.get( k ).length > groups.get( big ).length ) big = k;
		for ( const k of keys ) {

			if ( k === big || groups.get( k ).length >= minPerChunk ) continue;
			groups.get( big ).push( ...groups.get( k ) );
			groups.delete( k );

		}

		groups.get( big ).sort( ( a, b ) => a - b );

	}

	if ( groups.size <= 1 ) return [ mesh ];
	const out = [];
	for ( const [ k, idx ] of groups ) {

		const m = new THREE.InstancedMesh( mesh.geometry, mesh.material, idx.length );
		idx.forEach( ( src, j ) => {

			mesh.getMatrixAt( src, _m );
			m.setMatrixAt( j, _m );
			if ( mesh.instanceColor ) {

				mesh.getColorAt( src, _c );
				m.setColorAt( j, _c );

			}

		} );
		m.name = mesh.name;
		m.castShadow = mesh.castShadow;
		m.receiveShadow = mesh.receiveShadow;
		m.customDepthMaterial = mesh.customDepthMaterial;
		m.customDistanceMaterial = mesh.customDistanceMaterial;
		m.renderOrder = mesh.renderOrder;
		m.userData = Object.assign( {}, mesh.userData, { fullCount: idx.length, chunk: k } );
		m.computeBoundingSphere();
		m.boundingSphere.radius += margin;
		m.frustumCulled = true;
		out.push( m );

	}

	return out;

}

// keys for a regular grid of cell metres
export const gridKey = ( cell ) => ( x, z ) => Math.floor( x / cell ) + ',' + Math.floor( z / cell );

// keys for angular sectors around a centre
export const sectorKey = ( n, cx = 0, cz = 0 ) => ( x, z ) => Math.floor( ( ( Math.atan2( z - cz, x - cx ) / ( Math.PI * 2 ) ) + 1 ) * n ) % n;
