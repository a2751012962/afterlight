import { Ramps, rampHeight } from '../src/game/ramps.js';
import { rivalContact } from '../src/game/vehicleContact.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Scene, Vector3 } from 'three';
import { Game } from '../src/game/game.js';
import { Traffic, TRAFFIC_TYPES } from '../src/game/traffic.js';
import { Rivals } from '../src/game/rivals.js';
import { Race } from '../src/game/race.js';
import { Skills } from '../src/game/skills.js';
import { uPass } from '../src/game/uniques.js';
import { Vehicle } from '../src/car/physics.js';
import { Debris } from '../src/game/crash.js';
import { RoadNetwork } from '../src/world/roads.js';
import { stuntPose } from '../src/world/stunts.js';
import { TrackBody } from '../src/car/trackBody.js';

function fixture(y = 0, vy = 0) {
  const main = {
    sample(z, s) { Object.assign(s, { x: 0, y: 0, nx: -1, nz: 0, cos: 1, sin: 0 }); },
    project(x, z, p) { return Object.assign(p, { y: 0, z, lateral: -x, sin: 0, cos: 1 }); },
  };
  const net = { main, stuntAt: () => null, gapAt: () => null };
  const scene = new Scene(), race = new Rivals(scene, net, []), traffic = new Traffic(scene, net);
  const skills = Object.assign(Object.create(Skills.prototype), { lv: {} });
  const g = Object.assign(Object.create(Game.prototype), {
    vehicle: new Vehicle(), race, traffic, net, skills, route: main, routeProj: { z: 0, lateral: 0, y: 0, sin: 0, cos: 1 },
    debris: new Debris(scene), air: { y, vy, t0: 1 }, pos: new Vector3(), run: { nitro: 0, score: 0 },
    stats: { nitroCap: 100, nitroGain: 1 }, time: 1, boss: {}, destr: { items: () => [] },
    _damage(n) { this.loss = (this.loss || 0) + n; }, _impactFx() {}, _mult: () => 1, _chainAdd() {}, _xp() {},
    _takedownReward() { this.rewards = (this.rewards || 0) + 1; }, koCam() { this.turned = true; },
    say() {}, _sparks() {}, addToast() {}, audio: { blip() {} }
  });
  race.on = true;
  const r = { s: 0, lat: 0, latV: 0, hop: 0, model: { root: new Group(), mats: { paint: {} } }, active: true, v: 20, mode: 'race',
    spec: { name: 'Racer' }, flameMat: {}, fx: 0, fz: 1 };
  race._place(r); race.list.push(r);
  const car = (type, z = 0) => {
    const c = Object.assign(traffic._take(type), { route: main, yOff: 0, x: 0, y: 0, z, psi: 0, yawOff: 0, v: 20,
      vx: 0, vz: 20, spin: 0, contactT: -10 });
    c.root.position.z = z; traffic.cars.push(c); return c;
  };
  return { g, r, car };
}

test('descending with clearance earns a flyover without crushing a rival or triggering meteor', () => {
  const { g, r, car } = fixture(1.55, -9);
  const c = car('sedan');
  g.skills.lv.jump = g.skills.lv.spikes = 1;
  g.skills._flyover(g, g.air);
  assert.equal(r.mode, 'race');
  assert.ok(!c.taken);
  assert.equal(g.air.vy, -9);
  assert.ok(g.run.nitro > 0);
});

test('upgraded aerial pass leaves the overtaken car driving', () => {
  const { g, r } = fixture(4, -2);
  g.skills.lv.aerialpass = 2;
  uPass(g.skills, g, r);
  assert.equal(r.mode, 'race');
  assert.ok(g.run.nitro > 0);
});

test('a jumping rival can clear a boosted player and land beside them', () => {
  const { g, r } = fixture();
  r.s = 4; r.hop = 2; g.vehicle.vz = 50; g.rammer = true;
  g.race._place(r); g.race.playerHits(g);
  assert.equal(r.mode, 'race');
  assert.equal(g.vehicle.vz, 50);
  r.hop = 0; r.s = 0; r.lat = 2.1;
  g.race._place(r); g.race.playerHits(g);
  assert.equal(r.mode, 'race');
});

