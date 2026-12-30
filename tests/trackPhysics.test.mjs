import { Group, Mesh, MeshBasicMaterial } from 'three';
import { Destructibles } from '../src/game/destructibles.js';
import { SpeedTraps } from '../src/game/speedtraps.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { RigidBox } from '../src/game/crash.js';
import { Game } from '../src/game/game.js';
import { Ramps, HOOP } from '../src/game/ramps.js';
import { Vehicle } from '../src/car/physics.js';
import { MainRoute, RoadNetwork } from '../src/world/roads.js';
import { KINDS, stuntPose } from '../src/world/stunts.js';

const dt = 1 / 120, coast = { throttle: 0, brake: 0, steer: 0, nitro: 0 };
function drive(kind, fraction, speed, height = () => 0) {
  const piece = kind && { kind, len: KINDS[kind].len, z0: 0, idx: 0 };
  const net = {
    mainAt(z, s) { s.x = s.tan = 0; s.s = z; }, mainHeight: height,
    routesAt(z, rows) { rows.length = 0; rows.push(this.main); },
    stuntAt(z) { return piece && z >= 0 && z < piece.len ? piece : null; },
    forkAt: () => null, gapAt: () => null,
  };
  const route = net.main = new MainRoute(net);
  const vehicle = new Vehicle();
  vehicle.reset(0, piece ? piece.len * fraction : 0, 0);
  vehicle.vz = vehicle.u = speed;
  const g = Object.assign(Object.create(Game.prototype), {
    vehicle, net, route, routeProj: route.project(0, vehicle.z, {}), time: 0,
    skills: { lv: {}, syn: () => false }, run: {}, pos: new Vector3(),
    race: { on: false }, obstacles: { list: [] }, destr: { items: () => [] }, traffic: { cars: [], update() {} },
    air: { y: 0, vy: 0, t: 0 }, railContact: [0, 0], railT: [-10, -10],
    ramps: { live: new Map() }, audio: { blip() {} }, ev: {},
  });
  g.step = (input = coast) => { g.time += dt; g._physicsStep(dt, input, 1); };
  return g;
}

test('an airborne car retains momentum without wheel drive, steering or braking', () => {
  const g = drive(null, 0, 40);
  Object.assign(g.air, { y: 1, vy: 4 });
  for (let i = 0; i < 30; i++) g.step({ ...coast, steer: 1, brake: 1 });
  assert.ok(Math.abs(g.vehicle.vx) < 0.01 && Math.abs(g.vehicle.vz - 40) < 0.5);
  assert.ok(Math.abs(g.air.y - (2 - 9.81 / 32)) < 0.03);
});

test('a fast car leaves a convex crest while a slow one keeps wheel contact', () => {
  const hill = z => -0.005 * z * z;
  const fast = drive(null, 0, 48, hill), slow = drive(null, 0, 10, hill);
  for (let i = 0; i < 24; i++) { fast.step(); slow.step(); }
  assert.ok(fast.air.y > 0.2);
  assert.equal(slow.air.y, 0);
});

test('a jump is not cancelled at the stunt entry', () => {
  const g = drive('loop', 0, 45);
  Object.assign(g.air, { y: 2.4, vy: 3 });
  g._stuntTrack();
  assert.equal(g.air.y, 2.4);
  assert.equal(g.air.vy, 3);
});

test('a slow car falls from an inverted loop, a fast car loads its tyres', () => {
  const slow = drive('loop', 0.5, 3), fast = drive('loop', 0.5, 60);
  const apex = stuntPose(slow.net, slow.vehicle.z, 0, {});
  assert.ok(apex.N.y < -0.9);
  for (let i = 0; i < 30; i++) { slow.step(); fast.step(); }
  assert.ok(slow.air.y > 0.2);
  assert.ok(slow.trackBody.flight.y < apex.y - 0.2);
  assert.equal(fast.air.y, 0);
  assert.ok(fast.trackBody.load > 1);
});

test('distance and speed on a climbing loop reflect arc length and gravity', () => {
  const g = drive('loop', 0.34, 55);
  const p = stuntPose(g.net, g.vehicle.z, 0, {});
  for (let i = 0; i < 12; i++) g.step();
  const q = stuntPose(g.net, g.vehicle.z, 0, {});
  assert.ok(Math.abs(Math.hypot(p.x-q.x, p.y-q.y, p.z-q.z) - 5.5) < 0.3);
  assert.ok(g.vehicle.speed < 54.5);
});

test('a landing removes inward speed, compresses the suspension and settles', () => {
  const g = drive(null, 0, 30);
  Object.assign(g.air, { y: 1.5, vy: -4 });
  for (let i = 0; i < 45; i++) g.step();
  assert.equal(g.air.y, 0);
  assert.equal(g.air.vy, 0);
  assert.ok(g.trackBody.compression > 0);
  for (let i = 0; i < 100; i++) g.step();
  assert.ok(Math.abs(g.trackBody.compression) < 0.001);
});

