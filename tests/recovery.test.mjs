import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { CameraRig } from '../src/game/camera.js';
import { Game } from '../src/game/game.js';
import { FxRings } from '../src/render/fxrings.js';
import { Vehicle } from '../src/car/physics.js';
import { fixture, airborne } from './trafficFixture.mjs';

function setup(opts = {}) {
  const f = fixture('sedan', opts); f.g.traffic.scene = new Group();
  Object.assign(f.g, {
    active: true, rescueCool: 0, graceT: 0, drift: {}, obstacles: {list: []},
    progress: {data: {}, save() {}}, stopEffects() {}, _chainBreak() {},
  });
  Object.assign(f.g.run, {rescues: 0, time: 10, dist: 1245});
  return f;
}

test('missing the middle sky jump keeps the failure point and retries that jump once', () => {
  const {g} = setup({kind: 'skyjump', phase: .50, speed: 26});
  airborne(g, -1.6, -7);
  const start = g.trackBody.flight.clone();
  g._gapFall({z1:g.trackBody.frame.piece.len});
  assert.equal(g.routeProj.z, 300);
  assert.equal(g.canRescue(), false);
  assert.equal(g.run.gapFalls, 1);
  assert.equal(g.damage, 1);
  assert.ok(g.fall.body.pos.distanceTo(start) < 1);
  for (let i=0; i<40; i++) g._stepFall(1/120);
  assert.ok(g.fall.body.pos.y < start.y && g.fall.body.pos.z > start.z + 2);
  for (let i=0; g.fall && i<220; i++) g._stepFall(1/120);
  assert.ok(!g.fall && g.cameraReset && !g.trackBody.flight);
  assert.ok(g.routeProj.z > 150 && g.routeProj.z < 245);
  assert.equal(g.air.y, 0);
  assert.ok(g.vehicle.u >= 35 && g.graceT > g.time);
  assert.equal(g.run.dist, 1245);
  assert.equal(g.damage, 1);
});

test('manual reset keeps traffic and leaves room for an approaching rival and a barrier', () => {
  const {g, c, r} = setup({x: -1.75});
  c.l = 1.75;
  g.traffic._place(c);
  Object.assign(r, {s: -18, lat: 5.25, v: 70});
  g.race.list.push(r);
  g.obstacles.list.push({kind:'bar', x:-1.75, z:-12});
  assert.ok(g.rescue());
  assert.ok(g.traffic.cars.includes(c));
  assert.ok(g.routeProj.z < -23 && g.routeProj.lateral > 0);
  assert.equal(g.run.rescues, 1);
  assert.ok(!g.rescue() && !g.run.ghostT);
});

test('a reset cannot skip a loop or place a stopped car on an inverted deck', () => {
  for (const kind of ['loop','tube','helix','tiltloop','wallride']) {
    const {g} = setup({kind});
    g.traffic.cars.length = 0;
    assert.ok(g.rescue());
    assert.ok(g.routeProj.z <= -45 && g.routeProj.z >= -100, kind);
    assert.ok(g.vehicle.u >= 35 && !g.trackBody.frame.piece, kind);
  }
});

test('a gate loss during a fall cancels recovery and locks the result at the failure point', () => {
  const {g} = setup({kind:'tube', speed:42});
  const z = g.routeProj.z;
  airborne(g, 9, 3);
  g._gapFall({z1:g.trackBody.frame.piece.len});
  const sounds = [];
  g.audio.blip = key => sounds.push(key);
  g._eliminate(3, 2);
  g._eliminate(4, 3);
  assert.deepEqual(sounds, []);
  assert.equal(g.routeProj.z, z);
  assert.equal(g.run.outPlace, 3);
  assert.equal(g.run.outZ, z);
  assert.equal(g.progress.data.run, null);
  assert.ok(!g.canRescue() && !g.fall);
  for (let i=0; i<180; i++) g.update(1/60, {throttle:1});
  assert.ok(g.wreckT > 2.8);
  assert.equal(g.run.time, 10);
  assert.equal(g.routeProj.z, z);
});

test('elimination eases the lens in without orbiting the wreck', () => {
  const cam = new PerspectiveCamera(62, 16/9), rig = new CameraRig(cam);
  const car = {vehicle:{psi:0,u:0},pos:new Vector3()};
  const opts = {speed:0,groundAt:()=>null,ceilingAt:()=>null};
  for (let i=0;i<120;i++) rig.update(1/60,car,opts);
  const q = cam.quaternion.clone(), fov = cam.fov;
  for (let i=0;i<120;i++) {
    rig.update(1/60,car,{...opts,wrecked:true,lossTime:i/60});
    assert.ok(cam.quaternion.angleTo(q)<.001);
  }
  assert.ok(cam.fov < fov - 5);
});