test('roofbounce needs contact and respects different heights of a sedan and a truck', () => {
  for (const type of ['sedan', 'truck']) {
    const height = TRAFFIC_TYPES[type].h, { g, car } = fixture(height + 0.03, -7);
    g.skills.lv.roofbounce = 1; car(type);
    g._trafficHits();
    assert.equal(g.air.vy, -7);
    g.air.y -= 0.06; g._trafficHits();
    assert.ok(g.air.y >= height && g.air.vy > 0);
    assert.equal(g.run.nitro, 8);
    assert.equal(g.vehicle.x, 0);
  }
});

test('a landing on the roof with meteor still causes a physical takedown', () => {
  const { g, car } = fixture(1.42, -8);
  g.skills.lv.jump = g.skills.lv.spikes = 1;
  const c = car('sedan');
  g._trafficHits();
  assert.ok(c.taken && c._bodyLive);
  assert.ok(g.air.vy > 0 && g.rewards === 1);
});

test('light contact separates both cars and conserves longitudinal momentum', () => {
  const { g, car } = fixture();
  const c = car('sedan', 4.1), v = g.vehicle; v.vz = 25;
  const p = () => v.vz * v.p.mass + c.vz * c.T.mass;
  const before = p(); g._trafficHits();
  assert.ok(c.z - v.z >= 4.55);
  assert.ok(v.vz < c.vz && !c.taken);
  assert.ok(Math.abs(p() - before) < 1e-6);
});

test('a high energy unboosted impact damages the player and breaks up traffic', () => {
  const { g, car } = fixture();
  const c = car('sedan', 4.3); g.vehicle.vz = 65;
  g._trafficHits();
  assert.ok(g.loss > 0);
  assert.ok(c.taken && c._bodyLive && c.body.vel.z > 20);
  assert.ok(g.debris.items.some(part => part.obj.visible));
});

test('the cabin does not extend all the way to the bumper', () => {
  const { g, car } = fixture(1.1, -2);
  const c = car('sedan', 4.2); g.vehicle.vz = 50; g.rammer = true;
  g._trafficHits();
  assert.ok(!c.taken && !c.free);
});

test('contact with a rival under boost still triggers a tumble, without a camera cut', () => {
  const { g, r } = fixture();
  let strike;
  g._metalContact = (x, y, z, k) => { strike = { x, y, z, k }; };
  r.s = 4.4; g.vehicle.vz = 48; g.rammer = true;
  g.race._place(r); g.race.playerHits(g);
  assert.equal(r.mode, 'down');
  assert.ok(r._bodyLive);
  assert.ok(Math.abs(r.body.pos.z - r.s) < 0.01);
  assert.ok(!g.turned);
  assert.ok(strike?.k > 0 && strike.z > 0 && strike.z < r.s);
});

test('an inverted racer clears the next car along the local normal and transfers a real hit along the tangent', () => {
  const { g, r } = fixture();
  const net = g.net = g.race.net = new RoadNetwork(127);
  g.route = net.main;
  const loop = net.stuntsNear(0, 220000).find(p => p.kind === 'loop');
  const z = loop.z0 + loop.len / 2;
  const pr = g.routeProj = net.main.sample(z, {});
  g.vehicle.reset(pr.x, z, Math.atan2(pr.sin, pr.cos));
  g.vehicle.vx = 45 * pr.sin; g.vehicle.vz = 45 * pr.cos; g.rammer = true;
  const body = g.trackBody = new TrackBody();
  const frame = stuntPose(net, z, 0, body.frame, g.vehicle.psi);
  assert.ok(frame.N.y < -0.8);
  frame.position.copy(frame).addScaledVector(frame.N, 0.02);
  body.attitude.copy(frame.q);
  body.flight = frame.position.clone().addScaledVector(frame.N, 2.5);
  g.air.y = 2.5;
  r.s = z + 4 / frame.stretch; g.race._place(r);
  g.race.playerHits(g);
  assert.equal(r.mode, 'race');
  body.flight = null; g.air.y = 0;
  g.race.playerHits(g);
  assert.equal(r.mode, 'down');
  assert.ok(r.body.vel.dot(frame.T) > 20);
  assert.ok(r.body.vel.dot(frame.N) > 1);
});