test('full throttle through every piece keeps world travel continuous', () => {
  const errors = [];
  for (const kind of Object.keys(KINDS)) {
    const g = drive(kind, 0, 60);
    let last = new Vector3(), maxStep = 0, falls = 0, count = 0, flew = false;
    g._gapFall = () => { falls++; };
    g._damage = g._impactFx = g._sparks = () => {};
    g.sparks = { emit() {} };
    while (g.vehicle.z < KINDS[kind].len && count++ < 2700 && !falls) {
      g.step({ ...coast, throttle: 1 });
      const b = g.trackBody, p = b.flight || b.frame.position;
      if (b.flight) flew = true;
      maxStep = Math.max(maxStep, p.distanceTo(last));
      last.copy(p);
    }
    if (falls || !(maxStep < 1.2) || count >= 2700 || (KINDS[kind].gaps && !flew)) {
      errors.push({ kind, maxStep, falls, count, flew });
    }
  }
  assert.deepEqual(errors, []);
});

test('wheels climb the actual ramp before releasing at its lip and clearing the hoop', () => {
  for (const big of [false, true]) {
    const g = drive(null, 0, 55);
    const ramp = { id: 'test', route: g.route, l: 0, w: 4, z: 10, big };
    g.ramps = Object.assign(Object.create(Ramps.prototype), { live: new Map([['test',ramp]]), time: 0 });
    g.pads = g.pickups = { live: new Map() };
    assert.equal(g._ahead()[0].k, big ? 'bigramp' : 'ramp');
    g._mult = () => 1;
    while (g.vehicle.z < 8) g.step();
    assert.equal(g.air.y, 0);
    assert.ok(g.trackBody.frame.position.y > 0.6);
    while (g.vehicle.z < 10.4) g.step();
    assert.ok(g.air.y >= (big ? 1.6 : 1.05));
    while (g.vehicle.z < 10 + HOOP.d) g.step();
    assert.ok(Math.abs(g.air.y + 0.7 - (big ? 6.2 : 4.3)) < 1);
  }
});

test('traffic advances with the player even between render frames', () => {
  const g = drive(null, 0, 55);
  let distance = 0;
  g.traffic.update = elapsed => { distance += elapsed * 55; };
  for (let i = 0; i < 12; i++) g.step();
  assert.ok(Math.abs(distance - g.vehicle.z) < 0.03);
});

test('a tumbling chassis and the driving car experience the same gravity', () => {
  const box = new RigidBox(1, 0.6, 2.3);
  box.reset(new Vector3(0, 3, 0), new Quaternion(), new Vector3(), new Vector3());
  for (let i = 0; i < 60; i++) box.step(dt, () => 0);
  assert.ok(Math.abs(box.vel.y + 4.905) < 0.01);
  for (let i = 0; i < 360; i++) {
    box.step(dt, () => 0);
    assert.ok(box.pos.y >= 0.5999);
  }
});

function hazardDrive(y, speed = 45) {
  const g = drive(null, 0, speed);
  Object.assign(g, {
    _damage(n) { this.loss = (this.loss || 0) + n; }, _impactFx() {}, _chainBreak() {}, _dust() {},
    _sparks() {}, _bank() {}, _mult: () => 1, _routeMul: () => 1, _chainAdd() {},
    missions: { ev() {} }, stats: { nitroGain: 1, nitroCap: 100 },
    run: { nitro: 0, score: 0, smashed: 0 }, _hoopReward() { this.hoops = (this.hoops || 0) + 1; },
  });
  Object.assign(g.air, { y, vy: 0 });
  g.destr = Object.assign(Object.create(Destructibles.prototype), {
    net: g.net, dyn: [], broken: new Set(), statics: [], shards: [], maxShards: 320,
  });
  return g;
}

test('a landing shockwave cannot smash objects outside its three-dimensional radius', () => {
  for (const rad of [16,22,34]) {
    const g = hazardDrive(0);
    g.shockMesh = {}; g.fx = { ring() {} }; g.boss = {}; g.race.shockwave = () => {};
    g.addToast = () => {}; g.slowT = 0;
    for (const [id,y,z] of [['edge',0,rad],['outside',0,rad+.01],['above',rad+.01,0],['diagonal',rad*.8,rad*.8]]) {
      g.destr.statics.push({id,type:'crate',x:0,y,z,yaw:0});
    }
    g._shockwave(rad);
    assert.deepEqual([...g.destr.broken],['edge']);
    assert.equal(g.run.smashed,1);
  }
});

test('one crate pays once even across twelve substeps before redraw', () => {
  const g = hazardDrive(0, 10);
  g.destr.statics.push({ id: 'a', x: 0, y: 0, z: 1, type: 'crate', yaw: 0 });
  for (let i = 0; i < 12; i++) g.step();
  assert.equal(g.run.smashed, 1);
  assert.equal(g.run.nitro, 6);
  assert.equal(g.destr.shards.length, 16);
});