test('ordinary traffic still tumbles and scores without producing a KO effect or time cut', () => {
  for (const type of ['sedan','truck']) {
    const {g,c} = fixture(type, {offset:type==='truck' ? -6 : -4, speed:80});
    Object.assign(g, {rammer:true,slowT:0,hitStop:0,fx:new FxRings(new Group()),
      smoke:{emit(){}}, _takedownReward:Game.prototype._takedownReward});
    g.run.takedowns = 0;
    const contacts = [];
    g.audio.blip = key => contacts.push(key);
    g._trafficHits();
    assert.ok(c.taken && c._bodyLive && g.run.takedowns===1);
    assert.deepEqual(contacts, ['wreck']);
    assert.ok(!g.fx.rings.some(e=>e.m.visible) && !g.fx.pillars.some(e=>e.m.visible));
    assert.ok(!g.flashFx && !g.slowT && !g.hitStop);
  }
});

test('takeoff cancels residual hit pauses and rejects new slow motion until landing', () => {
  const {g} = setup();
  Object.assign(g,{timeScale:.4,slowT:.2,slowScale:.25,hitStop:.03,acc:0,_driveSlice(){}});
  airborne(g, 3, -2);
  assert.equal(g.slowMo(.5,.25,true),false);
  g._advanceDrive(.1,{});
  assert.ok(Math.abs(g.time-1.1)<1e-8 && g.timeScale===1 && !g.hitStop && !g.slowT);
  g.air.y=0; g.trackBody.flight=null;
  g.slowMo(.5,.25,true);
  assert.equal(g.slowT,.5);
});

test('flat roads contain the player at ground level and above the rails in either direction', () => {
  for (const y of [0,5]) for (const side of [-1,1]) {
    const {g} = setup({x:side*8.2,speed:55});
    Object.assign(g.net,{surfaceAt:()=>null,structureAt:()=>null});
    Object.assign(g,{railContact:[0,0],railT:[-10,-10],sparks:{emit(){}},destr:{items:()=>[]}});
    g.traffic.clear();
    g.vehicle.vx=side*23;
    if (y) airborne(g,y,2);
    for(let i=0;i<36;i++) {
      g._physicsStep(1/120,{steer:0,throttle:0,brake:0,nitro:0},1);
      assert.ok(!g.fall && !g.trackBody.missed && !g.wrecked);
      assert.ok(Math.abs(g.routeProj.lateral)<=8.46);
    }
    if (y) {
      assert.ok(g.trackBody.flight && g.air.y>5);
      assert.equal(g.damage,0);
      assert.ok(Math.abs(g.vehicle.vz-55)<1.2);
    } else assert.ok(g.damage>0);
  }
});

test('only the stunt side lets a high jump escape, followed by a single timed recovery', () => {
  const {g} = setup({kind:'skyjump',phase:.35,x:8.7,speed:55});
  Object.assign(g,{destr:{items:()=>[]}});
  g.traffic.clear();
  g.vehicle.vx=23;
  airborne(g,5,1);
  for(let i=0;i<25 && !g.fall;i++)
    g._physicsStep(1/120,{steer:0,throttle:0,brake:0,nitro:0},1);
  assert.ok(g.fall && g.fall.remaining>1 && g.run.gapFalls===1);
  const start=g.fall.remaining;
  for(let i=0;i<60;i++) g._stepFall(1/120);
  assert.ok(Math.abs(g.fall.remaining-start+.5)<1e-6);
  for(let i=0;i<200 && g.fall;i++) g._stepFall(1/120);
  assert.ok(!g.fall && g.run.gapFalls===1 && g.routeProj.z<215);
});

test('nitro takes the requested direction on the first tick out of a slide, preserving momentum', () => {
  for (const sign of [-1,1]) {
    const v = new Vehicle();
    v.vz=36; v.vx=-10*sign; v.steer=.27*sign; v.w=.72*sign;
    v.drifting=v.driftMode=true;
    v.step(1/120,{throttle:1,steer:-sign,brake:0,nitro:1,handbrake:false},{});
    assert.ok(!v.drifting && !v.driftMode && !v.driftTime);
    assert.ok(v.w*sign<0 && v.steer*sign<0);
    assert.ok(Math.hypot(v.vx+10*sign,v.vz-36)<.6);
    assert.ok(Math.abs(v.psi)<.01);
  }
});

test('a second impact near the flat wall cannot shove the player outside between ticks', () => {
  const {g}=setup({x:8});
  g.vehicle.x+=1.6;
  g.vehicle.vx=8;
  g._syncHull();
  assert.ok(g.routeProj.lateral >= -8.451 && g.vehicle.vx <= 0);
  assert.equal(g.trackBody.frame.position.x,g.vehicle.x);
});

test('a rival eliminated mid-tumble completes the fall without rejoining the race', () => {
  const {g,r} = setup();
  Object.assign(r,{tag:new Group(),model:{root:new Group()},flameMat:{}});
  g.debris=null;
  g.race.list.push(r);
  g.race.takedown(r,g,'',0,35);
  r.out=true;
  g.vehicle.z=-500;
  const start=r.body.pos.clone();
  g.race.playerHits(g,1/120);
  assert.ok(r.active && r.body.pos.distanceTo(start)>.1);
  r.downT=3.21;
  g.race.playerHits(g,1/120);
  assert.ok(r.out && !r.active && !r._bodyLive);
});
