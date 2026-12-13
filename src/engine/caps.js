// GPU and device limits, read once before any render target or shadow map is
// allocated. Everything the engine sizes (MSAA samples, shadow map, HDR
// targets, internal resolution) is clamped to what this reports, so a device
// never gets a framebuffer it cannot create or a memory load it cannot hold.

const MB = 1048576;

export function detectCaps( renderer ) {

	const gl = renderer.getContext();
	const has = ( n ) => !! gl.getExtension( n );
	const dbg = gl.getExtension( 'WEBGL_debug_renderer_info' );
	const str = ( p ) => {

		try {

			return String( gl.getParameter( p ) || '' );

		} catch ( e ) {

			return '';

		}

	};

	const nav = typeof navigator !== 'undefined' ? navigator : {};
	const coarse = typeof matchMedia === 'function' && matchMedia( '(pointer: coarse)' ).matches;
	const caps = {
		webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
		maxTex: gl.getParameter( gl.MAX_TEXTURE_SIZE ) || 4096,
		maxRB: gl.getParameter( gl.MAX_RENDERBUFFER_SIZE ) || 4096,
		maxSamples: gl.getParameter( gl.MAX_SAMPLES ) || 0,
		maxViewport: ( gl.getParameter( gl.MAX_VIEWPORT_DIMS ) || [ 4096, 4096 ] )[ 0 ],
		// RGBA16F colour targets: the HDR pipeline, bloom, PMREM and the lagoon reflection
		halfFloatRT: has( 'EXT_color_buffer_float' ) || has( 'EXT_color_buffer_half_float' ),
		floatRT: has( 'EXT_color_buffer_float' ),
		floatBlend: has( 'EXT_float_blend' ),
		floatLinear: has( 'OES_texture_float_linear' ),
		parallelCompile: has( 'KHR_parallel_shader_compile' ),
		timerQuery: has( 'EXT_disjoint_timer_query_webgl2' ),
		loseContext: has( 'WEBGL_lose_context' ),
		gpu: dbg ? str( dbg.UNMASKED_RENDERER_WEBGL ) : str( gl.RENDERER ),
		vendor: dbg ? str( dbg.UNMASKED_VENDOR_WEBGL ) : str( gl.VENDOR ),
		deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
		cores: nav.hardwareConcurrency || 4,
		coarse,
		dpr: Math.max( 1, window.devicePixelRatio || 1 ),
		saveData: !! ( nav.connection && nav.connection.saveData )
	};

	// Software rasterisers (SwiftShader, llvmpipe, Microsoft Basic Render) are
	// orders of magnitude slower: the benchmark will find that out, but a hint
	// lets the loader skip work that would take minutes.
	caps.software = /swiftshader|llvmpipe|softpipe|basic render|software/i.test( caps.gpu );

	// Memory class. navigator.deviceMemory is coarse (and absent in Safari and
	// Firefox), so an unknown value on a touch device is treated as a 4 GB
	// phone or tablet and on a desktop as 8 GB.
	const gb = caps.deviceMemory !== null ? caps.deviceMemory : ( coarse ? 4 : 8 );
	caps.memoryGB = gb;
	// Total GPU allocation budget for this tab. iOS Safari kills a tab at roughly
	// 1-1.5 GB of GPU + JS memory on 4 GB devices; these leave a wide margin.
	caps.gpuBudget = ( gb <= 1 ? 260 : gb <= 2 ? 380 : gb <= 4 ? ( coarse ? 620 : 760 ) : gb <= 6 ? 900 : 1200 ) * MB;

	// Shadow map: 4096 squared unless the device cannot hold or address it
	const lim = Math.min( caps.maxTex, caps.maxRB );
	caps.shadowSize = Math.min( 4096, floorPow2( lim ) );
	if ( gb <= 1 ) caps.shadowSize = Math.min( caps.shadowSize, 2048 );

	caps.msaa = Math.min( 4, caps.maxSamples );
	return caps;

}

function floorPow2( n ) {

	return Math.pow( 2, Math.floor( Math.log2( Math.max( 1, n ) ) ) );

}

// Bytes of GPU memory per internal (render) pixel for a given setting, counted
// target by target (see Pipeline): the multisampled scene, its resolve and
// depth, the composite, the half-res volumetric pair, bloom's mip chain and the
// lagoon reflection.
export function bytesPerPixel( { msaa = 4, volScale = 0.5, reflectScale = 0.5, half = true } ) {

	const c = half ? 8 : 4;
	const scene = c + 4 + ( msaa > 0 ? msaa * ( c + 4 ) : 0 );
	const comp = c;
	const vol = 2 * c * volScale * volScale;
	const bloom = c * 0.25 + 2 * c / 3; // half-res bright pass + 5 mip pairs (1/4 + 1/16 + ... = 1/3)
	const refl = reflectScale * reflectScale * ( c + 4 );
	return scene + comp + vol + bloom + refl;

}

// Per output (canvas) pixel: the drawing buffer, the compositor's copies and the
// two dissolve snapshots.
export const OUTPUT_BYTES = 4 * 3 + 8;

// Memory that does not depend on the resolution: shadow map (depth + an R8
// colour attachment), the per-time-of-day environment maps, geometry and
// textures (measured: about 32 MB and 35 MB).
export function fixedBytes( shadowSize, envCount = 5 ) {

	const shadow = shadowSize * shadowSize * ( 4 + 1 );
	const env = envCount * 768 * 1024 * 8 + 2 * 256 * 256 * 6 * 8;
	return shadow + env + 70 * MB;

}
