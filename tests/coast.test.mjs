import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Group, Mesh, MeshLambertMaterial, Object3D, Scene, Vector3 } from 'three';
import { CAR_LAYER } from '../src/render/carReflect.js';
import { Pickups } from '../src/game/pickups.js';
import { World } from '../src/world/world.js';
import { Groves, shadeGround } from '../src/world/groves.js';
import { contactGeometry, CAR_DIMS, tyreCasing } from '../src/car/carModel.js';
import { createRanges } from '../src/world/ranges.js';
import { createSkyIsles } from '../src/world/skyIsles.js';
import { createBay, positionBay } from '../src/world/bay.js';
import { fitGT } from '../src/car/gtDetails.js';
import { RoadNetwork } from '../src/world/roads.js';
import { Terrain,buildTerrainChunk,buildWSamples } from '../src/world/terrain.js';
import { buildVerge,vergePoint } from '../src/world/verge.js';
import * as verge from '../src/world/verge.js';
import { collectPosts } from '../src/world/railDetails.js';
import { tyreSpray } from '../src/car/tyreSpray.js';

test('tyres have four cut channels, finite normals and no texture coordinates',()=>{
  for(const width of [.255,.3]){
    const g=tyreCasing(width);
    checkGeometry(g);
    const {position:p,color,normal}=g.attributes;
    assert.equal(p.count,color.count);
    assert.ok(normal.array.every(Number.isFinite));
    let grooves=0;
    for(let i=1;i<56;i++){
      if(p.getZ(i-1)>.344 && p.getZ(i)<.34 && Math.abs(p.getY(i))<width*.3)grooves++;
    }
    assert.equal(grooves,4);
  }
});

test('chassis and tyre contact gradients face the sky and use no image data',()=>{
  const g=contactGeometry(),p=g.attributes.position,c=g.attributes.color;
  assert.ok(!g.attributes.uv && c.itemSize===4);
  const dense=[];
  for(let i=0;i<p.count;i++) {
    const alpha=c.getW(i);
    assert.ok(alpha>=0 && alpha<=1);
    if(alpha>.81)dense.push([p.getX(i),p.getZ(i)]);
  }
  assert.equal(dense.length,4);
  for(const side of [-1,1])for(const axle of [CAR_DIMS.zRear,CAR_DIMS.zFront]){
    assert.ok(dense.some(([x,z])=>Math.abs(x-side*CAR_DIMS.track/2)<.03&&Math.abs(z-axle)<1e-5));
  }
  for(let i=0;i<g.index.count;i+=3) {
    const [a,b,c]=[0,1,2].map(k=>new Vector3().fromBufferAttribute(p,g.index.getX(i+k)));
    assert.ok(b.sub(a).cross(c.sub(a)).y>0);
  }
});

test('canopy occlusion shades the trunk base and preserves streamed boundaries',()=>{
  const net=new RoadNetwork();
  const {geo}=buildTerrainChunk(new Terrain(net),net,0,96);
  const {position:p,color:c}=geo.attributes;
  const col=buildWSamples().indexOf(28),idx=buildWSamples().length+col;
  const before=c.array.slice();
  shadeGround(geo,[{x:p.getX(idx),z:p.getZ(idx),radius:7}],0,96);
  assert.ok(c.getY(idx)<before[3*idx+1]);
  assert.deepEqual(c.array.slice(0,3*buildWSamples().length),before.slice(0,3*buildWSamples().length));
});

test('paired water beads have closed meshes and disappear on dry ground',()=>{
  const spray=tyreSpray();
  const g=spray.geometry, s=g.attributes.seed;
  assert.equal(g.index.count,s.count/6*24);
  for(let i=0;i<s.count;i+=6){
    assert.equal(Math.sign(s.getW(i)),i%12 ? 1:-1);
    for(let k=1;k<6;k++) assert.equal(s.getW(i),s.getW(i+k));
  }
  spray.userData.update(1,1,28);
  assert.equal(spray.visible,true);
  assert.equal(spray.material.uniforms.drive.value.z,2.3);
  spray.userData.update(1.2,0,-14);
  assert.equal(spray.visible,false);
});

