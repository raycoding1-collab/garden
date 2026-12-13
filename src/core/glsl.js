// Shared GLSL snippets.

export const GLSL_NOISE = /* glsl */`
float hash12( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
float hash13( vec3 p3 ) {
	p3 = fract( p3 * 0.1031 );
	p3 += dot( p3, p3.zyx + 31.32 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
vec2 hash22( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.xx + p3.yz ) * p3.zy );
}
float vnoise( vec2 p ) {
	vec2 i = floor( p ); vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( hash12( i ), hash12( i + vec2( 1, 0 ) ), u.x ),
		mix( hash12( i + vec2( 0, 1 ) ), hash12( i + vec2( 1, 1 ) ), u.x ), u.y );
}
float vnoise3( vec3 p ) {
	vec3 i = floor( p ); vec3 f = fract( p );
	vec3 u = f * f * ( 3.0 - 2.0 * f );
	float a = hash13( i ), b = hash13( i + vec3( 1, 0, 0 ) );
	float c = hash13( i + vec3( 0, 1, 0 ) ), d = hash13( i + vec3( 1, 1, 0 ) );
	float e = hash13( i + vec3( 0, 0, 1 ) ), f1 = hash13( i + vec3( 1, 0, 1 ) );
	float g = hash13( i + vec3( 0, 1, 1 ) ), h = hash13( i + vec3( 1, 1, 1 ) );
	return mix( mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y ), mix( mix( e, f1, u.x ), mix( g, h, u.x ), u.y ), u.z );
}
float fbm( vec2 p ) {
	float s = 0.0, a = 0.5;
	for ( int i = 0; i < 5; i ++ ) { s += a * vnoise( p ); p = p * 2.03 + 17.1; a *= 0.5; }
	return s;
}
float fbm3( vec2 p ) {
	float s = 0.0, a = 0.5;
	for ( int i = 0; i < 3; i ++ ) { s += a * vnoise( p ); p = p * 2.03 + 17.1; a *= 0.5; }
	return s;
}
// cellular distance (F1) for stones / cells
vec2 voronoi2( vec2 x ) {
	vec2 n = floor( x ), f = fract( x );
	float md = 8.0, id = 0.0;
	for ( int j = - 1; j <= 1; j ++ ) for ( int i = - 1; i <= 1; i ++ ) {
		vec2 g = vec2( float( i ), float( j ) );
		vec2 o = hash22( n + g );
		vec2 r = g + o - f;
		float d = dot( r, r );
		if ( d < md ) { md = d; id = hash12( n + g ); }
	}
	return vec2( sqrt( md ), id );
}
float ign( vec2 p ) {
	return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}
`;

// Bump mapping from an analytic height (view space), after Mikkelsen.
export const GLSL_BUMP = /* glsl */`
vec3 perturbNormalH( vec3 surfPos, vec3 surfNorm, float h ) {
	vec3 sx = dFdx( surfPos ); vec3 sy = dFdy( surfPos );
	vec3 r1 = cross( sy, surfNorm ); vec3 r2 = cross( surfNorm, sx );
	float det = dot( sx, r1 );
	float dBx = dFdx( h ), dBy = dFdy( h );
	vec3 grad = sign( det ) * ( dBx * r1 + dBy * r2 );
	return normalize( abs( det ) * surfNorm - grad );
}
`;
