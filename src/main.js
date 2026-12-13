import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { U, foliageRegistry } from './core/materials.js';
import { setMaxAnisotropy } from './core/textures.js';
import { buildTerrain, heightAt } from './world/terrain.js';
import { buildRoof, nightMaterials } from './world/roof.js';
import { buildColumns, buildSkywalk, buildIsland, buildExterior } from './world/structures.js';
import { buildWater } from './world/water.js';
import { buildFlora } from './world/flora.js';
import { SkySystem, TIMES, lerpPreset } from './render/sky.js';
import { Pipeline } from './render/pipeline.js';

const canvas = document.getElementById( 'scene' );
const ui = window.__ui || {};
const progress = ( p, label ) => ui.progress ? ui.progress( p, label ) : null;
const frame = () => new Promise( r => requestAnimationFrame( () => r() ) );

const state = {
	time: 'golden',
	quality: 'high',
	params: null,
	ready: false,
	timer: new THREE.Timer(),
	elapsed: 0
};

const isMobile = /Android|iPhone|iPad|iPod/i.test( navigator.userAgent ) || Math.min( window.innerWidth, window.innerHeight ) < 600;
export const QUALITY = {
	low: { label: 'Fast', dpr: 0.75, maxDpr: 1, msaa: 0, shadow: 2048, volSteps: 22, volScale: 0.33, density: 0.55, terrainRes: 0.5 },
	high: { label: 'High', dpr: 1, maxDpr: 1.5, msaa: 4, shadow: 4096, volSteps: 40, volScale: 0.5, density: 1, terrainRes: 0.3 },
	ultra: { label: 'Ultra', dpr: 1, maxDpr: 2, msaa: 4, shadow: 4096, volSteps: 64, volScale: 0.5, density: 1, terrainRes: 0.3 }
};
state.quality = new URLSearchParams( location.search ).get( 'q' ) || ( isMobile ? 'low' : 'high' );

const renderer = new THREE.WebGLRenderer( { canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false } );
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
setMaxAnisotropy( Math.min( 8, renderer.capabilities.getMaxAnisotropy() ) );

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera( 52, 1, 0.1, 2500 );
camera.position.set( - 9, 2.6, 31 );

const controls = new OrbitControls( camera, canvas );
controls.target.set( 0, 11, 0 );
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxDistance = 320;
controls.minDistance = 1.5;
controls.update();

const sky = new SkySystem( scene );
const pipeline = new Pipeline( renderer, scene, camera, sky.sun );

const world = {};

function resize() {

	const q = QUALITY[ state.quality ];
	const dpr = Math.min( window.devicePixelRatio * q.dpr, q.maxDpr );
	const w = Math.max( 1, Math.floor( window.innerWidth * dpr ) ), h = Math.max( 1, Math.floor( window.innerHeight * dpr ) );
	renderer.setPixelRatio( 1 );
	renderer.setSize( w, h, false );
	canvas.style.width = window.innerWidth + 'px';
	canvas.style.height = window.innerHeight + 'px';
	camera.aspect = w / h;
	camera.updateProjectionMatrix();
	pipeline.setSize( w, h );
	if ( world.water ) {

		world.water.setPixelSize( w, h, camera.fov );
		const rs = QUALITY[ state.quality ].msaa ? 0.5 : 0.35;
		world.water.setReflectSize( w * rs, h * rs );

	}

}

