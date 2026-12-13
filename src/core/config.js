// Global dimensions of the conservatory (metres, y up).
// The building is an elliptical glass gridshell: semi-axis A along x, B along z.

export const A = 70;          // ellipse semi-axis (x)
export const B = 50;          // ellipse semi-axis (z)
export const EAVE = 9.5;      // height of the glass facade / roof edge
export const RISE = 32;       // roof rise above the eave at the centre
export const ROOF_EXP = 0.72; // roof profile exponent

// Lagoon (central pool) centre and water level
export const LAGOON = { x: 0, z: 3, level: - 0.35 };

// Floating sky island
export const ISLAND = { x: 0, z: 3, top: 29, tip: 15.2, radius: 10 };

// Halo skywalk (elliptical floating walkway)
export const WALK = { x: 0, z: 3, rx: 27, rz: 22, y: 12, width: 3.2 };

// Mountain of terraces at the back of the hall
export const MOUNTAIN = { x: 0, z: - 33, rx: 36, rz: 18, peak: 20, step: 2.0 };

export function ellD( x, z ) {

	return Math.sqrt( ( x / A ) * ( x / A ) + ( z / B ) * ( z / B ) );

}

export function roofH( x, z ) {

	const d = ellD( x, z );
	const t = Math.max( 0, 1 - d * d );
	return EAVE + RISE * Math.pow( t, ROOF_EXP );

}

// Same roof function as GLSL (used by shaders for volumetric bounds)
export const GLSL_ROOF = /* glsl */`
float roofHeight( vec2 p ) {
	vec2 q = p / vec2( ${A.toFixed( 1 )}, ${B.toFixed( 1 )} );
	float t = max( 0.0, 1.0 - dot( q, q ) );
	return ${EAVE.toFixed( 2 )} + ${RISE.toFixed( 2 )} * pow( t, ${ROOF_EXP.toFixed( 3 )} );
}
float ellipseD( vec2 p ) {
	vec2 q = p / vec2( ${A.toFixed( 1 )}, ${B.toFixed( 1 )} );
	return length( q );
}
`;

// Lagoon outline radius as a function of angle around the lagoon centre
export function lagoonR( th ) {

	return 15.6 + 1.7 * Math.sin( 2 * th + 0.6 ) + 1.1 * Math.sin( 3 * th + 2.1 ) + 0.6 * Math.sin( 5 * th + 0.3 );

}

// Approximate signed distance to the lagoon outline (negative = water)
export function lagoonSD( x, z ) {

	const dx = x - LAGOON.x, dz = z - LAGOON.z;
	const r = Math.sqrt( dx * dx + dz * dz );
	const th = Math.atan2( dz, dx );
	return ( r - lagoonR( th ) ) * 0.92;

}
