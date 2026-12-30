// Feel metrics (dev only, run on the 127.0.0.1 origin, muted). Turns "does it feel like an arcade racer"
// into counted observables: how often each feedback channel fires per minute of driving, and whether the
// camera / HUD / music respond the way the code claims. Nothing here is a similarity score by itself:
// each number is an observation; the targets in TARGETS are this project's own design targets.
//
//   const F = await import('/tests/feel.js');
//   const T = await (await import('/tests/uqsetup.js')).setup();
//   F.arm(__AL);                       // instrument (voice speaks into a stub, audio stays muted)
//   new (await import('/tests/bot.js')).Bot(__AL, { style: 'good' }).run(3000);
//   F.report();                        // per-minute rates + camera stats
//   F.disarm();
let S = null;

export function arm(A) {
  disarm();
  const g = A.game;
  const au = g.audio;
  const v = A.voice;
  const cam = A.camRig();
  const s = (S = { A, g, t0: g.time, ev: [], frames: [], undo: [], pass0: g.race.stat.passes });
  const rec = (type, key, extra) => s.ev.push({ t: +(g.time - s.t0).toFixed(2), type, key, ...extra });
  const wrap = (obj, name, fn) => {
    const orig = obj[name];
    obj[name] = function (...a) {
      return fn.call(this, orig, a);
    };
    s.undo.push(() => (obj[name] = orig));
  };
  // game clock for the announcer (its cooldowns use performance.now, and ticks run faster than real time)
  const pnow = performance.now.bind(performance);
  const base = pnow() - g.time * 1000;
  performance.now = () => base + g.time * 1000;
  s.undo.push(() => (performance.now = pnow));
  // announcer: enabled, but it speaks into a stub; a line "ends" when its length estimate runs out
  const ss = window.speechSynthesis;
  const speak = ss.speak;
  const cancel = ss.cancel;
  ss.speak = () => {};
  ss.cancel = () => {};
  s.undo.push(() => {
    ss.speak = speak;
    ss.cancel = cancel;
  });
  const en = [v.enabled, v.volume];
  v.enabled = true;
  v.volume = 1;
  s.undo.push(() => {
    v.stop();
    [v.enabled, v.volume] = en;
  });
  s.voice = v;
  wrap(v, '_speak', function (o, a) {
    rec('spoken', a[0], { line: a[1] });
    return o.apply(this, a);
  });
  wrap(g, 'say', function (o, a) {
    rec('say', a[0], { prio: a[2] || 1 });
    return o.apply(this, a);
  });
  wrap(g, 'addToast', function (o, a) {
    rec('toast', a[0]);
    return o.apply(this, a);
  });
  wrap(g, 'koCam', function (o, a) {
    rec('koCam', a[2] ? 'side' : 'focus');
    return o.apply(this, a);
  });
  wrap(au, 'blip', function (o, a) {
    rec('blip', a[0]);
    return o.apply(this, a);
  });
  for (const k of ['_shift', '_pops', '_crash', '_passby'])
    if (au[k])
      wrap(au, k, function (o, a) {
        rec('sfx', k.slice(1));
        return o.apply(this, a);
      });
  // per-frame sampler hung on the tick hook
  wrap(A, 'tick', function (o, a) {
    const n = a[0] ?? 1;
    for (let i = 0; i < n; i++) {
      o.call(this, 1, a[1]);
      if (v._u && performance.now() / 1000 >= v.busyUntil) v._u.onend && v._u.onend();
      const fb = g.feedback || {};
      if (fb.placePop && fb.placePop.k !== s.ppK) {
        s.ppK = fb.placePop.k;
        rec('placePop', fb.placePop.up ? 'up' : 'down', { n: fb.placePop.n });
      }
      if (fb.threat && fb.threat !== s.th) {
        s.th = fb.threat;
        rec('threat', fb.threat.side < 0 ? 'l' : fb.threat.side > 0 ? 'r' : 'b');
      }
      if (g.trick && g.trick !== s.trick) rec('trick', g.trick.kind);
      s.trick = g.trick;
      s.frames.push([g.speedKmh || 0, cam.fov, cam.vib || 0, cam.focusK || 0, cam.focusSide || 0, cam.driftW || 0, g.timeScale ?? 1, g.nitroOn || g.burstT > 0 ? 1 : 0, g.hitStop > 0 ? 1 : 0]);
    }
  });
  return s;
}

