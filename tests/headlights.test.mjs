import test from 'node:test';
import assert from 'node:assert/strict';
import {Group, Scene, Vector3, CustomBlending, OneFactor, ZeroFactor} from 'three';
import {Traffic} from '../src/game/traffic.js';
import {TrafficDriver} from '../src/game/trafficDriver.js';
import {MainRoute} from '../src/world/roads.js';
import {headlights, updateHeadlights, PAIR_LIMIT, lampGlints} from '../src/render/headlights.js';
import {CAR_LAYER} from '../src/render/carReflect.js';

test('reflected glare adds light but cannot stamp rectangles into road coverage',()=>{
  const mesh=lampGlints(),m=mesh.material;
  assert.ok(mesh.layers.isEnabled(CAR_LAYER) && mesh.layers.isEnabled(0));
  assert.ok(m.depthTest && !m.depthWrite);
  assert.equal(m.blending,CustomBlending);
  assert.equal(m.blendSrcAlpha,ZeroFactor);
  assert.equal(m.blendDstAlpha,OneFactor);
  assert.equal(m.blendDst,OneFactor);
});

test('traffic glazing is separate from trim without duplicating or tinting tyre surfaces',()=>{
  const {place}=fixture();
  for(const type of ['hatch','sedan','truck','van']){
    const geometry=place(type,0,10).reflectionParts[1].geometry;
    const {glazing,position}=geometry.attributes;
    assert.equal(glazing.count,position.count);
    assert.ok(glazing.array.includes(1));
    assert.ok(glazing.array.includes(0));
    for(let i=0;i<position.count;i++)if(glazing.getX(i))assert.ok(position.getY(i)>.78);
  }
});

function fixture(){
  const scene=new Scene(),traffic=new Traffic(scene,{});
  const root=new Group(),body=new Group();
  root.add(body); scene.add(root);
  const g={world:{atmoNight:1},model:{root,body,mats:{head:{emissiveIntensity:5}}},
    race:{list:[]},traffic,boss:{present:false}};
  return {g,place(type,x,z,dir=1){
    const c=traffic._take(type);
    c.root.position.set(x,0,z);c.root.rotation.y=dir<0?Math.PI:0;
    traffic.cars.push(c);
    return c;
  },step(on=true){scene.updateMatrixWorld(true);updateHeadlights(g,on);}};
}

test('the GT beams follow body pitch and turn off after a wreck',()=>{
  const {g,step}=fixture();
  g.model.body.rotation.x=.06;
  step();
  assert.equal(headlights.count.value,1);
  const p=new Vector3(0,.43,2.14).applyMatrix4(g.model.body.matrixWorld);
  assert.ok(p.distanceTo(headlights.centre.value[0])<1e-6);
  assert.ok(headlights.axis.value[0].y<0);
  step(false);
  assert.equal(headlights.count.value,0);
  g.wrecked=true;
  step();
  assert.equal(headlights.count.value,0);
});

test('garage lights follow the showroom GT and discard road sources and shadows',()=>{
  const {g,place,step}=fixture();
  place('sedan',0,9);place('van',0,15);
  g.model.mats.tail={emissiveIntensity:7};
  step();
  assert.ok(headlights.second.value[0].z>0);
  const showroom=fixture().g.model;
  showroom.root.position.set(120,1,3);
  showroom.root.rotation.y=Math.PI/2;
  showroom.body.position.y=.2;
  updateHeadlights(g,false,showroom);
  assert.equal(headlights.count.value,1);
  assert.ok(new Vector3(122.14,1.63,3).distanceTo(headlights.centre.value[0])<1e-6);
  assert.ok(new Vector3(1,0,0).distanceTo(headlights.axis.value[0])<1e-6);
  assert.equal(headlights.axis.value[0].w,.28);
  assert.equal(headlights.rear.value[0].w,1);
  for(const mask of [headlights.blocker,headlights.second,headlights.limits])
    assert.equal(mask.value[0].lengthSq(),0);
  updateHeadlights(g,false);
  assert.equal(headlights.count.value,0);
  updateHeadlights(g,true,showroom);
  assert.equal(headlights.count.value,3);
  assert.equal(headlights.rear.value[0].w,2.85);
});

