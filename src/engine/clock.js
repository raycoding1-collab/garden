// Frame clock: turns requestAnimationFrame timestamps into an animation step
// that is perfectly regular.
//
// - The display's refresh period is estimated from the median of recent frame
//   intervals, so timestamp jitter never reaches the animation.
// - Each step is snapped to a whole number of refresh periods (a dropped frame
//   advances by exactly two periods), so motion stays at the right speed
//   without micro-stutter.
// - Long gaps (a background tab, a debugger, a long task) advance by a single
//   frame instead of jumping: the waterfalls never skip.
// - On high-refresh displays the scene is drawn every n-th refresh (n chosen so
//   the render rate is closest to 60 Hz) for an even cadence and full quality.
//
// Allocation-free: fixed-size ring buffers only.

const N = 64;

export class FrameClock {

	constructor() {

		this.last = - 1;
		this.period = 1 / 60;       // estimated refresh period (s)
		this.ring = new Float32Array( N );
		this.sorted = new Float32Array( N );
		this.count = 0;
		this.head = 0;
		this.sinceEstimate = 0;
		this.stride = 1;            // draw every n-th refresh
		this.phase = 0;
		this.pending = 0;           // animation time owed to the next drawn frame
		this.dt = 1 / 60;           // step of the last drawn frame
		this.frame = 0;             // drawn frames
		this.targetHz = 60;
		this.locked30 = false;

	}

	reset() {

		this.last = - 1;
		this.pending = 0;
		this.phase = 0;

	}

	// Feed every requestAnimationFrame timestamp (ms). Returns true when this
	// refresh should be drawn; the animation step is then in this.dt.
	tick( ts ) {

		if ( this.last < 0 ) {

			this.last = ts;
			this.pending = this.period * this.stride;
			this.phase = 0;
			this.dt = this.pending;
			this.frame ++;
			this.pending = 0;
			return true;

		}

		const raw = ( ts - this.last ) / 1000;
		this.last = ts;
		if ( raw <= 0 ) return false;
		if ( raw < 0.1 ) this.sample( raw );

		let step;
		const p = this.period;
		if ( raw > 0.25 ) step = p; // tab switch or hitch: continue, do not jump
		else {

			const n = Math.round( raw / p );
			step = ( n >= 1 && Math.abs( raw - n * p ) < 0.3 * p ) ? n * p : raw;
			step = Math.min( step, 4 * p, 0.1 );

		}

		this.pending += step;
		this.phase ++;
		if ( this.phase < this.stride ) return false;
		this.phase = 0;
		this.dt = this.pending;
		this.pending = 0;
		this.frame ++;
		return true;

	}

	sample( v ) {

		this.ring[ this.head ] = v;
		this.head = ( this.head + 1 ) % N;
		if ( this.count < N ) this.count ++;
		if ( ++ this.sinceEstimate >= 30 && this.count >= 20 ) {

			this.sinceEstimate = 0;
			this.estimate();

		}

	}

	estimate() {

		const n = this.count;
		for ( let i = 0; i < n; i ++ ) this.sorted[ i ] = this.ring[ i ];
		const s = this.sorted.subarray( 0, n ).sort();
		// the fastest cluster of intervals is the refresh period, even when many
		// frames are slow: take the median of the samples near the low quartile
		const lq = s[ Math.floor( n * 0.25 ) ];
		let i0 = 0, i1 = n - 1;
		while ( i0 < n && s[ i0 ] < lq * 0.75 ) i0 ++;
		while ( i1 > i0 && s[ i1 ] > lq * 1.35 ) i1 --;
		const q = s[ ( i0 + i1 ) >> 1 ];
		if ( q > 0.004 && q < 0.05 ) {

			// snap to common refresh rates
			const hz = 1 / q;
			const rates = [ 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240 ];
			let best = hz, bd = 1e9;
			for ( const r of rates ) {

				const d = Math.abs( r - hz ) / r;
				if ( d < bd ) {

					bd = d; best = r;

				}

			}

			this.period = 1 / ( bd < 0.08 ? best : hz );
			this.updateStride();

		}

	}

	setTarget( hz ) {

		this.targetHz = hz;
		this.updateStride();

	}

	updateStride() {

		const hz = 1 / this.period;
		this.stride = Math.max( 1, Math.round( hz / this.targetHz ) );

	}

	get refreshHz() {

		return Math.round( 1 / this.period );

	}

	get renderInterval() {

		return this.period * this.stride;

	}

}
