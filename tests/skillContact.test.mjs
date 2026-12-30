import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Scene, Vector3 } from 'three';
import { TrackBody } from '../src/car/trackBody.js';
import { Traffic, TRAFFIC_TYPES } from '../src/game/traffic.js';
import { Rivals } from '../src/game/rivals.js';
import { Skills } from '../src/game/skills.js';
import { onKO, onLand, passiveInit, passiveReset, passiveUpdate } from '../src/game/passives.js';
import { uInit, uReset, uTractorContact, uUpdate, uSmash } from '../src/game/uniques.js';

function fixture(lv) {
  const sk = { lv, syn: () => false };
  uInit(sk, new Scene());
  uReset(sk);
  passiveInit(sk, new Scene());
  passiveReset(sk);
  const body = new TrackBody(), trackBody = new TrackBody();
  for (const b of [body, trackBody]) {
    b.frame.N.set(0, 1, 0);
    b.frame.T.set(0, 0, 1);
  }
  const r = {
    x: 0, y: 0, zw: 0, s: 0, lat: 0, active: true, mode: 'race', v: 20, fx: 0, fz: 1,
    spec: { name: 'Racer' }, driver: { trackBody: body, get position() { return body.flight || body.frame.position; } },
  };
  const c = { x: 0, y: 0, z: 6, psi: 0, yawOff: 0, yOff: 0, type: 'sedan', T: TRAFFIC_TYPES.sedan, v: 15, vx: 0, vz: 15, spin: 0 };
  c.root = new Group();
  const g = {
    race: { on: true, list: [r], takedown(o) { o.mode = 'down'; } },
    vehicle: { x: 0, z: 0, psi: 0, speed: 40, p: {} },
    stats: { nitroCap: 100, params: { power: 1 }, nitroGain: 1 },
    audio: { blip() {} }, addToast() {}, _explodeFx() {}, _chainAdd() {},
    traffic: Object.assign(Object.create(Traffic.prototype), { cars: [c] }),
    net: { stuntAt: () => null }, skills: sk, trackBody, run: {}, pos: new Vector3(), air: { y: 0, vy: 0 },
    routeProj: { z: 0, lateral: 0, y: 0, sin: 0, cos: 1 },
    time: 0, _xp() {}, _mult: () => 1, rewards: 0, _takedownReward() { this.rewards++; },
  };
  return { sk, g, c, r, body, tick: (dt = 1 / 60) => uUpdate(sk, dt, g) };
}

test('a caltrop lies on the bank and only hits a car that reaches it', () => {
  const { sk, g, r, body, tick } = fixture({ caltrop: 2 });
  const frame = g.trackBody.frame;
  frame.position.set(20, 12, 5);
  frame.q.setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
  frame.N.set(-1, 0, 0);
  g.vehicle.drifting = true;
  tick(0.2);
  g.vehicle.drifting = false;
  const spike = sk.U.spikes[0].mesh;
  assert.ok(spike.position.distanceTo(new Vector3(19.8, 12, 2.6)) < 0.01);
  assert.ok(spike.quaternion.angleTo(frame.q) < 0.001);
  r.zw = -2.4;
  body.frame.q.copy(frame.q);
  body.frame.position.set(20, 12, 2.6);
  body.attitude.copy(frame.q);
  body.flight = body.frame.position.clone().addScaledVector(frame.N, 2);
  tick();
  assert.equal(r.mode, 'race');
  assert.equal(g.rewards, 0);
  body.flight = null;
  tick();
  assert.equal(r.mode, 'down');
  assert.equal(g.rewards, 1);
  assert.equal(spike.visible, false);
});

test('nitro wake and auto springs ignore traffic on another level', () => {
  const { g, sk, c } = fixture({ flamewake: 1, springs: 1 });
  g.race.on = false;
  g.nitroOn = true;
  c.z = -8;
  c.yOff = 6;
  passiveUpdate(sk, 1 / 60, g);
  assert.equal(g.rewards, 0);
  c.z = 8;
  passiveUpdate(sk, 1 / 60, g);
  assert.equal(g.air.vy, 0);
  c.yOff = 0;
  passiveUpdate(sk, 1 / 60, g);
  assert.ok(g.air.vy > 0);
  g.air.y = 0;
  c.z = -8;
  passiveUpdate(sk, 1 / 60, g);
  assert.equal(g.rewards, 1);
});

test('chain and cargo blasts keep their radius in all three dimensions', () => {
  for (const skill of ['chain', 'boomcrate']) {
    const { g, sk, c } = fixture({ [skill]: 1 });
    g.race.on = false;
    const hit = () => skill === 'chain' ? onKO(sk, g, false, 0, 0, 12) : uSmash(sk, g, { x: 0, y: 12, z: 0 });
    hit();
    assert.equal(g.rewards, 0);
    c.yOff = 12;
    hit();
    hit();
    assert.equal(g.rewards, 1);
  }
});

test('traffic caught in a racer chain is rewarded once without retriggering the original blast', () => {
  const { g, sk } = fixture({ chain: 1, salvage: 1 });
  g.race.on = false;
  g.stats.durability = 100;
  g.run.durability = 0;
  let blasts = 0;
  g._explodeFx = () => blasts++;
  g._takedownReward = (x, y, z) => onKO(sk, g, false, x, z, y);
  onKO(sk, g, true, 0, 0, 0);
  onKO(sk, g, false, 0, 0, 0);
  assert.equal(blasts, 1);
  assert.equal(g.run.durability, 10);
});

