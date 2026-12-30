import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptSimplifier} from 'three/addons/libs/meshopt_simplifier.module.js';
import {prepareMediumBody,mediumBody} from '../src/car/carAsset.js';
import {RivalDetail} from '../src/game/rivals.js';

const asset=name=>readFile(new URL('../public/assets/props/'+name,import.meta.url));
test('all reduced skyline indices reference the original 3D city and coast vertices',async()=>{
  const data=await asset('skyline.bin');
  let cursor=0;
  for(const kit of ['city','coast']){
    const bin=await asset(kit+'.glb');
    const {scene}=await new GLTFLoader().parseAsync(Uint8Array.from(bin).buffer,'');
    const keys=kit==='city'?['acBank','acUnit','roofTank','stairHut','antenna']:
      Array.from({length:8},(_,i)=>'coastTree'+i);
    for(const key of keys){
      const g=scene.getObjectByName(key).geometry;
      const vertices=data.readUInt32LE(cursor),count=data.readUInt32LE(cursor+4);
      cursor+=8;
      assert.equal(vertices,kit==='city'?g.index.count:g.attributes.position.count,key);
      assert.ok(count>0 && count<g.index.count && count%3===0,key);
      for(let i=0;i<count;i++,cursor+=2)assert.ok(data.readUInt16LE(cursor)<vertices,key);
    }
  }
  assert.equal(cursor,data.length);
});

test('rivals switch shared paint indices with hysteresis while preserving the full vehicle',async()=>{
  await MeshoptSimplifier.ready;
  const full=new THREE.SphereGeometry(1,128,64), original=full.index;
  prepareMediumBody(full);
  const medium=mediumBody(full);
  assert.ok(medium.index.count<full.index.count);
  assert.equal(full.index,original);
  assert.equal(medium.attributes.normal,full.attributes.normal);
  const root=new THREE.Group(),body=new THREE.Group(),paint=new THREE.Mesh(full);
  root.add(body);body.add(paint);
  const detail=new RivalDetail({root,body,wheels:[],mats:{trim:paint.material}},new THREE.Mesh());
  for(const [m,expected] of [[33,full],[37,medium],[34,medium],[28,full]]) {
    detail.update(m*m,false);
    assert.equal(paint.geometry,expected);
  }
});
