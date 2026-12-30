import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RoadNetwork} from '../src/world/roads.js';
import {arcLights,buildFantasy,fantasyTick,updateArcLights} from '../src/world/fantasy.js';
import {Ramps,HOOP,jumpTargetGeometry} from '../src/game/ramps.js';
import {Vector3} from 'three';

function neonStation(net) {
  net.plan.ensure(60000);
  const section=net.plan.list.find(s=>s.theme==='neon');
  assert.ok(section, 'expected a neon section');
  // A full chunk boundary keeps the mint/rose order and both adjacent chunks inside the lights.
  return 96*Math.round((section.z0+section.z1)/192);
}

test('paint samples the same moving lights as the neon tunnel and clears on exit',()=>{
  const net=new RoadNetwork();
  const z=neonStation(net);
  const objects=[];
  buildFantasy({net},z-8,z+24,objects);
  const lights=objects.filter(o=>o.mesh.material.userData.probeType==='arc');
  assert.equal(lights.length,2);
  assert.notEqual(lights[0].mesh.material.customProgramCacheKey(),lights[1].mesh.material.customProgramCacheKey());
  fantasyTick(.1);
  // Halfway between stations all four sources have nonzero distance weights.
  updateArcLights(net,z+4,true);
  assert.equal(arcLights.arcPower.value,1);
  assert.deepEqual(arcLights.arcCentres.value.map(v=>v.z),[z-8,z,z+8,z+16]);
  const [mint,pink]=arcLights.arcColours.value;
  assert.ok(mint.g>mint.b && mint.b>mint.r && pink.g<pink.b);
  const {position,color,uv}=lights.find(o=>o.geo.attributes.uv).geo.attributes;
  for(const [i,{z}] of arcLights.arcCentres.value.entries()){
    const road=net.main.sample(z,{}), tint=new Vector3();
    // Sample lit vertices at the feet, before the fins sweep forward.
    for(let k=0;k<position.count;k++){
      if(uv.getY(k)!==0 || Math.abs(position.getY(k)-road.y)>.1)continue;
      const along=(position.getX(k)-road.x)*road.sin+(position.getZ(k)-z)*road.cos;
      if(Math.abs(along)<1)tint.add(new Vector3().fromBufferAttribute(color,k));
    }
    const paint=new Vector3().fromArray(arcLights.arcColours.value[i].toArray());
    assert.ok(tint.normalize().dot(paint.normalize())>1-1e-8,`fin tint at ${z}`);
  }
  const initial=pink.clone();
  fantasyTick(.22);
  updateArcLights(net,z+4,true);
  assert.ok(!pink.equals(initial));
  updateArcLights(net,z,false);
  assert.equal(arcLights.arcPower.value,0);
  updateArcLights(net,z,true);
  updateArcLights(net,net.sectionAt(z).z1+1,true);
  assert.equal(arcLights.arcPower.value,0);
});

test('four separate jump pointers leave the centre and diagonal sightlines open',()=>{
  const {position}=jumpTargetGeometry().attributes;
  const directions=new Set();
  for(let i=0;i<position.count;i++){
    const x=position.getX(i), y=position.getY(i);
    assert.ok(Math.hypot(x,y)>HOOP.r-.3);
    assert.ok(Math.abs(Math.abs(x)-Math.abs(y))>.6);
    directions.add(Math.abs(x)>Math.abs(y) ? Math.sign(x) : 2*Math.sign(y));
  }
  assert.deepEqual(directions,new Set([-2,-1,1,2]));
});

test('jump markers have no open edges at their roots or tips',()=>{
  const net=new RoadNetwork(), objects=[];
  buildFantasy({net},7420,7500,objects,Ramps.prototype);
  assert.ok(objects.length);
  for(const {mesh} of objects){
    const indices=mesh.geometry.index.array, edges=new Map();
    for(let i=0;i<indices.length;i+=3){
      for(let j=0;j<3;j++){
        const a=indices[i+j], b=indices[i+(j+1)%3];
        const key=a<b ? `${a}:${b}` : `${b}:${a}`;
        edges.set(key,(edges.get(key)??0)+1);
      }
    }
    assert.ok(edges.size);
    assert.equal([...edges.values()].filter(count=>count!==2).length,0);
  }
});

test('streaming a tunnel in two chunks does not double the seam lights',()=>{
  const net=new RoadNetwork();
  function triangles(a,b){
    const objects=[];
    buildFantasy({net},a,b,objects);
    return objects.reduce((sum,o)=>sum+o.mesh.geometry.index.count/3,0);
  }
  const z=neonStation(net), full=triangles(z-96,z+96);
  assert.ok(full>0);
  assert.equal(triangles(z-96,z)+triangles(z,z+96),full);
});

test('the light banks stay outside the driving surface and leave the sky clear',()=>{
  const net=new RoadNetwork(), objects=[];
  const z=neonStation(net);
  buildFantasy({net},z,z+96,objects);
  const frame={};
  assert.ok(objects.length);
  for(const {geo} of objects){
    const p=geo.attributes.position;
    for(let k=0;k<p.count;k++){
      net.main.project(p.getX(k),p.getZ(k),frame);
      assert.ok(Math.abs(frame.lateral)>net.main.half+net.main.shoulder);
    }
  }
});

test('jump decorations leave the full pulsing target and road below it clear',()=>{
  const net=new RoadNetwork(), objects=[], slots=[];
  Ramps.prototype._slots.call({net},net.main,7420,7500,slots);
  const hz=slots.find(d=>d.ring).z+HOOP.d, road=net.main.sample(hz,{});
  buildFantasy({net},7420,7500,objects,Ramps.prototype);
  const p=new Vector3(), sides=new Set();
  for(const {mesh} of objects){
    const pos=mesh.geometry.attributes.position;
    mesh.updateMatrixWorld();
    for(let i=0;i<pos.count;i++){
      p.fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld);
      const lateral=(p.x-road.x)*road.nx+(p.z-hz)*road.nz;
      assert.ok(Math.abs(lateral)>(HOOP.r+.58)*1.05);
      assert.ok(p.y>road.y+3 || Math.abs(lateral)>net.main.half);
      sides.add(Math.sign(lateral));
    }
  }
  assert.deepEqual(sides,new Set([-1,1]));
});
