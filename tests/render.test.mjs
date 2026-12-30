import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CameraRig } from '../src/game/camera.js';
import { World } from '../src/world/world.js';
import { Particles } from '../src/render/particles.js';
import * as rivals from '../src/game/rivals.js';

test('rival detail keeps the chassis active and restores full wheels and body on approach',()=>{
  const root=new THREE.Group(),body=new THREE.Group(),outline=new THREE.Mesh();
  const paint=new THREE.Mesh(),light=new THREE.Mesh(),wheels=[{hub:new THREE.Group()}];
  outline.layers.set(7);
  light.layers.enable(5);
  root.add(body,wheels[0].hub);
  body.add(paint,light,outline);
  assert.equal(typeof rivals.RivalDetail,'function');
  const detail=new rivals.RivalDetail({root,body,wheels,mats:{trim:paint.material}},outline);
  for(const [distance,fullWheels,fullBody] of [[10,true,true],[45,false,true],[120,false,false],[71,false,false],[8,true,true]]){
    detail.update(distance*distance,true);
    assert.equal(root.visible,true);
    assert.equal(wheels[0].hub.visible,fullWheels);
    assert.equal(detail.tyres.visible,!fullWheels);
    assert.equal(paint.layers.isEnabled(0),fullBody);
    assert.equal(outline.layers.isEnabled(0),!fullBody);
    assert.ok(light.layers.isEnabled(0) && light.layers.isEnabled(5) && outline.layers.isEnabled(7));
  }
});

test('empty particles skip draws and updates, including after wraparound and clear',()=>{
  const pool=new Particles(new THREE.Scene(),2,true);
  const attrs=pool.geo.attributes;
  const emit=()=>pool.emit(0,0,0,1,0,0,.5,1,0,1,1,1,1);
  pool.update(.01);
  assert.equal(pool.points.visible,false);
  assert.equal(attrs.position.version,0);
  emit(); emit(); emit(); pool.update(.1);
  assert.ok(pool.points.visible && attrs.color.version>0);
  const version=attrs.color.version;
  pool.update(.1);
  assert.equal(attrs.color.version,version);
  pool.update(.4);
  assert.equal(pool.points.visible,false);
  emit(); pool.update(.1);
  assert.ok(pool.points.visible && attrs.color.version>version);
  pool.clear();
  assert.equal(pool.points.visible,false);
});
import { CAM_BLOCKERS } from '../src/world/stunts.js';
import * as lighting from '../src/render/atmosphere.js';
import { Traffic } from '../src/game/traffic.js';
import * as wear from '../src/render/wear.js';
import * as cars from '../src/car/carModel.js';
import { RoadNetwork } from '../src/world/roads.js';
import { Terrain, buildTerrainChunk, terrainSteps } from '../src/world/terrain.js';

test('boost widens the view without shaking the camera at cruising speed', () => {
  const car = { vehicle: { psi: 0, vx: 0, vz: 80, u: 80, ax: 0 }, pos: new THREE.Vector3() };
  const opts = { speed: 80, nitro: true, burst: true, groundAt: () => 0, ceilingAt: () => null };
  const rig = new CameraRig(new THREE.PerspectiveCamera(62, 16 / 9));
  rig.update(1 / 60, car, opts);
  assert.equal(rig.vib, 0);
  assert.ok(rig.cam.position.equals(rig.pos));
  rig.shake = 0.5;
  rig.update(1 / 60, car, opts);
  assert.ok(rig.vib > 0);
  for (let i = 0; i < 30; i++) rig.update(1 / 60, car, opts);
  assert.equal(rig.vib, 0);
  assert.ok(rig.fov > 62);
});

test('terrain work yields between rows and interleaved chunks retain identical seams', () => {
  const net = new RoadNetwork();
  const terrain = new Terrain(net);
  const jobs = [0, 96].map(z => terrainSteps(terrain, net, z, z + 96));
  for (let i = 0; i < 3; i++) for (const job of jobs) assert.equal(job.next().done, false);
  for (const [i, job] of jobs.entries()) {
    let step;
    do step = job.next(); while (!step.done);
    const { geo } = step.value;
    const ref = buildTerrainChunk(terrain, net, i * 96, (i + 1) * 96).geo;
    assert.deepEqual(geo.index.array, ref.index.array);
    for (const key in ref.attributes) assert.deepEqual(geo.attributes[key].array, ref.attributes[key].array);
  }
});

test('rivals share a lightweight closed body for secondary views', () => {
  const body = cars.rivalSilhouette();
  assert.equal(cars.rivalSilhouette(), body);
  assert.ok(body.index.count / 3 < 2500);
  body.computeBoundingBox();
  const size = body.boundingBox.getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.z - cars.CAR_DIMS.length) < 0.01);
  assert.ok(size.x > 1.8 && size.x < 2.1);
  assert.ok(body.boundingBox.max.y > 1);
  assert.ok(body.attributes.normal.array.every(Number.isFinite));
});

