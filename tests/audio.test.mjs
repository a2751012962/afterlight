import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSamples } from '../src/audio/samples.js';
import { AudioSys } from '../src/audio/audio.js';
import { Game } from '../src/game/game.js';

const loops = 'idle engineMid engine turbo wind tyre gravel scrape nitro coast'.split(' ');
const effects = 'shift pop impact crunch passby ramp hoop ignite whoosh smash explode bosshit bump railHit wreck rebound pad shock land takeoff swoosh alarm reward drift pickup combo warn ui deny burst discover'.split(' ');

test('protection absorbs damage but preserves contact sounds without duplicating rivals or scrapes', () => {
  const sounds = [];
  const g = Object.assign(Object.create(Game.prototype), {
    time: 1, graceT: 2, run: { durability: 100, shield: true },
    skills: { lv: { railride: 1 }, syn: () => false },
    audio: { blip: key => sounds.push(key) }, addToast() {},
  });
  g._damage(5, 'traffic', 12);
  g._damage(4, 'rival', 10);
  g._damage(.1, 'rail', 0);
  g.time = 3;
  g._damage(6, 'obstacle', 14);
  g._damage(5, 'rail', 9);
  assert.deepEqual(sounds, ['impact', 'impact', 'pickup', 'railHit']);
  assert.equal(g.run.durability, 100);
});

test('only hard body contact adds a second crumple layer', () => {
  const sounds = [];
  const a = Object.assign(new AudioSys(), { started: true, _duckImpact() {},
    samples: { play(key) { sounds.push(key); return true; } } });
  for (const k of [.3, .45, .85]) a.blip('impact', k);
  for (const key of ['railHit', 'wreck', 'rebound']) a.blip(key, .9);
  assert.deepEqual(sounds, ['bump', 'impact', 'impact', 'crunch', 'railHit', 'wreck', 'rebound']);
});

test('metal contacts ring on the hit bus once per strike and harder hits ring louder', () => {
  const audio = new AudioSys(), peaks = [], starts = [];
  assert.equal(typeof audio.metalHit, 'function');
  audio.metalHit(1); // No audio context before a player gesture.
  audio.started = true;
  audio.hit = {};
  audio.ctx = {
    currentTime: 0,
    createOscillator: () => ({ frequency: {}, connect: node => node,
      start(t) { starts.push(t); }, stop(t) { assert.ok(t > starts.at(-1) && t - starts.at(-1) < .6); } }),
    createGain: () => ({ gain: {
      setValueAtTime() {}, linearRampToValueAtTime(v) { peaks.push(v); }, exponentialRampToValueAtTime() {},
    }, connect(bus) { assert.equal(bus, audio.hit); } }),
  };
  audio.metalHit(0);
  audio.paused = true;
  audio.metalHit(1);
  assert.equal(starts.length, 0);
  audio.paused = false;
  audio.metalHit(.3);
  const first = starts.length, soft = Math.max(...peaks);
  assert.ok(first > 1 && soft > 0);
  audio.ctx.currentTime = .02;
  audio.metalHit(.3);
  assert.equal(starts.length, first);
  audio.ctx.currentTime = .25;
  audio.metalHit(1);
  assert.ok(starts.length > first && Math.max(...peaks) > soft);
});

test('hard hits briefly lower motor and music without changing the commentary mix', () => {
  const calls = [];
  function gain(name) {
    return { gain: { cancelScheduledValues() {}, setTargetAtTime(v,t) { calls.push([name,v,t]); } } };
  }
  const audio = Object.assign(new AudioSys(), {
    started: true, ctx: { currentTime: 5 }, samples: { play: () => true },
    motorImpact: gain('motor'), musicImpact: gain('music'), sDuck: gain('sfx'), mDuck: gain('voiceDuck'),
  });
  audio.blip('impact', .3);
  assert.deepEqual(calls, []);
  audio.blip('impact', 1);
  assert.equal(calls.length, 4);
  for (const bus of ['music', 'motor']) {
    const [dip, recover] = calls.filter(([name]) => name === bus);
    assert.ok(dip[1] >= .6 && dip[1] < 1);
    assert.equal(recover[1], 1);
    assert.ok(recover[2] > dip[2] && recover[2] - dip[2] < .1);
  }
});

test('full boost plays one burst without a second ignition on the same tick', () => {
  const cues = [];
  const g = Object.assign(Object.create(Game.prototype), {
    burstT: 1, fovKick: 0, audio: { blip: key => cues.push(key) }, _igniteWave() {},
  });
  for (let i = 0; i < 20; i++) g._nitroFeedback(true, true, 80);
  assert.deepEqual(cues, ['burst']);
  g.burstT = 0;
  g._nitroFeedback(false, false, 80);
  g._nitroFeedback(true, true, 80);
  assert.deepEqual(cues, ['burst','ignite']);
});

