import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { TRAFFIC_TYPES } from '../src/game/traffic.js';
import { syncTraffic } from '../src/game/trafficDriver.js';
import { trafficContact } from '../src/game/vehicleContact.js';
import { fixture, airborne, types } from './trafficFixture.mjs';

const dt = 1 / 120;

test('a boosted flyover scores once, never as a side squeeze or impact', () => {
  for (const type of types) {
    const { g, c } = fixture(type, { offset: -9, speed: 100, trafficSpeed: 12 });
    g.rammer = true;
    g.skills.lv = { jump: 1, spikes: 1 };
    airborne(g, c.T.h + 1, -2);
    for (let i = 0; i < 26; i++) {
      c.driver.step(g.traffic, c, dt, 12);
      g.routeProj = g.trackBody.step(g, g.routeProj, dt, {}, {});
      g._trafficHits();
      g._nearMisses();
      g.skills._flyover(g, g.air);
    }
    assert.ok(g.vehicle.z > c.z + 7 && g.air.y > c.T.h, type);
    assert.equal(g.skills.flyN, 1, type);
    assert.equal(g.run.nitro, 14);
    assert.equal(g.run.nearMisses, 0);
    assert.ok(!c.taken && !c.free && !g.rewards && !g.damage, type);
  }
});

test('a descending car can skim the hood or trunk without touching the cabin', () => {
  for (const [type, offset, hood] of [['hatch', 3.3, 0.95], ['sedan', -4, 0.95], ['van', 4.1, 1.2], ['truck', 5.5, 2.65]]) {
    const { g, c } = fixture(type, { offset });
    g.rammer = true;
    airborne(g, hood + 0.01, -13);
    assert.equal(g._trafficHits(), false, type);
    assert.equal(g.air.vy, -13);
    assert.ok(!c.taken && !g.rewards && !g.damage);
    airborne(g, hood - 0.01, -13);
    g._trafficHits();
    assert.equal(g.rewards, 1, type);
    assert.ok(c.taken && g.air.vy > 0);
  }
});

test('a one-centimetre lateral clearance stays a near miss, even under boost', () => {
  for (const type of types) {
    const x = 0.99 + TRAFFIC_TYPES[type].wid / 2 + 0.01;
    const { g, c } = fixture(type, { offset: -9, x, speed: 95, trafficSpeed: 10 });
    g.nitroOn = g.rammer = true;
    for (let i = 0; i < 28; i++) {
      g.vehicle.z += g.vehicle.vz * dt;
      g._syncHull();
      c.driver.step(g.traffic, c, dt, 10);
      assert.equal(g._trafficHits(), false, type);
      g._nearMisses();
    }
    assert.equal(g.run.nearMisses, 1, type);
    assert.ok(!g.rewards && !g.damage && !c.taken && !c.free);
  }
});

test('side pass cutoffs use the physical bumper width on both sides and in both directions', () => {
  const errors = [];
  for (const type of types) for (const dir of [1, -1]) for (const side of [1, -1]) {
    for (const margin of [-0.01, 0.01]) {
      const gap = (dir < 0 ? 1.2 : 1.9) + margin;
      const x = side * (0.99 + TRAFFIC_TYPES[type].wid / 2 + gap);
      const { g, c } = fixture(type, { offset: -10, x, speed: 100 });
      c.dir = dir;
      c.driver.vehicle.psi = dir < 0 ? Math.PI : 0;
      c.vz = dir * 36;
      for (let i = 0; i < 48; i++) {
        g.vehicle.z += g.vehicle.vz * dt;
        c.z += c.vz * dt;
        syncTraffic(c);
        g._syncHull();
        assert.equal(g._trafficHits(), false, type);
        g._nearMisses();
      }
      if (g.run.nearMisses !== Number(margin < 0)) errors.push({ type, dir, x, gap });
    }
  }
  assert.deepEqual(errors, []);
});

