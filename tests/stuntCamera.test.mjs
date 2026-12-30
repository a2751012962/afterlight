import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { CameraRig } from '../src/game/camera.js';
import { Progress } from '../src/game/progression.js';
import { Game } from '../src/game/game.js';
import { RoadNetwork } from '../src/world/roads.js';
import { KINDS, stuntPose, stuntTable } from '../src/world/stunts.js';
import { Terrain } from '../src/world/terrain.js';

const dt = 1 / 60;
function drive() {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 6000);
  const rig = new CameraRig(camera);
  const car = { pos: new THREE.Vector3(), vehicle: { psi: 0, vx: 0, vz: 60, u: 60, ax: 0 } };
  const opts = { speed: 60, groundAt: () => 0, ceilingAt: () => null };
  const step = () => { rig.update(dt, car, opts); camera.updateMatrixWorld(); };
  return { camera, rig, car, opts, step };
}

test('retired camera preferences do not change chase framing or other saved settings', () => {
  const save = new Progress()._migrate({version: 4, currency: 123, settings: {camera: 'hood', quality: 'high', haptics: true}});
  assert.equal('camera' in save.settings, false);
  assert.equal(save.currency, 123);
  assert.equal(save.settings.quality, 'high');
  assert.equal(save.settings.haptics, true);
  const { car, rig, step, camera } = drive();
  step();
  assert.equal(rig.toggle, undefined);
  assert.ok(camera.position.z < car.pos.z - 5);
});

test('takedowns and wrecks never aim, zoom or orbit toward another car', () => {
  const a = drive(), b = drive();
  for (let i = 0; i < 120; i++) {
    if (i > 10) b.opts.focus = { x: 15, y: 4, z: -5, k: 1, side: i > 45 };
    if (i > 70) b.opts.wrecked = true;
    a.step(); b.step();
    assert.ok(a.camera.quaternion.angleTo(b.camera.quaternion) < 1e-6);
    assert.equal(a.camera.fov, b.camera.fov);
    assert.ok(a.camera.position.equals(b.camera.position));
  }
});

test('the chase boom leaves a stunt with the car instead of lingering at the exit', () => {
  const { car, opts, step, camera } = drive();
  const T = new THREE.Vector3(0, 0, 1), N = new THREE.Vector3(0, 1, 0);
  let last;
  for (let z = -60; z < 180; z++) {
    car.pos.z = z;
    opts.stunt = z >= 0 && z < 90 ? { pos: new THREE.Vector3(0, 0.6, z), T, N } : null;
    step();
    const behind = z - camera.position.z;
    if (last && z > -20) assert.ok(Math.abs(last - behind) < 0.25, `boom changed by ${behind - last} m at ${z}`);
    assert.ok(behind < 12 && behind > 5);
    last = behind;
  }
});

test('snap resets the old frame and the chase camera can start upside down', () => {
  const { car, opts, rig, step, camera } = drive();
  step();
  car.pos.set(0, 50, 50);
  opts.stunt = { pos: new THREE.Vector3(0, 49.4, 50), T: new THREE.Vector3(0, 0, -1), N: new THREE.Vector3(0, -1, 0) };
  rig.snap(); step();
  assert.ok(camera.getWorldDirection(new THREE.Vector3()).z < -0.95);
  assert.ok(camera.up.y < -0.99 && camera.position.y < 50);
  opts.stunt = null;
  car.pos.set(0, 0, 1000);
  rig.snap(); step();
  assert.ok(camera.up.y > 0.99 && camera.position.distanceTo(car.pos) < 12);
});

test('a recovery from an inverted fall starts upright on the first road frame', () => {
  for (const wrecked of [false, true]) {
    const { car, opts, step, camera } = drive();
    opts.stunt = { pos: new THREE.Vector3(0, 49.4, 50), T: new THREE.Vector3(0, 0, -1), N: new THREE.Vector3(0, -1, 0) };
    opts.air = { y: 8, vy: 12 };
    step();
    assert.ok(camera.up.y < -0.99);
    car.pos.set(0, 0, 255);
    Object.assign(opts, { stunt: null, air: null, wrecked, cameraReset: true });
    step();
    assert.ok(camera.up.y > 0.99);
    assert.ok(camera.position.z < car.pos.z - 5);
    assert.ok(camera.getWorldDirection(new THREE.Vector3()).z > 0.95);
  }
});

