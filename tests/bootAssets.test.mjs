import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { modelPlanes } from '../src/render/modelPlanes.js';
import { prepareAsset } from '../src/render/prepareAsset.js';
import { buildRanges } from '../src/world/rangeData.js';

test('GLB byte planes restore every model exactly and reject a stale plain response', () => {
  const assets = new URL('../public/assets/', import.meta.url);
  for (const type of ['props','car']) {
    const base = new URL(type+'/', assets);
    for (const file of readdirSync(base).filter(s => s.endsWith('.glb'))) {
      const raw = readFileSync(new URL(file, base));
      const buffer = Uint8Array.from(raw).buffer;
      assert.throws(() => modelPlanes(buffer, false), /format/);
      const packed = modelPlanes(buffer, true);
      assert.throws(() => modelPlanes(packed.slice(0, -4), false), /format/);
      assert.deepEqual(Buffer.from(modelPlanes(packed, false)), raw, file);
    }
  }
});

test('asset workers release resources after success, a blocked script, or a missing reply', async t => {
  const previous = globalThis.Worker;
  t.after(() => {
    if (previous === undefined) delete globalThis.Worker;
    else globalThis.Worker = previous;
  });
  let stopped = 0;
  globalThis.Worker = class { terminate() { stopped++; } };
  assert.equal(await prepareAsset(() => { throw Error('blocked'); }), undefined);
  assert.equal(await prepareAsset(() => new Worker(), 5), undefined);
  for (const event of ['onmessage','onmessageerror','onerror']) {
    const value = await prepareAsset(() => {
      const worker = new Worker();
      queueMicrotask(() => worker[event]({data:42, preventDefault(){}}));
      return worker;
    });
    assert.equal(value, event === 'onmessage' ? 42 : undefined);
  }
  assert.equal(stopped, 4);
});

test('terrain ranges use valid triangle indices and repeatable samples', () => {
  const layers = buildRanges();
  assert.equal(layers.length, 3);
  assert.deepEqual(layers, buildRanges());
  for (const {pos, indices, grain} of layers) {
    assert.equal(pos.length, 3*grain.length);
    assert.equal(indices.length % 3, 0);
    assert.ok(pos.every(Number.isFinite));
    assert.ok(indices.every(id => id < grain.length));
  }
});