test('soft roof contact cannot turn into a clean flyover after separation', () => {
  for (const type of types) for (const loop of [false, true]) {
    const { g, c } = fixture(type, { loop });
    airborne(g, c.T.h - 0.01, -0.5);
    assert.ok(g._trafficHits(), type);
    g._syncHull();
    assert.ok(g.air.y > c.T.h && !trafficContact(g, c, {}), type);
    g.skills._flyover(g, g.air);
    assert.equal(g.skills.flyN || 0, 0, type);
    assert.ok(!g.run.nitro && !g.damage && !g.rewards && !c.taken, type);
    g.air.t0++;
    airborne(g, c.T.h + 0.5, -0.5);
    g.skills._flyover(g, g.air);
    assert.equal(g.skills.flyN, 1, type);
  }
});

test('soft wheel contact supports the player on slopes and inverted roofs without a KO', () => {
  for (const opts of [{ slope: 0.1 }, { slope: -0.07 }, { loop: true }]) {
    for (const type of types) {
      const { g, c } = fixture(type, opts);
      g.rammer = true;
      if (opts.loop) assert.ok(g.trackBody.frame.N.y < -0.99);
      airborne(g, c.T.h - 0.015, -1.5);
      assert.ok(g._trafficHits(), type);
      g._syncHull();
      assert.ok(g.air.y >= c.T.h && Math.abs(g.air.vy) < 1e-6, type);
      assert.equal(trafficContact(g, c, {}), false);
      assert.ok(!c.taken && !c.free && !g.rewards && !g.damage, type);
    }
  }
});

test('flyovers ignore a separate deck under a jump but allow high jumps on the same deck', () => {
  for (const loop of [false, true]) for (const rival of [false, true]) {
    const { g, c, r } = fixture('sedan', { loop });
    const target = rival ? r : c;
    if (rival) {
      g.traffic.cars.length = 0;
      r.model = { root: new Group() };
      g.race.on = true;
      g.race.list.push(r);
    }
    const f = g.trackBody.frame;
    airborne(g, 3, -1);
    target.driver.position.copy(f.position).addScaledVector(f.N, -18);
    g.skills._flyover(g, g.air);
    assert.equal(g.skills.flyN || 0, 0);
    airborne(g, 21, -1);
    target.driver.position.copy(f.position);
    g.skills._flyover(g, g.air);
    assert.equal(g.skills.flyN, 1);
  }
});

test('a pass on an inverted loop follows world positions even if route progress differs', () => {
  for (const cross of [false, true]) {
    const { g, c } = fixture('sedan', { loop: true, speed: 85 });
    const f = g.trackBody.frame;
    airborne(g, 0.25, 0);
    for (let i = -8; i <= 8; i++) {
      g.vehicle.z = c.z + (cross ? 0 : i);
      g.trackBody.flight.copy(f.position).addScaledVector(f.N, 0.25)
        .addScaledVector(f.right, 2.15).addScaledVector(f.T, cross ? i : -Math.abs(i));
      assert.equal(trafficContact(g, c, {}), false);
      g._nearMisses();
    }
    assert.equal(g.run.nearMisses, Number(cross));
  }
});

test('a flying player can land on an AI roof despite a distant route projection', () => {
  for (const loop of [false, true]) for (const offset of [0, 20]) {
    const { g, r } = fixture('sedan', { loop });
    g.vehicle.z += offset;
    airborne(g, 1.15, -0.5);
    assert.ok(!g.race._playerHit(r, g));
    airborne(g, 1.13, -0.5);
    assert.ok(g.race._playerHit(r, g), 'missed roof at route offset ' + offset);
    assert.ok(g.air.y >= 1.14 && g.air.vy === 0);
    assert.equal(r.flownT, g.air.t0);
    assert.ok(!g.rewards && !g.damage && r.mode === 'race');
  }
});

test('a glancing contact invalidates only that pass, even after the cars separate', () => {
  for (const type of types) {
    const x = 0.99 + TRAFFIC_TYPES[type].wid / 2;
    const { g, c } = fixture(type, { x: x - 0.01, speed: 90 });
    assert.ok(g._trafficHits(), type);
    for (const z of [1, 4, 8, 14]) {
      g.vehicle.z = z;
      g._syncHull();
      g._nearMisses();
    }
    assert.equal(g.run.nearMisses, 0);
    assert.ok(!c.taken && !g.rewards, type);
    g.vehicle.x = x + 0.1;
    for (let z = -14; z <= 14; z++) {
      g.vehicle.z = z;
      g._syncHull();
      assert.equal(g._trafficHits(), false, type);
      g._nearMisses();
    }
    assert.equal(g.run.nearMisses, 1, type);
  }
});

