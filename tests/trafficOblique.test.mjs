import test from 'node:test';
import assert from 'node:assert/strict';
import { Euler, Matrix3, Matrix4, Scene, Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { RNG } from '../src/util.js';
import { MainRoute } from '../src/world/roads.js';
import { Traffic } from '../src/game/traffic.js';
import { TrafficDriver, syncTraffic } from '../src/game/trafficDriver.js';
import { trafficHull } from '../src/game/vehicleContact.js';

const net = {
  mainAt(z, p) { p.x = p.tan = 0; p.s = z; },
  mainHeight: () => 0, stuntAt: () => null, gapAt: () => null, forkAt: () => null,
};
net.main = new MainRoute(net);
const types = ['hatch', 'sedan', 'van', 'truck'];

function add(traffic, type, psi, speed, height = 0, vy = 0, spin = 0) {
  const c = Object.assign(traffic._take(type), {
    route: net.main, dir: Math.cos(psi) < 0 ? -1 : 1, psi, spin,
    x: 0, z: 0, yOff: height, vx: Math.sin(psi) * speed, vz: Math.cos(psi) * speed, vy,
    free: false, taken: false, _bodyLive: false,
  });
  c.driver = new TrafficDriver(traffic, c);
  syncTraffic(c);
  traffic.cars.push(c);
  return c;
}

// Reuse the vehicle dimensions but check the contact boundary independently
// with Three's OBB implementation. Include both bumper and cabin.
function boxes(c) {
  if (c._bodyLive) {
    const { pos, h, q } = c.body;
    return [new OBB(pos.clone(), h.clone(), new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromQuaternion(q)))];
  }
  const pair = Array.from({ length: 2 }, () => ({
    center: new Vector3(), h: new Vector3(), axes: [new Vector3(), new Vector3(), new Vector3()],
  }));
  trafficHull(c, pair);
  return pair.map(h => new OBB(h.center, h.h, new Matrix3().setFromMatrix4(new Matrix4().makeBasis(...h.axes))));
}

function overlap(a, b) {
  return a.some(p => b.some(q => p.intersectsOBB(q)));
}

function firstContact(a, b, dir) {
  const left = boxes(a), right = boxes(b), initial = right.map(q => q.center.clone());
  assert.ok(overlap(left, right));
  let lo = 0, hi = 16;
  for (let k = 0; k < 24; k++) {
    const gap = (hi + lo) / 2;
    right.forEach((q, i) => q.center.copy(initial[i]).addScaledVector(dir, gap));
    if (overlap(left, right)) lo = gap;
    else hi = gap;
  }
  return hi;
}

function place(c, dir, distance) {
  if (c._bodyLive) {
    c.body.pos.x = dir.x * distance;
    c.body.pos.z = dir.z * distance;
  } else {
    c.x = dir.x * distance; c.z = dir.z * distance;
    syncTraffic(c);
  }
}

function momentum(c) {
  const v = c._bodyLive ? c.body.vel.clone() : new Vector3(c.vx, c.vy, c.vz);
  return v.multiplyScalar(c.T.mass);
}

function energy(c) {
  const translation = momentum(c).lengthSq() / (2 * c.T.mass);
  if (!c._bodyLive) return translation + 0.5 * c.driver.vehicle.p.inertia * c.spin ** 2;
  // Principal moments are local, while angular velocity is in world space.
  const w = c.body.w.clone().applyQuaternion(c.body.q.clone().invert());
  return translation + 0.5 * w.dot(w.clone().divide(c.body.invIb));
}