test('grass roots follow both faces of the terrain and stay clear of pavement',()=>{
  const net=new RoadNetwork(),ground=new Terrain(net);
  const {geo,ctx}=buildTerrainChunk(ground,net,0,96);
  const sample=buildWSamples(),p=geo.attributes.position;
  const row=8,col=sample.indexOf(28),out=new Vector3();
  const index=(row*(sample.length-1)+col)*6;
  assert.equal(geo.index.getX(index),row*sample.length+col);
  for(const [offset,u,v] of [[0,.25,.3],[3,.87,.56]]) {
    const [a,b,c]=[0,1,2].map(j=>new Vector3().fromBufferAttribute(p,geo.index.getX(index+offset+j)));
    const normal=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    vergePoint(geo,row,col,u,v,out);
    assert.ok(Math.abs(out.clone().sub(a).dot(normal))<1e-6);
  }
  const objects=[];
  buildVerge(geo,{net,ctx},0,objects,()=>true);
  const streamed=[];
  assert.equal(typeof verge.vergeSteps,'function');
  const steps=[...verge.vergeSteps(geo,{net,ctx},0,streamed,()=>true)];
  assert.ok(steps.length>=8);
  assert.deepEqual(streamed.map(o=>o.key),objects.map(o=>o.key));
  for(const [i,o] of streamed.entries()){
    assert.deepEqual(o.mesh.instanceMatrix.array,objects[i].mesh.instanceMatrix.array);
    assert.deepEqual(o.mesh.instanceColor.array,objects[i].mesh.instanceColor.array);
  }
  assert.ok(objects.filter(o=>o.key==='verge').length>=3);
  const meadow=objects.find(o=>o.key==='meadow').mesh;
  const {map}=meadow.material;
  assert.ok(map.isDataTexture && map.generateMipmaps && meadow.material.alphaToCoverage);
  assert.ok(meadow.geometry.attributes.uv.array.every(v=>v>=0 && v<=1));
  assert.equal(meadow.geometry.attributes.uv.count,meadow.geometry.attributes.position.count);
  assert.ok(meadow.instanceMatrix.array.every(Number.isFinite));
  for(const o of objects) {
    checkGeometry(o.mesh.geometry, o.key==='meadow');
    for(let i=0;i<o.mesh.count;i++){
      out.fromArray(o.mesh.instanceMatrix.array,i*16+12);
      const road={};
      net.main.sample(out.z,road);
      assert.ok(Math.abs(out.x-road.x)*road.cos>net.main.half+net.main.shoulder);
    }
  }
});

test('W-beam posts respect gaps and unique global spacing across streaming boundaries',()=>{
  const secs=Array.from({length:193},(_,z)=>({z,x:0,y:12,nx:1,nz:0,arc:z}));
  const posts=[];
  for(const start of [0,96])collectPosts(posts,secs.slice(start,start+97),9,1,s=>s.z<41||s.z>60);
  const zs=posts.map(o=>o.matrix.elements[14]);
  assert.equal(new Set(zs).size,zs.length);
  assert.ok(zs.includes(94) && zs.includes(98));
  assert.ok(zs.every(z=>z%4===2 && (z<41||z>60)));
});

function checkGeometry(geo, atlas=false) {
  assert.equal(!!geo.attributes.uv,atlas);
  assert.ok(geo.attributes.position.array.every(Number.isFinite));
  if(geo.index) assert.ok(geo.index.array.every(i=>i<geo.attributes.position.count));
  geo.computeBoundingBox();
  for(const axis of ['x','y','z']) assert.ok(geo.boundingBox.max[axis]-geo.boundingBox.min[axis] > 0.1);
}

test('Blender grove exports eight distinct solid tree meshes with vertex colours and no images',async()=>{
  const raw=readFileSync(new URL('../public/assets/props/coast.glb',import.meta.url));
  const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(raw).buffer,'');
  assert.ok(!gltf.parser.json.images && !gltf.parser.json.textures);
  const count=[];
  for(let id=0;id<8;id++) {
    const mesh=gltf.scene.getObjectByName('coastTree'+id);
    checkGeometry(mesh.geometry);
    assert.ok(mesh.geometry.attributes.color);
    assert.ok(mesh.geometry.index.count>30000);
    count.push(mesh.geometry.boundingBox.max.y);
  }
  assert.equal(new Set(count).size,8);
});

test('car body fittings have finite positions and surface normals in each finish',()=>{
  const body=new Group();
  fitGT(body,{tail:new MeshLambertMaterial(),tailLens:new MeshLambertMaterial()});
  assert.ok(body.children.length>=8);
  for(const {geometry:g} of body.children) {
    assert.ok(g.attributes.position.array.every(Number.isFinite));
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
  }
});

