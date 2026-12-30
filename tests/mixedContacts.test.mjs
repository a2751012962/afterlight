import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { RivalDriver } from '../src/game/rivalDriver.js';
import { syncTraffic } from '../src/game/trafficDriver.js';
import { rivalContact, trafficContact } from '../src/game/vehicleContact.js';
import { fixture, airborne, types } from './trafficFixture.mjs';

function rival(g, z, speed, yaw = 0) {
  const r = {
    active: true, mode: 'race', s: z, lat: 0, targetLat: 0, latV: 0,
    v: speed, hop: 0, hopVy: 0, spec: { name: 'Test' }, flameMat: {},
    model: { root: new Group(), mats: { paint: {} } }, tag: new Group(),
  };
  r.driver = new RivalDriver(g.net, r, g);
  r.driver.vehicle.psi = yaw;
  r.driver.sync(r);
  g.race.on = true;
  g.race.list.push(r);
  return r;
}

// The same order as Game._physicsStep, without advancing tyres or timers.
function solve(g) {
  const touched = g._trafficHits();
  g._syncHull();
  g.race.playerHits(g);
  g._solveTrafficChain(touched);
  g._syncHull();
}

function residual(g, c) {
  let worst = 0;
  const hit = {};
  const racers = [g, ...g.race.list.map(r => r.driver)];
  for (const [i, driver] of racers.entries()) {
    if (trafficContact(driver, c, hit)) worst = Math.max(worst, hit.depth - 0.002);
    for (const r of g.race.list.slice(i)) {
      if (rivalContact(driver, r, hit)) worst = Math.max(worst, hit.depth - 0.002);
    }
  }
  return worst;
}

test('traffic and AI squeezing the player clear every bumper within the same tick', t => {
  let worst = 0, cases = 0, overlaps = 0;
  for (const type of types) for (const sign of [-1, 1]) for (const yaw of [-0.08, 0, 0.08]) {
    for (const slope of [0, 0.12]) for (const count of [1, 2, 6]) for (const reverse of [false, true]) {
      const { g, c } = fixture(type, { slope, speed: 62, trafficSpeed: 62 + sign * 2 });
      c.z = -sign * (2.28 + c.T.len / 2 + 0.075 - 0.14);
      syncTraffic(c);
      rival(g, sign * 4.42, 62 - sign * 2, yaw);
      for (let i = 1; i < count; i++) rival(g, sign * (4.42 + i * 4.53), 62 - sign * 3);
      if (reverse) g.race.list.reverse();
      assert.ok(residual(g, c) > 0.05);
      solve(g);
      const depth = residual(g, c);
      if (depth > 1e-5) overlaps++;
      worst = Math.max(worst, depth);
      assert.ok(!g.rewards && !c.taken && g.damage <= 1);
      assert.ok(c.driver.position.distanceTo(c.root.position) < 1e-7);
      cases++;
    }
  }
  t.diagnostic(JSON.stringify({ cases, overlaps, worst }));
  assert.equal(overlaps, 0);
});

test('high speed four-car packs on mirrored stunt sections separate without a position jump', t => {
  let runs = 0, overlaps = 0, worstTravel = 0, worstDepth = 0;
  for (const kind of ['loop', 'helix', 'tube', 'wallride', 'tiltloop', 'corkscrew']) {
    for (const idx of [0, 1]) for (const type of types) for (const sign of [-1, 1]) {
      const { g, c } = fixture(type, { kind, idx, speed: 86, trafficSpeed: 86 + sign * 4 });
      const z = c.z, stretch = g.trackBody.frame.stretch;
      c.z -= sign * (2.28 + c.T.len / 2 + 0.075 - 0.15) / stretch;
      syncTraffic(c);
      const a = rival(g, z + sign * 4.42 / stretch, 86 - sign * 3);
      const b = rival(g, z + sign * 8.9 / stretch, 86 - sign * 4);
      if (idx) g.race.list.reverse();
      const positions = [g.trackBody.frame.position, c.driver.position, a.driver.position, b.driver.position];
      const before = positions.map(p => p.clone());
      const tangents = [g, c.driver, a.driver, b.driver].map(d => d.trackBody.frame.T.clone());
      const h1 = {}, h2 = {}, h3 = {};
      assert.ok(trafficContact(g, c, h1) && rivalContact(g, a, h2) && rivalContact(a.driver, b, h3), kind);
      solve(g);
      assert.ok(!c.taken && !g.rewards && a.driver && b.driver);
      const travel = Math.max(...positions.map((p, i) => p.distanceTo(before[i])));
      const depth = residual(g, c);
      if (depth > 1e-5) overlaps++;
      worstDepth = Math.max(worstDepth, depth);
      // Curvature compresses the inner corners, especially on the truck.
      // Bound total travel by the three measured contact depths.
      assert.ok(travel <= h1.depth + h2.depth + h3.depth, kind);
      const masses = [g.vehicle.p.mass, c.T.mass, a.driver.vehicle.p.mass, b.driver.vehicle.p.mass];
      // Compare longitudinal corrections along each car's local tangent.
      const drift = positions.reduce((sum,p,i) =>
        sum + p.clone().sub(before[i]).dot(tangents[i]) * masses[i], 0);
      const centreShift = Math.abs(drift) / masses.reduce((sum,m) => sum+m);
      assert.ok(centreShift < 0.01, kind + ' centre shift ' + centreShift);
      worstTravel = Math.max(worstTravel, travel);
      runs++;
    }
  }
  t.diagnostic(JSON.stringify({ runs, overlaps, worstTravel, worstDepth }));
  assert.equal(overlaps, 0);

});