function applyTime( p ) {

	state.params = p;
	sky.apply( p );
	pipeline.finalMat.uniforms.toneMappingExposure.value = p.exposure;
	pipeline.finalMat.uniforms.uSat.value = p.grade.sat;
	pipeline.finalMat.uniforms.uWarm.value = p.grade.warm;
	scene.environmentIntensity = p.envInt;
	for ( const n of nightMaterials ) n.mat.emissiveIntensity = n.dayIntensity + ( n.intensity - n.dayIntensity ) * p.night;
	if ( world.roof ) world.roof.fritMat.emissive.set( p.sunColor ).multiplyScalar( 0.09 * p.sunInt * Math.max( 0, Math.sin( THREE.MathUtils.degToRad( p.elev ) ) ) * ( 1 - p.night ) + 0.02 );
	if ( world.island ) world.island.veinI.value = 0.35 + 2.6 * p.night;
	const sunC = new THREE.Color( p.sunColor ).multiplyScalar( p.sunInt * p.vol * 0.13 );
	pipeline.setAtmosphere( { density: p.fog, mist: p.mist, sunColor: sunC, amb: new THREE.Color( p.fogAmb ).multiplyScalar( 0.12 + 0.3 * p.hemiInt ) } );

}

let pmrem = null, envRT = null;
function updateEnvironment() {

	if ( ! pmrem ) pmrem = new THREE.PMREMGenerator( renderer );
	const hidden = [];
	scene.traverse( o => {

		if ( o.userData.noEnv && o.visible ) {

			hidden.push( o ); o.visible = false;

		}

	} );
	const prev = envRT;
	const disc = sky.sky.material.uniforms.showSunDisc.value;
	sky.sky.material.uniforms.showSunDisc.value = 0;
	renderer.shadowMap.needsUpdate = true;
	envRT = pmrem.fromScene( scene, 0.0, 0.1, 1000, { size: 256, position: new THREE.Vector3( 0, 9, 10 ) } );
	scene.environment = envRT.texture;
	sky.sky.material.uniforms.showSunDisc.value = disc;
	hidden.forEach( o => o.visible = true );
	if ( prev ) prev.dispose();

}

async function build() {

	const q = QUALITY[ state.quality ];
	sky.sun.shadow.mapSize.set( q.shadow, q.shadow );
	pipeline.setQuality( { msaa: q.msaa, volSteps: q.volSteps, volScale: q.volScale } );
	resize();
	applyTime( TIMES[ state.time ] );

	progress( 0.05, 'Shaping the terraces' ); await frame();
	const terrain = buildTerrain( { res: q.terrainRes } );
	scene.add( terrain.mesh );
	world.terrain = terrain;

	progress( 0.15, 'Weaving the glass canopy' ); await frame();
	world.roof = buildRoof();
	scene.add( world.roof.group );
	scene.add( buildColumns( heightAt ) );
	scene.add( buildSkywalk() );
	world.island = buildIsland();
	scene.add( world.island.group );
	scene.add( buildExterior() );

	progress( 0.3, 'Filling the lagoon' ); await frame();
	world.water = buildWater( { reflectScale: q.msaa ? 0.5 : 0.35, w: renderer.domElement.width, h: renderer.domElement.height } );
	scene.add( world.water.group );

	progress( 0.4, 'Growing the forest' ); await frame();
	world.flora = buildFlora( { density: q.density, onProgress: ( f ) => progress( 0.4 + 0.45 * f, 'Growing the forest' ) } );
	scene.add( world.flora.group );

	resize();
	applyTime( state.params );

	progress( 0.9, 'Gathering light' ); await frame();
	updateEnvironment();
	progress( 1, 'Ready' );
	state.ready = true;
	window.__ready = true;

}

function loop() {

	requestAnimationFrame( loop );
	if ( ! state.ready ) return;
	state.timer.update();
	const dt = Math.min( state.timer.getDelta(), 0.1 );
	state.elapsed += dt;
	U.uTime.value = state.elapsed;
	controls.update();
	// keep the camera above ground
	const gh = heightAt( camera.position.x, camera.position.z ) + 0.5;
	if ( camera.position.y < gh ) camera.position.y = gh;
	sky.update( state.elapsed );
	pipeline.render( state.elapsed );

}

window.addEventListener( 'resize', resize );
window.__app = { renderer, scene, camera, controls, pipeline, sky, state, world, applyTime, TIMES, lerpPreset, foliageRegistry, updateEnvironment };

build().then( loop ).catch( e => {

	console.error( e );
	if ( ui.error ) ui.error( e );

} );
