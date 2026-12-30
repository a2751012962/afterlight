import { Game } from '../src/game/game.js';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGradePass, updateSpeedLines, updateImpact } from '../src/render/speedfx.js';
import { createSkyIsles, islandKey } from '../src/world/skyIsles.js';

const asset = name => readFileSync(new URL('../public/assets/props/'+name, import.meta.url));

function checkField(bytes) {
  const values = Array.from({length:4}, () => new Set());
  for (let i=0; i<bytes.length; i++) values[i%4].add(bytes[i]);
  for (const [i,v] of values.entries()) assert.ok(v.size>12, 'flat light channel '+i);
}

test('sun direction, placement and both island meshes match the baked lighting', () => {
  const islands = createSkyIsles().children;
  assert.equal(islands.length,2);
  const bytes = asset('island-light.bin');
  let offset = 12*islands.length;
  for (const [i,island] of islands.entries()) {
    const geo = island.children[0].geometry, n = geo.attributes.position.count;
    const yaw = island.rotation.y;
    assert.equal(bytes.readUInt32LE(i*12),islandKey(geo,yaw));
    assert.notEqual(islandKey(geo,yaw),islandKey(geo,yaw+.05));
    assert.equal(bytes.readUInt32LE(i*12+4),n);
    assert.equal(bytes.readUInt32LE(i*12+8),offset);
    checkField(bytes.subarray(offset,offset+4*n));
    offset+=4*n;
  }
  assert.equal(bytes.length,offset);
});

test('canopy light coefficients cover all eight source meshes and their shared LOD vertices', () => {
  const bytes = asset('coast-light.bin'), glb = asset('coast.glb');
  const doc = JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)));
  assert.equal(doc.meshes.length,8);
  let offset = 0;
  for (const [i,mesh] of doc.meshes.entries()) {
    assert.equal(mesh.name,'coastTree'+i);
    const prim=mesh.primitives[0], count=doc.accessors[prim.attributes.POSITION].count;
    assert.equal(bytes.readUInt32LE(offset),count);
    assert.equal(bytes.readUInt32LE(offset+4),doc.accessors[prim.indices].count);
    checkField(bytes.subarray(offset+8,offset+8+4*count));
    offset+=8+4*count;
  }
  assert.equal(bytes.length,offset);
});

test('motion cues settle to zero without reallocating the post-processing pass', () => {
  const pass=createGradePass(), value=pass.uniforms.streak.value;
  const move=level=>updateSpeedLines(pass.uniforms,1/60,level,[160,205,255]);
  move(.8);
  assert.ok(value.w>0 && value.w<.8);
  for(let i=0;i<120;i++) move(0);
  assert.equal(pass.uniforms.streak.value,value);
  assert.equal(value.w,0);
  const impact=pass.uniforms.impact.value;
  updateImpact(impact,{color:'rgba(255,36,20,0.75)',a:.75},0);
  assert.ok(Math.abs(impact.w-.09)<1e-5 && impact.x===1);
  updateImpact(impact,null,.5);
  assert.equal(impact.w,0);
  pass.dispose();
});

test('held and latched nitro re-arm once after a sustained refill, then clear on pause', () => {
  for (const held of [true,false]) {
    let count=0;
    const game=Object.assign(Object.create(Game.prototype), {
      nitroLatch:!held, burstT:0, fovKick:0, audio:{blip(){}},
      waves:[{t:0, ignition:true, m:{visible:true}},{t:0, m:{visible:true}}],
      _igniteWave(){ count++; }, spray:{}, flameMat:{}
    });
    let fuel=1;
    for(let i=0;i<180;i++) {
      const demand=fuel>.5;
      if(demand) fuel=Math.max(0,fuel-24/60);
      game._nitroFeedback(held,demand,fuel);
      fuel+=16/60;
    }
    assert.equal(count,1);
    assert.equal(game.nitroCue,false);
    game._nitroFeedback(held,true,6);
    assert.equal(count,2);
    game.stopEffects();
    assert.deepEqual(game.waves.map(w=>w.m.visible),[false,true]);
    assert.equal(game.nitroIgniteT+game.fovKick+game._burstPrev+game.popT,0);
    assert.ok(!game.nitroDry && !game.nitroCue && !game.nitroLatch);
  }
});
