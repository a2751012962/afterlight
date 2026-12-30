import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { RoadNetwork } from '../src/world/roads.js';
import { fixture, airborne } from './trafficFixture.mjs';

function player(opts) {
  const { g } = fixture('sedan', opts);
  g.traffic.scene = new Group();
  g.traffic.clear();
  Object.assign(g, {
    railContact: [0, 0], railT: [-10, -10], sparks: { emit() {} },
    obstacles: { list: [] }, destr: { items: () => [] }, stopEffects() {}, _chainBreak() {},
  });
  return g;
}

function drive(g, ticks, controls) {
  let peak = 0;
  for (let i = 0; i < ticks && !g.fall; i++) {
    g.time += 1 / 120;
    g._physicsStep(1 / 120, { throttle: 0, brake: 0, steer: 0, nitro: 0, ...controls(i) }, 1);
    peak = Math.max(peak, Math.abs(g.routeProj.lateral));
  }
  return peak;
}

test('releasing a short high-speed turn still changes lanes without running onto gravel', () => {
  for (const side of [-1, 1]) for (const speed of [45, 60, 80]) {
    const g = player({ speed });
    const peak = drive(g, 240, i => ({ throttle: 1, steer: i < 48 ? side : 0 }));
    assert.ok(peak < g.route.half + .15, `speed ${speed}, peak ${peak}`);
    assert.ok(g.vehicle.x * side > 3.5 && g.vehicle.vz > speed * .95);
    assert.equal(g.damage, 0);
  }
});

test('a slightly late turn into the opening switchback stays clear of the rail', () => {
  const g = player({ speed: 50 });
  g.net = new RoadNetwork(20261216);
  g.route = g.net.main;
  delete g._pickRoute; // Use the real route selection on the generated course.
  const start = g.route.sample(2441, {});
  g.vehicle.reset(start.x, start.z, 0);
  g.vehicle.u = g.vehicle.vz = 50;
  g._resetContact();
  const peak = drive(g, 312, i => ({ steer: i < 48 ? 0 : -1 }));
  assert.ok(g.routeProj.z > 2540 && peak < 8, `z ${g.routeProj.z}, peak ${peak}`);
  assert.equal(g.damage, 0);
});

test('moderate sideways momentum on a sky jump still allows a clean landing', () => {
  for (const side of [-1, 1]) {
    const g = player({ kind: 'skyjump', phase: .35, x: side * 5.5, speed: 55 });
    g.vehicle.vx = side * 6;
    airborne(g, 4, 3);
    const peak = drive(g, 162, () => ({}));
    // The next kicker can already be lifting the car again by the final tick.
    assert.ok(!g.fall && g.air.landing && g.routeProj.z > 275, `peak ${peak}`);
    assert.ok(g.vehicle.x * side > 5.5 && !g.damage);
  }
});

test('exposed jumps arrest a sideways launch even with the handbrake held', () => {
  for (const kind of ['skyjump', null]) for (const side of [-1, 1]) {
    for (const [offset, handbrake] of [[5.5, false], [5.5, true], [7, false]]) {
      const g = player({ kind, phase: .35, x: side * offset, speed: 55 });
      if (!kind) g.net.surfaceAt = () => 'skyway';
      g.vehicle.vx = side * 12;
      airborne(g, 4, 3);
      const peak = drive(g, 160, () => ({ handbrake }));
      assert.ok(g.air.landing && !g.fall && !g.damage, `${kind} peak ${peak}`);
      assert.ok(peak > offset + .5 && peak < 8.15 && g.vehicle.vz > 48);
    }
  }
});

test('held air steering eases off near an exposed edge and still steers back immediately', () => {
  for (const side of [-1, 1]) for (const level of [0, 2]) {
    const g = player({ kind: 'skyjump', phase: .35, x: side * 6.4, speed: 55 });
    g.skills.lv.aircontrol = level;
    g.vehicle.vx = side * 5;
    airborne(g, 4, 3);
    const peak = drive(g, 78, () => ({ airSteer: side }));
    assert.ok(!g.fall && peak < 8 && g.trackBody.flight, `peak ${peak}`);
    drive(g, 24, () => ({ airSteer: 0 }));
    assert.ok(Math.abs(g.vehicle.vx) < .1, `release ${g.vehicle.vx}`);
    drive(g, 12, () => ({ airSteer: -side }));
    assert.ok(g.vehicle.vx * side < -.5);
    drive(g, 30, () => ({}));
    assert.ok(g.air.landing && !g.fall && !g.damage);
  }
});

test('an open fork preserves lateral movement and steering back in remains unrestricted', () => {
  for (const direction of [-1, 1]) {
    const g = player({ x: 5.5, speed: 55 }), center = player({ speed: 55 });
    if (direction > 0) g.route.railAt = () => [false, true];
    for (const car of [g, center]) {
      car.vehicle.vx = direction * 4;
      drive(car, 24, () => ({ steer: direction }));
    }
    assert.equal(g.vehicle.vx, center.vehicle.vx);
    assert.equal(g.vehicle.psi, center.vehicle.psi);
  }
});

test('handbrake slides keep their angle and sustained outward steering can still hit a rail', () => {
  const edge = player({ x: 5.5, speed: 45 }), center = player({ speed: 45 });
  for (const g of [edge, center]) {
    g.vehicle.vx = 3;
    drive(g, 24, i => ({ steer: 1, handbrake: i < 12 }));
  }
  assert.ok(edge.vehicle.driftMode);
  assert.equal(edge.vehicle.vx, center.vehicle.vx);
  assert.equal(edge.vehicle.psi, center.vehicle.psi);

  const held = player({ speed: 60 });
  drive(held, 360, () => ({ throttle: 1, steer: 1 }));
  assert.ok(held.damage > 0);
});