test('hard roof impact pays once across repeated collision passes and flyover checks', () => {
  for (const type of types) {
    const { g, c } = fixture(type, { x: 0.72 });
    airborne(g, c.T.h - 0.05, -12);
    g._trafficHits();
    assert.ok(c._bodyLive && c.body.vel.y < 0 && g.air.vy > 0, type);
    for (let i = 0; i < 4; i++) {
      g._trafficHits(i % 2 === 0);
      g.skills._flyover(g, g.air);
    }
    assert.equal(g.rewards, 1, type);
    assert.equal(g.run.nitro, 0);
  }
});

test('roof bounce cannot farm nitro by landing twice during the same jump', () => {
  const { g, c } = fixture('van');
  g.skills.lv.roofbounce = 1;
  for (const t0 of [1, 1, 2]) {
    g.air.t0 = t0;
    airborne(g, c.T.h - 0.025, -13);
    g._trafficHits();
    g.skills._flyover(g, g.air);
    assert.equal(g.run.nitro, t0 * 8);
    assert.ok(!g.rewards && !g.damage && !c.taken);
  }
});

test('when both cars are flying, roof support exchanges momentum with the lower vehicle', () => {
  for (const type of types) for (const trafficAbove of [true, false]) {
    const { g, c } = fixture(type);
    const upper = trafficAbove ? c.driver : g, lower = trafficAbove ? g : c.driver;
    airborne(lower, 2, -2);
    airborne(upper, 2 + (trafficAbove ? 1.14 : c.T.h) - 0.02, -6);
    c.driver.publish(c);
    const momentum = () => g.vehicle.p.mass * g.air.vy + c.T.mass * c.vy;
    const before = momentum();
    assert.ok(g._trafficHits());
    g._syncHull();
    assert.ok(lower.air.vy < -2 && upper.air.vy > lower.air.vy, type);
    assert.ok(Math.abs(momentum() - before) < 1e-6, type);
    assert.equal(trafficContact(g, c, {}), false);
    assert.ok(!g.rewards && !g.damage && !c.taken);
  }
});

test('traffic landing on a boosted player or a rival cannot count as player ramming', () => {
  for (const type of types) for (const player of [true, false]) {
    const { g, c, r } = fixture(type, { offset: -0.6, trafficSpeed: 10, speed: 84 });
    g.rammer = true;
    const lower = player ? g : r.driver;
    const hit = () => player ? g._trafficHits() : g.race._trafficHits(r, g);
    airborne(c.driver, 1.15, -11);
    c.driver.publish(c);
    hit();
    assert.equal(c.vy, -11);
    airborne(c.driver, 1.12, -11);
    c.driver.publish(c);
    hit();
    assert.ok(c.driver.air.y >= 1.14 && c.vy > 0, type);
    assert.equal(trafficContact(lower, c, {}), false);
    assert.equal(lower.vehicle.vz, 84);
    assert.ok(!g.rewards && !g.damage && !c.taken && r.mode === 'race');
  }
});

test('a rival can clear and then land on traffic without awarding the player', () => {
  for (const type of types) for (const vy of [-1.5, -12]) {
    const { g, c, r } = fixture(type, { slope: 0.08 });
    airborne(r.driver, c.T.h + 0.01, vy);
    r.driver.publish(r);
    g.race._trafficHits(r, g);
    assert.equal(r.hopVy, vy);
    airborne(r.driver, c.T.h - 0.01, vy);
    r.driver.publish(r);
    g.race._trafficHits(r, g);
    assert.ok(r.hop >= c.T.h && r.hopVy >= 0, type);
    assert.equal(trafficContact(r.driver, c, {}), false);
    assert.ok(!g.rewards && !g.damage && !c.taken && r.mode === 'race');
  }
});