test('reversing only the spin changes contact from closing to receding at equal road speed', () => {
  for (const spin of [-10, 10]) {
    const traffic = new Traffic(new Scene(), net);
    const a = add(traffic, 'hatch', 0, 12);
    const b = add(traffic, 'truck', 0, 12);
    traffic.launch(b, 0, 12, 0, spin, 0);
    b.body.pos.x = 1;
    b.body.pos.z = (a.T.len + b.T.len) / 2;
    const before = energy(a) + energy(b);
    const p = momentum(a).add(momentum(b));
    assert.ok(overlap(boxes(a), boxes(b)));
    assert.ok(traffic.solvePairs());
    assert.ok(!overlap(boxes(a), boxes(b)));
    assert.ok(energy(a) + energy(b) <= before + 1e-6);
    assert.ok(momentum(a).add(momentum(b)).distanceTo(p) < 1e-6);
    if (spin < 0) {
      assert.ok(a.vz < 12 && b.vz > 12);
      assert.ok(12 - a.vz > b.vz - 12);
      assert.ok(Math.abs(b.body.w.y) < Math.abs(spin));
    } else {
      assert.equal(a.vz, 12); assert.equal(b.vz, 12);
      assert.equal(b.body.w.y, spin);
      assert.ok(!a.taken && !a.free);
    }
  }
});

for (const wreck of [false, true]) {
  const label = wreck ? 'spinning airborne wrecks' : 'oblique oncoming traffic';
  test('momentum, separation and kinetic energy under ' + label, t => {
    const cases = process.env.TRAFFIC_STRESS === '1' ? 4096 : 96;
    let impulses = 0, maxResidual = 0, maxGain = 0;
    // Each case has its own seed, so a failure can be replayed alone.
    for (let i = 0; i < cases; i++) {
      const seed = (wreck ? 94000 : 22000) + i;
      const rng = new RNG(seed), traffic = new Traffic(new Scene(), net);
      let effects = 0;
      traffic.fx = () => effects++;
      const a = add(traffic, types[i % 4], rng.range(-0.55, 0.55), rng.range(12, 68),
        wreck ? 8 : 0, wreck ? rng.range(-6, 6) : 0, rng.range(-0.8, 0.8));
      const b = add(traffic, types[Math.floor(i / 4) % 4], Math.PI + rng.range(-0.6, 0.6),
        rng.range(10, 42), wreck ? 8 : 0, wreck ? rng.range(-5, 5) : 0);
      if (wreck) {
        traffic.launch(b, b.vx, b.vz, b.vy, rng.range(-9, 9), rng.range(-6, 6), rng.range(-4, 4));
        b.body.q.setFromEuler(new Euler(rng.range(-1, 1), b.psi, rng.range(-1.3, 1.3), 'YXZ'));
        b.body.pos.y = 8 + a.T.h / 2;
      }
      if (rng.chance(0.5)) traffic.cars.reverse();
      const dir = new Vector3(rng.range(-1, 1), 0, 1).normalize();
      const boundary = firstContact(a, b, dir);
      const context = label + ' seed=' + seed + ' ' + a.type + '/' + b.type;
      const pa = momentum(a), pb = momentum(b), initial = energy(a) + energy(b);
      place(b, dir, boundary + 0.015);
      assert.ok(!overlap(boxes(a), boxes(b)), context);
      assert.equal(traffic.solvePairs(), false, context);
      assert.deepEqual(momentum(a), pa, context);
      assert.deepEqual(momentum(b), pb, context);
      assert.equal(energy(a) + energy(b), initial, context);
      assert.equal(effects, 0, context);

      place(b, dir, boundary - rng.range(0.025, 0.28));
      assert.ok(overlap(boxes(a), boxes(b)), context);
      assert.equal(traffic.solvePairs(), true, context);
      assert.ok(!overlap(boxes(a), boxes(b)), context + ' residual penetration');
      assert.equal(traffic.solvePairs(), false, context);
      assert.ok(effects <= 1, context + ' repeated crash effect');
      if (momentum(a).distanceTo(pa) > 1) impulses++;
      const residual = momentum(a).add(momentum(b)).sub(pa).sub(pb).length();
      const gain = (energy(a) + energy(b)) / initial - 1;
      assert.ok(residual < 1e-6, context + ' momentum residual=' + residual);
      assert.ok(gain < 1e-9, context + ' relative energy gain=' + gain);
      maxResidual = Math.max(maxResidual, residual);
      maxGain = Math.max(maxGain, gain);
    }
    assert.ok(impulses >= cases * 0.6, 'too few actual impulses: ' + impulses);
    t.diagnostic(JSON.stringify({ contacts: cases, clearances: cases, impulses, maxResidual, maxGain }));
  });
}