// Generic chipped paint formerly covered both the body and window glass.
// Prewarm and pooled cars must now keep the clean, light-reactive variant.
function checkTrafficFinish(material) {
  assert.equal(material.userData.noWear,true);
  assert.ok(!material.userData.wearPatched);
  const shader={uniforms:{},vertexShader:THREE.ShaderLib.physical.vertexShader,
    fragmentShader:THREE.ShaderLib.physical.fragmentShader};
  material.onBeforeCompile(shader);
  assert.ok(shader.uniforms.lampCount && shader.uniforms.lampRear);
  assert.match(shader.fragmentShader,/vec3 headlight=lowBeams/);
}

test('boot compiles the traffic paint variant once, without consuming a spawn', async () => {
  const scene = new THREE.Scene();
  const traffic = new Traffic(scene, null);
  wear.watchWear(scene);
  let paint;
  await traffic.prewarm(async () => {
    await Promise.resolve();
    scene.traverse(o => { if (o.material?.isMeshPhysicalMaterial) paint = o.material; });
    checkTrafficFinish(paint);
  });
  assert.equal(scene.children.length, 0);
  assert.equal(traffic.cars.length, 0);
  const car = traffic._take('sedan');
  assert.equal(car.paintMat, paint);
  assert.equal(car.id, 1);
  assert.ok(car.root.visible);
  traffic._release(car);
  await assert.rejects(traffic.prewarm(async () => { throw new Error('compile'); }), /compile/);
  assert.equal(scene.children.length, 0);
  assert.equal(traffic.pool.sedan.length, 1);
});

test('biome changes stagger the two reflection captures, then stop when settled', () => {
  const a = Object.create(lighting.Atmosphere.prototype);
  const captures = [];
  a.scene = new THREE.Scene();
  a.envScene = new THREE.Scene();
  a.carEnvExtras = new THREE.Group();
  a.carEnvExtras.visible = false;
  a.pmrem = { capture() {
    captures.push(a.carEnvExtras.visible);
    return new THREE.WebGLRenderTarget(1, 1);
  } };
  a.envGround = new THREE.Mesh();
  a.envCity = new THREE.Mesh();
  a.envHorizon = new THREE.Mesh();
  a.carVeil = new THREE.Mesh();
  a.carPanelMat = new THREE.MeshBasicMaterial();
  a.envStripMat = new THREE.MeshBasicMaterial();
  const color = new THREE.Color();
  const update = key => a.updateReflections(key, { sun: color, hemiGround: color, far: color }, 0);
  update(0);
  assert.deepEqual(captures, [false, true]);
  update(1);
  assert.deepEqual(captures, [false, true, false]);
  update(1);
  assert.deepEqual(captures, [false, true, false]);
  update(1);
  update(1);
  assert.deepEqual(captures, [false, true, false, true]);
  assert.equal(a.carEnvExtras.visible, false);
});

test('environment captures reuse separate full-resolution scene and paint targets', () => {
  const renderer = {
    xr:{enabled:false}, coordinateSystem:THREE.WebGLCoordinateSystem,
    getClearColor:c=>c, getRenderTarget:()=>null, getActiveCubeFace:()=>0,
    getActiveMipmapLevel:()=>0, setRenderTarget(){}, render(){}
  };
  const pmrem = new lighting.SceneReflections(renderer);
  const env = new THREE.Scene();
  const scene = pmrem.capture(env);
  const paint = pmrem.capture(env);
  assert.notEqual(scene,paint);
  assert.ok(scene.texture.isPMREMTexture);
  assert.equal(scene.width,256);
  assert.equal(pmrem.capture(env,scene),scene);
  assert.equal(pmrem.capture(env,paint),paint);
  assert.notEqual(pmrem.capture(env,null),paint);
});

test('traffic keeps headlight response without chipped paint on windows or pooled bodies', () => {
  const scene = new THREE.Scene();
  const traffic = new Traffic(scene, null);
  wear.watchWear(scene);
  const c = traffic._take('sedan');
  const m = c.paintMat;
  checkTrafficFinish(m);
  checkTrafficFinish(c.reflectionParts[1].material);
  const version = m.version;
  traffic._release(c);
  assert.equal(traffic._take('sedan').paintMat, m);
  assert.equal(m.version, version);
});

