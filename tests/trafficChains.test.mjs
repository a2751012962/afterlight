import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { Traffic } from '../src/game/traffic.js';
import { solveTrafficPairs } from '../src/game/trafficPairs.js';
import { TrafficDriver, syncTraffic, shiftTraffic } from '../src/game/trafficDriver.js';
import { KINDS } from '../src/world/stunts.js';

const main = {
  z0: -500, z1: 500, half: 7, shoulder: 2, spec: { lanes: 4, laneW: 3.5, twoWay: true },
  sample(z, s) { return Object.assign(s, { x: 0, y: 0, z, nx: -1, nz: 0, sin: 0, cos: 1 }); },
  project(x, z, p) { return Object.assign(p, { z, lateral: -x, y: 0, sin: 0, cos: 1 }); },
};
function setup(route = main) {
  const traffic = new Traffic(new Scene(), { main: route, gapAt: () => null, stuntAt: () => null });
  const events = [];
  traffic.fx = (...args) => events.push(args);
  function car(z, speed, type = 'sedan', x = 0) {
    const c = Object.assign(traffic._take(type), {
      route, zr: z, dir: speed < 0 ? -1 : 1, l: -x, lTarget: -x, v: Math.abs(speed), cruise: Math.abs(speed),
      yOff: 0, vy: 0, yawOff: 0, spin: 0, roll: 0, pitchA: 0, taken: false, free: false, _bodyLive: false,
    });
    traffic._place(c); traffic.cars.push(c); return c;
  }
  const momentum = () => traffic.cars.reduce((p, c) => p + c.vz * c.T.mass, 0);
  return { traffic, car, events, momentum };
}

function drive(traffic, c, height = 0, vy = 0) {
  c.yOff = height; c.vy = vy;
  c.driver = new TrafficDriver(traffic, c);
  syncTraffic(c);
  return c;
}

test('a three-car pileup transfers momentum through a loose car in either processing order', () => {
  for (const reverse of [false, true]) {
    const { traffic, car, momentum } = setup();
    const a = car(0, 17), b = car(4.5, 5), c = car(9, 5);
    traffic.knock(b, 0, 0, 0);
    if (reverse) traffic.cars.reverse();
    const before = momentum();
    traffic.solvePairs();
    assert.ok(a.vz < 17 && c.vz > 5);
    assert.ok(b.z - a.z >= 4.749 && c.z - b.z >= 4.749);
    assert.ok(Math.abs(momentum() - before) < 1e-6);
    for (const car of [a, b, c]) {
      assert.equal(car.z, car.zr);
      assert.equal(car.z, car.root.position.z);
      assert.ok(!car.taken);
    }
  }
});

test('a head-on crash wakes both bodies once, with no duplicate crash effects', () => {
  const { traffic, car, events, momentum } = setup();
  const a = car(0, 27), b = car(4.5, -20);
  const before = momentum();
  traffic.solvePairs();
  assert.ok(a._bodyLive && b._bodyLive);
  assert.ok(a.body.vel.z < b.body.vel.z);
  assert.ok(Math.abs(momentum() - before) < 1e-6);
  const speed = a.body.vel.clone();
  traffic.solvePairs();
  assert.deepEqual(a.body.vel, speed);
  assert.equal(events.length, 1);
});

test('departing cars separate without triggering a crash', () => {
  const { traffic, car, events } = setup();
  const a = car(0, -25), b = car(4.5, 25);
  assert.equal(solveTrafficPairs(traffic), true);
  assert.ok(b.z - a.z >= 4.749);
  assert.equal(solveTrafficPairs(traffic), false);
  assert.equal(a.vz, -25); assert.equal(b.vz, 25);
  assert.ok(!a.free && !b.free && events.length === 0);
});

test('a tumbling car clears a roof until a downward corner physically reaches it', () => {
  const { traffic, car, events } = setup();
  const a = car(0, 0), b = car(0, 0);
  traffic.launch(b, 0, 0, -7, 0, 0);
  b.body.q.setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
  b.body.pos.y = a.T.h + b.T.wid / 2 + 0.05;
  traffic.solvePairs();
  assert.ok(!a.free && events.length === 0 && b.body.vel.y === -7);
  b.body.pos.y -= 0.1;
  traffic.solvePairs();
  assert.ok(b.body.vel.y > -7 && b.body.pos.y >= a.T.h + b.T.wid / 2);
  assert.equal(a.y, 0);
});

test('an impact into a sleeping wreck accounts for its orientation and wakes it', () => {
  const { traffic, car, momentum } = setup();
  const a = car(0, 14), b = car(3.6, 0);
  traffic.launch(b, 0, 0, 0, 0, 0);
  b.body.q.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
  b.body.sleep = true;
  traffic.solvePairs();
  assert.ok(b.body.sleep && a.vz === 14);
  b.body.pos.z = 3.2;
  const before = momentum();
  traffic.solvePairs();
  assert.ok(!b.body.sleep && b.body.vel.z > 0);
  assert.equal(b.vz, b.body.vel.z);
  assert.equal(b.z, b.body.pos.z);
  assert.ok(Math.abs(momentum() - before) < 1e-6);
});

