// Procedural score: a lookahead step sequencer driving pad, bass, drums, arpeggio and lead layers.
// Each biome has its own progression and tempo; layers fade in with speed and excitement; a boss fight switches
// to a darker, faster cue. Changes of section land on bar lines so the music never stumbles.
import { makeGain, oscillator, biquad, bufferSource } from './nodes.js';
import { clamp } from '../util.js';

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

const SONGS = {  // chords as MIDI notes (pad voicing); root is the bass note
  coast: { bpm: 124, swing: 0.0, chords: [[57, 64, 67, 72], [53, 60, 64, 69], [48, 55, 60, 64], [55, 59, 62, 67]], roots: [45, 41, 36, 43] },
  forest: { bpm: 120, swing: 0.0, chords: [[52, 59, 64, 67], [48, 55, 60, 64], [55, 62, 67, 71], [50, 57, 62, 66]], roots: [40, 36, 43, 38] },
  desert: { bpm: 126, swing: 0.0, chords: [[50, 57, 62, 65], [46, 53, 58, 62], [43, 50, 55, 58], [45, 52, 57, 61]], roots: [38, 34, 43, 45] },
  city: { bpm: 130, swing: 0.0, chords: [[48, 55, 60, 63], [44, 51, 56, 60], [51, 58, 63, 67], [46, 53, 58, 62]], roots: [36, 44, 39, 46] },
  boss: { bpm: 144, swing: 0.0, chords: [[57, 60, 64, 69], [57, 60, 64, 69], [53, 57, 60, 65], [52, 56, 59, 64]], roots: [33, 33, 29, 28] },
};
// boss lead motif (step -> semitone above A4), two bars long, repeated
const BOSS_LEAD = { 0: 0, 3: 3, 6: 7, 8: 8, 10: 7, 12: 3, 14: 2, 16: 0, 19: -1, 22: 2, 24: 3, 26: 2, 28: -1, 30: -4 };
// driving hook for tense moments: step -> chord-tone index (+ octave), one bar, answered an octave up on odd bars
const DRIVE_LEAD = { 0: 3, 2: 3, 3: 2, 6: 1, 8: 2, 10: 3, 11: 2, 14: 0 };
// calm lead that answers the arp in high-energy cruising (scale degrees relative to chord root, one per half bar)
const ARP_ORDER = [0, 1, 2, 3, 2, 1, 2, 3, 0, 2, 1, 3, 2, 1, 0, 1];