export function disarm() {
  if (!S) return;
  for (const u of S.undo.reverse()) u();
  S = null;
}

const q = (a, p) => {
  if (!a.length) return null;
  const b = [...a].sort((x, y) => x - y);
  return +b[Math.min(b.length - 1, Math.floor(p * b.length))].toFixed(2);
};
const corr = (x, y) => {
  const n = x.length;
  if (n < 3) return null;
  const mx = x.reduce((a, b) => a + b) / n;
  const my = y.reduce((a, b) => a + b) / n;
  let sxy = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sx += (x[i] - mx) ** 2;
    sy += (y[i] - my) ** 2;
  }
  return sx && sy ? +(sxy / Math.sqrt(sx * sy)).toFixed(3) : null;
};

export function report() {
  const s = S;
  const min = s.frames.length / 60 / 60;
  const count = (type, key) => s.ev.filter((e) => e.type === type && (key === undefined || e.key === key)).length;
  const rate = (n) => +(n / min).toFixed(1);
  const by = (type) => {
    const o = {};
    for (const e of s.ev) if (e.type === type) o[e.key] = (o[e.key] || 0) + 1;
    return o;
  };
  const spoken = s.ev.filter((e) => e.type === 'spoken');
  const gaps = spoken.slice(1).map((e, i) => e.t - spoken[i].t);
  const F = s.frames;
  const col = (i) => F.map((f) => f[i]);
  const spd = col(0);
  const fov = col(1);
  const sh = col(2);
  const fast = F.filter((f) => f[0] > 200).map((f) => f[2]);
  const slow = F.filter((f) => f[0] < 110).map((f) => f[2]);
  return {
    minutes: +min.toFixed(2),
    perMin: {
      spoken: rate(spoken.length),
      sayAttempts: rate(count('say')),
      toast: rate(count('toast')),
      koCam: rate(count('koCam')),
      placePop: rate(count('placePop')),
      threat: rate(count('threat')),
      shift: rate(count('sfx', 'shift')),
      pops: rate(count('sfx', 'pops')),
      passby: rate(count('sfx', 'passby')),
      crash: rate(count('sfx', 'crash')),
      trick: rate(count('trick')),
    },
    voiceGapS: { p10: q(gaps, 0.1), p50: q(gaps, 0.5), p90: q(gaps, 0.9), max: q(gaps, 1) },
    spokenKeys: by('spoken'),
    droppedKeys: (() => {
      const a = by('say');
      const b = by('spoken');
      const o = {};
      for (const k in a) if (a[k] > (b[k] || 0)) o[k] = a[k] - (b[k] || 0);
      return o;
    })(),
    passes: s.g.race.stat.passes - s.pass0,
    blips: by('blip'),
    placePop: by('placePop'),
    threat: by('threat'),
    cam: {
      kmh: { p10: q(spd, 0.1), p50: q(spd, 0.5), p90: q(spd, 0.9) },
      fov: { min: q(fov, 0), p50: q(fov, 0.5), max: q(fov, 1) },
      fovSpeedCorr: corr(spd, fov),
      shakeFast: q(fast, 0.5),
      shakeSlow: q(slow, 0.5),
      framesFocus: F.filter((f) => f[3] > 0.5).length,
      framesSide: F.filter((f) => f[4] > 0.5).length,
      driftWmax: q(col(5).map(Math.abs), 1),
      slowmoFrames: F.filter((f) => f[6] < 0.9).length,
      hitStopFrames: F.filter((f) => f[8]).length,
      nitroShare: +(col(7).reduce((a, b) => a + b, 0) / F.length).toFixed(3),
    },
    shakeSampleN: { fast: fast.length, slow: slow.length },
  };
}

export const events = () => S && S.ev;
