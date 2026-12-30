import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ShaderLib, ShaderChunk } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { roadShadowChunk } from '../src/render/materials.js';
import { canopyDepth } from '../src/world/groves.js';

test('road shadows use four hardware comparisons, preserving the point-light path',()=>{
  const direct=roadShadowChunk.split('float getShadow(')[1].split('#elif')[0];
  // Derive the actual PCF section even when the library changes its depth macros.
  assert.equal(direct.match(/texture\(shadowMap,/g)?.length,4);
  assert.ok(direct.includes('dot(row,vec2(a.y,b.y))*(1./16.)'));
  const point='float getPointShadow(';
  assert.ok(roadShadowChunk.includes(point));
  assert.equal(roadShadowChunk.slice(roadShadowChunk.indexOf(point)),ShaderChunk.shadowmap_pars_fragment.slice(ShaderChunk.shadowmap_pars_fragment.indexOf(point)));
  for(let i=0;i<=128;i++){
    const f=i/128,a=3-2*f,b=1+2*f,lo=(f-1)/a,hi=1+f/b;
    const taps=[-lo*a,(lo+1)*a,(2-hi)*b,(hi-1)*b];
    const expected=[1-f,2-f,1+f,f];
    taps.forEach((v,k)=>assert.ok(Math.abs(v-expected[k])<1e-10));
    assert.ok(Math.abs(a*lo+b*hi-4*f)<1e-10);
  }
});

test('each Blender tree has opaque bark and independently perforated foliage',async()=>{
  const raw=readFileSync(new URL('../public/assets/props/coast.glb',import.meta.url));
  const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(raw).buffer,'');
  assert.equal(canopyDepth.vertexColors,true);
  const sh={...ShaderLib.depth};
  canopyDepth.onBeforeCompile(sh);
  assert.ok(sh.vertexShader.includes('step(color.r*1.06+.001,color.g)'));
  assert.ok(sh.fragmentShader.includes('if(canopy.z>.5)'));
  for(let i=0;i<8;i++){
    const {position:p,color:c}=gltf.scene.getObjectByName('coastTree'+i).geometry.attributes;
    let leaves=0,branches=0,below=0;
    for(let j=0;j<p.count;j++){
      const leaf=c.getY(j)>=c.getX(j)*1.06+.001;
      if(leaf)leaves++;
      else if(p.getY(j)>2.65)branches++;
      if(p.getY(j)<.1&&!leaf)below++;
    }
    assert.ok(leaves>100 && branches>10 && below>5,JSON.stringify({i,branches,leaves,below}));
  }
});
