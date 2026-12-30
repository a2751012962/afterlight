import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Scene } from 'three';
import { Pickups } from '../src/game/pickups.js';
import { RoadNetwork } from '../src/world/roads.js';

test('every individual shard and upgrade has a road underneath its spawn point', () => {
  const net = new RoadNetwork(20261216), slots = [];
  Pickups.prototype._slots.call({ net }, net.main, 0, 100000, slots);
  for (const type of ['upgrade', 'shard']) assert.ok(slots.some(p => p.type === type));
  const unsupported = slots.filter(p => net.stuntAt(p.z) || net.gapAt(p.z));
  assert.deepEqual(unsupported.map(p => p.id), []);
});

test('jumping clear of a token or shard leaves it available for a later pass', () => {
  const scene = new Scene(), live = new Map(), got = [];
  const pickups = Object.assign(Object.create(Pickups.prototype), {
    scene, live, collected: new Set(), pool: { shard: [], upgrade: [] },
  });
  for (const [type, y] of [['shard', 0.9], ['upgrade', 1.15]]) {
    const mesh = new Group();
    mesh.position.set(1, y, 0);
    if (type === 'upgrade') mesh.scale.setScalar(1.18);
    scene.add(mesh);
    live.set(type, {id: type, type, mesh, x: 1, zz: 0, y});
  }
  pickups.collect(0, 10, 0, 2.4, 9, 1 / 60, got);
  assert.equal(live.get('shard').mesh.position.x, 1, 'magnet must not pull through a deck');
  pickups.collect(0, 2.5, 0, 2.4, 2.4, 1 / 60, got);
  assert.equal(got.length, 0);
  pickups.collect(0, 1.7, 0, 2.4, 2.4, 1 / 60, got);
  assert.deepEqual(got.map(p => p.id), ['upgrade']);
  pickups.collect(0, 0, 0, 2.4, 2.4, 1 / 60, got);
  assert.deepEqual(got.map(p => p.id), ['shard']);
  assert.equal(scene.children.length, 0);
});
