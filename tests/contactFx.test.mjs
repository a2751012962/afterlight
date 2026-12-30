import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { airborne, fixture } from './trafficFixture.mjs';
import { MetalSparks } from '../src/render/particles.js';
import { SkidMarks } from '../src/render/skidMarks.js';

test('sliding rear wheels lay two distinct strips on a slope without bridging jumps', () => {
  const { g } = fixture('sedan', { slope: .1 });
  const v = g.vehicle;
  const marks = new SkidMarks(new Scene());
  function step(z) {
    v.z = z;
    g.routeProj = g._pickRoute(0, z);
    g.trackBody.syncContact(g);
    marks.sample(g);
  }
  step(0); step(1);
  assert.equal(marks.mesh.visible, false);
  v.drifting = true; v.slipR = .38;
  step(2); step(3);
  const geo = marks.mesh.geometry, p = geo.attributes.position;
  assert.equal(geo.drawRange.count, 12);
  const sides = new Set();
  for (let i = 0; i < 8; i++) {
    sides.add(Math.sign(p.getX(i)));
    assert.ok(Math.abs(Math.abs(p.getX(i)) - .84) < .24);
    const gap = p.getY(i) - p.getZ(i)*.1;
    assert.ok(gap > 0 && gap < .04);
  }
  assert.equal(sides.size, 2);
  g.air.y = 1; step(4);
  g.air.y = 0; step(5); step(100);
  assert.equal(geo.drawRange.count, 12);
  step(101);
  assert.equal(geo.drawRange.count, 24);
  marks.update(25);
  assert.equal(marks.mesh.visible, false);
});

test('airborne bumper sparks rise with the car while guardrail contact stays at beam height', () => {
  const { g } = fixture('sedan');
  g.metalSparks = new MetalSparks(new Scene());
  airborne(g, .7, 1);
  const { origin } = g.metalSparks.mesh.geometry.attributes;
  g._metalContact(.99, .58, 2.28, .5, -1, 0, 'rail');
  assert.ok(Math.abs(origin.getY(0) - .58) < 1e-5);
  g.metalSparks.clear();
  g._metalContact(0, .6, 1.5, .5, 0, -1);
  assert.ok(Math.abs(origin.getY(0) - 1.3) < 1e-5);
});

test('scraping throws streaks away from either rail without replaying the clang', () => {
  const { g } = fixture('sedan');
  g.audio.metalHit = () => assert.fail('impact cue during a scrape');
  g.metalSparks = new MetalSparks(new Scene());
  for (const side of [1, -1]) {
    g.metalSparks.clear();
    g._metalContact(side*9, .54, 0, .8, -side, 0, 'scrape');
    const geo = g.metalSparks.mesh.geometry;
    assert.ok(geo.instanceCount > 0);
    for (let i=0; i<geo.instanceCount; i++) assert.ok(geo.attributes.velocity.getX(i)*side < 0);
  }
});

test('a steel frame throws hot streaks, a breakaway hoop does not', t => {
  const { g } = fixture('sedan');
  airborne(g, 1, 2);
  t.mock.method(Math, 'random', () => .75);
  g.debris = null;
  const hits = [];
  g.audio.metalHit = k => hits.push(k);
  g.metalSparks = new MetalSparks(new Scene());
  const point = new Vector3(1, 2, 3);
  g._breakFrame(point, false);
  assert.equal(hits.length, 0);
  g._breakFrame(point, true);
  assert.equal(hits.length, 1);
  assert.ok(hits[0] > 0 && hits[0] <= 1);
  assert.ok(g.metalSparks.mesh.visible);
  const { origin, velocity } = g.metalSparks.mesh.geometry.attributes;
  assert.deepEqual(new Vector3().fromBufferAttribute(origin, 0), point);
  assert.ok(Math.abs(velocity.getX(0)) > 1);
  g.metalSparks.update(1);
  assert.equal(g.metalSparks.mesh.visible, false);
});
