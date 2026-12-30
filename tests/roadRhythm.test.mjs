import assert from 'node:assert/strict';
import test from 'node:test';
import { RoadNetwork } from '../src/world/roads.js';

test('a third special theme must wait for an ordinary theme, even across short recoveries', () => {
  const special = new Set(['jumps', 'neon', 'skyway', 'rings', 'stunt']);
  const seen = new Set();
  let pairs = 0;
  for (let seed = 0; seed < 32; seed++) {
    const net = new RoadNetwork(seed);
    net.plan.ensure(120000);
    let last, run = 0;
    for (const { theme, z0 } of net.plan.list) {
      if (!theme) continue;
      assert.notEqual(theme, last);
      last = theme;
      if (special.has(theme)) {
        seen.add(theme);
        run++;
        if (run === 2) pairs++;
        assert.ok(run <= 2, `seed ${seed}: third special theme ${theme} at ${z0}`);
      } else run = 0;
    }
  }
  assert.deepEqual(seen, special);
  assert.ok(pairs > 0);
});

test('stunt pairs have a full straight to recover before the next pair', () => {
  const net = new RoadNetwork(127);
  net.plan.ensure(120000);
  let pairs = 0;
  for (const { pieces } of net.plan.list) {
    if (!pieces) continue;
    for (let i = 1; i < pieces.length; i++) {
      const gap = pieces[i].z0 - pieces[i - 1].z0 - pieces[i - 1].len;
      if (i % 2 === 0) assert.ok(gap >= 300, `only ${gap} m before ${pieces[i].kind}`);
      else {
        assert.ok(gap >= 95 && gap <= 145);
        pairs++;
      }
    }
  }
  assert.ok(pairs > 0);
});

test('reseed and incremental route generation preserve the same theme and stunt sequence', () => {
  const net = new RoadNetwork(12);
  net.plan.ensure(120000);
  const expected = net.plan.list;
  net.reseed(12);
  for (let z = 0; z <= 120000; z += 1000) net.plan.ensure(z);
  assert.deepEqual(net.plan.list, expected);
});
