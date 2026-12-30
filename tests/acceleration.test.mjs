import test from 'node:test';
import assert from 'node:assert/strict';
import { accelerationLevel, createGradePass, updateSpeedLines } from '../src/render/speedfx.js';
import { Game } from '../src/game/game.js';
import { Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3 } from 'three';
import { CameraRig } from '../src/game/camera.js';
import { SKILLS, SYNERGY } from '../src/game/skills.js';
import { PAD_KICK } from '../src/game/boostpads.js';

test('boost pads accelerate on the ground without launching, and only refresh zoom on contact', () => {
  const g=Object.assign(Object.create(Game.prototype), {
    time:3,vehicle:{x:0,z:0,psi:0,vx:0,vz:30},air:{y:0,vy:0},stats:{topSpeed:300},
    net:{routesAt(){}},pads:{update(){},hit:()=>true},ramps:{update(){}},traps:{update(){}},
    skills:{lv:{padlaunch:2}},run:{score:0},missions:{ev(){}},audio:{blip(){}},
    _mult:()=>1,_flash(){},addToast(){},spray:{},flameMat:{},waves:[]
  });
  g.stopEffects();
  g.air.y=1;
  g._padsUpdate(1/60);
  assert.equal(g.vehicle.vz,30);
  g.air.y=0;
  g._padsUpdate(1/60);
  assert.equal(g.vehicle.vz,30+PAD_KICK.add);
  assert.deepEqual(g.air,{y:0,vy:0});
  assert.equal(g.padZoom,true);
  g.time+=PAD_KICK.time*.75;
  g._padsUpdate(1/60);
  g.time+=PAD_KICK.time*.5;
  assert.equal(g.padZoom,true);
  g.time+=PAD_KICK.time;
  assert.ok(g.padT>0 && !g.padZoom); // another passive can keep the shared boost active
  g._padsUpdate(1/60);
  g.stopEffects();
  g.padT=1;
  assert.equal(g.padZoom,false);
});

test('pad launch and its resonance are retired while air control remains available', () => {
  assert.ok(!SKILLS.padlaunch && !SYNERGY.skyhook && SKILLS.aircontrol);
});

test('boost pad widens the chase view smoothly and fades while a passive boost continues', () => {
  for(const hz of [30,60,144]){
    const camera=new PerspectiveCamera(62,16/9), rig=new CameraRig(camera);
    const car={pos:new Vector3(),vehicle:{u:32,vx:0,vz:32,psi:0}};
    const step=boostPad=>rig.update(1/hz,car,{speed:32,passiveBoost:true,boostPad,groundAt:()=>0,ceilingAt:()=>null});
    step(false);
    const base=camera.fov;
    step(true);
    assert.ok(camera.fov>base && camera.fov<base+4);
    for(let i=1;i<hz/2;i++) step(true);
    assert.ok(camera.fov>base+9);
    for(let i=0;i<hz*1.5;i++) step(false);
    assert.ok(Math.abs(camera.fov-base)<.05);
  }
});

test('passive boosts keep the chase view stable through speed jumps, active nitro still widens the lens', () => {
  for (const hz of [30,60,144]) {
    const camera = new PerspectiveCamera(62,16/9), rig = new CameraRig(camera);
    const car={pos:new Vector3(),vehicle:{u:32,vx:0,vz:32,psi:0}};
    const step=(speed,extra={})=>rig.update(1/hz,car,{speed,groundAt:()=>0,ceilingAt:()=>null,...extra});
    step(32);
    const start=camera.position.clone(), base=camera.fov;
    for (let i=0;i<hz;i++) {
      step(55+i/hz*10,{passiveBoost:true});
      assert.ok(Math.abs(camera.fov-base)<.001, hz+' Hz passive FOV '+camera.fov);
      assert.ok(camera.position.distanceTo(start)<.001);
    }
    step(65);
    assert.ok(camera.fov-base<.1 && camera.position.distanceTo(start)<.02);
    for(let i=0;i<hz/2;i++) step(65,{passiveBoost:true,nitro:true});
    assert.ok(camera.fov>base+8);
    rig.snap();
    step(65);
    assert.ok(camera.fov>base+5);
  }
});

test('perfect landing grants acceleration and ignition without an extra zoom kick', () => {
  const g=Object.assign(Object.create(Game.prototype),{
    routeProj:{sin:0,cos:1},vehicle:{psi:0,speed:30,vx:0,vz:30},run:{nitro:0,score:0},
    stats:{topSpeed:300,nitroCap:100},padT:0,fovKick:0,lastHitT:-1,time:2,
    missions:{ev(){}},audio:{blip(){}},_mult:()=>1,_chainAdd(){},addToast(){},
    _igniteWave(){this.ignited=true;}
  });
  g._perfectLanding({throttle:1});
  assert.ok(g.vehicle.vz>30 && g.ignited && g.padT>0);
  assert.equal(g.fovKick,0);
});

test('ignition rings and display-space speed lines use the active exhaust colour', () => {
  const g=Object.assign(Object.create(Game.prototype), {
    vehicle:{x:0,z:0,psi:0}, pos:{y:0}, air:{y:0},
    waves:[{t:1,m:new Mesh(undefined,new MeshBasicMaterial())}]
  });
  const pass=createGradePass();
  for (const [perfectN,burstT,overdriveT,hex] of [
    [false,0,0,0x28cfff], [true,0,0,0xc78cff], [true,1,0,0xff4fd2],
    [true,1,1,0xff7a3a], [false,0,0,0x28cfff]
  ]) {
    Object.assign(g,{perfectN,burstT,overdriveT});
    g._igniteWave(.8);
    assert.equal(g.waves[0].m.material.color.getHex(),hex);
    updateSpeedLines(pass.uniforms,1/60,1,g.nitroTint.rgb);
    const line=pass.uniforms.streak.value.toArray().slice(0,3).map(v=>Math.round(v*255));
    assert.deepEqual(line,[hex>>16,(hex>>8)&255,hex&255]);
  }
  pass.dispose();
});

test('a countdown only suppresses acceleration while the grid is active', () => {
  const g={race:{on:true,countT:3.6},vehicle:{u:36,speed:36,ax:7},burstT:1};
  assert.equal(accelerationLevel(g,1),0);
  g.race.on=false;
  const burst=accelerationLevel(g,1);
  g.burstT=0; g.nitroCue=true;
  const nitro=accelerationLevel(g,1);
  g.nitroCue=false;
  const gas=accelerationLevel(g,1);
  assert.ok(burst>nitro && nitro>gas && gas>0);
  assert.equal(accelerationLevel(g,0),0);
  g.fall={};
  assert.equal(accelerationLevel(g,1),0);
});

test('boost streaks are pronounced within 100 ms and fade consistently across refresh rates', () => {
  const levels=[];
  for (const hz of [30,60,120,144]) {
    const pass=createGradePass(), u=pass.uniforms;
    const move=target=>updateSpeedLines(u,1/hz,target,[120,220,255]);
    for (let i=0;i<Math.floor(hz*.1);i++) move(1.3);
    assert.ok(u.streak.value.w>.9);
    for (let i=Math.floor(hz*.1);i<hz/2;i++) move(1.3);
    for (let i=0;i<hz/2;i++) move(0);
    levels.push(u.streak.value.w);
    assert.ok(u.streak.value.w<.02);
    pass.dispose();
  }
  assert.ok(Math.max(...levels)-Math.min(...levels)<1e-5);
});
