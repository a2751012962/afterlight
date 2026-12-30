import test from 'node:test';
import assert from 'node:assert/strict';
import { DoubleSide, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { KINDS, buildTracks, trackSteps, stuntTable, stuntPose, trackPoint } from '../src/world/stunts.js';
import { RoadNetwork } from '../src/world/roads.js';
import { buildRouteChunk } from '../src/world/roadmesh.js';
import { CHUNK, World } from '../src/world/world.js';

test('the asphalt continues right up to a deck starting just inside the chunk', () => {
  const net = new RoadNetwork(127);
  net.plan.ensure(120000);
  const start = net.plan.list.find(s => s.theme === 'stunt').z0;
  const mats = { asphalt: new MeshBasicMaterial() }, objects = [];
  buildRouteChunk({ net, ctx: { structs: [] } }, net.main, start - 0.25, start + CHUNK - 0.25, mats, objects);
  const asphalt = objects.find(o => o.mesh.material === mats.asphalt);
  assert.ok(asphalt);
  const p = asphalt.geo.attributes.position;
  assert.ok(Math.abs((p.getZ(p.count - 1) + p.getZ(p.count - 2)) / 2 - start) < 0.005);
});

test('long stunt sections can be interleaved without changing their geometry', () => {
  const net = new RoadNetwork(509692539);
  const materials = {};
  for (const name of ['stunt','neon','skyway','under','rail','glass','steel']) materials[name] = new MeshBasicMaterial();
  // A piece belongs to its starting chunk, even when later chunks overlap it.
  const pieces = net.stuntsNear(0, 120000).filter(p => p.len >= 600).slice(0, 2);
  assert.equal(pieces.length, 2);
  const jobs = pieces.reverse().map(piece => {
    const objects = [], start = Math.floor(piece.z0 / CHUNK) * CHUNK;
    return {start,objects,job:trackSteps(net,start,start+CHUNK,objects,materials)};
  });
  for (let i=0;i<10;i++) for (const {job} of jobs) assert.equal(job.next().done,false);
  for (const {start,objects,job} of jobs) {
    for (const _ of job) { /* finish remaining batches */ }
    const ref = [];
    buildTracks(net,start,start+CHUNK,ref,materials);
    assert.ok(objects.length && objects.length === ref.length);
    objects.forEach(({geo},i)=>{
      assert.deepEqual(geo.index.array,ref[i].geo.index.array);
      for (const name in geo.attributes) assert.deepEqual(geo.attributes[name].array,ref[i].geo.attributes[name].array);
    });
  }
});

function meshFor(kind) {
  const net = new RoadNetwork(127);
  const p = net.stuntsNear(0, 220000).find(piece => piece.kind === kind);
  const materials = {}, objects = [];
  for (const name of ['stunt', 'under', 'glass', 'rail', 'steel']) {
    materials[name] = new MeshBasicMaterial({ side: DoubleSide });
  }
  buildTracks(net, p.z0, p.z0 + p.len, objects, materials);
  for (const {mesh} of objects) mesh.updateMatrixWorld();
  const get = name => objects.find(o => o.mesh.material === materials[name]).mesh;
  return {net, p, get};
}

test('the rendered takeoff and landing edges coincide with the start and end of free flight', () => {
  const ray = new Raycaster(), pose = {};
  ray.far = 0.4;
  for (const kind of ['stairs', 'skyjump', 'gaploop']) {
    const { net, p, get } = meshFor(kind);
    const solid = stuntTable(kind).solid;
    for (let i = 1; i < solid.length; i++) {
      if (solid[i-1] === solid[i]) continue;
      const boundary = solid[i] ? i : i - 1;
      for (const offset of [-0.1, 0.1]) {
        const z = p.z0 + p.len * boundary / (solid.length - 1) + offset;
        stuntPose(net, z, 3, pose);
        ray.ray.origin.copy(pose).addScaledVector(pose.N, 0.2);
        ray.ray.direction.copy(pose.N).negate();
        assert.equal(ray.intersectObject(get('stunt')).length > 0, !pose.air, kind + ' near ' + boundary);
      }
    }
  }
});

test('glass stays outside the truss and the full width of the underside', () => {
  for (const kind of ['tube', 'halfpipe']) {
    const { net, p, get } = meshFor(kind);
    const mesh = get('glass'), pos = mesh.geometry.attributes.position;
    const point = new Vector3(), pr = {}, radius = KINDS[kind].axis;
    for (let i = 0; i < pos.count; i++) {
      point.fromBufferAttribute(pos, i).add(mesh.position);
      net.main.project(point.x, point.z, pr);
      const radial = Math.hypot(point.y - pr.y - radius, pr.lateral);
      assert.ok(radial > Math.hypot(radius + 0.8, 10) + 0.5, kind);
    }
  }
});

test('an approach bend cannot steer the projected road underneath a stunt', () => {
  const net = new RoadNetwork(20261216);
  const sample = {};
  for (const p of net.stuntsNear(0, 120000)) {
    for (const z of [p.z0, p.z0 + 20, p.z0 + p.len]) {
      net.main.sample(z, sample);
      assert.equal(sample.k, 0, p.kind + ' at ' + z);
    }
  }
});

test('long stunt sections keep their mesh loaded up to and beyond each exit', () => {
  const net = new RoadNetwork(127);
  net.plan.ensure(120000);
  const courses = net.plan.list.filter(s => s.pieces);
  assert.ok(courses.length);
  const world = Object.assign(Object.create(World.prototype), { net, behind: 260, ahead: 900 });
  for (const sec of courses) {
    assert.ok(sec.z1 - sec.z0 >= 6400 && sec.z1 - sec.z0 <= 8200);
    assert.ok(sec.pieces.length >= 8);
    for (const p of sec.pieces) {
      const [first] = world._wanted(p.z0 + p.len + 50);
      assert.ok(first <= Math.floor(p.z0 / CHUNK), p.kind);
    }
  }
  const p = courses.flatMap(s => s.pieces).find(p => p.len >= 600);
  const z = p.z0 + p.len - 10;
  world.chunks = new Map();
  const [first, last] = world._wanted(z);
  for (let ci = first + 1; ci <= last; ci++) world.chunks.set(ci, {});
  assert.equal(world.isReady(z), false);
  world.chunks.set(first, {});
  assert.equal(world.isReady(z), true);
});

test('both edges of each deck progress forward with no folded faces or sharp frame changes', () => {
  for (const kind of Object.keys(KINDS)) for (const side of [1, -1]) {
    const { P, T, N, S } = stuntTable(kind, side);
    const step = S / (T.length / 3 - 1);
    const prevT = new Vector3(), prevN = new Vector3(), prevA = new Vector3(), prevP = new Vector3();
    const t = new Vector3(), n = new Vector3(), a = new Vector3(), p = new Vector3();
    for (let i = 0; i < T.length; i += 3) {
      t.fromArray(T, i); n.fromArray(N, i); p.fromArray(P, i); a.crossVectors(t, n);
      if (i) {
        const label = kind + ' at ' + i / 3;
        assert.ok(t.angleTo(prevT) / step < 0.065, 'bend ' + label);
        assert.ok(n.angleTo(prevN) / step < 0.065, 'roll ' + label);
        const forward = prevP.sub(p).negate().dot(t);
        const outer = 10 * Math.abs(prevA.sub(a).dot(t));
        assert.ok(forward - outer > 0.35 * step, 'fold ' + label);
      }
      prevT.copy(t); prevN.copy(n); prevP.copy(p); prevA.copy(a);
    }
  }
});

test('loop approaches clear the returning deck and the overhead support frame', () => {
  for (const kind of ['loop', 'loop2', 'megaloop', 'tiltloop', 'gaploop']) {
    const { P, S } = stuntTable(kind);
    const n = P.length / 3 - 1;
    for (let i = 0; i <= n; i += 3) {
      for (let j = i + Math.ceil(42 * n / S); j <= n; j += 3) {
        const d = Math.hypot(P[3*i]-P[3*j], P[3*i+1]-P[3*j+1], P[3*i+2]-P[3*j+2]);
        assert.ok(d > 21.5, kind + ' clearance ' + d);
      }
    }
  }
});

test('the world frame measures travel and curvature on the rendered lane, including bends and grades', () => {
  const net = new RoadNetwork(127);
  net.plan.ensure(220000);
  const seen = new Set();
  const before = new Vector3(), after = new Vector3(), across = new Vector3(), pose = {};
  for (const p of net.stuntsNear(0, 220000)) {
    if (seen.has(p.kind)) continue;
    seen.add(p.kind);
    for (let i = 1; i < 150; i++) {
      const z = p.z0 + p.len * i / 150;
      stuntPose(net, z, 5, pose);
      trackPoint(net.main, p, z - 0.25, 5, 0, before);
      trackPoint(net.main, p, z + 0.25, 5, 0, after);
      trackPoint(net.main, p, z, 6, 0, across);
      assert.ok(Math.abs(2 * after.distanceTo(before) - pose.stretch) < 0.03, p.kind);
      assert.ok(after.sub(before).angleTo(pose.T) < 0.02, p.kind);
      assert.ok(Math.abs(across.sub(pose).dot(pose.N)) < 0.002, p.kind);
      assert.ok(Math.abs(pose.curvature) < 0.1, p.kind);
      if (pose.N.y < -0.7) assert.ok(9.81 * pose.N.y + 40 ** 2 * pose.curvature > 0, p.kind);
    }
  }
  assert.equal(seen.size, Object.keys(KINDS).length);
});