test('a late AI correction cannot push the player through a previously clear traffic bumper', () => {
  for (const type of types) for (const sign of [-1, 1]) {
    const { g, c } = fixture(type, { speed: 45, trafficSpeed: 45 });
    c.z = -sign * (2.28 + c.T.len / 2 + 0.075 + 0.01);
    syncTraffic(c);
    rival(g, sign * 4.35, 45);
    assert.equal(trafficContact(g, c, {}), false);
    solve(g);
    assert.equal(residual(g, c), 0, type);
    assert.ok(!g.rewards && !g.damage && !c.taken);
  }
});

test('a glancing landing can touch both roofs without a bonus, damage or KO', () => {
  for (const sign of [-1, 1]) for (const vy of [-0.5, -2]) {
    const { g, c } = fixture('hatch', { speed: 48, trafficSpeed: 48 });
    c.x = sign * 1.05;
    syncTraffic(c);
    const r = rival(g, 0, 48, sign * 0.025);
    r.driver.vehicle.x = -sign * 1.05;
    r.driver.sync(r);
    airborne(r.driver, c.T.h - 1.14, 0);
    r.driver.publish(r);
    airborne(g, c.T.h - 0.01, vy);
    assert.ok(trafficContact(g, c, {}) && rivalContact(g, r, {}));
    solve(g);
    g.skills._flyover(g, g.air);
    assert.equal(residual(g, c), 0);
    assert.equal(g.run.nitro, 0);
    assert.ok(!g.rewards && !c.taken && !g.damage && r.mode === 'race');
    // With a new jump and real clearance both targets remain eligible.
    g.air.t0++;
    airborne(g, c.T.h + 0.1, -1);
    g.skills._flyover(g, g.air);
    assert.equal(g.run.nitro, 28);
  }
});

test('a detached AI chassis remains solid during a mixed squeeze without a second reward', t => {
  let worst = 0, cases = 0;
  for (const type of types) for (const sign of [-1, 1]) {
    const { g, c } = fixture(type, { speed: 60, trafficSpeed: 60 });
    c.z = -sign * (2.28 + c.T.len / 2 + 0.075 - 0.18);
    syncTraffic(c);
    const r = rival(g, sign * 4.34, 60);
    g.race.takedown(r, g, '', 0, 60);
    r.body.vel.set(0, 0, 60);
    r.body.w.set(0, 0, 0);
    solve(g);
    worst = Math.max(worst, 2.28 + r.body.h.z - sign * (r.body.pos.z - g.vehicle.z));
    assert.equal(trafficContact(g, c, {}), false);
    assert.equal(r.mode, 'down');
    assert.ok(!g.rewards && !g.damage);
    cases++;
  }
  t.diagnostic(JSON.stringify({ wreckSqueezes: cases, worst }));
  assert.ok(worst < 1e-5);
});

test('a boosted direct hit still scores once after a protected secondary push', () => {
  const { g, c } = fixture('sedan', { speed: 80, trafficSpeed: 80 });
  g.rammer = true;
  c.z = -8;
  syncTraffic(c);
  const r = rival(g, 4.5, 62);
  assert.ok(g.race._playerHit(r, g, true));
  assert.equal(g.rewards, 0);
  assert.equal(r.mode, 'race');
  assert.equal(rivalContact(g, r, {}), false);
  g.vehicle.vz = 82;
  r.driver.vehicle.vz = 58;
  r.driver.vehicle.z = g.vehicle.z + 4.45;
  r.driver.sync(r);
  solve(g);
  assert.equal(g.rewards, 1);
  assert.equal(r.mode, 'down');
  for (let i = 0; i < 3; i++) solve(g);
  assert.equal(g.rewards, 1);
});