test('a settled wreck is still solid but does not pay another takedown reward', () => {
  const { g, car } = fixture();
  const c = car('sedan', 4.3);
  g.traffic.launch(c, 0, 0, 0, 0, 0);
  c.body.sleep = true; g.vehicle.vz = 40; g.rammer = true;
  g._trafficHits();
  assert.ok(c.body.vel.z > 0 && g.vehicle.vz < 40);
  assert.ok(!c.body.sleep && !g.rewards);
});

test('just above a rival, descending without a skill, does not count as a roof strike', () => {
  const { g, r } = fixture(1.35, -10);
  g.skills._flyover(g, g.air);
  assert.equal(r.mode, 'race');
  assert.equal(g.air.vy, -10);
});

test('equal-speed cars with a half-metre gap stay separated across a long frame', () => {
  const { g, r } = fixture(); g.vehicle.vz = r.v = 60;
  r.s = 5.06; g.race._place(r);
  for (let i = 0; i < 12; i++) {
    g.vehicle.z += 0.5;
    g.race.playerHits(g, 1 / 120);
  }
  assert.equal(g.vehicle.z, 6);
  assert.ok(Math.abs(r.zw - 11.06) < 1e-6);
});

test('a mine on an inverted section stays on the visible lane instead of the road projection', () => {
  const { g } = fixture();
  const net = g.net = new RoadNetwork(127);
  g.route = net.main;
  const loop = net.stuntsNear(0, 220000).find(p => p.kind === 'loop');
  const s = loop.z0 + loop.len / 2;
  const sp = stuntPose(net, s, 2, {});
  const mine = { s, lat: 2, kind: 'mine', life: 10, mesh: new Group() };
  const race = Object.assign(Object.create(Race.prototype), { net, hz: [mine] });
  g.routeProj.z = s - 10;
  race._hzUpdate(1 / 60, g);
  assert.ok(mine.mesh.position.distanceTo(new Vector3().copy(sp).addScaledVector(sp.N, 0.14)) < 0.01);
});

test('a wreck cannot pass through the underside of an inverted driving surface', () => {
  const { g, r } = fixture();
  const net = g.net = g.race.net = new RoadNetwork(127);
  const loop = net.stuntsNear(0, 220000).find(p => p.kind === 'loop');
  r.s = loop.z0 + loop.len / 2;
  g.race._place(r);
  const sp = stuntPose(net, r.s, r.lat, {});
  g.race.takedown(r, g, '', 0, 0);
  const body = r.body;
  body.w.setScalar(0);
  body.vel.copy(sp.N).multiplyScalar(-5);
  r.tag = new Group();
  g._explodeFx = () => {};
  g.smoke = g.sparks = { emit() {} };
  g.race._downStep(r, 1 / 30, g);
  const clearance = body.pos.clone().sub(sp).dot(sp.N);
  assert.ok(clearance >= 0.6, 'wreck penetrated the loop by ' + (0.6 - clearance));
  assert.ok(body.vel.dot(sp.N) >= 0);
});

test('rivals climb the physical ramp and launch exactly on a simulation step', () => {
  const { g, r } = fixture();
  g.vehicle.x = 100;
  g.ramps = Object.assign(Object.create(Ramps.prototype), {
    playerZ: 0, live: new Map([[1, { route: g.net.main, z: 7, l: 0, w: 4 }]]),
  });
  r.v = 60;
  for (let i = 0; i < 13; i++) g.race.playerHits(g, 1 / 120);
  assert.ok(r.y > 0.9 && r.hop === 0);
  // Climbing the incline costs speed. Measure the actual lip crossing.
  while (r.s < 7 && r.s > 6 && g.time < 1.1) {
    assert.equal(r.hop, 0);
    g.time += 1 / 120;
    g.race.playerHits(g, 1 / 120);
  }
  assert.ok(r.s >= 7 && r.s < 7.5);
  assert.equal(r.hop, rampHeight(false));
  const y = r.y;
  g.race.playerHits(g, 1 / 120);
  assert.ok(r.y > y && r.hopVy < 8.1);
});

