// Openly licensed sound effects with a procedural fallback while the bank is unavailable.
import { makeGain, oscillator, biquad, bufferSource } from './nodes.js';
import { clamp } from '../util.js';
import { loadSamples } from './samples.js';
import { Music } from './music.js';

export class AudioSys {
  constructor() { this.ctx = null; this.started = false; this.master = 0.8; this.sfxVol = 1; this.musicVol = 0.45; this.muted = false; this.paused = false; }
  // Fill the dry noise and two impulse responses while shaders link.
  // Graph creation and playback still require a player gesture.
  prepare(gesture=false) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || (this.ctx && this.ctx.state !== 'closed')) return;
    this.started = false;
    let c;
    try {
      c = new AC();
      if (!gesture && c.state === 'running') c.suspend().catch(() => {});
      const noise = this._samples(c,2), hit = c.createConvolver(), hall = c.createConvolver();
      hit.buffer = this._samples(c,1.3,4,400);
      hall.buffer = this._samples(c,2.6,3.2);
      this.ctx = c; this.noiseBuf = noise; this.hitVerb = hit; this.hall = hall;
    } catch {
      // A device or quota failure must not block the race. Retry on a gesture.
      this.ctx = null;
      c?.close?.().catch(() => {});
    }
  }
  start() {
    this.prepare(true);
    const c = this.ctx;
    if (!c || c.state === 'closed') return;
    if (!this.paused && (!this.started || c.state === 'suspended')) c.resume().catch(() => {});
    if (this.started) return;
    this.started = true; this.out = makeGain(c, this.muted ? 0 : this.master);
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -10; comp.knee.value = 10; comp.ratio.value = 4;
    comp.attack.value = .003; comp.release.value = .12;
    // Allow for Web Audio's compressor makeup gain when a cue and a voice coincide.
    this.out.connect(comp).connect(makeGain(c, .85)).connect(c.destination);
    this.voiceInput = comp; // The voice slider already includes master volume.
    // Make space for impacts by dipping the motor and music. Keep road texture,
    // feedback cues and speech full-band, even during successive contacts.
    this.musicImpact = makeGain(c, 1); this.musicImpact.connect(this.out);
    this.sDuck = c.createGain(); this.sDuck.connect(this.out);
    this.mDuck = c.createGain(); this.mDuck.connect(this.musicImpact); this.sfx = makeGain(c, this.sfxVol); this.sfx.connect(this.sDuck);
    this.musicBus = makeGain(c, this.musicVol); this.musicBus.connect(this.mDuck);
    this.hit = makeGain(c, this.sfxVol);  // Keep contacts audible under commentary.
    this.nextMetalHit = 0;
    // its own fast limiter: crashes hit hard without tearing the output
    const lim = c.createDynamicsCompressor(); lim.threshold.value = -8; lim.knee.value = 4; lim.ratio.value = 10;
    lim.attack.value = 0.001; lim.release.value = 0.12; this.hit.connect(lim).connect(this.out);
    this.hitVerbG = makeGain(c, 0.55); this.hitVerb.connect(this.hitVerbG).connect(this.hit);
    this.hitSend = makeGain(c, 1); this.hitSend.connect(this.hitVerb);
    // shared soft clip for punchy low end, and a hard clip that turns noise into crunching metal
    this.softClip = c.createWaveShaper(); this.softClip.curve = this._curve((x) => Math.tanh(x * 2.5) / Math.tanh(2.5)); this.softClip.connect(this.hit); this.duckOn = false;
    this.synthetic = makeGain(c, 1); this.synthetic.connect(this.sfx);
    this._engine(); this._wind(); this._tyres(); this._nitro();
    this._ambience(); this._music(); this.setDriving(false);
    this.samplesReady = loadSamples(this).then(samples => {
      this.samples = samples;
      this.synthetic.gain.setTargetAtTime(0, c.currentTime, .085);
    }).catch(error => console.warn('Using synthesized SFX', error));
  }
  _curve(fn) { const a = new Float32Array(1024); for (let i = 0; i < 1024; i++) a[i] = fn((i / 1023) * 2 - 1); return a; }
  _samples(c, sec, decay=0, attack=0) {
    const n = Math.floor(c.sampleRate * sec), b = c.createBuffer(decay ? 2 : 1, n, c.sampleRate);
    for (let ch = 0; ch < b.numberOfChannels; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) {
        const value = Math.random() * 2 - 1;
        d[i] = decay ? value * Math.pow(1 - i / n, decay) * (i < attack ? i / attack : 1) : value;
      }
    }
    return b;
  }
  duck(on) {  // the announcer is talking: pull the music right down and the car a little, so every call-out cuts through
    if (!this.started || on === this.duckOn) return;
    this.duckOn = on; const t = this.ctx.currentTime; this.mDuck.gain.setTargetAtTime(on ? 0.28 : 1, t, on ? 0.04 : 0.35);
    this.sDuck.gain.setTargetAtTime(on ? 0.5 : 1, t, on ? 0.04 : 0.35);
  }
  _duckImpact(k) {
    const t = this.ctx.currentTime;
    const amount = clamp(k, 0, 1);
    for (const g of [this.musicImpact.gain, this.motorImpact.gain]) {
      g.cancelScheduledValues(t);
      g.setTargetAtTime(1 - .33 * amount, t, .006);
      g.setTargetAtTime(1, t + .035 + .045 * amount, .052);
    }
  }
  _noiseSrc() { const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true; return s; }
  _engine() {
    const c = this.ctx; this.eng = makeGain(c, 0); const shaper = c.createWaveShaper(); const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = (i / 1023) * 2 - 1; curve[i] = Math.tanh(x * 2.2); }
    shaper.curve = curve; this.engFilter = biquad(c, 'lowpass', 900, 2.5); this.osc1 = oscillator(c, 'sawtooth'); this.osc2 = oscillator(c, 'square');
    this.osc3 = oscillator(c, 'triangle'); const g1 = makeGain(c, 0.5); const g2 = makeGain(c, 0.22); const g3 = makeGain(c, 0.6);
    this.osc1.connect(g1).connect(shaper); this.osc2.connect(g2).connect(shaper); this.osc3.connect(g3).connect(shaper);
    // intake rumble noise
    const n = this._noiseSrc(), nf = biquad(c, 'bandpass', 300, 1.2); this.engNoise = makeGain(c, 0.05); n.connect(nf).connect(this.engNoise).connect(shaper);
    this.engNoiseF = nf;
    // shift gate: the drive is cut for a few hundredths of a second on every upshift
    this.shiftG = c.createGain();
    shaper.connect(this.engFilter).connect(this.eng).connect(this.shiftG);
    this.motorTone = biquad(c, 'highshelf', 1150);
    this.motorImpact = makeGain(c, 1);
    this.shiftG.connect(this.motorTone).connect(this.motorImpact).connect(this.sfx);
    // turbo: a thin whistle that rises with revs under load
    this.turbo = oscillator(c, 'sine', 2000); this.turboG = makeGain(c, 0); this.turbo.connect(this.turboG).connect(this.synthetic); this.turbo.start();
    this._gear = 1; this._thr = 0; this._popCool = 0;
    for (const o of [this.osc1, this.osc2, this.osc3]) o.start();
    n.start();
  }
  _wind() {
    const c = this.ctx, n = this._noiseSrc(); this.windF = biquad(c, 'bandpass', 600, 0.4); this.wind = makeGain(c, 0);
    n.connect(this.windF).connect(this.wind).connect(this.synthetic); n.start();
  }
  _tyres() {
    const c = this.ctx, n = this._noiseSrc(), f = biquad(c, 'bandpass', 1500, 6); this.tyreF = f;
    this.tyre = makeGain(c, 0); n.connect(f).connect(this.tyre).connect(this.synthetic); n.start();
    const n2 = this._noiseSrc(), f2 = biquad(c, 'lowpass', 380); this.gravel = makeGain(c, 0); n2.connect(f2).connect(this.gravel).connect(this.synthetic);  // gravel rumble
    n2.start();
    // metal-on-rail scrape: a resonant grind whose pitch follows speed
    const n3 = this._noiseSrc(), f3 = biquad(c, 'bandpass', 2200, 3); this.scrapeF = f3; this.scrape = makeGain(c, 0);
    n3.connect(f3).connect(this.scrape).connect(this.synthetic); n3.start();
  }
  _nitro() {
    const c = this.ctx, n = this._noiseSrc(), f = biquad(c, 'highpass', 1800); this.nitroG = makeGain(c, 0);
    n.connect(f).connect(this.nitroG).connect(this.synthetic); n.start();
    // the low roar of the burn under the hiss, with a flutter so it sounds like flame, not wind
    const n2 = this._noiseSrc(), f2 = biquad(c, 'lowpass', 320, 1.5); this.nitroRoar = makeGain(c, 0); const flut = c.createOscillator();
    flut.frequency.value = 23; const fg = makeGain(c, 0); this.nitroFlut = fg; flut.connect(fg).connect(this.nitroRoar.gain);
    n2.connect(f2).connect(this.nitroRoar).connect(this.synthetic); n2.start(0, 0.7); flut.start();
  }
  _ambience() {
    const c = this.ctx, n = this._noiseSrc(), f = biquad(c, 'lowpass', 500); this.amb = makeGain(c, 0);
    const lfo = c.createOscillator(); lfo.frequency.value = 0.11; const lg = makeGain(c, 0.02); lfo.connect(lg).connect(this.amb.gain);
    n.connect(f).connect(this.amb).connect(this.synthetic); n.start(); lfo.start();
  }
  _music() {
    this.music = new Music(this.ctx, this.musicBus, this.noiseBuf, this.hall);
    // the sequencer also runs from a timer so the score keeps time even when frames stall
    this.musicTimer = setInterval(() => { if (!this.paused && this.ctx.state === 'running') this.music.schedule(); }, 60);
  }
  setVolumes(master, music, sfx, muted) {
    this.master = master; this.musicVol = music; this.sfxVol = sfx; this.muted = muted;
    if (!this.started) return;
    const t = this.ctx.currentTime; this.out.gain.setTargetAtTime(muted ? 0 : master, t, 0.05); this.musicBus.gain.setTargetAtTime(music, t, 0.05);
    this.sfx.gain.setTargetAtTime(sfx, t, 0.05); this.hit.gain.setTargetAtTime(sfx, t, 0.05);
  }
  setPaused(p) { this.paused = p; if (!this.started) return; if (p) this.ctx.suspend(); else this.ctx.resume(); }
  setDriving(on) { this.driving = on; }
  update(dt, s) {
    if (!this.started || this.paused) return;
    const t = this.ctx.currentTime, k = 0.04;
    const mode = s.menu ? 'menu' : s.dead ? 'wreck' : s.boss ? 'boss' : 'drive';  // music: mode/biome/intensity drive the sequencer's layers
    if (mode !== this._mMode || (this._mT = (this._mT || 0) + dt) > 0.25) {
      this._mT = 0; this._mMode = mode; this.music.set({ mode, biome: s.biome, speed: s.speed || 0, excite: s.excite || 0 });
    }
    this.music.schedule();
    if (!s.active) {
      this.samples?.rest(s.menu);
      this.eng.gain.setTargetAtTime(s.menu ? 0.0 : 0.0, t, 0.2); this.wind.gain.setTargetAtTime(0, t, 0.2); this.tyre.gain.setTargetAtTime(0, t, 0.1);
      this.nitroG.gain.setTargetAtTime(0, t, 0.1); this.gravel.gain.setTargetAtTime(0, t, 0.1); this.scrape.gain.setTargetAtTime(0, t, 0.05);
      this.turboG.gain.setTargetAtTime(0, t, 0.1); this.nitroRoar.gain.setTargetAtTime(0, t, 0.1); this.nitroFlut.gain.setTargetAtTime(0, t, 0.1);
      this.amb.gain.setTargetAtTime(s.menu ? 0.05 : 0, t, 0.5);
      return;
    }
    // wheels off the ground spin free: rev climbs
    const rpm = s.air ? Math.min(7400, s.rpm * 1.18 + 400) : s.rpm, f0 = (rpm / 60) * 3; // V6 firing frequency-ish
    this.osc1.frequency.setTargetAtTime(f0, t, k); this.osc2.frequency.setTargetAtTime(f0 * 0.5, t, k); this.osc3.frequency.setTargetAtTime(f0 * 0.25, t, k);
    const load = s.load; this.engFilter.frequency.setTargetAtTime(400 + rpm * 0.32 * (0.55 + load * 0.6) + (s.nitro ? 900 : 0), t, k);
    this.engNoiseF.frequency.setTargetAtTime(150 + rpm * 0.08, t, k); const engVol = s.dead ? 0 : 0.11 + load * 0.1 + (rpm / 7600) * 0.05;
    this.eng.gain.setTargetAtTime(this.samples ? 0 : engVol, t, 0.06); const spd = s.speed;
    const brightness = -2 + 4.5 * clamp(load, 0, 1) - 1.5 * clamp((rpm - 5100) / 2100, 0, 1);
    this.motorTone.gain.setTargetAtTime(brightness, t, .045);
    // airborne: the tyres go quiet and the wind takes over
    const airK = s.air ? clamp(s.air / 3, 0.4, 1) : 0;
    const wind = clamp(spd / 70, 0, 1) ** 2 * 0.4 * (s.tunnel ? 1.5 : 1) + airK * 0.25;
    this.wind.gain.setTargetAtTime(wind, t, 0.1);
    this.windF.frequency.setTargetAtTime(300 + spd * 14 - airK * 250, t, 0.1); const squeal = clamp((Math.abs(s.slip) - 0.1) / 0.3, 0, 1) * clamp(spd / 15, 0, 1);
    this.tyre.gain.setTargetAtTime(squeal * 0.55, t, 0.05); this.tyreF.frequency.setTargetAtTime(1200 + squeal * 500, t, 0.05);
    this.gravel.gain.setTargetAtTime(s.gravel ? clamp(spd / 20, 0, 1) * 0.25 : 0, t, 0.05);
    this.scrape.gain.setTargetAtTime(s.scrape ? clamp(spd / 30, 0.15, 1) * 0.32 : 0, t, 0.03);
    this.scrapeF.frequency.setTargetAtTime(1500 + spd * 22 + Math.random() * 300, t, 0.02); this.nitroG.gain.setTargetAtTime(s.burst ? 0.42 : s.nitro ? 0.22 : 0, t, 0.06);
    const roar = s.burst ? 0.5 : s.nitro ? 0.3 : 0; this.nitroRoar.gain.setTargetAtTime(roar, t, roar ? 0.05 : 0.15); this.nitroFlut.gain.setTargetAtTime(roar * 0.35, t, 0.1);
    // turbo whistle: only under real load, strongest high in the rev range
    const spool = s.dead ? 0 : clamp(load, 0, 1) * clamp((rpm - 2500) / 4500, 0, 1) ** 2; this.turbo.frequency.setTargetAtTime(1500 + rpm * 0.42, t, 0.08);
    this.turboG.gain.setTargetAtTime(spool * 0.022, t, 0.12);
    this.samples?.drive(s, rpm, load, spool, wind, squeal);
    const gear = s.gear || 1; if (gear > this._gear && load > 0.6 && spd > 6 && !s.air && !s.dead) this._shift(spool);  // upshift under power: cut, blow-off, catch
    this._gear = gear;
    const thr = s.throttle ?? load; this._popCool = Math.max(0, this._popCool - dt);  // lifting off at high revs: the exhaust crackles and pops for a moment
    if (this._thr > 0.5 && thr < 0.1 && rpm > 3200 && spd > 10 && !s.dead && this._popCool <= 0) {
      this._popCool = 1.2; this._pops(Math.round(3 + Math.random() * 4), rpm / 7600);
    }
    this._thr = thr; this.amb.gain.setTargetAtTime(s.coast ? 0.06 : 0.025, t, 0.8);
  }
  _shift(spool) {  // upshift: the engine note drops out for ~70 ms, the dump valve hisses, the next gear bites
    const c = this.ctx, t = c.currentTime, g = this.shiftG.gain; g.cancelScheduledValues(t);
    g.setValueAtTime(1, t); g.linearRampToValueAtTime(0.22, t + 0.015); g.setValueAtTime(0.22, t + 0.07); g.linearRampToValueAtTime(1, t + 0.14);
    if (this.samples) this.samples.play('shift', .64 + .36 * spool);
    else if (spool > 0.15) {
      const n = bufferSource(c, this.noiseBuf), f = biquad(c, 'bandpass', undefined, 1.6); f.frequency.setValueAtTime(4200, t + 0.01);
      f.frequency.exponentialRampToValueAtTime(1600, t + 0.3); const ng = c.createGain(); ng.gain.setValueAtTime(0.0001, t + 0.01);
      ng.gain.exponentialRampToValueAtTime(0.14 * spool + 0.04, t + 0.03); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.32); n.connect(f).connect(ng).connect(this.sfx);
      n.start(t, Math.random()); n.stop(t + 0.35);
    }
    this.onShift && this.onShift();
  }
  _pops(n, k) {  // exhaust crackle on the overrun: uneven, short, low pops with a click on top
    const c = this.ctx; let st = c.currentTime + 0.04;
    for (let i = 0; i < n; i++) {
      st += 0.04 + Math.random() * 0.11;
      if (this.onPop) setTimeout(this.onPop, (st - c.currentTime) * 1000);
      if (this.samples?.play('pop', (.45 + .55 * k) * (.65 + .35 * Math.random()), st)) continue;
      const b = bufferSource(c, this.noiseBuf); const f = biquad(c, 'lowpass', 700 + Math.random() * 900); const g = c.createGain();
      const a = (0.18 + Math.random() * 0.22) * (0.5 + k * 0.5); g.gain.setValueAtTime(0.0001, st); g.gain.exponentialRampToValueAtTime(a, st + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0008, st + 0.03 + Math.random() * 0.04); b.connect(f).connect(g).connect(this.sfx); b.start(st, Math.random()); b.stop(st + 0.1);
    }
  }
  _passby(k) {  // a car flashing past: the classic Doppler drop, a short engine-ish tone falling with a rush of air
    const c = this.ctx, t = c.currentTime, o = oscillator(c, 'sawtooth'), f0 = 260 + k * 120;
    o.frequency.setValueAtTime(f0 * 1.35, t); o.frequency.setValueAtTime(f0 * 1.3, t + 0.12); o.frequency.exponentialRampToValueAtTime(f0 * 0.72, t + 0.32);
    const lf = biquad(c, 'lowpass'); lf.frequency.setValueAtTime(2400, t); lf.frequency.exponentialRampToValueAtTime(600, t + 0.45); const og = c.createGain();
    og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.09 * k, t + 0.12); og.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    o.connect(lf).connect(og).connect(this.sfx); o.start(t); o.stop(t + 0.55); const n = bufferSource(c, this.noiseBuf);
    const f = biquad(c, 'bandpass', undefined, 1.4); f.frequency.setValueAtTime(2600, t); f.frequency.exponentialRampToValueAtTime(450, t + 0.4); const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.28 * k, t + 0.1); g.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
    n.connect(f).connect(g).connect(this.sfx); n.start(t, Math.random()); n.stop(t + 0.5);
  }
  metalHit(strength) {
    if (!this.started || this.paused || !(strength > 0)) return;
    const c = this.ctx, t = c.currentTime;
    if (t < this.nextMetalHit) return;
    this.nextMetalHit = t + .095;
    const k = Math.min(1, strength), pitch = .93 + Math.random() * .14;
    // Uneven panel resonances over the recorded impact. The bright edge dies away first.
    for (const [hz, peak, decay] of [[385, .11, .34], [694, .08, .29], [1510, .06, .18], [2720, .04, .10]]) {
      const tone = oscillator(c, 'sine', hz * pitch), env = c.createGain();
      const end = t + decay * (.6 + .65 * k);
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(peak * Math.sqrt(k), t + .002);
      env.gain.exponentialRampToValueAtTime(.0001, end);
      tone.connect(env).connect(this.hit);
      tone.start(t); tone.stop(end);
    }
  }
  // a car hitting something, built in layers on the crash bus: sub boom (felt more than heard), a sharp crack, distorted crunching body, crumpling sheet metal,
  // a dull clank, glass and debris on the big ones, a short room tail.
  _crash(k) {
    const c = this.ctx, t = c.currentTime, v = 0.12 + k * 0.78, H = this.hit;
    const noise = (st, dur) => { const n = bufferSource(c, this.noiseBuf); n.start(st, Math.random() * 1.0); n.stop(st + dur); return n; };
    // 1. sub boom through the soft clip
    const o = oscillator(c, 'sine'); o.frequency.setValueAtTime(72 + k * 18, t); o.frequency.exponentialRampToValueAtTime(26, t + 0.18 + k * 0.3);
    const og = c.createGain(); og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(v * 0.95, t + 0.006);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + k * 0.45); o.connect(og).connect(this.softClip); o.start(t); o.stop(t + 0.8);
    const cr = noise(t, 0.05), crf = biquad(c, 'highpass', 1800), crg = c.createGain(); crg.gain.setValueAtTime(v * 0.9, t);  // 2. crack: a few milliseconds of bright noise
    crg.gain.exponentialRampToValueAtTime(0.001, t + 0.03); cr.connect(crf).connect(crg).connect(H);
    // 3. crunching body: noise swept down through a lowpass, then clipped hard
    const n = noise(t, 0.9), f = biquad(c, 'lowpass', undefined, 2); f.frequency.setValueAtTime(2400 + k * 2400, t);
    f.frequency.exponentialRampToValueAtTime(260, t + 0.16 + k * 0.4); const ws = c.createWaveShaper();
    ws.curve = this._hardCurve || (this._hardCurve = this._curve((x) => Math.tanh(x * 7))); const g = c.createGain(); g.gain.setValueAtTime(v * 0.42, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2 + k * 0.45); n.connect(f).connect(ws).connect(g).connect(H); if (k > 0.35) g.connect(this.hitSend);
    const grains = Math.round(3 + k * 9);  // 4. crumpling sheet metal: short resonant grains scattered over a quarter second
    for (let i = 0; i < grains; i++) {
      const st = t + 0.01 + Math.pow(Math.random(), 1.6) * (0.12 + k * 0.22), gn = noise(st, 0.07), bf = biquad(c, 'bandpass', undefined, 5);
      bf.frequency.value = 500 + Math.random() * 2200; const gg = c.createGain(); gg.gain.setValueAtTime(0.0001, st);
      gg.gain.exponentialRampToValueAtTime(v * (0.35 + Math.random() * 0.35), st + 0.003); gg.gain.exponentialRampToValueAtTime(0.0005, st + 0.025 + Math.random() * 0.04);
      gn.connect(bf).connect(gg).connect(H);
    }
    // 5. clank: one noise tick rung through tight low-mid resonators (a panel, not a bell)
    const det = 0.85 + Math.random() * 0.3, tick = noise(t, 0.02), tg = makeGain(c, v * 2.2); tick.connect(tg);
    for (const [fr, d] of [[240, 0.22], [455, 0.16], [790, 0.11]]) {
      const rf = biquad(c, 'bandpass', undefined, 18); rf.frequency.value = fr * det; const rg = c.createGain(); rg.gain.setValueAtTime(1, t);
      rg.gain.exponentialRampToValueAtTime(0.001, t + d * (0.6 + k)); tg.connect(rf).connect(rg).connect(H);
    }
    if (k > 0.4) {  // 6. glass and debris
      const m = Math.round(5 + k * 12);
      for (let i = 0; i < m; i++) {
        const st = t + 0.02 + Math.random() * (0.15 + k * 0.35), b = noise(st, 0.12), hf = biquad(c, 'bandpass', undefined, 10);
        hf.frequency.value = 3200 + Math.random() * 5500; const bg = c.createGain(); bg.gain.setValueAtTime(0.0001, st);
        bg.gain.exponentialRampToValueAtTime(0.16 * k, st + 0.003); bg.gain.exponentialRampToValueAtTime(0.0005, st + 0.04 + Math.random() * 0.07);
        b.connect(hf).connect(bg).connect(H); if (i % 3 === 0) bg.connect(this.hitSend);
      }
    }
    if (k > 0.5) this._duckImpact((k - 0.5) * 2);
  }
  blip(kind, strength = 1) {  // one-shot sounds
    if (!this.started || this.paused) return;
    if (kind === 'impact' && strength < .4) kind = 'bump';
    if (this.samples?.play(kind, strength)) {
      if ((kind === 'impact' || kind === 'railHit' || kind === 'wreck') && strength > .5) {
        const force = (Math.min(1, strength) - .5) * 2;
        if (kind === 'impact') this.samples.play('crunch', Math.sqrt(force));
        this._duckImpact(force);
      }
      if (kind === 'land' && strength > .65) this._duckImpact(.66 * strength);
      if (kind === 'explode') this._duckImpact(.9 * strength);
      if (kind === 'ignite' && strength > .9) this.music.accent(.9);
      if (kind === 'burst' && strength > .9) this.music.accent(.9);
      return;
    }
    const c = this.ctx, t = c.currentTime;
    if (['impact','bump','railHit','wreck','rebound'].includes(kind)) { this._crash(clamp(strength, 0.05, 1)); return; }
    if (kind === 'passby') { this._passby(clamp(strength, 0.3, 1.2)); return; }
    if (kind === 'ramp') {
      const k = clamp(strength, 0.3, 1);  // hollow steel deck clang as the tyres hit the kicker, then a rising rush of air
      for (const [fr, d, a] of [[180, 0.25, 1], [262, 0.2, 0.7], [530, 0.12, 0.4]]) {
        const o = oscillator(c, 'triangle'); o.frequency.setValueAtTime(fr, t); o.frequency.exponentialRampToValueAtTime(fr * 0.8, t + d); const og = c.createGain();
        og.gain.setValueAtTime(0.22 * a * k, t); og.gain.exponentialRampToValueAtTime(0.001, t + d); o.connect(og).connect(this.sfx); o.start(t);
        o.stop(t + d + 0.05);
      }
      const n = bufferSource(c, this.noiseBuf), f = biquad(c, 'bandpass', undefined, 1.2); f.frequency.setValueAtTime(300, t);
      f.frequency.exponentialRampToValueAtTime(3000, t + 0.6); const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.3 * k, t + 0.15); g.gain.exponentialRampToValueAtTime(0.001, t + 0.8); n.connect(f).connect(g).connect(this.sfx);
      n.start(t, Math.random()); n.stop(t + 0.85);
      return;
    }
    if (kind === 'hoop') {
      const base = 660 * (0.85 + strength * 0.3);  // a bright rising arpeggio with a shimmer tail; climbs higher the longer the chain
      [1, 1.25, 1.5, 2].forEach((m, i) => {
        const st = t + i * 0.055, o = oscillator(c, 'sine', base * m), o2 = oscillator(c, 'triangle', base * m * 2.003), og = c.createGain();
        og.gain.setValueAtTime(0.0001, st); og.gain.exponentialRampToValueAtTime(0.16, st + 0.01); og.gain.exponentialRampToValueAtTime(0.001, st + 0.5); o.connect(og);
        o2.connect(og); og.connect(this.sfx); o.start(st); o2.start(st);
        o.stop(st + 0.55); o2.stop(st + 0.55);
      });
      const n = bufferSource(c, this.noiseBuf), f = biquad(c, 'highpass', 6000), g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.08, t + 0.05); g.gain.exponentialRampToValueAtTime(0.001, t + 0.7); n.connect(f).connect(g).connect(this.sfx);
      n.start(t, Math.random()); n.stop(t + 0.75);
      return;
    }
    if (kind === 'ignite') {
      const k = clamp(strength, 0.3, 1); if (k > 0.9) this.music.accent(0.9);  // nitro ignition: a low chest thump and a burst of hissing flame that opens up
      const o = oscillator(c, 'sine'); o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.25); const og = c.createGain();
      og.gain.setValueAtTime(0.5 * k, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.connect(og).connect(this.sfx); o.start(t);
      o.stop(t + 0.32); const n = bufferSource(c, this.noiseBuf); const f = biquad(c, 'lowpass'); f.frequency.setValueAtTime(500, t);
      f.frequency.exponentialRampToValueAtTime(5500, t + 0.18); f.frequency.exponentialRampToValueAtTime(1800, t + 0.6); const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.38 * k, t + 0.04); g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
      n.connect(f).connect(g).connect(this.sfx); n.start(t, Math.random()); n.stop(t + 0.7);
      return;
    }
    if (kind === 'whoosh') {
      const n = bufferSource(c, this.noiseBuf), f = biquad(c, 'bandpass', undefined, 1.5); f.frequency.setValueAtTime(400, t);
      f.frequency.exponentialRampToValueAtTime(2400, t + 0.35); const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22 * strength, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45); n.connect(f).connect(g).connect(this.sfx);
      n.start(t, Math.random()); n.stop(t + 0.5);
      return;
    }
    if (kind === 'smash' || kind === 'explode' || kind === 'bosshit') {
      // noise body: short woody crack, long rolling boom, or a metallic slam
      const big = kind === 'explode', n = bufferSource(c, this.noiseBuf), f = biquad(c, big ? 'lowpass' : 'bandpass', undefined, big ? 0.7 : 1.4);
      f.frequency.setValueAtTime(big ? 2600 : kind === 'smash' ? 1100 : 1800, t); f.frequency.exponentialRampToValueAtTime(big ? 140 : 380, t + (big ? 1.3 : 0.25));
      const g = c.createGain(), v = (big ? 0.85 : 0.45) * strength; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + (big ? 1.6 : 0.3));
      const bus = big || kind === 'bosshit' ? this.hit : this.sfx; if (big) this._duckImpact(0.9 * strength);
      n.connect(f).connect(g).connect(bus); if (big) g.connect(this.hitSend);
      n.start(t, Math.random()); n.stop(t + 1.8); const o = oscillator(c, 'sine'); o.frequency.setValueAtTime(big ? 70 : 120, t);
      o.frequency.exponentialRampToValueAtTime(big ? 28 : 55, t + (big ? 0.9 : 0.15)); const og = c.createGain(); og.gain.setValueAtTime(v * (big ? 1.1 : 0.7), t);
      og.gain.exponentialRampToValueAtTime(0.001, t + (big ? 1.1 : 0.2)); o.connect(og).connect(big ? this.softClip : bus); o.start(t); o.stop(t + 1.2);
      if (kind === 'bosshit') {
        for (const [fr, d] of [[310, 0.9], [523, 0.6], [887, 0.4]]) {  // inharmonic partials ring like struck steel
          const p = oscillator(c, 'sine', fr), pg = c.createGain(); pg.gain.setValueAtTime(0.12 * strength, t); pg.gain.exponentialRampToValueAtTime(0.0008, t + d);
          p.connect(pg).connect(this.sfx); p.start(t); p.stop(t + d + 0.05);
        }
      }
      return;
    }
    if (kind === 'pad' || kind === 'shock') {
      // pad: bright upward zip; shock: deep thump + airy sweep
      const n = bufferSource(c, this.noiseBuf), f = biquad(c, 'bandpass', undefined, kind === 'pad' ? 3 : 1.1), f0 = kind === 'pad' ? 900 : kind === 'shock' ? 300 : 1500;
      const f1 = kind === 'pad' ? 5200 : kind === 'shock' ? 2600 : 420; f.frequency.setValueAtTime(f0, t);
      f.frequency.exponentialRampToValueAtTime(f1, t + (kind === 'pad' ? 0.35 : 0.5)); const g = c.createGain(); const v = (kind === 'pad' ? 0.35 : 0.6) * strength;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + (kind === 'shock' ? 0.9 : 0.55));
      n.connect(f).connect(g).connect(this.sfx); n.start(t, Math.random()); n.stop(t + 1); const o = oscillator(c, kind === 'pad' ? 'triangle' : 'sine');
      o.frequency.setValueAtTime(kind === 'pad' ? 380 : kind === 'shock' ? 90 : 150, t);
      o.frequency.exponentialRampToValueAtTime(kind === 'pad' ? 1500 : kind === 'shock' ? 32 : 48, t + (kind === 'pad' ? 0.3 : 0.6)); const og = c.createGain();
      og.gain.setValueAtTime(v * (kind === 'pad' ? 0.35 : 1), t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.7); o.connect(og).connect(this.sfx); o.start(t);
      o.stop(t + 0.75);
      return;
    }
    if (kind === 'land' || kind === 'takeoff' || kind === 'swoosh') {
      // land: low body thump + suspension clack; takeoff: rising air rush; swoosh: a car flashing past
      const n = bufferSource(c, this.noiseBuf), f = c.createBiquadFilter(), g = c.createGain();
      if (kind === 'land') {
        f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(120, t + 0.3); g.gain.setValueAtTime(0.5 * strength, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.35); const o = oscillator(c, 'sine'); o.frequency.setValueAtTime(72, t);
        o.frequency.exponentialRampToValueAtTime(34, t + 0.28); const og = c.createGain(); og.gain.setValueAtTime(0.75 * strength, t);
        og.gain.exponentialRampToValueAtTime(0.001, t + 0.32); o.connect(og).connect(this.sfx); o.start(t); o.stop(t + 0.35);
        for (const d of [0.05, 0.11]) {
          const k = oscillator(c, 'square', 180 + Math.random() * 60), kg = c.createGain(); kg.gain.setValueAtTime(0.05 * strength, t + d);
          kg.gain.exponentialRampToValueAtTime(0.0005, t + d + 0.05); k.connect(kg).connect(this.sfx); k.start(t + d); k.stop(t + d + 0.06);
        }
      } else {
        const up = kind === 'takeoff'; f.type = 'bandpass'; f.Q.value = up ? 0.9 : 2.2; f.frequency.setValueAtTime(up ? 350 : 2400, t);
        f.frequency.exponentialRampToValueAtTime(up ? 1900 : 500, t + (up ? 0.55 : 0.4)); g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime((up ? 0.3 : 0.26) * strength, t + (up ? 0.12 : 0.06)); g.gain.exponentialRampToValueAtTime(0.001, t + (up ? 0.7 : 0.45));
      }
      n.connect(f).connect(g).connect(this.sfx); n.start(t, Math.random()); n.stop(t + 0.8);
      return;
    }
    if (kind === 'alarm') {
      for (let i = 0; i < 4; i++) {
        const o = oscillator(c, 'square', i % 2 ? 587 : 784), f = biquad(c, 'lowpass', 1800), g = c.createGain(), st = t + i * 0.2;
        g.gain.setValueAtTime(0.0001, st); g.gain.exponentialRampToValueAtTime(0.07 * strength, st + 0.02); g.gain.setValueAtTime(0.07 * strength, st + 0.15);
        g.gain.exponentialRampToValueAtTime(0.0008, st + 0.19); o.connect(f).connect(g).connect(this.sfx); o.start(st); o.stop(st + 0.2);
      }
      return;
    }
    const notes = {  // musical blips: reward (rising), combo, pickup, warn
      reward: [76, 83], drift: [72, 79, 84], pickup: [81, 88], combo: [79, 86, 91], warn: [62, 58], ui: [84], deny: [55], burst: [64, 71, 76], discover: [69, 76, 81, 88],
    }[kind];
    if (!notes) return;
    notes.forEach((m, i) => {
      const o = oscillator(c, i === 0 ? 'triangle' : 'sine', 440 * Math.pow(2, (m - 69) / 12)), g = c.createGain(), st = t + i * 0.06; g.gain.setValueAtTime(0.0001, st);
      g.gain.exponentialRampToValueAtTime(0.09 * strength, st + 0.015); g.gain.exponentialRampToValueAtTime(0.0008, st + 0.32); o.connect(g).connect(this.sfx); o.start(st);
      o.stop(st + 0.36);
    });
  }
}
