import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { refineStaticBatch } from '../src/world/sceneryBounds.js';

function grove(){
  const tree=new THREE.InstancedMesh(new THREE.BoxGeometry(1,2,1),new THREE.MeshBasicMaterial(),4);
  [9,-3,3,-9].forEach((x,i)=>{
    tree.setMatrixAt(i,new THREE.Matrix4().makeTranslation(x,0,0));
    tree.setColorAt(i,new THREE.Color(i+1,0,0));
  });
  tree.computeBoundingSphere();
  return tree;
}
function view(x,width=2){
  const cam=new THREE.OrthographicCamera(-width,width,3,-3,.1,20);
  cam.position.set(x,0,10);
  cam.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse));
}
function visible(mesh,frustum) {
  if(!mesh.intersectsFrustum(frustum))return [];
  const m=new THREE.Matrix4(), tint=new THREE.Color();
  return Array.from({length:mesh.count},(_,i)=>{
    mesh.getMatrixAt(i,m); mesh.getColorAt(i,tint);
    return [m.elements[12],tint.r];
  });
}

test('off-camera trees stay available to independent mirror, paint and shadow frusta',()=>{
  const main=grove(), proxy=grove();
  proxy.instanceMatrix=main.instanceMatrix;
  proxy.instanceColor=main.instanceColor;
  const original=Array.from(proxy.instanceMatrix.array);
  refineStaticBatch(main,true);
  refineStaticBatch(proxy);
  assert.deepEqual(visible(main,view(-9)),[[-9,4]]);
  assert.ok(proxy.intersectsFrustum(view(9)));
  assert.equal(proxy.count,4);
  assert.deepEqual(Array.from(proxy.instanceMatrix.array),original);
  assert.deepEqual(Array.from(proxy.instanceColor.array),[1,0,0,2,0,0,3,0,0,4,0,0]);
  const gap=view(0,.5);
  assert.ok(gap.intersectsObject(proxy));
  assert.equal(proxy.intersectsFrustum(gap),false);
  assert.deepEqual(visible(main,gap),[]);
  assert.deepEqual(visible(main,view(0,12)),[[9,1],[-3,2],[3,3],[-9,4]]);
});

test('unchanged visibility reuses buffers and restores the correct subset when turning',()=>{
  const mesh=grove();
  refineStaticBatch(mesh,true);
  assert.deepEqual(visible(mesh,view(0,4)),[[-3,2],[3,3]]);
  const version=mesh.instanceMatrix.version;
  assert.deepEqual(visible(mesh,view(0,4.1)),[[-3,2],[3,3]]);
  assert.equal(mesh.instanceMatrix.version,version);
  assert.equal(mesh.instanceColor.version,version);
  assert.deepEqual(visible(mesh,view(200)),[]);
  assert.deepEqual(visible(mesh,view(6,4)),[[9,1],[3,3]]);
  assert.deepEqual(visible(mesh,view(-6,4)),[[-3,2],[-9,4]]);
});

test('culling follows geometry swaps, parent transforms and grazing views',()=>{
  const mesh=grove();
  refineStaticBatch(mesh,true);
  const original=mesh.geometry;
  const center=view(0,.5);
  assert.deepEqual(visible(mesh,center),[]);
  mesh.geometry=new THREE.BoxGeometry(6,1,1);
  assert.deepEqual(visible(mesh,center),[[-3,2],[3,3]]);
  mesh.geometry=original;
  const parent=new THREE.Group();
  parent.add(mesh);
  parent.position.set(30,0,0);
  parent.scale.set(2,1,1);
  parent.updateMatrixWorld();
  assert.deepEqual(visible(mesh,view(49.15,.2)),[[9,1]]);
  assert.deepEqual(visible(mesh,view(24,.2)),[[-3,2]]);
});

test('rooftop batches without vertex tint can leave and re-enter the view',()=>{
  const mesh=grove();
  mesh.instanceColor=null;
  mesh.boundingSphere=null;
  mesh.position.x=45;
  mesh.updateMatrixWorld();
  refineStaticBatch(mesh,true);
  assert.equal(mesh.intersectsFrustum(view(45,.5)),false);
  assert.equal(mesh.intersectsFrustum(view(54)),true);
  assert.equal(mesh.count,1);
  assert.equal(mesh.instanceMatrix.array[12],9);
  assert.equal(mesh.intersectsFrustum(view(36)),true);
  assert.equal(mesh.instanceMatrix.array[12],-9);
  assert.equal(mesh.instanceColor,null);
});

test('grass includes the wind envelope at the frustum edge and restores its original colours',()=>{
  const mesh=grove();
  const radius=mesh.boundingSphere.radius;
  refineStaticBatch(mesh,true,1.5);
  assert.ok(mesh.boundingSphere.radius>=radius+1.5);
  assert.deepEqual(visible(mesh,view(0,.5)),[[-3,2],[3,3]]);
  assert.deepEqual(visible(mesh,view(11.5,.1)),[[9,1]]);
  assert.deepEqual(visible(mesh,view(14,.1)),[]);
  assert.deepEqual(visible(mesh,view(0,12)),[[9,1],[-3,2],[3,3],[-9,4]]);
});