test('oncoming hatch, sedan, van and truck pairs use the visible lens positions',()=>{
  for(const type of ['hatch','sedan','van','truck']){
    const {place,step,g}=fixture(),c=place(type,-3.5,16,-1);
    step();
    assert.equal(headlights.count.value,2);
    const f=c.root.children[2];
    f.geometry.computeBoundingBox();
    const mid=f.geometry.boundingBox.getCenter(new Vector3()).applyMatrix4(f.matrixWorld);
    assert.ok(mid.distanceTo(headlights.centre.value[1])<1e-5);
    assert.equal(headlights.axis.value[1].z,-1);
    assert.equal(headlights.right.value[1].x,-1);
    assert.ok(Math.abs(f.geometry.boundingBox.max.x-.16-headlights.centre.value[1].w)<1e-5);
    c.air=true;step();assert.equal(headlights.count.value,1);
    g.traffic.clear();step();assert.equal(headlights.count.value,1);
  }
});

test('the nearest car casts a shadow until it moves aside, including oncoming traffic',()=>{
  const {step,place}=fixture();
  place('sedan',0,19);
  const c=place('hatch',0,10,-1);
  step();
  assert.ok(Math.abs(headlights.blocker.value[0].z-5.86)<.0001);
  assert.ok(headlights.blocker.value[1].z>0);
  c.root.position.x=5;step();
  assert.ok(Math.abs(headlights.blocker.value[0].z-14.56)<.0001);
  c.root.position.x=0;c.root.visible=false;step();
  assert.equal(headlights.count.value,2);
});

test('the fixed budget reserves the player and ignores distant sources',()=>{
  const {step,place}=fixture();
  place('hatch',0,120);
  step();assert.equal(headlights.count.value,1);
  for(let i=0;i<14;i++)place('sedan',3,5+i*4);
  step();assert.equal(headlights.count.value,PAIR_LIMIT);
  assert.equal(headlights.centre.value[0].w,.6);
  assert.ok(headlights.centre.value[PAIR_LIMIT-1].z<45);
});

test('two passing cars have separate occlusion intervals and clear them when leaving the road',()=>{
  const {place,step}=fixture();
  const hatch=place('hatch',-.93,9),van=place('van',1.22,13);
  step();
  const first=headlights.blocker.value[0],second=headlights.second.value[0],bounds=headlights.limits.value[0];
  assert.equal(first.x,-.93);
  assert.equal(second.x,1.22);
  assert.ok(bounds.w>bounds.y && bounds.x<0);
  hatch.root.position.y=4;step();
  assert.equal(first.x,1.22);
  assert.equal(second.z,0);
  van.root.position.z=-10;step();
  assert.equal(first.z,0);
});

test('small car brake light follows the driver without flicker near release',()=>{
  const {g,place,step}=fixture();
  const net=g.traffic.net;
  Object.assign(net,{
    mainAt(z,p){p.x=p.tan=0;p.s=z;},mainHeight:()=>0,
    stuntAt:()=>null,gapAt:()=>null,forkAt:()=>null,
  });
  net.main=new MainRoute(net);
  const c=Object.assign(place('hatch',0,12),{
    route:net.main,dir:1,x:0,z:12,psi:0,vx:0,vz:15,free:false,
  });
  const driver=new TrafficDriver(g.traffic,c);
  for(const [brake,expected] of [[.055,false],[.14,true],[.055,true],[.02,false]]) {
    driver.input.brake=brake;
    driver.publish(c);
    step();
    assert.equal(c.braking,expected);
    assert.equal(c.tail.emissiveIntensity,expected?4:1);
  }
});

test('rear light power follows each car and resets on traffic pool reuse',()=>{
  const {place,step,g}=fixture();
  const a=place('hatch',0,9),b=place('hatch',3.5,13);
  a.braking=true;step();
  assert.equal(a.tail.emissiveIntensity,4);
  assert.equal(b.tail.emissiveIntensity,1);
  assert.equal(headlights.rear.value[1].w,2.85);
  assert.equal(headlights.rear.value[2].w,1);
  const centre=headlights.centre.value[1], rear=headlights.rear.value[1];
  a.reflectionParts[3].geometry.computeBoundingBox();
  const mid=a.reflectionParts[3].geometry.boundingBox.getCenter(new Vector3()).applyMatrix4(a.root.matrixWorld);
  assert.ok(mid.distanceTo(new Vector3(centre.x,centre.y+rear.y,centre.z-rear.x))<.0001);
  g.traffic.clear();
  place('hatch',1,7);
  const recycled=place('hatch',-3,13);
  assert.equal(recycled,a);
  step();
  assert.equal(recycled.tail.emissiveIntensity,1);
  assert.equal(headlights.rear.value[2].w,1);
});
