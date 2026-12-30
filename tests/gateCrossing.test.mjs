import test from 'node:test';
import assert from 'node:assert/strict';
import { Race } from '../src/game/race.js';

function field(count = 1) {
  const list = Array.from({length: count}, (_, idx) => ({
    s: 0, zw: 5000, out: false, idx, spec: {name: String(idx)}, flameMat: {},
  }));
  const race = Object.assign(Object.create(Race.prototype), {
    startZ: 0, gateK: 1, num: 1, alive: count + 1, list, gate: {}, _placeGate() {},
  });
  const g = {
    routeProj: {z: 0}, vehicle: {z: -100}, run: {}, feedback: {}, audio: {blip() {}},
    addToast() {}, _xp() {}, _eliminate(place) { this.out = place; }, _raceWon() { this.won = true; },
  };
  function step(player, ...rivals) {
    g.routeProj.z = player;
    rivals.forEach((s, i) => { list[i].s = s; });
    race._gates(g, player, 0.016);
  }
  return {race, g, list, step};
}

test('crossing during last-place grace cannot skip elimination or advance the gate', () => {
  const {race, g, step} = field();
  step(1199, 1201);
  for (let i = 0; i < 20; i++) step(i % 2 ? 1199 : 1201, 1202);
  assert.equal(g.out, undefined);
  assert.equal(race.gateK, 1);
  step(1201, 1202);
  assert.equal(g.out, 2);
  assert.equal(race.gateK, 1);
});

test('same-frame crossings use arrival fraction even if the later car ends up ahead', () => {
  const {race, g, list, step} = field();
  step(1199.9, 1199);
  step(1200.2, 1200.5); // player 1/3 of the frame, rival 2/3
  assert.equal(list[0].out, true);
  assert.equal(race.alive, 1);
  assert.ok(g.won);
});

test('a same-frame player loss still observes the full grace period', () => {
  const {race, g, step} = field();
  step(1199, 1199.9);
  for (let i = 0; i < 21; i++) step(1200.5, 1200.2);
  assert.equal(g.out, undefined);
  assert.equal(race.gateK, 1);
  step(1210, 1203);
  assert.equal(g.out, 2);
});

test('a racer that crossed before rolling back stays safe only for that gate', () => {
  const {race, list, g, step} = field(2);
  const sounds = [];
  g.audio.blip = key => sounds.push(key);
  step(1195, 1201, 1190);
  step(1201, 1197, 1198);
  assert.deepEqual(list.map(r => r.out), [false, true]);
  assert.equal(race.gateK, 2);
  assert.deepEqual(sounds, []);
  step(1202, 1198, 1300);
  assert.equal(race.alive, 2);
  step(2400, 2398, 1300);
  assert.equal(g.run.raceOut, 2);
  assert.deepEqual(sounds, [], 'the win cue owns the last gate');
  assert.ok(g.won);
});

test('an exact tie favors the player and eliminates one rival', () => {
  const {g, step} = field();
  step(1199, 1199);
  step(1200, 1200);
  assert.ok(g.won);
  assert.equal(g.run.raceOut, 1);
});

test('insurance still substitutes a rival if the player crosses during grace', () => {
  const {g, step} = field();
  g.skills = {insLeft: 1, lv: {}};
  step(1199, 1200);
  for (let i = 0; i < 21; i++) step(1201, 1203);
  assert.equal(g.skills.insLeft, 0);
  assert.equal(g.out, undefined);
  assert.ok(g.won);
});
