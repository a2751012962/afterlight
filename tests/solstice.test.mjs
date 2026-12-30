import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createBay } from '../src/world/bay.js';
import { islandKey } from '../src/world/sunlight.js';
import { PaintProbe } from '../src/render/paintProbe.js';
import { batchDistantTrees } from '../src/world/groves.js';
import { refineStaticBatch } from '../src/world/sceneryBounds.js';
import { RoadNetwork } from '../src/world/roads.js';
import { AudioSys } from '../src/audio/audio.js';

test('the harbour field matches the sun, surface tags and current coastline',()=>{
  const g=createBay().children[0].geometry;
  g.computeVertexNormals();
  const bytes=readFileSync(new URL('../public/assets/props/bay-light.bin',import.meta.url));
  const n=g.attributes.position.count;
  assert.equal(bytes.readUInt32LE(0),islandKey(g,0));
  assert.equal(bytes.readUInt32LE(4),n);
  assert.equal(bytes.readUInt32LE(8),12);
  assert.equal(bytes.length,12+4*n);
  assert.equal(g.attributes.surface.count,n);
});

test('road projection evaluates elevation once at the converged location',()=>{
  const net=new RoadNetwork();
  const height=net.mainHeight.bind(net);
  let times=0;
  net.mainHeight=z=>{times++;return height(z);};
  net.plan.ensure(15000);
  for (const route of [net.main,...net.plan.forks.map(f=>net.alt(f))]) {
    const z=route===net.main ? 5800 : (route.z0+route.z1)/2;
    const s=route.sample(z,{});
    times=0;
    const p=route.project(s.x+5*s.nx,s.z+5*s.nz,{});
    assert.equal(times,1);
    assert.ok(Math.abs(p.lateral-5)<.002);
    assert.equal(p.y,route.sample(p.z,{}).y);
  }
});

test('changing the road seed refreshes paint even when the car does not move',()=>{
  const probe=new PaintProbe(), net=new RoadNetwork(), world={net,chunks:new Map(),atmoNight:.25};
  const root=new THREE.Group(), renderer={getClearAlpha:()=>1,getClearColor(){},setClearColor(){}};
  let captures=0;
  probe.camera.update=()=>captures++;
  const draw=()=>probe.update(renderer,world,root,true);
  draw();draw();assert.equal(captures,1);
  net.reseed(1);
  draw();draw();assert.equal(captures,2);
});

test('distant tree batches retain exactly the visible transforms and colours across camera changes',()=>{
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(40,1,.68,6000);
  const geo=new THREE.BoxGeometry(), mat=new THREE.MeshBasicMaterial();
  const sources=batchDistantTrees(scene);
  for (let i=0;i<2;i++) {
    const tree=new THREE.InstancedMesh(geo,mat,3);
    for(let j=0;j<3;j++) {
      tree.setMatrixAt(j,new THREE.Matrix4().makeTranslation((j-1)*40,i,-20));
      tree.setColorAt(j,new THREE.Color(j,i,1));
    }
    refineStaticBatch(tree,true);
    sources.push(tree);
  }
  for(const x of [40,0,-40,0,400,40]) {
    camera.position.x=x;
    camera.updateMatrixWorld();
    scene.onBeforeRender(null,scene,camera);
    const draw=scene.children[0];
    assert.equal(draw.count,x===400 ? 0 : 2);
    for (let i=0;i<draw.count;i++) {
      assert.equal(draw.instanceMatrix.getComponent(i,12),x);
      assert.equal(draw.instanceColor.getX(i),x/40+1);
      assert.equal(draw.instanceColor.getY(i),i);
    }
  }
  sources.length=0;
  scene.onBeforeRender(null,scene,camera);
  assert.equal(scene.children[0].visible,false);
});

test('audio preparation releases an incomplete context and retries on a gesture',()=>{
  let closed=0;
  const prior=globalThis.window;
  globalThis.window={AudioContext:class {
    sampleRate=32;
    close(){closed++;return Promise.resolve();}
    createBuffer(n,size){
      if(!closed) throw Error('Device busy');
      return {numberOfChannels:n,getChannelData:()=>new Float32Array(size)};
    }
    createConvolver(){return {};}
  }};
  try{
    const a=new AudioSys();
    a.prepare();assert.equal(a.ctx,null);assert.equal(closed,1);
    a.prepare(true);
    assert.ok(a.ctx && a.hitVerb.buffer && a.hall.buffer);
    assert.equal(a.started,false);
  }finally{if(prior===undefined) delete globalThis.window;else globalThis.window=prior;}
});

test('muted startup skips narration and repeated volume changes share one download',async t=>{
  const {Voice}=await import('../src/audio/voice.js');
  const fetch=t.mock.method(globalThis,'fetch',async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(4)}));
  const voice=new Voice({});
  voice.set(false,1);
  voice.set(true,0);
  assert.equal(fetch.mock.callCount(),0);
  voice.set(true,.5);
  voice.set(true,.7);
  assert.equal((await voice.announcer.prepare()).byteLength,4);
  assert.equal(fetch.mock.callCount(),1);
});

test('a failed speech bank fetch falls back and can recover without reloading',async t=>{
  const {Announcer}=await import('../src/audio/announcer.js');
  let now=100, attempts=0;
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'fetch',async()=>{
    if(++attempts===1) throw Error('offline');
    if(attempts===2) return {ok:false};
    return {ok:true,arrayBuffer:async()=>new ArrayBuffer(5)};
  });
  const a=new Announcer({});
  for(let i=1;i<=2;i++){
    assert.equal(await a.prepare(),null);
    await assert.rejects(a.decode(['3']),/unavailable/);
    assert.equal(attempts,i);
    now+=31000;
  }
  assert.equal((await a.prepare()).byteLength,5);
  assert.equal(attempts,3);
});
