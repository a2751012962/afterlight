import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { addSprigs } from '../src/world/sprigs.js';

function treeFixture() {
  const g=new THREE.SphereGeometry(2,16,10);
  const n=g.attributes.position.count;
  g.name='coastTree2';
  g.setAttribute('color',new THREE.Float32BufferAttribute(
    Array.from({length:n},()=>[.15,.31,.09]).flat(),3));
  g.setAttribute('treeLight',new THREE.Uint8BufferAttribute(new Uint8Array(n*4).fill(185),4,true));
  return new THREE.InstancedMesh(g,new THREE.MeshLambertMaterial(),2);
}

test('shoots share real tree positions and use MSAA coverage once',()=>{
  const tree=treeFixture(), entries=[];
  addSprigs(tree,entries);
  addSprigs(tree,entries);
  const [{mesh:a},{mesh:b}]=entries;
  assert.equal(a.geometry,b.geometry);
  assert.equal(a.instanceMatrix,tree.instanceMatrix);
  assert.equal(a.count,2);
  const {extension,position,uv}=a.geometry.attributes;
  assert.ok(position.count>0 && position.count%4===0);
  assert.equal(position.count,extension.count);
  assert.equal(position.count,uv.count);
  for(let i=0;i<position.count;i++){
    const anchor=new THREE.Vector3().fromBufferAttribute(position,i)
      .sub(new THREE.Vector3().fromBufferAttribute(extension,i));
    assert.ok(Math.abs(anchor.length()-2)<1e-5);
  }
  assert.ok(a.material.alphaToCoverage && a.material.alphaTest>0);
  const shader={...THREE.ShaderLib.lambert,uniforms:{}};
  a.material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/fwidth\(shoot\)/);
  assert.doesNotMatch(shader.fragmentShader,/#include <alphatest_fragment>/);
  assert.match(shader.fragmentShader,/diffuseColor\.a < alphaTest/);
  assert.doesNotMatch(shader.fragmentShader,/\b(?:tDiffuse|gl_FragCoord|sampler2D)\b/);
});

test('unrelated props never get a crown material',()=>{
  const tree=treeFixture(), entries=[];
  tree.geometry.name='trunk';
  addSprigs(tree,entries);
  tree.geometry.name='coastTree1';
  tree.geometry.deleteAttribute('treeLight');
  addSprigs(tree,entries);
  assert.equal(entries.length,0);
});
