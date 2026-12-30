import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Vector3 } from 'three';
import { finishTailRoll } from '../src/car/carAsset.js';

test('rear paint normals follow the rolled lip without changing the split at the deck', async()=>{
  const data=readFileSync(new URL('../public/assets/car/afterlight_gt.glb',import.meta.url));
  const {scene}=await new GLTFLoader().parseAsync(Uint8Array.from(data).buffer,'');
  scene.updateMatrixWorld(true);
  let port=0,starboard=0,split=0;
  scene.traverse(o=>{
    if(!o.isMesh || o.material.name!=='paint')return;
    const geometry=o.geometry.clone().applyMatrix4(o.matrixWorld);
    const {position:p,normal:n}=geometry.attributes;
    const vertices=p.array.slice(), before=n.clone();
    finishTailRoll(geometry);
    assert.deepEqual(p.array,vertices);
    const original=new Vector3(), current=new Vector3();
    for(let i=0;i<p.count;i++){
      const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
      original.fromBufferAttribute(before,i);
      current.fromBufferAttribute(n,i);
      if(z<-2.277 && y>.84 && original.y>.9)split++;
      if(current.equals(original)) continue;
      assert.ok(z< -2.276 && y>=.815 && y<=.88 && Math.abs(x)<.78);
      assert.ok(original.z<-.78 && current.z<-.78);
      assert.ok(Math.abs(current.length()-1)<1e-6);
      if(x<0)port++;
      if(x>0)starboard++;
    }
    geometry.dispose();
  });
  assert.ok(split>8 && port>30 && starboard>30);
});

