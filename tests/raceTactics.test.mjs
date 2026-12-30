import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { Vehicle } from '../src/car/physics.js';
import { MainRoute } from '../src/world/roads.js';
import { Race, RACE_ROSTER } from '../src/game/race.js';
import { Progress } from '../src/game/progression.js';
import { NODES } from '../src/game/tree.js';

const dt = 1 / 120;
function field(trait, gap, num = 8, alive = 7) {
  const net = {
    mainAt(z, s) { s.x = s.tan = 0; s.s = z; }, mainHeight: () => 0,
    stuntAt: () => null, gapAt: () => null, forkAt: () => null,
  };
  net.main = new MainRoute(net);
  const r = {
    spec: RACE_ROSTER.find(s => s.trait === trait), active: true, mode: 'race',
    model: { root: new Group() }, outline: {}, flameMat: {}, v: 70, s: 250 + gap,
    lat: 5.25, targetLat: 5.25, latV: 0, laneT: 20, pace: 65, ph: 0, atkCd: 0,
    boostT: 0, empT: 0, ramT: 0, lockT: 0, ghostT: 0,
  };
  const race = Object.assign(Object.create(Race.prototype), {
    net, on: true, list: [r], num, alive, startZ: 0, gateK: 1, gate: {},
    hz: [], hzPool: { missile: [new Group()], mine: [new Group()] }, atkGap: 0,
    stat: { passes: 0 }, _visual() {},
  });
  const g = {
    race, net, route: net.main, time: 0, feedback: {}, run: {}, air: { y: 0 },
    vehicle: new Vehicle(), traffic: { cars: [] }, destr: { dyn: [] },
    audio: { blip() {} }, addToast() {}, _xp() {}, _explodeFx() {}, _impactFx() {},
    _damage(amount) { this.damage += amount; }, damage: 0,
  };
  g.vehicle.reset(-1.75, 250, 0);
  g.vehicle.vz = g.vehicle.u = 70;
  function tick() {
    g.time += dt;
    g.vehicle.z += g.vehicle.vz * dt;
    g.routeProj = net.main.project(g.vehicle.x, g.vehicle.z, {});
    race.stepHazards(dt, g);
    race.update(dt, g);
    race.playerHits(g, dt);
  }
  return { g, race, r, tick };
}

test('a pursuer can reel in an upgraded car without moving it or teleporting', t => {
  const {g, r, tick} = field('ram', -130, 10);
  const tree = Object.fromEntries(Object.values(NODES).filter(n => n.branch === 'power').map(n => [n.key, n.max]));
  g.stats = Progress.prototype.stats(tree, {});
  g.vehicle.p = g.stats.params;
  g.vehicle.vz = g.vehicle.u = r.v = g.stats.topSpeed / 3.6;
  for (let i = 0; i < 960; i++) {
    const s = r.s;
    tick();
    assert.ok(r.s > s && r.s - s < 1.1);
  }
  const gap = g.routeProj.z - r.s;
  t.diagnostic(`8 s at ${g.stats.topSpeed.toFixed()} km/h, deficit 130 m -> ${gap.toFixed(1)} m`);
  assert.ok(gap < 115);
  assert.equal(g.vehicle.speed, g.stats.topSpeed / 3.6);
});

test('a long-range missile catches a straight driver but commits before a late dodge', () => {
  for (const dodge of [false, true]) {
    const {g, race, tick} = field('missile', -110);
    tick();
    assert.ok(race.hudInfo(g).lock && !race.hz.length);
    let incoming = false;
    for (let i = 0; i < 660; i++) {
      tick();
      const d = race.hudInfo(g).lockD;
      if (d > 0 && d < 28) {
        incoming = true;
        if (dodge) g.vehicle.x = -5.25;
      }
    }
    assert.ok(incoming);
    assert.equal(g.damage, dodge ? 0 : 16);
    assert.equal(race.hz.length, 0);
  }
});

