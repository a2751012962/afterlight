import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Voice } from '../src/audio/voice.js';
import { SKILLS } from '../src/game/skills.js';
import { RACE_ROSTER } from '../src/game/race.js';
import { KINDS } from '../src/world/stunts.js';
import { THEMES } from '../src/world/roads.js';

test('the local voice URL identifies the packed recording that matches the cue index', async (t) => {
  const { Announcer } = await import('../src/audio/announcer.js');
  const bytes = readFileSync('public/assets/voice/mandarin.bin');
  const version = createHash('sha256').update(bytes).digest('hex').slice(0,12);
  const request = t.mock.method(globalThis, 'fetch', async () => ({ ok: false }));
  await new Announcer({}).prepare();
  assert.equal(request.mock.calls.length, 1);
  assert.equal(request.mock.calls[0].arguments[0], '/assets/voice/mandarin.bin?v=' + version);
});

test('local Mandarin speech bank covers named game content and variable numbers', async () => {
  const bank = readFileSync('public/assets/voice/mandarin.bin');
  const index = JSON.parse(readFileSync('src/audio/lines.json'));
  const { speechParts } = await import('../src/audio/announcer.js');
  const offsets = Object.values(index).sort(([a],[b])=>a-b);
  let at=0;
  for (const [start,size] of offsets) {
    assert.equal(start, at);
    assert.ok(size>900);
    at+=size;
  }
  assert.equal(at, bank.length);
  for (const line of [
    '1','2','3','出发！','任务完成！','目标达成！','又完成一个任务！','导弹锁定！','冠军！拿下第 21 场！',
    ...Object.values(SKILLS).map(k=>'获得'+k.name),
    ...Object.values(KINDS).map(k=>k.name+'！'),
    ...Object.values(THEMES).map(k=>'前方'+k.name),
    ...RACE_ROSTER.map(r=>r.name+'出局，晋级！'),
  ]) assert.ok(speechParts(line)?.every(s=>index[s]),line);
  assert.deepEqual(speechParts('旅程结束，行驶 10.6 公里'),['旅程结束，行驶','十','点','六','公里']);
  assert.deepEqual(speechParts('测速新纪录，308！'),['测速新纪录','三','百','零','八']);
  assert.deepEqual(speechParts('跳远112米，三星！'),['跳远','一','百','一','十','二','米，三星！']);
  assert.equal(speechParts('not a recorded line'),null);
});

test('voice cannot start a muted cue', () => {
  const v = new Voice();
  v.set(false, 0);
  assert.equal(v.say('go', '出发！',3), false);
  assert.equal(v.talking,false);
});

test('the start signal interrupts an unfinished countdown and drops stale chatter', () => {
  const v = new Voice();
  v.announcer = {};
  const spoken = [];
  v._speak = (key, line, prio) => {
    spoken.push(line);
    v._u = {};
    v.curPrio = prio;
    v.busyUntil = Infinity;
  };
  v.say('cnt1', '1', 3);
  v.say('mission', '目标达成！', 2);
  v.say('go', '出发！', 3);
  assert.deepEqual(spoken, ['1', '出发！']);
  assert.equal(v.queue.length, 0);
});
