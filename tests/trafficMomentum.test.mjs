import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from 'three';
import { Rivals } from '../src/game/rivals.js';
import { Traffic } from '../src/game/traffic.js';

const dt = 1 / 120;
const main = {
  z0: -100, z1: 500, half: 7, shoulder: 2, spec: { lanes: 4, laneW: 3.5, twoWay: true },
  sample(z, s) { return Object.assign(s, { x: 0, y: 0, z, nx: -1, nz: 0, sin: 0, cos: 1 }); },
  project(x, z, p) { return Object.assign(p, { y: 0, z, lateral: -x, sin: 0, cos: 1 }); },
};
const net = { main, gapAt: () => null, stuntAt: () => null };

function setup(dir = 1) {
  const scene = new Scene(), traffic = new Traffic(scene, net), race = new Rivals(scene, net, []);
  const c = Object.assign(traffic._take('sedan'), {
    z: 0, zr: 0, route: main, dir, l: 0, lTarget: 0, v: 20, cruise: 20, yawOff: 0, yOff: 0,
    roll: 0, pitchA: 0, spin: 0, crashT: 0
  });
  traffic._place(c); traffic.cars.push(c);
  const r = { s: -4.3, lat: 0, latV: 0, v: 20, hop: 0 };
  race._place(r);
  const g = { traffic, boss: {}, destr: { items: () => [] }, _sparks() {} };
  return { traffic, c, r, race, g };
}

test('traffic brakes for a slower car ahead, but not for opposing traffic, the next lane or a jump', () => {
  for (const [dir, x, y, vz, brake] of [
    [1, 0, 0, 5, true], [-1, 0, 0, -5, true], [-1, 0, 0, 55, false],
    [1, 0, 1.55, 5, false], [1, 2.25, 0, 5, false], [1, 0, -2, 5, false],
  ]) {
    const { c, traffic } = setup(dir);
    traffic.update(dt, { x, z: 12 * dir, vx: 0, vz }, y);
    assert.equal(c.v < 20, brake, JSON.stringify({ dir, x, y, vz }));
    assert.equal(Math.sign(c.vz), dir);
  }
});

test('free and tumbling traffic keep their current route coordinates', () => {
  for (const launched of [false, true]) {
    const { c, traffic } = setup();
    if (launched) traffic.launch(c, 5, 25, 6, 0, 0);
    else traffic.knock(c, 5, 5, 0);
    traffic.update(dt, { x: 30, z: 0, vx: 0, vz: 0 });
    assert.ok(c.z > 0 && c.x > 0);
    assert.equal(c.zr, c.z);
    assert.equal(c.l, -c.x);
  }
});

test('AI corrects a receding overlap without adding energy or a takedown', () => {
  const { c, r, race, g } = setup();
  g.traffic.knock(c, 0, 5, 0);
  race._trafficHits(r, g);
  assert.ok(!c.taken && c.vz === 25 && r.v === 20);
  assert.ok(c.z - r.zw >= 4.55);
});

test('AI uses signed free-body velocity and conserves longitudinal momentum', () => {
  for (const speed of [-25, 15]) {
    const { c, r, race, g } = setup();
    g.traffic.knock(c, 0, speed - 20, 0);
    const momentum = () => c.vz * c.T.mass + r.v * 1420;
    const before = momentum(); race._trafficHits(r, g);
    assert.ok(Math.abs(momentum() - before) < 1e-6);
    assert.ok(c.vz > r.v);
    assert.equal(!!c.taken, speed < 0);
  }
});

test('AI ignores traffic above its roof and can clear traffic below', () => {
  for (const [hop, yOff] of [[0, 2], [1.6, 0]]) {
    const { c, r, race, g } = setup(-1);
    r.hop = hop; c.yOff = yOff; race._place(r);
    race._trafficHits(r, g);
    assert.ok(!c.taken && !c.free && r.v === 20);
  }
});

test('an oncoming car cannot tunnel through a fast rival in a 100 ms frame', () => {
  const { c, r, race, g } = setup(-1);
  Object.assign(r, { active: true, model: { root: { visible: true } }, s: -5, v: 90 });
  race.list.push(r);
  g.vehicle = { x: 100, z: 0, vx: 0, vz: 0 }; g.run = {};
  for (let i = 0; i < 12; i++) {
    g.traffic.update(dt, g.vehicle);
    race.playerHits(g, dt);
  }
  assert.ok(c.taken && c._bodyLive && c.z > r.zw);
});
