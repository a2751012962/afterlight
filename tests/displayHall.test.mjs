import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CarModel, addPaintFlakes } from '../src/car/carModel.js';
import { addDisplayHall } from '../src/render/displayHall.js';

test('display lighting retains the original four headlight meshes and their transforms',()=>{
  const body=new THREE.Group();
  const mats=new Proxy({},{get:(obj,key)=>obj[key]??=new THREE.MeshStandardMaterial()});
  const meshes=['headDRL10','headDRL11','headDRL-10','headDRL-11'].map(name=>({
    name, materials:['drl'], geometry:new THREE.BoxGeometry(.2,.01,.01)
  }));
  CarModel.prototype._useAsset.call({body,mats,wheels:[]},{meshes,points:{}},body,mats);
  const leds=body.children.filter(o=>o.material===mats.drl);
  assert.equal(leds.length,meshes.length);
  leds.forEach((light,i)=>{
    assert.equal(light.geometry,meshes[i].geometry);
    light.updateMatrix();
    assert.ok(light.matrix.equals(new THREE.Matrix4()));
  });
});

test('each floor wash has a volume at its illuminated aperture',()=>{
  const scene=new THREE.Scene();
  const uplights=addDisplayHall(scene);
  const lenses=scene.children.find(o=>o.isInstancedMesh && o.material.isMeshBasicMaterial);
  const pose=new THREE.Matrix4(),expected=[];
  for(let i=0;i<lenses.count;i++){
    lenses.getMatrixAt(i,pose);
    const position=new THREE.Vector3().setFromMatrixPosition(pose);
    if(position.y<1)expected.push(position);
  }
  assert.equal(uplights.length,24);
  for(const p of expected)assert.ok(uplights.some(v=>v.distanceTo(p)<.001));
  scene.children.find(o=>o.isReflector).dispose();
});

test('studio uses physical light bays, planar floor reflection and contact occlusion',()=>{
  const scene=new THREE.Scene();
  addDisplayHall(scene);
  const mirror=scene.children.filter(o=>o.isReflector);
  assert.equal(mirror.length,1);
  assert.ok(mirror[0].getRenderTarget().width>=1280);
  const cyan=scene.children.find(o=>o.isInstancedMesh && o.material.isMeshBasicMaterial);
  assert.equal(cyan.count,36);
  const floor=scene.children.find(o=>o.receiveShadow && o.material.transparent);
  const sh={...THREE.ShaderLib.standard};
  floor.material.onBeforeCompile(sh);
  assert.ok(sh.fragmentShader.includes('float contact='));
  assert.ok(sh.fragmentShader.includes('float chassis='));
  mirror[0].dispose();
});

test('body dye is modulated below the clearcoat without an extra texture sample',()=>{
  const mat=new THREE.MeshPhysicalMaterial({clearcoat:1});
  addPaintFlakes(mat);
  const sh={...THREE.ShaderLib.physical,uniforms:{}};
  mat.onBeforeCompile(sh);
  assert.equal(sh.fragmentShader.match(/textureLod\(localScenery/g)?.length,1);
  assert.ok(sh.fragmentShader.includes('float vivid='));
  assert.ok(sh.fragmentShader.includes('float studio='));
  assert.equal(sh.fragmentShader.includes('clearcoatSpecularDirect*=transmission'),false);
});

