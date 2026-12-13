// Adaptive quality: the page opens at the best settings the device can hold
// (limits from caps.js, then a short benchmark while the loader is up), and
// from then on protects the frame rate without a visible change of look.
//
// The ladder lowers the internal render resolution in small steps first (the
// grade, grain and vignette stay at the output resolution, and the upscale is
// sharpened), then trims volumetric samples and the water's motion samples, and
// only at the bottom MSAA and the shadow refresh rate. Nothing on the ladder
// recompiles a shader. Decisions use hysteresis: a quick step down when frames
// are being missed, a slow, backed-off probe up when there is headroom.

export const LADDER = [
	{ scale: 1.00, volSteps: 64, volScale: 0.5, msaa: 4, waterMB: 4, shadowEvery: 1 },
	{ scale: 0.92, volSteps: 56, volScale: 0.5, msaa: 4, waterMB: 4, shadowEvery: 1 },
	{ scale: 0.85, volSteps: 48, volScale: 0.5, msaa: 4, waterMB: 4, shadowEvery: 1 },
	{ scale: 0.78, volSteps: 42, volScale: 0.5, msaa: 4, waterMB: 3, shadowEvery: 1 },
	{ scale: 0.71, volSteps: 36, volScale: 0.45, msaa: 4, waterMB: 3, shadowEvery: 1 },
	{ scale: 0.65, volSteps: 32, volScale: 0.42, msaa: 2, waterMB: 3, shadowEvery: 1 },
	{ scale: 0.59, volSteps: 28, volScale: 0.4, msaa: 2, waterMB: 2, shadowEvery: 2 },
	{ scale: 0.53, volSteps: 24, volScale: 0.36, msaa: 2, waterMB: 2, shadowEvery: 2 },
	{ scale: 0.48, volSteps: 22, volScale: 0.33, msaa: 0, waterMB: 2, shadowEvery: 2 }
];

const WIN = 40;

export class QualityController {

	constructor( { levels = LADDER.length, onChange = () => {}, now = () => performance.now() } = {} ) {

		this.levels = levels;          // usable levels (some devices stop earlier)
		this.level = 0;
		this.onChange = onChange;
		this.now = now;
		this.slow = new Uint8Array( WIN );
		this.n = 0; this.head = 0; this.slowCount = 0;
		this.holdUntil = 0;
		this.lastChange = 0;
		this.lastSlow = 0;
		this.probeWait = 7000;          // ms without a missed frame before trying a level up
		this.lastProbe = { level: - 1, t: 0 };
		this.fixed = false;             // a level forced from the URL or the menu
		this.gpuEma = - 1;
		this.headroomSince = 0;
		this.mode60 = true;
		this.on30 = null;               // callback: switch to a 30 fps cadence
		this.onFloor = null;            // callback at the bottom of the ladder: true if it freed time
		this.log = [];

	}

	set( level, reason = '' ) {

		level = Math.max( 0, Math.min( this.levels - 1, level ) );
		if ( level === this.level ) return false;
		const t = this.now();
		this.log.push( { t: Math.round( t ), from: this.level, to: level, reason } );
		if ( this.log.length > 50 ) this.log.shift();
		this.level = level;
		this.lastChange = t;
		this.reset();
		this.hold( 900 );
		this.onChange( level, reason );
		return true;

	}

	reset() {

		this.slow.fill( 0 );
		this.n = 0; this.head = 0; this.slowCount = 0;
		this.gpuEma = - 1;
		this.headroomSince = 0;

	}

	// ignore the next ms (a resize, a dissolve snapshot, a returning tab...)
	hold( ms ) {

		this.holdUntil = Math.max( this.holdUntil, this.now() + ms );

	}

