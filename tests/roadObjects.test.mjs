import test from 'node:test';
import assert from 'node:assert/strict';
import { BoostPads } from '../src/game/boostpads.js';
import { Ramps } from '../src/game/ramps.js';
import { SpeedTraps } from '../src/game/speedtraps.js';
import { Pickups } from '../src/game/pickups.js';
import { Scene, Object3D, Group, Mesh, MeshBasicMaterial } from 'three';

// Exercise the normal update paths without requiring WebGL for the artwork.
for (const [Class, behind, ahead] of [[BoostPads, 60, 600], [Ramps, 80, 650], [SpeedTraps, 60, 900], [Pickups, 80, 420]]) {
  test(Class.name + ' streams both routes, reuses objects and releases retired ones', () => {
    const scene = new Scene();
    const main = { id: 'main', z0: 0, z1: 5000, sample(z, p) { Object.assign(p, { x: 0, y: 0, nx: 1, nz: 0, cos: 1, sin: 0 }); } };
    const alt = { ...main, id: 'alt' };
    const model = Object.assign(Object.create(Class.prototype), {
      live: new Map(), used: new Map(), time: 0, scene, collected: new Set(), pool: { shard: [] },
      lens: new MeshBasicMaterial(), deckMat: {}, mat: {}, tex: { offset: {} },
      _slots(route, from, to, out) {
        assert.deepEqual([from, to], [1000 - behind, 1000 + ahead]);
        out.push({ route, id: route.id, z: 1000, l: 0, type: 'shard' });
      },
      _build() {
        const mesh = new Mesh();
        scene.add(mesh);
        if (Class !== Ramps) return mesh;
        const hoop = new Group();
        scene.add(hoop);
        return { mesh, hoop };
      },
      _get() {
        const mesh = new Group();
        mesh.userData.inner = new Object3D();
        scene.add(mesh);
        return mesh;
      },
    });
    const tick = routes => model.update(0.016, 1000, routes);
    tick([main, alt]);
    const saved = model.live.get('main');
    assert.deepEqual([...model.live.keys()], ['main', 'alt']);
    tick([main]);
    assert.equal(model.live.get('main'), saved);
    assert.equal(model.live.size, 1);
    model.collected.add('main');
    tick(Class === Pickups ? [main] : []);
    assert.equal(model.live.size, 0);
    assert.equal(scene.children.length, 0);
  });
}