test('a high-speed glancing collision imparts spin while a heavy truck resists launch', () => {
  const { traffic, car, momentum } = setup();
  const a = car(0, 42, 'hatch', 0.75), b = car(6.65, 0, 'truck');
  const before = momentum();
  traffic.solvePairs();
  assert.ok(a._bodyLive && Math.abs(a.body.w.y) > 0.01);
  assert.ok(!b._bodyLive && b.vz > 0);
  assert.ok(Math.abs(momentum() - before) < 1e-6);
});

test('a truck falling onto a grounded wreck cannot drive the lower chassis through the road', () => {
  const { traffic, car } = setup();
  const a = car(0, 0), b = car(0, 0, 'truck');
  traffic.launch(a, 0, 0, 0, 0, 0);
  traffic.launch(b, 0, 0, -9, 0, 0);
  b.body.pos.y = a.T.h + b.T.h / 2 - 0.06;
  traffic.solvePairs();
  assert.ok(a.body.pos.y >= a.T.h / 2);
  assert.ok(a.body.vel.y >= 0);
  assert.ok(b.body.pos.y >= a.T.h + b.T.h / 2 && b.body.vel.y >= 0);
});

test('at 120 Hz two approaching loose vehicles hit, rebound and stay separate', () => {
  const { traffic, car, events } = setup();
  const a = car(-8, 55), b = car(8, -55);
  traffic.knock(a, 0, 0, 0); traffic.knock(b, 0, 0, 0);
  for (let step = 0; step < 48; step++) {
    traffic.update(1 / 120, { x: 0, z: -70, vx: 0, vz: 0 }, 0);
    traffic.solvePairs();
    assert.ok(b.z - a.z >= 4.599);
  }
  assert.ok(a.vz < 0 && b.vz > 0);
  assert.equal(events.filter(([kind]) => kind === 'impact').length, 1);
});

test('six touching cars separate and pass the impact on in either iteration order', () => {
  for (const drivers of [true, false]) for (const reverse of [true, false]) {
    const { traffic, car, momentum } = setup();
    const chain = Array.from({ length: 6 }, (_, i) => car(i * 4.48, i ? 4 : 20));
    if (drivers) for (const c of chain) drive(traffic, c);
    if (reverse) traffic.cars.reverse();
    const before = momentum();
    assert.ok(solveTrafficPairs(traffic));
    assert.ok(chain[5].vz > 4 && chain[0].vz < 20);
    for (let i = 1; i < chain.length; i++) {
      const gap = chain[i].z - chain[i - 1].z;
      assert.ok(gap >= 4.749, 'residual overlap ' + (4.75 - gap));
    }
    assert.ok(Math.abs(momentum() - before) < 1e-6);
    assert.equal(solveTrafficPairs(traffic), false);
  }
});

test('a traffic jumper can clear the hood then touch the roof without sliding the lower vehicle sideways', () => {
  const { traffic, car, events } = setup();
  const lower = car(0, 5), upper = car(3.55, 5);
  Object.assign(upper, { air: true, yOff: 1.38, vy: -8 });
  traffic.solvePairs();
  assert.ok(!events.length && upper.vy === -8);
  upper.z = upper.zr = 0;
  traffic.solvePairs();
  assert.ok(upper.vy > 0 && upper.yOff >= lower.T.h);
  assert.equal(lower.x, 0);
  assert.equal(upper.x, 0);
  assert.ok(!lower.taken && !upper.taken);
  assert.equal(events.length, 1);
});

test('a secondary impact wakes an old wreck and transfers kinetic energy to a third vehicle', () => {
  const { traffic, car, events, momentum } = setup();
  const a = car(0, 28), b = car(4.45, 0), c = car(9, 0);
  traffic.launch(a, 0, 28, 0, 0, 0);
  traffic.launch(b, 0, 0, 0, 0, 0);
  b.body.sleep = true;
  const before = momentum();
  traffic.solvePairs();
  assert.ok(!b.body.sleep && c.vz > 0 && c.z > b.z && b.z > a.z);
  assert.ok(Math.abs(momentum() - before) < 1e-6);
  assert.equal(events.length, 2);
  traffic.solvePairs();
  assert.equal(events.length, 2);
});