test('falling cargo misses the bonnet, hits the cabin and moves on the physics clock', () => {
  const g = hazardDrive(1);
  g.destr.drop('crate', 0, 1.99, 2.5, 0, 0, -15, 0);
  g.step();
  assert.equal(g.run.smashed, 0);
  assert.ok(g.destr.dyn[0].z < 2.5);
  for (let i = 0; i < 4; i++) g.step();
  assert.equal(g.run.smashed, 1);
});

test('a descending car can land on a concrete barrier without a sideways teleport', () => {
  const g = hazardDrive(1.02, 15);
  g.air.vy = -6;
  g.obstacles.list.push({ kind: 'bar', x: 0, y: 0, z: 0, yaw: 0, hl: 0.25, hw: 1.3 });
  g.step();
  assert.ok(g.air.y >= 1 && g.air.vy >= 0 && g.trackBody.flight.y >= 1);
  assert.ok(Math.abs(g.vehicle.x) < 0.001 && g.vehicle.vz > 14);
});

test('a tunnel ceiling stops the jump at the arch while an open road does not', () => {
  for (const tunnel of [true, false]) {
    const g = hazardDrive(5.4);
    g.net.structureAt = () => tunnel ? { kind:'tunnel' } : null;
    g.air.vy = 9;
    for (let i = 0; i < 12; i++) g.step();
    assert.equal(g.air.vy < 0, tunnel);
    assert.equal(g.trackBody.flight.y + 1.14 < 6.9, tunnel);
  }
});

test('a ring breaks on a glancing strike, while a centred jump scores once', () => {
  for (const offset of [0, 2.1, 5.5]) {
    const g = hazardDrive(3.7, 80), hoop = new Group();
    hoop.position.set(offset, 4.3, 5);
    const target = new Mesh();
    hoop.add(target);
    const ramp = { route:g.route, z:-25, hz:5, hh:4.3, hoopL:offset, hoop, target, l:0, w:4 };
    g.ramps = Object.assign(Object.create(Ramps.prototype), {
      live: new Map([['ring',ramp]]), hoopDoneMat: new MeshBasicMaterial({color:0x41ffee}),
    });
    for (let i = 0; i < 18; i++) g.step();
    assert.equal(!!ramp.broken, offset === 2.1);
    assert.equal(g.hoops || 0, offset === 0 ? 1 : 0);
    assert.equal(target.material===g.ramps.hoopDoneMat, offset===0);
    assert.equal(g.vehicle.vz < 79, offset === 2.1);
  }
});

test('a speed camera beam can be shattered in flight but clears a low car', () => {
  for (const y of [3, 6]) {
    const g = hazardDrive(y, 80), group = new Group();
    group.position.set(0, 0, 5);
    const t = { route: g.route, z:5, group };
    g.traps = Object.assign(Object.create(SpeedTraps.prototype), { live:new Map([['trap', t]]), used:new Set() });
    for (let i = 0; i < 12; i++) g.step();
    assert.equal(group.visible, y === 3);
    assert.equal(!!g.traps.cross(0, 10, g.route), y === 3);
  }
});

test('generated approaches and exits can be driven across speeds and map seeds', t => {
  const failures = [], kinds = new Set();
  let passes = 0;
  for (const seed of [7, 127, 20261216]) {
    const net = new RoadNetwork(seed);
    for (const p of net.stuntsNear(0, seed === 20261216 ? 140000 : 100000)) {
      kinds.add(p.kind);
      for (const [speed, nitro] of [[40, 0], [60, 0], [85, 0], [85, 1]]) {
        const g = drive(null, 0, speed), v = g.vehicle;
        g.net = net; g.route = net.main;
        const start = p.z0 - 8, end = p.z0 + p.len + 8;
        const s = net.main.sample(start, {});
        v.reset(s.x, start, Math.atan2(s.sin, s.cos));
        v.vx = s.sin * speed; v.vz = s.cos * speed; v.u = speed;
        g._resetContact();
        g._damage = g._impactFx = g._sparks = () => {};
        g.sparks = { emit() {} };
        let missed = false;
        g._gapFall = () => { missed = true; };
        const input = { ...coast, throttle: 1, nitro };
        for (let i = 0; i < 3400 && !missed && g.routeProj.z < end; i++) g.step(input);
        if (missed || !(g.routeProj.z >= end)) failures.push([seed, p.kind, p.z0, speed, nitro, g.routeProj.z]);
        else passes++;
      }
    }
  }
  t.diagnostic(passes + ' completed runs');
  assert.deepEqual(kinds, new Set(Object.keys(KINDS)));
  assert.deepEqual(failures, []);
});