test('sloops stay offshore throughout the full range of headland parallax',()=>{
  const bay=createBay(),boats=bay.getObjectByName('Sloops');
  boats.geometry.computeBoundingBox();
  const b=boats.geometry.boundingBox;
  for(let i=-32;i<=32;i++){
    const z=i*Math.PI*1210/64;
    positionBay(bay,{x:0,z},z,1);
    assert.ok(boats.position.x+b.min.x>165);
    assert.ok(boats.position.z+b.min.z>280);
    assert.ok(b.min.y<0 && b.max.y>20);
  }
});

test('horizon is made of three mountain meshes, coastal geometry and floating ruins without image maps',()=>{
  const ranges=createRanges(),isles=createSkyIsles();
  assert.equal(ranges.children.length,3);
  isles.userData.update(1.25);
  for (const root of [ranges,createBay(),isles]) {
    let faces=0;
    root.traverse(o=>{
      if(!o.isMesh) return;
      checkGeometry(o.geometry);
      assert.ok(!o.material.map);
      faces+=(o.geometry.index || o.geometry.attributes.position).count/3;
    });
    assert.ok(faces>15000);
  }
});

test('volumetric coastal trees have deterministic spacing and solid near and distant meshes', () => {
  function scatter(ci) {
    const g = new Groves(ci);
    for (let i=0;i<150;i++) {
      g.add(i, (i%9)*10, 0, ci*96+Math.floor(i/9)*5, 1, i%5===0);
    }
    return g;
  }
  const species = new Set(), models = new Set();
  for (let ci=-2;ci<=12;ci++) {
    const g = scatter(ci);
    assert.deepEqual(g.batches,scatter(ci).batches);
    for (const a of g.trees) {
      species.add(a.id);
      for (const b of g.trees) {
        if (a!==b && Math.abs(a.z-b.z)<=38 && Math.abs(a.x-b.x)<=23) assert.notEqual(a.id,b.id);
      }
    }
    const objects=[];
    g.flush(objects,new MeshLambertMaterial({vertexColors:true}));
    assert.equal(objects.length,g.batches.size);
    for(const o of objects) {
      models.add(o.mesh.name);
      assert.ok(o.mesh.isInstancedMesh && o.reflect && o.cast);
      assert.ok(o.hiGeo.index.count>o.loGeo.index.count);
      if(ci===0) {
        checkGeometry(o.hiGeo);
        checkGeometry(o.loGeo);
      }
    }
  }
  assert.equal(species.size,6);
  assert.equal(models.size,8);
});

test('road reflections stay local and never sample the asphalt itself', () => {
  const tree = new Mesh(), road = new Mesh();
  const objects = [{mesh:tree, reflect:true},{mesh:road}];
  const world = Object.assign(Object.create(World.prototype), {
    chunks:new Map([[0,{z0:0,z1:96,objects}]]),
  });
  for (const z of [30,315,90]) {
    world._lod(z);
    assert.equal(tree.layers.isEnabled(CAR_LAYER), z !== 315);
    assert.equal(road.layers.isEnabled(CAR_LAYER), false);
    assert.equal(tree.layers.isEnabled(0), true);
  }
});

test('floating pickup light stays on the ground and one pickup is awarded once', () => {
  const scene = new Scene();
  const route = {sample(z,p){Object.assign(p,{x:0,y:7,nx:1,nz:0,sin:0,cos:1});}};
  const pickups = Object.assign(Object.create(Pickups.prototype), {
    time:0,scene,live:new Map(),collected:new Set(),pool:{upgrade:[]},
    _slots(route,from,to,out){out.push({type:'upgrade',id:'u',z:20,l:0,route});},
    _get(){
      const mesh=new Group();
      mesh.scale.setScalar(1.18);
      const ring=new Mesh(),beam=new Mesh(),inner=new Object3D();
      Object.assign(mesh.userData,{ring,beam,inner});
      mesh.add(ring,beam,inner);
      scene.add(mesh);
      return mesh;
    }
  });
  for (let i=0;i<50;i++) {
    pickups.update(0.1,18,[route]);
    const mesh=pickups.live.get('u').mesh;
    for (const part of [mesh.userData.ring,mesh.userData.beam])
      assert.ok(Math.abs(mesh.position.y+mesh.scale.y*part.position.y-7.055)<1e-6);
  }
  const got=[];
  pickups.collect(0,7,20,2.4,2.4,0.1,got);
  assert.equal(got.length,1);
  pickups.update(0.1,20,[route]);
  pickups.collect(0,7,20,2.4,2.4,0.1,got);
  assert.equal(got.length,0);
  assert.equal(scene.children.length,0);
});