test('a weaker contact cannot replace a stronger target before the audio clock advances', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(new ArrayBuffer(0)));
  const targets = [];
  const ctx = {
    currentTime: 1,
    decodeAudioData: async () => ({ duration: 60 }),
    createBufferSource: () => ({ playbackRate: {}, connect: node => node, start() {} }),
    createGain: () => ({ connect() {}, gain: { setTargetAtTime: v => targets.push(v) } }),
  };
  const bank = await loadSamples({ ctx });
  const version = createHash('sha256').update(readFileSync('public/assets/sfx/afterlight.wav')).digest('hex').slice(0,12);
  assert.equal(request.mock.calls[0].arguments[0], '/assets/sfx/afterlight.wav?v=' + version);
  for (const k of [.2, 1, .4]) bank.play('impact', k);
  assert.equal(targets.length, 1);
});

test('hard hits pitch down and the metal folds after the initial strike, once per pileup', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(new ArrayBuffer(0)));
  const strikes = [], thumps = [];
  const ctx = {
    currentTime: 1, decodeAudioData: async () => ({ duration: 60 }),
    createBufferSource: () => ({
      playbackRate: {}, connect: node => node,
      start(time) { if (!this.loop) strikes.push({ time, pitch: this.playbackRate.value }); },
    }),
    createOscillator: () => ({
      frequency: { exponentialRampToValueAtTime() {} }, connect: node => node,
      start(time) { thumps.push(time); }, stop() {},
    }),
    createGain: () => ({ connect() {}, gain: { setTargetAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} } }),
  };
  const audio = Object.assign(new AudioSys(), { started: true, ctx, _duckImpact() {} });
  audio.samples = await loadSamples(audio);
  audio.blip('impact', .45);
  ctx.currentTime = 2;
  for (let i = 0; i < 8; i++) audio.blip('impact', 1);
  assert.equal(strikes.length, 3);
  const [medium, heavy, metal] = strikes;
  assert.deepEqual(thumps, [heavy.time]);
  assert.ok(metal.time > heavy.time && metal.time - heavy.time < .05);
  assert.ok(heavy.pitch < medium.pitch);
  ctx.currentTime = 3;
  audio.blip('railHit', .2);
  ctx.currentTime = 3.05;
  audio.blip('railHit', .8);
  audio.blip('railHit', 1);
  assert.equal(strikes.length, 4);
  assert.deepEqual(thumps, [heavy.time, 3.05]);
});

test('racing cues use attributed game assets and the remaining sources stay CC0', () => {
  const clips = JSON.parse(readFileSync('src/audio/clips.json'));
  const credits = JSON.parse(readFileSync('public/assets/sfx/sources.json'));
  assert.deepEqual(Object.keys(credits.clips), Object.keys(clips));
  const race = new Set('idle engineMid engine turbo shift impact crunch scrape bosshit bump railHit wreck rebound land nitro pad ignite burst'.split(' '));
  for (const [key,files] of Object.entries(credits.clips)) {
    assert.ok(files.length);
    for (const file of files) {
      const source = credits.sources[file];
      if (race.has(key)) {
        assert.ok(['Stunt Rally 3','SuperTuxKart'].includes(source.game), key);
        assert.ok(['CC0-1.0','CC-BY-4.0','CC-BY-3.0'].includes(source.license));
        assert.ok(source.author && source.licenseFile && source.source);
        assert.match(source.sha256, /^[a-f0-9]{64}$/);
        continue;
      }
      assert.equal(source.license, 'CC0-1.0');
      assert.match(source.source, /^https:\/\/(freesound\.org\/people|kenney\.nl\/assets)\//);
    }
  }
});

test('sound bank covers all driving layers and event names, with valid PCM boundaries', () => {
  const clips = JSON.parse(readFileSync('src/audio/clips.json'));
  const wav = readFileSync('public/assets/sfx/afterlight.wav');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(22), 1);
  const rate = wav.readUInt32LE(24);
  assert.deepEqual(Object.keys(clips).sort(), [...loops, ...effects].sort());
  for (const path of readdirSync('src', { recursive: true }).filter(p => p.endsWith('.js'))) {
    const code = readFileSync('src/' + path, 'utf8');
    for (const [, name] of code.matchAll(/\.blip\(['"](\w+)['"]/g)) assert.ok(effects.includes(name), name);
  }
  let end = 0;
  for (const [key, [start, duration]] of Object.entries(clips)) {
    const first = Math.round(rate * start);
    assert.ok(first >= end, key);
    end = first + Math.round(rate * duration);
    assert.ok(44 + end * 2 <= wav.length && duration > 0.04, key);
    const samples = new Int16Array(wav.buffer, wav.byteOffset + 44 + first * 2, end - first);
    const peak = samples.reduce((v, x) => Math.max(v, Math.abs(x)), 0);
    assert.ok(peak > 2000 && peak < 31000, key);
    if (loops.includes(key)) {
      const maxStep = samples.reduce((v, x, i) => Math.max(v, Math.abs(x - samples[i-1] || 0)), 0);
      assert.ok(Math.abs(samples.at(-1) - samples[0]) <= maxStep, key);
    } else {
      assert.ok(Math.abs(samples[0]) + Math.abs(samples.at(-1)) < 8, key);
      assert.ok(samples.slice(0, rate * .05).some(x => Math.abs(x) > peak * .02), key);
    }
  }
});