test('elimination during a loop keeps the same track-relative chase view', () => {
  const a = drive(), b = drive();
  for (let i = 0; i < 120; i++) {
    const theta = Math.PI * i / 120;
    const pos = new THREE.Vector3(0, 31 - 30.4 * Math.cos(theta), 30.4 * Math.sin(theta));
    const T = new THREE.Vector3(0, Math.sin(theta), Math.cos(theta));
    const N = new THREE.Vector3(0, Math.cos(theta), -Math.sin(theta));
    a.opts.stunt = b.opts.stunt = { pos, T, N };
    b.opts.wrecked = i > 10;
    a.step(); b.step();
    assert.ok(a.camera.quaternion.angleTo(b.camera.quaternion) < 1e-6);
    assert.ok(b.camera.position.clone().sub(pos).dot(T) < -4);
  }
});

test('jumps stay behind the car and stunt flight height is only added once', () => {
  const { car, opts, step, camera } = drive();
  for (let i = 0; i <= 120; i++) {
    const t = i * dt, y = 10 * t * (2 - t);
    opts.air = { y, vy: 20 * (1 - t), t };
    car.pos.z = i;
    opts.stunt = i < 60 ? null : { pos: new THREE.Vector3(0, y + 0.6, i), T: new THREE.Vector3(0, 0, 1), N: new THREE.Vector3(0, 1, 0) };
    step();
    assert.ok(Math.abs(camera.position.x) < 0.2);
    assert.ok(camera.position.y > y && camera.position.y < y + 5);
  }
});

test('close big ramps share one camera pullback and release it after the last landing', () => {
  for (const hz of [30, 60, 144]) {
    const { car, opts, rig, camera } = drive();
    const game = Object.assign(Object.create(Game.prototype), {
      vehicle: car.vehicle, air: {}, skills: {}, run: { score: 0, chain: 0 },
      audio: { blip() {} }, rampNoticed: true, chainMax: 1, fovKick: 0,
    });
    const frame = () => {
      rig.kick = game.fovKick;
      rig.update(1 / hz, car, opts);
      game.fovKick *= Math.exp(-7 / hz);
    };
    frame();
    const base = camera.fov, baseZ = camera.position.z;
    const fovs = [], offsets = [];
    for (let jump = 0; jump < 2; jump++) {
      game.vehicle.vz = 60;
      game._launchRamp({ big: true });
      const { y, vy } = game.air;
      // Flat-road arc followed by a brief grounded interval before the next lip.
      for (let i = 0; i < 2.75 * hz; i++) {
        const t = i / hz, height = Math.max(0, y + vy * t - 4.905 * t * t);
        opts.air = height ? { ...game.air, y: height, vy: vy - 9.81 * t } : null;
        frame();
        if (jump || t >= 1.5) {
          fovs.push(camera.fov);
          offsets.push(camera.position.z);
        }
      }
    }
    const range = values => Math.max(...values) - Math.min(...values);
    assert.ok(Math.min(...fovs) > base + 3, 'keep the airborne view');
    assert.ok(range(fovs) < 0.6, `${hz} Hz FOV swing ${range(fovs)}°`);
    assert.ok(range(offsets) < 0.1, `${hz} Hz boom swing ${range(offsets)} m`);
    for (let i = 0; i < 3 * hz; i++) frame();
    assert.ok(Math.abs(camera.fov - base) < 0.05 && Math.abs(camera.position.z - baseZ) < 0.01);
    opts.air = { bigRamp: true, y: 6, vy: 2 };
    frame();
    opts.air = null;
    rig.snap();
    frame();
    assert.equal(camera.fov, base);
    assert.equal(camera.position.z, baseZ);
  }
});