test('a sideways barrel roll has a lower contact corner than an upright car', () => {
  const { g, r } = fixture(1.4, -2);
  assert.equal(rivalContact(g, r, {}), false);
  g.trick = { kind: 'roll', dir: 1, T: 1, t: 0.326 };
  assert.equal(rivalContact(g, r, {}), true);
});

test('oncoming velocity increases the impulse even with nitro, and a heavier vehicle resists more', () => {
  function hit(speed, type) {
    const { g, car } = fixture();
    g.vehicle.vz = 40; g.rammer = true;
    const c = car(type, 2.15 + TRAFFIC_TYPES[type].len / 2);
    c.psi = speed < 0 ? Math.PI : 0;
    c.v = Math.abs(speed); c.vz = speed;
    g._trafficHits();
    assert.equal(g.rewards, 1);
    assert.ok(c.body.vel.z > g.vehicle.vz);
    return { loss: 40 - g.vehicle.vz, lift: c.body.vel.y };
  }
  const rear = hit(20, 'sedan'), head = hit(-20, 'sedan'), truck = hit(-20, 'truck');
  assert.ok(head.loss > rear.loss && head.lift > rear.lift);
  assert.ok(truck.loss > head.loss && truck.lift < head.lift);
});

test('the player can skim a mine and clear a missile if even the wheels are above them', () => {
  for (const [kind, height, expected] of [['mine', 0.32, false], ['mine', 0.12, true],
      ['missile', 1.14, false], ['missile', 1, true]]) {
    const { g } = fixture(height);
    g.skills = null;
    g._explodeFx = () => { g.hit = true; };
    const h = { s: 0, lat: 0, v: 0, kind, life: 10, mesh: new Group() };
    const race = Object.assign(Object.create(Race.prototype), { net: g.net, hz: [h], hzPool: { mine: [], missile: [] } });
    race._hzUpdate(1 / 120, g);
    assert.equal(!!g.hit, expected, kind + ' at ' + height);
  }
});

test('a player mine on an inverted loop misses airborne opponents and only detonates on contact', () => {
  const { g, r } = fixture();
  const net = g.net = g.race.net = new RoadNetwork(127);
  g.route = net.main;
  const loop = net.stuntsNear(0, 220000).find(p => p.kind === 'loop');
  const z = loop.z0 + loop.len / 2;
  const road = net.main.sample(z, {});
  g.vehicle.reset(road.x, z, Math.atan2(road.sin, road.cos));
  g.routeProj = net.main.project(road.x, z, {});
  g.groundAt = () => road.y;
  const sk = Object.assign(g.skills, { minePool:[new Group()], mines:[], missiles:[] });
  sk._dropMine(g);
  const mine = sk.mines[0], at = stuntPose(net, mine.s, 0, {});
  const apex = stuntPose(net, z, 0, {});
  assert.ok(Math.abs(mine.mesh.position.distanceTo(apex) - 3) < 0.1);
  assert.ok(mine.mesh.position.distanceTo(new Vector3().copy(at).addScaledVector(at.N, 0.14)) < 0.1);
  g._explodeFx = () => {};
  g.race.takedown = () => { r.mode = 'down'; };
  r.s = mine.s; r.hop = 2;
  g.race._place(r);
  sk.stepProjectiles(1 / 120, g);
  assert.equal(sk.mines.length, 1);
  assert.equal(r.mode, 'race');
  r.hop = 0; g.race._place(r);
  sk.stepProjectiles(1 / 120, g);
  assert.equal(r.mode, 'down');
  assert.equal(g.rewards, 1);
});

test('a homing missile must hit a body instead of exploding in empty space above its roof', () => {
  const { g, r } = fixture();
  const sk = Object.assign(g.skills, { mPool:[], mines:[], missiles:[] });
  g._explodeFx = () => {};
  g.race.takedown = () => { r.mode = 'down'; };
  g.sparks = g.smoke = { emit() {} };
  const m = { mesh:new Group(), t:{kind:'rival',r}, x:0,y:2.9,z:0,vx:0,vy:0,vz:0,life:2 };
  sk.missiles.push(m);
  sk.stepProjectiles(1 / 120, g);
  assert.equal(r.mode, 'race');
  m.y = 0.6;
  sk.stepProjectiles(1 / 120, g);
  assert.equal(r.mode, 'down');
  assert.equal(g.rewards, 1);
});