export class Music {
  constructor(ctx, out, noiseBuf, hall) {
    this.ctx = ctx; this.noise = noiseBuf; const c = ctx; this.bus = makeGain(c, 1.2);
    this.bus.connect(out);
    this.pump = c.createGain(); this.pump.connect(this.bus);  // sidechain pump: pad, arp and bass dip on every kick and swell back, the classic driving pulse
    this.bassDrive = c.createWaveShaper(); const bc = new Float32Array(1024);  // drive on the bass so it growls instead of humming
    for (let i = 0; i < 1024; i++) bc[i] = Math.tanh(((i / 1023) * 2 - 1) * 3.2) / Math.tanh(3.2);
    this.bassDrive.curve = bc; this.kickClip = c.createWaveShaper(); const kc = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) kc[i] = Math.tanh(((i / 1023) * 2 - 1) * 1.8) / Math.tanh(1.8);
    this.kickClip.curve = kc;
    // shared reverb (generated impulse) and a dotted-eighth echo for the arp
    this.verb = hall; this.verbG = makeGain(c, 0.32); this.verb.connect(this.verbG).connect(this.bus);
    this.delay = c.createDelay(2); this.delayFb = makeGain(c, 0.34); const dF = biquad(c, 'lowpass', 2400); this.delay.connect(dF).connect(this.delayFb).connect(this.delay);
    this.delayOut = makeGain(c, 0.45); dF.connect(this.delayOut).connect(this.bus);
    this.L = {};  // layer gains
    for (const k of ['pad', 'bass', 'kick', 'snare', 'hat', 'arp', 'lead', 'fx']) {
      const g = makeGain(c, 0); g.connect(k === 'pad' || k === 'bass' || k === 'arp' ? this.pump : this.bus); this.L[k] = g;
    }
    this.L.fx.gain.value = 0.5; this.L.fx.connect(this.verb); this.kickClip.connect(this.L.kick); this.bassDrive.connect(this.L.bass);
    this.L.pad.connect(this.verb); this.L.arp.connect(this.verb); this.L.arp.connect(this.delay); this.L.lead.connect(this.verb);
    this.L.lead.connect(this.delay); this.L.snare.connect(this.verb); this.level = { pad: 0, bass: 0, kick: 0, snare: 0, hat: 0, arp: 0, lead: 0 };
    // sustained pad: four voices, each a detuned saw pair + sine, through a slow filter
    this.padF = biquad(c, 'lowpass', 900, 0.7); this.padF.connect(this.L.pad); this.voices = [];
    for (let i = 0; i < 4; i++) {
      const a = c.createOscillator(), b = c.createOscillator(), s = c.createOscillator(); a.type = 'sawtooth';
      b.type = 'sawtooth'; s.type = 'sine'; a.detune.value = -7 + i; b.detune.value = 7 - i;
      const g = makeGain(c, 0.03), gs = makeGain(c, 0.05); a.connect(g); b.connect(g);
      s.connect(gs); g.connect(this.padF); gs.connect(this.padF); a.start();
      b.start(); s.start(); this.voices.push({ a, b, s });
    }
    // slow filter movement on the pad
    const lfo = c.createOscillator(); lfo.frequency.value = 0.07; const lg = makeGain(c, 260); lfo.connect(lg).connect(this.padF.frequency);
    lfo.start(); this.song = 'coast'; this.want = 'coast'; this.mode = 'menu';
    this.excite = 0; this.speedK = 0; this.step = 0; this.bar = 0;
    this.nextT = 0; this.chordI = 0; this._voice(SONGS.coast.chords[0], c.currentTime, 0.01);
  }
  _voice(chord, t, glide) {
    chord.forEach((m, k) => {
      const f = mtof(m); this.voices[k].a.frequency.setTargetAtTime(f, t, glide); this.voices[k].b.frequency.setTargetAtTime(f, t, glide);
      this.voices[k].s.frequency.setTargetAtTime(f / 2, t, glide);
    });
  }
  set(state) {  // state: {mode:'menu'|'drive'|'boss'|'wreck', biome, speed (m/s), excite 0..1}
    this.mode = state.mode; this.want = state.mode === 'boss' ? 'boss' : state.biome || this.want; this.speedK = clamp((state.speed || 0) / 40, 0, 1);
    this.excite = clamp(state.excite || 0, 0, 1); const t = this.ctx.currentTime; const m = this.mode; const sk = this.speedK;
    const lv = this.level;
    if (m === 'menu') Object.assign(lv, { pad: 1, bass: 0.35, kick: 0, snare: 0, hat: 0.25, arp: 0.7, lead: 0 });
    else if (m === 'wreck') Object.assign(lv, { pad: 0.7, bass: 0, kick: 0, snare: 0, hat: 0, arp: 0.2, lead: 0 });
    else if (m === 'boss') Object.assign(lv, { pad: 0.7, bass: 1, kick: 1, snare: 1, hat: 0.9, arp: 0.75, lead: 0.85 });
    else {
      // the beat drops in as soon as the car rolls, then builds with speed and excitement
      const e = this.excite; lv.pad = 0.75; lv.arp = 0.4 + sk * 0.3 + e * 0.25; lv.bass = sk > 0.08 ? 0.8 + e * 0.2 : 0.35;
      lv.kick = sk > 0.08 ? 0.85 + e * 0.15 : 0; lv.hat = sk > 0.08 ? 0.6 + sk * 0.3 : 0.15; lv.snare = sk > 0.3 || e > 0.3 ? 0.75 + e * 0.25 : 0;
      lv.lead = e > 0.45 ? Math.min(0.85, (e - 0.45) * 1.8) : 0;
    }
    for (const k in lv) this.L[k].gain.setTargetAtTime(lv[k] * VOL[k], t, 0.6);
    this.padF.frequency.setTargetAtTime(m === 'boss' ? 1600 : 800 + sk * 900 + this.excite * 700, t, 0.8);
  }
  schedule() {  // schedule notes slightly ahead of the audio clock; safe to call often
    const c = this.ctx, now = c.currentTime; if (this.nextT < now - 0.1) this.nextT = now + 0.05;
    let guard = 0;
    while (this.nextT < now + 0.22 && guard++ < 32) {
      const st = this.step % 16; if (st === 0) this._barStart(this.nextT);
      const S = SONGS[this.song], s16 = 60 / S.bpm / 4, sw = st % 2 === 1 ? S.swing * s16 : 0; this._play(st, this.nextT + sw, S, s16);
      this.nextT += s16; this.step++;
    }
  }
  _barStart(t) {
    // switch songs on phrase lines (or at once into / out of a boss fight)
    if (this.want !== this.song && (this.bar % 4 === 0 || this.want === 'boss' || this.song === 'boss')) { this.song = this.want; this.bar = 0; }
    const S = SONGS[this.song]; this.chordI = this.bar % S.chords.length; this._voice(S.chords[this.chordI], t, this.song === 'boss' ? 0.05 : 0.35);
    // phrase marks: a riser over the last bar of eight, a crash on the downbeat of the next
    const moving = this.mode === 'boss' || (this.mode === 'drive' && this.speedK > 0.25);
    if (moving && this.bar % 8 === 0 && this.bar > 0) this._crashCym(t, this.bar % 16 === 0 ? 1 : 0.8); if (moving && this.bar % 8 === 7) this._riser(t, (60 / S.bpm) * 4);
    // every sixteen bars: one bar of breakdown (kick and bass drop out under the riser), then it all slams back
    this.breakdown = moving && this.song !== 'boss' && this.bar % 16 === 15; this.bar++;
  }
  _play(st, t, S, s16) {
    const lv = this.level, boss = this.song === 'boss', ci = this.chordI, root = S.roots[ci];
    const chord = S.chords[ci], driving = this.mode === 'drive' || boss, beat = (60 / S.bpm);
    // drums: four on the floor whenever the car is moving, a clap on two and four, offbeat open hats
    const brk = this.breakdown; if (brk && st === 12) this._snareRoll(t, s16);
    if (lv.kick > 0.02 && !brk && (driving ? st % 4 === 0 : st % 8 === 0)) { this._kick(t); this._pumpAt(t, beat); }
    if (lv.snare > 0.02 && (st === 4 || st === 12 || (boss && st === 15 && this.bar % 2 === 0) || (this.excite > 0.7 && st === 14 && this.bar % 4 === 3))) this._snare(t);
    if (lv.hat > 0.02) {
      if (st % 4 === 2) this._hat(t, 0.95, driving ? 0.09 : 0.045);
      else if ((boss || this.speedK > 0.45) && st % 2 === 1) this._hat(t, 0.35, 0.025); else if (this.mode === 'menu' && st % 4 === 0) this._hat(t, 0.25, 0.03);
    }
    if (lv.bass > 0.02 && !brk) {  // bass: rolling offbeat sixteenths when moving (gaps under the kick), long notes in the menu
      if (boss) this._bass(t, root + (st % 4 === 2 ? 12 : 0), s16 * 0.9, st % 4 === 0 ? 1 : 0.7);
      else if (this.mode === 'menu' || this.mode === 'wreck') { if (st === 0) this._bass(t, root, s16 * 14, 0.8); } else if (this.excite > 0.35 || this.speedK > 0.55) {
        if (st % 4 !== 0) this._bass(t, root + (st % 4 === 2 ? 12 : 0), s16 * 0.85, st % 4 === 2 ? 1 : 0.7);
      } else if (st % 4 === 2) this._bass(t, root + (st === 6 || st === 14 ? 12 : 0), s16 * 1.6, 1);
    }
    if (lv.arp > 0.02) {  // arpeggio: chord tones an octave up, sixteenths when moving, eighths at rest
      const dense = this.mode !== 'menu' && this.mode !== 'wreck' && (boss || this.speedK > 0.35);
      if (dense || st % 2 === 0) { const k = ARP_ORDER[st] % chord.length; this._pluck(t, chord[k] + 12 + (st >= 8 && this.bar % 2 ? 12 : 0), s16 * 1.6); }
    }
    if (!boss && lv.lead > 0.02) {  // hook: when the race gets tense
      const ix = DRIVE_LEAD[st];
      if (ix !== undefined) this._lead(t, chord[ix % chord.length] + 12 + (this.bar % 2 ? 12 : 0) + (ix >= chord.length ? 12 : 0), s16 * (st === 14 ? 2.2 : 1.6));
    }
    if (boss && lv.lead > 0.02) { const ls = (this.bar % 2 === 0 ? 16 : 0) + st; const n = BOSS_LEAD[ls]; if (n !== undefined) this._lead(t, 69 + n, s16 * 2.6); }
  }
  _env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  _kick(t) {
    const c = this.ctx, o = oscillator(c, 'sine'); o.frequency.setValueAtTime(170, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.07);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.3); const g = c.createGain(); this._env(g, t, 0.003, 1.1, 0.34); o.connect(g).connect(this.kickClip);
    o.start(t); o.stop(t + 0.42);
    const n = bufferSource(c, this.noise), f = biquad(c, 'highpass', 2500), ng = c.createGain(); this._env(ng, t, 0.001, 0.25, 0.012);  // beater click
    n.connect(f).connect(ng).connect(this.L.kick); n.start(t, Math.random()); n.stop(t + 0.03);
  }
  _pumpAt(t, beat) { const p = this.pump.gain; p.setValueAtTime(0.32, t); p.linearRampToValueAtTime(1, t + beat * 0.6); }
  _snare(t) {  // clap: three quick smacks then a short tail
    const c = this.ctx, n = bufferSource(c, this.noise), f = biquad(c, 'bandpass', 1500, 1.1), g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    for (const d of [0, 0.011, 0.022]) {
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.6, t + d + 0.002); g.gain.exponentialRampToValueAtTime(0.08, t + d + 0.01);
    }
    g.gain.setValueAtTime(0.45, t + 0.033); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24); n.connect(f).connect(g).connect(this.L.snare); n.start(t, Math.random());
    n.stop(t + 0.3); const o = oscillator(c, 'triangle'); o.frequency.setValueAtTime(230, t); o.frequency.exponentialRampToValueAtTime(160, t + 0.07);
    const og = c.createGain(); this._env(og, t, 0.002, 0.3, 0.09); o.connect(og).connect(this.L.snare); o.start(t);
    o.stop(t + 0.13);
  }
  _snareRoll(t, s16) {  // a quick snare roll into the drop
    for (let i = 0; i < 8; i++) {
      const c = this.ctx, st = t + i * s16 * 0.5, n = bufferSource(c, this.noise), f = biquad(c, 'bandpass', 1700);
      const g = c.createGain(); this._env(g, st, 0.001, 0.12 + i * 0.05, 0.06); n.connect(f).connect(g).connect(this.L.snare); n.start(st, Math.random());
      n.stop(st + 0.1);
    }
  }
  _crashCym(t, v) {
    const c = this.ctx, n = bufferSource(c, this.noise, true), f = biquad(c, 'highpass', 4800), g = c.createGain();
    this._env(g, t, 0.004, 0.22 * v, 1.6); n.connect(f).connect(g).connect(this.L.fx); n.start(t, Math.random()); n.stop(t + 1.7);
  }
  _riser(t, len) {  // noise sweep that builds into the next phrase
    const c = this.ctx, n = bufferSource(c, this.noise, true), f = biquad(c, 'bandpass', undefined, 2.5); f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(7000, t + len); const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + len * 0.95); g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.03); n.connect(f).connect(g).connect(this.L.fx);
    n.start(t, Math.random()); n.stop(t + len + 0.05);
  }
  accent(v = 1) {  // a big moment (nitro burst, race start): crash plus a sub drop, on top of whatever is playing
    const t = this.ctx.currentTime + 0.01; this._crashCym(t, v); const c = this.ctx; const o = oscillator(c, 'sine');
    o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(32, t + 0.6); const g = c.createGain(); this._env(g, t, 0.005, 0.7 * v, 0.7);
    o.connect(g).connect(this.kickClip); o.start(t); o.stop(t + 0.8);
  }
  _hat(t, v, len) {
    const c = this.ctx, n = bufferSource(c, this.noise), f = biquad(c, 'highpass', 7200), g = c.createGain();
    this._env(g, t, 0.001, 0.3 * v, len); n.connect(f).connect(g).connect(this.L.hat); n.start(t, Math.random()); n.stop(t + len + 0.05);
  }
  _bass(t, m, len, v) {
    const c = this.ctx, o = oscillator(c, 'sawtooth', mtof(m)), sub = oscillator(c, 'square', mtof(m - 12)), sg = makeGain(c, 0.35);
    const f = biquad(c, 'lowpass', undefined, 5), top = 520 + this.excite * 1100 + this.speedK * 400 + (this.song === 'boss' ? 700 : 0);
    f.frequency.setValueAtTime(top + 500, t); f.frequency.exponentialRampToValueAtTime(160, t + Math.max(0.08, len)); const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5 * v, t + 0.008); g.gain.setValueAtTime(0.5 * v, t + len * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len); o.connect(f); sub.connect(sg).connect(f); f.connect(g).connect(this.bassDrive);
    o.start(t); sub.start(t); o.stop(t + len + 0.02); sub.stop(t + len + 0.02);
  }
  _pluck(t, m, len) {
    const c = this.ctx, o = oscillator(c, 'square', mtof(m)), o2 = oscillator(c, 'triangle', mtof(m) * 1.003), f = biquad(c, 'lowpass');
    f.frequency.setValueAtTime(1400 + this.excite * 2600 + this.speedK * 900, t); f.frequency.exponentialRampToValueAtTime(500, t + len); const g = c.createGain();
    this._env(g, t, 0.004, 0.16, len); o.connect(f); o2.connect(f); f.connect(g).connect(this.L.arp);
    o.start(t); o2.start(t); o.stop(t + len + 0.05); o2.stop(t + len + 0.05);
  }
  _lead(t, m, len) {
    const c = this.ctx, g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
    g.gain.setValueAtTime(0.2, t + len * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + len); const f = biquad(c, 'lowpass', 2600); const vib = c.createOscillator();
    vib.frequency.value = 5.5; const vg = makeGain(c, 6); vib.connect(vg);
    for (const d of [-9, 9]) { const o = oscillator(c, 'sawtooth', mtof(m)); o.detune.value = d; vg.connect(o.detune); o.connect(f); o.start(t); o.stop(t + len + 0.05); }
    vib.start(t); vib.stop(t + len + 0.05); f.connect(g).connect(this.L.lead);
  }
}
// per-layer trims so the full mix sits together (measured with an analyser, see audio.js notes)
const VOL = { pad: 0.6, bass: 0.5, kick: 0.85, snare: 0.42, hat: 0.3, arp: 0.32, lead: 0.3 };
