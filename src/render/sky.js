import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { U } from '../core/materials.js';

// Time-of-day presets. Azimuth: 0 = sun in +z (front), 180 = sun behind the terraces (-z).
export const TIMES = {
	dawn: {
		label: 'Dawn', elev: 9, azim: 118,
		sunColor: '#ffb27f', sunInt: 6.5, turb: 5.5, rayleigh: 2.4, mieC: 0.006, mieG: 0.86, skyGain: 1.7,
		hemiSky: '#9fb2d6', hemiGround: '#24331d', hemiInt: 0.35, envInt: 0.85,
		exposure: 1.05, fog: 0.0032, fogAmb: '#7f8cab', mist: 0.05, vol: 1.25, night: 0,
		clouds: 0.38, grade: { sat: 1.06, warm: 0.05 }
	},
	day: {
		label: 'Midday', elev: 62, azim: 165,
		sunColor: '#fff3e0', sunInt: 8.5, turb: 2.2, rayleigh: 1.2, mieC: 0.004, mieG: 0.8, skyGain: 1.3,
		hemiSky: '#bcd4f2', hemiGround: '#2d3b20', hemiInt: 0.45, envInt: 1.0,
		exposure: 0.92, fog: 0.0018, fogAmb: '#a9bccf', mist: 0.035, vol: 0.9, night: 0,
		clouds: 0.3, grade: { sat: 1.04, warm: 0.0 }
	},
	golden: {
		label: 'Golden hour', elev: 27, azim: 205,
		sunColor: '#ffc787', sunInt: 9.0, turb: 4.2, rayleigh: 1.9, mieC: 0.0055, mieG: 0.88, skyGain: 1.1,
		hemiSky: '#a9bad6', hemiGround: '#2a361d', hemiInt: 0.2, envInt: 0.85,
		exposure: 1.0, fog: 0.0026, fogAmb: '#8794a6', mist: 0.045, vol: 1.15, night: 0,
		clouds: 0.34, grade: { sat: 1.07, warm: 0.04 }
	},
	night: {
		label: 'Night', elev: 38, azim: 140, // moon
		sunColor: '#9fb6ff', sunInt: 0.7, turb: 1.0, rayleigh: 0.2, mieC: 0.001, mieG: 0.7, skyGain: 1.0,
		hemiSky: '#1b2a4a', hemiGround: '#080c08', hemiInt: 0.16, envInt: 0.7,
		exposure: 1.25, fog: 0.004, fogAmb: '#1c2a3a', mist: 0.07, vol: 1.6, night: 1,
		clouds: 0.18, grade: { sat: 1.0, warm: - 0.02 }
	}
};

const _dir = new THREE.Vector3(), _skySun = new THREE.Vector3();
const NIGHT_SKY_SUN = new THREE.Vector3( 0.3, - 0.25, - 0.9 ).normalize();

export class SkySystem {

	constructor( scene ) {

		this.scene = scene;
		const sky = new Sky();
		sky.scale.setScalar( 3000 );
		sky.material.uniforms.uSkyGain = { value: 1 };
		sky.material.uniforms.uNightSky = { value: 0 };
		sky.material.uniforms.uMoonDir = { value: new THREE.Vector3( 0, 1, 0 ) };
		sky.material.fragmentShader = sky.material.fragmentShader
			.replace( 'uniform float time;', `uniform float time;
				uniform float uSkyGain;
				uniform float uNightSky;
				uniform vec3 uMoonDir;
				float shash( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }` )
			.replace( 'gl_FragColor = vec4( texColor, 1.0 );', `
				vec3 skyBase = max( texColor - sundiscColor, vec3( 0.0 ) ) * uSkyGain;
				float pk = max( skyBase.r, max( skyBase.g, skyBase.b ) );
				skyBase *= 1.0 / ( 1.0 + pk / 9.0 );
				vec3 col = skyBase + min( sundiscColor * uSkyGain, vec3( 400.0 ) );
				float up = clamp( direction.y, 0.0, 1.0 );
				vec3 nightSky = mix( vec3( 0.010, 0.016, 0.034 ), vec3( 0.0015, 0.003, 0.009 ), pow( up, 0.5 ) );
				col = mix( col, nightSky + col * 0.35, uNightSky );
				vec3 sp = direction * 420.0;
				float st = shash( floor( sp ) );
				float star = smoothstep( 0.9975, 1.0, st ) * smoothstep( 0.02, 0.25, direction.y );
				col += vec3( 0.8, 0.88, 1.0 ) * star * uNightSky * ( 0.6 + 0.4 * sin( time * 2.0 + st * 300.0 ) ) * 0.6;
				float md = dot( direction, uMoonDir );
				col += vec3( 0.92, 0.95, 1.0 ) * smoothstep( 0.99955, 0.99975, md ) * uNightSky * 3.0;
				col += vec3( 0.18, 0.24, 0.38 ) * pow( max( md, 0.0 ), 60.0 ) * uNightSky * 0.25;
				gl_FragColor = vec4( col, 1.0 );` );
		sky.material.needsUpdate = true;
		sky.frustumCulled = false;
		sky.name = 'sky';
		this.sky = sky;
		scene.add( sky );

		const sun = new THREE.DirectionalLight( 0xffffff, 3 );
		sun.castShadow = true;
		sun.shadow.mapSize.set( 4096, 4096 );
		const sc = sun.shadow.camera;
		sc.left = - 82; sc.right = 82; sc.top = 82; sc.bottom = - 82; sc.near = 5; sc.far = 320;
		sun.shadow.bias = - 0.00025;
		sun.shadow.normalBias = 0.035;
		sun.shadow.radius = 1.6;
		sun.target.position.set( 0, 12, 0 );
		scene.add( sun, sun.target );
		this.sun = sun;

		this.hemi = new THREE.HemisphereLight( 0xbcd4f2, 0x2d3b20, 0.4 );
		scene.add( this.hemi );

		this.sunDir = new THREE.Vector3( 0, 1, 0 );
		this.preset = null;
		this.params = null;

	}