test('mobile vegetation budget changes in place without hiding the road or nearby grass', () => {
  const objects = ['road','meadow','meadow','verge'].map((key,i)=>({key,z:i===1?20:85,mesh:new THREE.Mesh()}));
  const world = Object.assign(Object.create(World.prototype), {
    chunks:new Map([[0,{objects,z0:0,z1:96}]]), distantTrees:[]
  });
  for(const compact of [false,true,false]){
    world.setViewDistance(820,compact);
    world._lod(0);
    assert.deepEqual(objects.map(o=>o.mesh.visible),[true,true,!compact,true]);
  }
});

test('streaming catches up when a second chunk is needed and keeps partial meshes off screen', t => {
  let time = 0, steps = 0;
  t.mock.method(performance,'now',()=>time);
  const world = Object.assign(Object.create(World.prototype), {
    ahead: 288, behind: 260, chunks: new Map(),
    _lod(){}, _install(){assert.fail('unfinished geometry was installed');},
    *_buildChunk() {
      for (let i=0;i<40;i++) { steps++; time+=.125; yield; }
    },
  });
  for (let ci=-3;ci<3;ci++) world.chunks.set(ci,{});
  world.update(0,.375);
  assert.equal(steps,3);
  assert.equal(world.queueIdx,3);
  world.update(96,.375);
  assert.equal(steps,19);
  assert.equal(world.queueIdx,3);
  assert.equal(world.chunks.has(3),false);
});

test('near crowns batch at full detail while independent shadow and mirror casters stay in place', () => {
  const hiGeo=new THREE.BoxGeometry(), loGeo=new THREE.BoxGeometry();
  const groves=[false,true].map(shared=>{
    const mesh=new THREE.InstancedMesh(hiGeo,new THREE.MeshBasicMaterial(),1);
    mesh.computeBoundingSphere();
    return {mesh,hiGeo,loGeo,cast:shared,reflect:shared,key:'grove'};
  });
  const world=Object.assign(Object.create(World.prototype),{
    chunks:new Map([[0,{objects:groves,z0:0,z1:96}]]),distantTrees:[]
  });
  world._lod(0);
  assert.deepEqual(world.distantTrees,[groves[0].mesh]);
  assert.equal(groves[0].mesh.geometry,hiGeo);
  assert.equal(groves[0].mesh.visible,false);
  assert.equal(groves[1].mesh.visible,true);
  assert.equal(groves[1].mesh.castShadow,true);
  world._lod(490);
  assert.equal(world.distantTrees.length,2);
  assert.equal(groves[0].mesh.geometry,loGeo);
  world._lod(0);
  assert.equal(world.distantTrees.length,1);
  assert.equal(groves[0].mesh.geometry,hiGeo);
});

test('distant chunks use the far LOD on the very first visible frame', () => {
  const world = Object.assign(Object.create(World.prototype), {
    scene: new THREE.Scene(), chunks: new Map(), behind: 0, ahead: 300,
    *_buildChunk(ci) {
      return { group: new THREE.Group(), objects: [], lamps: [], landmarks: [], tunnelLights: [],
        z0: ci * 96, z1: ci * 96 + 96 };
    },
  });
  world.update(0, 100);
  assert.equal(world.chunks.get(3).far, true);
  assert.equal(world.chunks.get(0).far, false);
});

test('only installed track slabs can obstruct the chase camera', () => {
  const world = Object.assign(Object.create(World.prototype), { scene: new THREE.Scene(), chunks: new Map() });
  const slab = new THREE.Mesh();
  const rail = new THREE.Mesh();
  const group = new THREE.Group().add(slab, rail);
  const objects = [{ mesh: slab, camBlocker: true }, { mesh: rail }];
  const chunk = { group, objects, lamps: [], landmarks: [], tunnelLights: [] };
  world._install(0, chunk);
  try {
    assert.deepEqual([...CAM_BLOCKERS], [slab]);
  } finally {
    world.clear();
  }
  assert.equal(CAM_BLOCKERS.size, 0);
});

test('a stationary surface moves only by whole shadow texels as the car moves', () => {
  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  const cam = light.shadow.camera;
  Object.assign(cam, { left: -45, right: 45, top: 45, bottom: -45 });
  cam.updateProjectionMatrix();
  const dir = new THREE.Vector3(0.34, 0.05, 0.94).normalize();
  for (const size of [1024, 2048]) {
    light.shadow.mapSize.set(size, size);
    const focus = new THREE.Vector3(7, 3, 1000);
    const sample = () => {
      lighting.positionSun(light, focus, dir);
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
      light.shadow.updateMatrices(light);
      assert.ok(light.target.position.distanceTo(focus) < 90 / size);
      return new THREE.Vector3(7, 3, 1000).project(cam).multiplyScalar(size / 2);
    };
    const a = sample();
    focus.z += 0.65;
    const delta = sample().sub(a);
    assert.ok(delta.length() > 1);
    for (const v of [delta.x, delta.y]) assert.ok(Math.abs(v - Math.round(v)) < 1e-7);
  }
});