test('a tilted airborne driver hits only when a low corner reaches the roof, with no duplicate separation', () => {
  const { traffic, car, events } = setup();
  const a = drive(traffic, car(0, 0));
  const angle = 0.45;
  const b = drive(traffic, car(0, 0, 'sedan', 0.5), a.T.h + a.T.wid * Math.sin(angle) / 2 + 0.14, -8);
  b.driver.step(traffic, b, 1 / 120, 0);
  const body = b.driver.trackBody;
  body.attitude.setFromAxisAngle(new Vector3(0, 0, 1), angle);
  const velocity = b.vy;
  traffic.solvePairs();
  assert.equal(b.vy, velocity);
  assert.equal(events.length, 0);
  shiftTraffic(b, 0, -0.12, 0);
  traffic.solvePairs();
  assert.ok(b.vy > 0 && b.driver.air.vy === b.vy);
  assert.ok(body.flight.y - b.T.wid * Math.sin(angle) / 2 >= a.T.h);
  assert.equal(a.driver.position.y, 0);
  const pose = body.flight.clone();
  traffic.solvePairs();
  assert.deepEqual(body.flight, pose);
  assert.deepEqual(b.root.position, pose);
  assert.equal(events.length, 1);
});

test('rear contact on a grade preserves momentum along the road and corrects physical spacing', () => {
  const slope = 0.45;
  const route = {
    ...main,
    sample(z, s) { main.sample(z, s); s.y = z * slope; return s; },
    project(x, z, p) { main.project(x, z, p); p.y = z * slope; return p; },
  };
  const { traffic, car, momentum } = setup(route);
  const a = drive(traffic, car(0, 18)), b = drive(traffic, car(4.5, 6));
  // At this slope the road distance exceeds the combined bumper lengths.
  traffic.solvePairs();
  assert.equal(a.vz, 18); assert.equal(b.vz, 6);
  shiftTraffic(b, 0, -0.35 * slope, -0.35);
  const before = momentum();
  traffic.solvePairs();
  assert.ok(a.vz < b.vz && Math.abs(momentum() - before) < 1e-6);
  assert.ok(a.driver.position.distanceTo(b.driver.position) >= 4.75);
  assert.equal(a.driver.vehicle.vz, a.vz);
  assert.equal(b.driver.vehicle.vz, b.vz);
  assert.ok(!a.air && !b.air);
});

test('a three-high landing separates the entire stack above the tyres of the lowest car', () => {
  for (const reverse of [true, false]) {
    const { traffic, car } = setup();
    const a = drive(traffic, car(0, 12));
    const b = drive(traffic, car(0, 12), a.T.h - 0.04, -3);
    const c = drive(traffic, car(0, 12), a.T.h + b.T.h - 0.09, -6);
    if (reverse) traffic.cars.reverse();
    traffic.solvePairs();
    assert.equal(a.driver.position.y, 0);
    assert.ok(b.driver.position.y >= a.T.h);
    assert.ok(c.driver.position.y >= b.driver.position.y + b.T.h);
    for (const vehicle of [a, b, c]) {
      assert.equal(vehicle.vz, 12);
      assert.equal(vehicle.x, 0);
      assert.ok(!vehicle.taken);
    }
  }
});

test('an airborne sideswipe conserves lateral and vertical momentum, with spin only on contact', () => {
  const { traffic, car, events } = setup();
  const a = drive(traffic, car(0, 15), 2, -4);
  const b = drive(traffic, car(0.5, 15, 'sedan', 1.85), 2.3, -6);
  a.vx = 6; b.vx = -4;
  syncTraffic(a); syncTraffic(b);
  traffic.solvePairs();
  assert.ok(!events.length && a.spin === 0 && b.spin === 0);
  shiftTraffic(b, -0.06, 0, 0);
  traffic.solvePairs();
  assert.ok(a.vx < b.vx && Math.abs(a.vx + b.vx - 2) < 1e-8);
  assert.equal(a.vy, -4); assert.equal(b.vy, -6);
  assert.ok(Math.abs(a.spin) > 0.01 && Math.abs(b.spin) > 0.01);
  assert.ok(b.driver.position.x - a.driver.position.x >= a.T.wid);
  assert.equal(events.length, 1);
});

test('a rigid car on an inverted deck supports a second car from the local road side', () => {
  const { traffic, car } = setup();
  const loop = { kind: 'loop', z0: 0, len: KINDS.loop.len, idx: 0 };
  traffic.net.stuntAt = z => z >= 0 && z < loop.len ? loop : null;
  const z = loop.len / 2;
  const a = drive(traffic, car(z, 0));
  const b = drive(traffic, car(z, 0), a.T.h - 0.04, -5);
  const { N } = a.driver.trackBody.frame;
  assert.ok(N.y < -0.95);
  traffic.launch(a, 0, 0, 0, 0, 0);
  const initial = a.body.pos.clone();
  traffic.solvePairs();
  assert.ok(a.body.pos.distanceTo(initial) < 1e-5);
  assert.ok(b.vy > 0 && b.driver.air.y >= a.T.h);
  assert.equal(a.vy, a.body.vel.y);
  assert.equal(a.yOff, a.root.position.y - a.y);
});