test('a blast on a reversed deck pushes the struck car away in world space', () => {
  const { g, sk, c } = fixture({ boomcrate: 1 });
  g.race.on = false;
  const b = new TrackBody();
  b.frame.position.set(0, 20, 5);
  b.frame.T.set(0, 0, -1);
  b.frame.N.set(0, -1, 0);
  b.frame.right.set(-1, 0, 0);
  b.frame.q.setFromAxisAngle(new Vector3(1, 0, 0), Math.PI);
  c.driver = { position: b.frame.position, trackBody: b, routeProj: { sin: 0, cos: 1 } };
  uSmash(sk, g, { x: 0, y: 20, z: 0 });
  assert.equal(g.rewards, 1);
  assert.ok(c.body.vel.z > 0);
  assert.ok(c.body.vel.y < 0);
});

test('an ordinary car in flight supplies its actual missile aim point and flyover clearance', () => {
  const { g, sk, c } = fixture({});
  g.race.on = false;
  c.z = 0; c.id = 1; c.active = true;
  const b = new TrackBody();
  b.flight = new Vector3(7, 10, 0);
  b.attitude.setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
  c.driver = { position: b.flight, trackBody: b };
  const point = Skills.prototype._tpos(g, { kind: 'car', c, id: c.id });
  assert.ok(point.distanceTo(new Vector3(6.3, 10, 0)) < 0.001);
  Object.assign(g.air, { y: 5, t0: 1 });
  g.trackBody.flight = new Vector3(0, 5, 0);
  Skills.prototype._flyover.call(sk, g, g.air);
  assert.equal(c.flownT, undefined);
  c.driver.position.set(0, 2, 0);
  Skills.prototype._flyover.call(sk, g, g.air);
  assert.equal(c.flownT, 1);
});

test('a tractor projectile has to hit the rival with its rigid body', () => {
  const { sk, g, r, c, tick } = fixture({ tractor: 2 });
  c.z = 0;
  g.traffic.launch(c, 0, 0, 6, 0, 3);
  c.body.pos.y = 6;
  sk.U.flung.push({ c, o: r, t: 1 });
  tick();
  assert.equal(r.mode, 'race');
  assert.equal(g.rewards, 0);
  c.body.pos.y = c.body.h.y;
  // Use the physics entry point. Wreck separation runs on the same tick.
  c.route = g.net.main = {};
  assert.ok(Rivals.prototype._trafficHits.call({ net: g.net }, r, g));
  tick();
  assert.equal(r.mode, 'down');
  assert.equal(g.rewards, 1);
  assert.equal(sk.U.flung.length, 0);
});

test('a recycled traffic car is no longer the tractor projectile', () => {
  const { sk, g, r, c, tick } = fixture({ tractor: 2 });
  c.z = 0;
  c.id = 8;
  g.traffic.launch(c, 0, 0, 6, 0, 3);
  sk.U.flung.push({ c, id: 7, o: r, t: 1 });
  assert.equal(uTractorContact(g, r, c), false);
  tick();
  assert.equal(r.mode, 'race');
  assert.equal(sk.U.flung.length, 0);
  assert.equal(g.rewards, 0);
});

test('a plow clears traffic on its own level without crediting a takedown', () => {
  const { g, c, tick } = fixture({ blade: 2 });
  c.y = 5;
  tick();
  assert.ok(!c.free);
  c.y = 0;
  tick();
  assert.ok(c.free);
  assert.equal(g.rewards, 0);
});


test('landing stomp measures three-dimensional distance and skips protected or airborne rivals', () => {
  for (const level of [1, 2]) {
    const radius = level === 1 ? 8 : 12;
    for (const state of ['below', 'above', 'diagonal', 'airborne', 'ghost', 'inverted', 'near', 'edge']) {
      const { sk, g, r, body } = fixture({ stomp: level });
      r.model = { root: new Group() };
      r.driver.routeProj = { sin: 0, cos: 1 };
      g.trackBody.frame.position.set(12, 45, 120);
      body.frame.position.copy(g.trackBody.frame.position);
      body.frame.position.z += 3;
      if (state === 'below') body.frame.position.y -= 24;
      if (state === 'above') body.frame.position.y += 24;
      if (state === 'diagonal') body.frame.position.y += radius - .1;
      if (state === 'airborne') body.flight = body.frame.position.clone().add(new Vector3(0, 5, 0));
      if (state === 'ghost') r.ghostT = .2;
      if (state === 'inverted') body.frame.N.negate();
      if (state === 'edge') body.frame.position.z = 120 + radius;
      if (state === 'near') r.zw = 300;
      onLand(sk, g, .8);
      onLand(sk, g, .8);
      const hit = state === 'near' || state === 'edge';
      assert.equal(g.rewards, Number(hit), state + ' level ' + level);
      assert.equal(r.mode, hit ? 'down' : 'race');
    }
  }
});

test('landing stomp on a reversed deck uses the physical target for impulse and rewards', () => {
  const { sk, g, r, body } = fixture({ stomp: 1 });
  r.model = { root: new Group() };
  r.driver.routeProj = { sin: 0, cos: 1 };
  for (const b of [body, g.trackBody]) {
    b.frame.N.set(0,-1,0); b.frame.T.set(0,0,-1); b.frame.right.set(-1,0,0);
    b.frame.position.set(20, 35, 90);
  }
  body.frame.position.z += 4;
  let impulse, reward;
  g.race.takedown = (car, game, label, vx, vz) => { impulse = [vx, vz]; car.driver = null; };
  g._takedownReward = (x,y,z) => { reward = [x,y,z]; };
  onLand(sk, g, .8);
  assert.deepEqual(reward, [20,35,94]);
  assert.ok(Math.abs(impulse[0]) < 1e-9 && impulse[1] === -8);
});