	// one drawn frame: `interval` seconds since the previous drawn frame,
	// `budget` the intended interval, `gpuMs` the GPU time if measured (or -1)
	frame( interval, budget, gpuMs = - 1 ) {

		if ( this.fixed ) return;
		const t = this.now();
		if ( t < this.holdUntil ) return;

		const isSlow = interval > budget * 1.3 ? 1 : 0;
		if ( this.n === WIN ) this.slowCount -= this.slow[ this.head ];
		else this.n ++;
		this.slow[ this.head ] = isSlow;
		this.slowCount += isSlow;
		this.head = ( this.head + 1 ) % WIN;
		if ( isSlow ) this.lastSlow = t;

		if ( gpuMs >= 0 ) this.gpuEma = this.gpuEma < 0 ? gpuMs : this.gpuEma * 0.9 + gpuMs * 0.1;
		const budgetMs = budget * 1000;

		// step down: frames are being missed, or the GPU is close to the budget
		const missing = this.n >= 20 && this.slowCount >= Math.max( 5, this.n * 0.16 );
		const gpuTight = this.gpuEma > budgetMs * 0.92 && this.n >= 20;
		if ( missing || gpuTight ) {

			if ( this.level < this.levels - 1 ) {

				// a probe that fails right away doubles the wait before the next one
				const probeFailed = this.lastProbe.level === this.level && t - this.lastProbe.t < 5000;
				if ( probeFailed ) this.probeWait = Math.min( 120000, this.probeWait * 2 );
				// far over budget (most frames missed): two steps at once, except
				// straight back from a failed probe
				const step = this.slowCount > this.n * 0.7 && ! probeFailed ? 2 : 1;
				this.set( this.level + step, missing ? 'missed frames' : 'gpu time' );

			} else if ( this.onFloor && this.onFloor() ) {

				// the lowest step still misses frames: a last resort that does not
				// change the cadence (the host thins the geometry once)
				this.reset();
				this.hold( 1500 );

			} else if ( this.mode60 && this.on30 ) {

				// the lowest step still misses 60 Hz: an even 30 fps looks smoother
				// than an uneven 40-50, so change cadence and climb back up
				this.mode60 = false;
				this.reset();
				this.hold( 1500 );
				this.on30();

			}

			return;

		}

		// step up: measured headroom (GPU timer) or a long run without misses
		if ( this.level > 0 ) {

			if ( this.gpuEma >= 0 ) {

				if ( this.gpuEma < budgetMs * 0.55 ) {

					if ( ! this.headroomSince ) this.headroomSince = t;
					if ( t - this.headroomSince > 2500 ) this.probe( t, 'gpu headroom' );

				} else this.headroomSince = 0;

			} else if ( t - this.lastSlow > this.probeWait && t - this.lastChange > this.probeWait && this.n >= WIN ) {

				this.probe( t, 'steady' );

			}

		}

	}

	probe( t, reason ) {

		this.lastProbe = { level: this.level - 1, t };
		this.set( this.level - 1, 'probe: ' + reason );

	}

}

// Fit frame cost = a + b * pixels from two measurements, then pick the best
// level whose predicted cost fits the budget (ms). Returns { level, fps }.
export function chooseLevel( model, pxOfLevel, levels, interval60, interval30 ) {

	const { a, b } = model;
	const cost = ( i ) => a + b * pxOfLevel( i );
	for ( let i = 0; i < levels; i ++ ) if ( cost( i ) <= interval60 * 0.8 ) return { level: i, fps: 60, predicted: cost( i ) };
	for ( let i = 0; i < levels; i ++ ) if ( cost( i ) <= interval30 * 0.8 ) return { level: i, fps: 30, predicted: cost( i ) };
	return { level: levels - 1, fps: 30, predicted: cost( levels - 1 ) };

}

// GPU frame time through EXT_disjoint_timer_query_webgl2, when the browser
// exposes it. Results arrive a few frames late; a disjoint event drops them.
export class GpuTimer {

	constructor( gl ) {

		this.gl = gl;
		this.ext = gl.getExtension( 'EXT_disjoint_timer_query_webgl2' );
		this.pool = [];
		this.active = null;
		this.last = - 1;

	}

	get available() {

		return !! this.ext;

	}

	begin() {

		if ( ! this.ext || this.active ) return;
		const gl = this.gl;
		let q = null;
		for ( const p of this.pool ) if ( ! p.busy ) {

			q = p; break;

		}

		if ( ! q ) {

			if ( this.pool.length >= 6 ) return;
			q = { q: gl.createQuery(), busy: false };
			this.pool.push( q );

		}

		gl.beginQuery( this.ext.TIME_ELAPSED_EXT, q.q );
		q.busy = true;
		this.active = q;

	}

	end() {

		if ( ! this.active ) return;
		this.gl.endQuery( this.ext.TIME_ELAPSED_EXT );
		this.active = null;

	}

	// the newest finished measurement in ms, or -1
	poll() {

		if ( ! this.ext ) return - 1;
		const gl = this.gl;
		const disjoint = gl.getParameter( this.ext.GPU_DISJOINT_EXT );
		let out = - 1;
		for ( const p of this.pool ) {

			if ( ! p.busy || p === this.active ) continue;
			if ( ! gl.getQueryParameter( p.q, gl.QUERY_RESULT_AVAILABLE ) ) continue;
			const ns = gl.getQueryParameter( p.q, gl.QUERY_RESULT );
			p.busy = false;
			if ( ! disjoint ) out = ns / 1e6;

		}

		if ( out >= 0 ) this.last = out;
		return out;

	}

	// after a lost context the queries are gone
	reset() {

		this.pool.length = 0;
		this.active = null;

	}

}