test('a close deck cannot sit between car and camera, and clearance recovers gradually', () => {
  const { opts, camera, step } = drive();
  const slab = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 0.2));
  slab.position.z = -2.2;
  new THREE.Scene().add(slab).updateMatrixWorld();
  opts.blockers = new Set([slab]);
  step();
  const nearZ = camera.position.z;
  assert.ok(nearZ > -2.1 && nearZ < 0);
  opts.blockers.clear();
  step();
  assert.ok(camera.position.z < nearZ && camera.position.z > nearZ - 0.5);
  for (let i = 0; i < 120; i++) step();
  assert.ok(camera.position.z < -5);
});

test('the chase camera clears both tunnel portals without jumping onto the mountain', () => {
  const net = new RoadNetwork();
  const tunnels = net.structuresNear(0, 80000).filter(s => s.kind === 'tunnel');
  for (const tunnel of [tunnels.find(s => !s.fork), tunnels.find(s => s.fork)]) {
    assert.ok(tunnel);
    const { camera, car, opts, step } = drive();
    const route = tunnel.fork ? net.alt(tunnel.fork) : net.main;
    const game = Object.assign(Object.create(Game.prototype), {
      net, route, world: { terrain: new Terrain(net) }, pos: car.pos,
    });
    opts.groundAt = (x, z) => game.groundAt(x, z);
    opts.ceilingAt = (x, z) => game.ceilingAt(x, z);
    const prev = new THREE.Vector3();
    for (let z = tunnel.z0 - 20; z < tunnel.z1 + 20; z++) {
      const s = route.sample(z, {});
      car.pos.set(s.x, s.y, z);
      Object.assign(car.vehicle, { psi: Math.atan2(s.sin, s.cos), vx: s.sin * 60, vz: s.cos * 60 });
      game.inTunnel = net.structureAt(route.id, z)?.kind === 'tunnel';
      step();
      if (z > tunnel.z0 - 20) assert.ok(Math.abs(camera.position.y - prev.y) < 1, `vertical jump at ${z}`);
      prev.copy(camera.position);
    }
  }
});

test('real stunt frames keep the player in shot through turns, rolls and exits', () => {
  const net = {
    main: { sample(z, o) { Object.assign(o, { x: 0, y: 0, z, sin: 0, cos: 1, nx: -1, nz: 0 }); } },
    stuntAt(z) { return z >= 0 && z < this.piece.len ? this.piece : null; },
  };
  for (const [kind, { len }] of Object.entries(KINDS)) {
    net.piece = { kind, len, z0: 0, idx: 0 };
    const distance = stuntTable(kind).S;
    for (const speed of [60, 105]) {
      const { car, opts, step, camera } = drive();
      opts.speed = car.vehicle.u = car.vehicle.vz = speed;
      const prev = new THREE.Quaternion();
      for (let s = -15; s <= distance + 45; s += speed * dt) {
        const z = s < 0 ? s : s > distance ? len + s - distance : len * s / distance;
        const pose = stuntPose(net, z, 0, {});
        car.pos.set(0, 0, z);
        if (pose) car.pos.copy(pose);
        const center = car.pos.clone().addScaledVector(pose?.N || new THREE.Vector3(0, 1, 0), 0.6);
        opts.stunt = pose ? { pos: center, T: pose.T, N: pose.N } : null;
        step();
        const screen = center.clone().project(camera);
        assert.ok(Math.abs(screen.x) < 0.45 && Math.abs(screen.y) < 0.65 && screen.z < 1, `${kind} at ${s}: ${screen.toArray()}`);
        if (pose) {
          const offset = camera.position.clone().sub(center);
          assert.ok(offset.dot(pose.N) > 0, `${kind} at ${s}: camera ${offset.dot(pose.N)}m above center`);
          assert.ok(offset.dot(pose.T) < -4, `${kind} at ${s}: camera not behind the player`);
        }
        if (s > -15) assert.ok(prev.angleTo(camera.quaternion) < (speed === 60 ? 0.09 : 0.115), `${kind} at ${s}: ${prev.angleTo(camera.quaternion)} rad`);
        prev.copy(camera.quaternion);
      }
    }
  }
});