test('a trailing mine specialist marks a fixed line with enough time to dodge', () => {
  for (const dodge of [false, true]) {
    const {g, race, tick} = field('mine', -50);
    tick();
    assert.ok(race.hudInfo(g).mineD > 80);
    if (dodge) g.vehicle.x = -5.25;
    for (let i = 0; i < 240; i++) tick();
    assert.equal(g.damage, dodge ? 0 : 11);
    assert.ok(!race.hudInfo(g).mineD);
  }
});

test('a rammer follows through across frames instead of steering back to avoid the player', () => {
  const {g, tick} = field('ram', -1);
  for (let i = 0; i < 150; i++) tick();
  assert.ok(g.vehicle.vx > 1, String(g.vehicle.vx));
});

test('the rammer closes from outside strike range and saves the shove for contact', () => {
  const {g, r, tick} = field('ram', -15, 5);
  r.pace = 61;
  for (let i = 0; i < 900 && !g.vehicle.vx; i++) tick();
  assert.ok(g.vehicle.vx > 1, String(g.vehicle.vx));
});

test('the boost specialist can pass on a clear straight before the gate sprint', () => {
  const {g, r, tick} = field('boost', -16);
  for (let i = 0; i < 480; i++) tick();
  assert.ok(r.s > g.routeProj.z);
});

test('a close hunter aims across lanes but a lane change during lock beats it', () => {
  for (const dodge of [false, true]) {
    const {g, tick} = field('missile', -25);
    tick();
    if (dodge) g.vehicle.x = 1.75;
    for (let i = 0; i < 350; i++) tick();
    assert.equal(g.damage, dodge ? 0 : 16);
  }
});

test('a finalist spends one burst on the run to the gate, even on weapon cooldown', () => {
  const {g, r, tick} = field('mine', -12, 2, 2);
  g.vehicle.z = 910; r.s = 898; r.atkCd = 20;
  tick();
  assert.ok(r.driver.controls(r).burst);
  r.boostT = 0;
  tick();
  assert.ok(!r.driver.controls(r).burst);
});

test('a late sprint can overturn a twelve-metre lead before the gate', () => {
  for (const [num, alive, passes] of [[2, 7, false], [2, 2, true], [5, 7, true]]) {
    const {g, r, race, tick} = field('mine', -12, num, alive);
    g.vehicle.z = 910; r.s = 898; r.atkCd = 20;
    for (let i = 0; i < 485; i++) tick();
    assert.ok(g.routeProj.z < race.gateZ);
    assert.equal(r.s > race.gateZ, passes);
  }
});

test('early fields keep the short range and late attacks respect EMP, recovery and side routes', () => {
  for (const state of ['early', 'emp', 'ghost', 'branch', 'cooldown']) {
    const {g, r, race, tick} = field('missile', state === 'early' ? -110 : -50, state === 'early' ? 1 : 8);
    if (state === 'emp') r.empT = 2;
    if (state === 'ghost') g.run.ghostT = 2;
    if (state === 'branch') g.route = {};
    if (state === 'cooldown') race.atkGap = 2;
    tick();
    assert.ok(!race.hudInfo(g).lock && !race.hz.length, state);
  }
});

test('weapon warnings disappear on a branch or after winning, including pending locks', () => {
  for (const warning of ['mineD', 'lock', 'lockD']) {
    const {g, race, tick} = field(warning === 'mineD' ? 'mine' : 'missile', -50);
    tick();
    if (warning === 'lockD') for (let i = 0; i < 180; i++) tick();
    assert.ok(race.hudInfo(g)[warning], warning);
    g.route = {};
    assert.ok(!race.hudInfo(g)[warning], warning);
    g.route = g.net.main;
    assert.ok(race.hudInfo(g)[warning], warning);
    race.won = true;
    assert.ok(!race.hudInfo(g)[warning], warning);
  }
});