	apply( p ) {

		this.params = p;
		const el = THREE.MathUtils.degToRad( p.elev ), az = THREE.MathUtils.degToRad( p.azim );
		const dir = _dir.set( Math.cos( el ) * Math.sin( az ), Math.sin( el ), Math.cos( el ) * Math.cos( az ) );
		this.sunDir.copy( dir );
		this.sun.position.copy( this.sun.target.position ).addScaledVector( dir, 160 );
		this.sun.color.set( p.sunColor );
		this.sun.intensity = p.sunInt;
		this.hemi.color.set( p.hemiSky );
		this.hemi.groundColor.set( p.hemiGround );
		this.hemi.intensity = p.hemiInt;

		const u = this.sky.material.uniforms;
		const night = p.night;
		// at night the Sky model gets a sun below the horizon (the moon is drawn separately);
		// in between it sets smoothly, so time-of-day transitions have no jump
		const nk = THREE.MathUtils.smoothstep( night, 0.15, 0.7 );
		const skySun = _skySun.copy( NIGHT_SKY_SUN ).multiplyScalar( nk ).addScaledVector( dir, 1 - nk ).normalize();
		u.sunPosition.value.copy( skySun );
		u.turbidity.value = p.turb;
		u.rayleigh.value = p.rayleigh;
		u.mieCoefficient.value = p.mieC;
		u.mieDirectionalG.value = p.mieG;
		u.cloudCoverage.value = p.clouds;
		u.cloudDensity.value = 0.45;
		u.cloudScale.value = 0.00022;
		u.cloudSpeed.value = 0.00003;
		u.showSunDisc.value = 1 - THREE.MathUtils.smoothstep( night, 0.1, 0.45 );
		u.uSkyGain.value = p.skyGain;
		u.uNightSky.value = night;
		u.uMoonDir.value.copy( dir );

		U.uNight.value = night;
		U.uSunDirW.value.copy( dir );
		U.uSunColor.value.set( p.sunColor ).multiplyScalar( p.sunInt );
		U.uAmbient.value.set( p.fogAmb );

	}

	update( t ) {

		this.sky.material.uniforms.time.value = t;

	}

}

// Blend between two presets (numbers and colours), for smooth transitions.
export function lerpPreset( a, b, t ) {

	const out = {};
	for ( const k of Object.keys( b ) ) {

		const va = a[ k ], vb = b[ k ];
		if ( typeof vb === 'number' ) {

			if ( k === 'azim' ) {

				let d = ( ( vb - va + 540 ) % 360 ) - 180;
				out[ k ] = va + d * t;

			} else out[ k ] = va + ( vb - va ) * t;

		} else if ( typeof vb === 'string' && vb.startsWith( '#' ) ) {

			out[ k ] = '#' + new THREE.Color( va ).lerp( new THREE.Color( vb ), t ).getHexString();

		} else if ( typeof vb === 'object' ) {

			out[ k ] = lerpPreset( va, vb, t );

		} else out[ k ] = t < 0.5 ? va : vb;

	}

	return out;

}

// Allocation-free blending for the live site: presets are prepared once (colours
// parsed into THREE.Color), then blended into a reused output object every frame.
export function preparePreset( p ) {

	const out = {};
	for ( const k of Object.keys( p ) ) {

		const v = p[ k ];
		if ( typeof v === 'string' && v.startsWith( '#' ) ) out[ k ] = new THREE.Color( v );
		else if ( v && typeof v === 'object' ) out[ k ] = preparePreset( v );
		else out[ k ] = v;

	}

	return out;

}

export function blendPresets( a, b, t, out ) {

	for ( const k in b ) {

		const va = a[ k ], vb = b[ k ];
		if ( typeof vb === 'number' ) {

			if ( k === 'azim' ) {

				const d = ( ( vb - va + 540 ) % 360 ) - 180;
				out[ k ] = va + d * t;

			} else out[ k ] = va + ( vb - va ) * t;

		} else if ( vb && vb.isColor ) {

			if ( ! out[ k ] || ! out[ k ].isColor ) out[ k ] = new THREE.Color();
			out[ k ].copy( va ).lerp( vb, t );

		} else if ( vb && typeof vb === 'object' ) {

			if ( ! out[ k ] ) out[ k ] = {};
			blendPresets( va, vb, t, out[ k ] );

		} else out[ k ] = t < 0.5 ? va : vb;

	}

	return out;

}
