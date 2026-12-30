import clips from './clips.json' with { type: 'json' };
import { bufferSource, makeGain, oscillator } from './nodes.js';
import { clamp } from '../util.js';

const levels = {
  shift: .36, pop: .42, impact: .81, crunch: .64, passby: .50, ramp: .59, ignite: .59, whoosh: .37,
  smash: .55, explode: .68, bosshit: .68, pad: .54, shock: .73, land: .88,
  takeoff: .39, swoosh: .32, alarm: .36, ui: .32, deny: .29, warn: .36, reward: .36,
  pickup: .34, combo: .36, drift: .36, burst: .68, discover: .45, hoop: .42,
  bump: .92, railHit: .79, wreck: .87, rebound: .61,
};
const gap = { impact: .075, crunch: .15, land: .14, smash: .065, ignite: .10, pad: .12, burst: .12, explode: .15, bosshit: .07, pickup: .045,
  bump: .09, railHit: .14, wreck: .12, rebound: .16 };
const hits = new Set(['impact', 'crunch', 'explode', 'bosshit', 'bump', 'railHit', 'wreck', 'rebound', 'land']);
const contacts = new Set(['impact', 'crunch', 'bump', 'railHit', 'wreck', 'rebound']);
const varied = new Set(['smash', 'pop', 'passby', 'swoosh', 'bosshit']);

function bodyThump(ctx, gain, when, rail) {
  const body = oscillator(ctx, 'sine', rail ? 126 : 98);
  const env = makeGain(ctx, 0);
  body.frequency.exponentialRampToValueAtTime(44, when + .13);
  env.gain.linearRampToValueAtTime(rail ? .23 : .43, when + .005);
  env.gain.exponentialRampToValueAtTime(.0001, when + .24);
  body.connect(env).connect(gain);
  body.start(when);
  body.stop(when + .24);
}

// One local PCM bank keeps the timing of short clicks and loop points independent of codec padding.
export async function loadSamples(audio) {
  const response = await fetch((import.meta.env?.BASE_URL ?? '/') + 'assets/sfx/afterlight.wav?v=dbe6b653b026');
  if (!response.ok) throw new Error(`SFX request returned ${response.status}`);
  const buffer = await audio.ctx.decodeAudioData(await response.arrayBuffer());
  for (const [start, duration] of Object.values(clips)) {
    if (start + duration > buffer.duration) throw new Error('Incomplete SFX bank');
  }
  return new Samples(audio, buffer);
}

class Samples {
  constructor(audio, buffer) {
    this.audio = audio;
    this.buffer = buffer;
    this.loops = {};
    this.recent = new Map();
    for (const key of Object.keys(clips)) {
      if (Object.hasOwn(levels, key)) continue;
      const [start, duration] = clips[key];
      const src = bufferSource(audio.ctx, buffer, true);
      src.loopStart = start;
      src.loopEnd = start + duration;
      const gain = makeGain(audio.ctx, 0);
      src.connect(gain).connect(['idle', 'engineMid', 'engine'].includes(key) ? audio.shiftG : audio.sfx);
      src.start(0, start);
      this.loops[key] = { gain: gain.gain, rate: src.playbackRate };
    }
  }

  play(key, strength, when = this.audio.ctx.currentTime) {
    if (!Object.hasOwn(levels, key)) return false;
    const { ctx, hit, sfx } = this.audio;
    const volume = levels[key] * clamp(strength, 0, 1.2);
    const heavyRail = key === 'railHit' && strength > .5;
    const last = this.recent.get(key);
    // Merge contact reports within a few frames, retaining the strongest impulse.
    if (last && when - last.time < (gap[key] ?? .026)) {
      if (volume > last.volume) {
        if (heavyRail && last.volume <= levels.railHit * .5) bodyThump(ctx, last.gain, when, true);
        last.volume = volume;
        last.gain.gain.setTargetAtTime(volume, when, .002);
      }
      return true;
    }
    const [start, duration] = clips[key];
    const src = bufferSource(ctx, this.buffer);
    if (contacts.has(key)) src.playbackRate.value = 1.06 - .18 * clamp(strength, 0, 1) + Math.random() * .06;
    else if (varied.has(key)) src.playbackRate.value = .95 + Math.random() * .1;
    if (key === 'land') src.playbackRate.value = 1.23 - .32 * clamp(strength, 0, 1);
    if (key === 'hoop') src.playbackRate.value = .85 + strength * .3;
    const gain = makeGain(ctx, volume);
    this.recent.set(key, { time: when, volume, gain });
    src.connect(gain).connect(hits.has(key) ? hit : sfx);
    // The chassis moves first. Let the dry strike cut through before the metal folds.
    if (key === 'crunch' || key === 'wreck' || heavyRail) bodyThump(ctx, gain, when, heavyRail);
    src.start(when + (key === 'crunch' ? .022 : 0), start, duration);
    return true;
  }

  layer(key, volume, rate = 1, fade = .06) {
    const { gain, rate: pitch } = this.loops[key];
    const t = this.audio.ctx.currentTime;
    gain.setTargetAtTime(volume, t, fade);
    pitch.setTargetAtTime(rate, t, .045);
  }

  rest(menu) {
    for (const [key, loop] of Object.entries(this.loops)) {
      loop.gain.setTargetAtTime(menu && key === 'coast' ? .055 : 0, this.audio.ctx.currentTime, .12);
    }
  }

  drive(s, rpm, load, spool, wind, squeal) {
    const speed = clamp(s.speed / 75, 0, 1);
    // Match pitch across the 2k, 4k and 6k RPM recordings while crossing between them.
    const low = clamp((4000 - rpm) / 2000, 0, 1);
    const high = clamp((rpm - 4000) / 2000, 0, 1);
    const motor = s.dead ? 0 : .29 + .32 * clamp(load, 0, 1) + .04 * high;
    this.layer('idle', motor * Math.sqrt(low), clamp(rpm / 2000, .51, 2));
    this.layer('engineMid', motor * Math.sqrt(1 - low - high), clamp(rpm / 4000, .5, 1.5));
    this.layer('engine', motor * Math.sqrt(high), clamp(rpm / 6000, .66, 1.4));
    this.layer('turbo', .066 * spool, .73 + rpm / 13500);
    this.layer('wind', wind * .59, .72 + speed * .51, .12);
    this.layer('tyre', s.air ? 0 : squeal * .35, .84 + .21 * squeal + .09 * speed);
    this.layer('gravel', !s.air && s.gravel ? .3 * clamp(s.speed / 20, 0, 1) : 0, .74 + .65 * speed);
    this.layer('scrape', s.scrape ? .27 * clamp(s.speed / 30, .15, 1) : 0, .81 + speed * .44, .035);
    this.layer('nitro', s.burst ? .34 : s.nitro ? .22 : 0, (s.burst ? 1.04 : .82) + speed * .24, .075);
    this.layer('coast', s.coast ? .065 : 0, 1, .65);
  }
}
