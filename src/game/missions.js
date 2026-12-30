// Run missions: three live goals at a time. Finishing one pays out ◆ and, after a short beat,
// draws a fresh goal one tier harder, so an endless run always has something to chase. Progress lives in run.missions so a paused / resumed run keeps it.
// kind: event name fed by the game; max: the value is a running best (distance, speed), not a count
const POOL = [
  { kind: 'ko', starter: true, text: (n) => `击倒 ${n}`, base: 2, step: 2, pay: 60 }, { kind: 'pass', starter: true, text: (n) => `超车 ${n}`, base: 9, step: 4, pay: 50 },
  { kind: 'near', starter: true, text: (n) => `擦身 ${n}`, base: 4, step: 3, pay: 45 }, { kind: 'drift', starter: true, text: (n) => `漂移 ${n}`, base: 2, step: 2, pay: 45 },
  { kind: 'smash', starter: true, text: (n) => `撞碎 ${n}`, base: 5, step: 4, pay: 35 }, { kind: 'hoop', text: (n) => `光环 ${n}`, base: 2, step: 2, pay: 70 },
  { kind: 'air', text: (n) => `腾空 ${n}s`, base: 4, step: 4, pay: 60 }, { kind: 'land', text: (n) => `完美落地 ${n}`, base: 2, step: 2, pay: 65 },
  { kind: 'trap', text: (n) => `测速 ${n}★`, base: 3, step: 3, pay: 60 }, { kind: 'trick', text: (n) => `特技 ${n}`, base: 1, step: 1, pay: 70 },
  { kind: 'pad', text: (n) => `加速带 ${n}`, base: 5, step: 4, pay: 35 }, { kind: 'dist', starter: true, text: (n) => `行驶 ${n} km`, base: 3, step: 3, pay: 60, max: true },
  { kind: 'speed', starter: true, text: (n) => `时速 ${n}`, base: 255, step: 15, pay: 45, max: true, cap: 330 },
  { kind: 'route', text: (n) => `跳台/快线 ${n}`, base: 1, step: 1, pay: 65 }, { kind: 'race', text: (n) => `夺冠 ${n}`, base: 1, step: 1, pay: 90 },
];
const BY_KIND = Object.fromEntries(POOL.map((p) => [p.kind, p]));

function target(def, tier) { const n = def.base + def.step * tier; return def.cap ? Math.min(def.cap, n) : n; }

export class Missions {
  constructor(game) { this.g = game; this.list = []; this.tier = 0; this.refill = []; }
  start(saved) {  // fresh run: three goals of the easiest tier; resumed run: whatever was saved
    this.refill = [];
    if (saved && Array.isArray(saved.list) && saved.list.every((m) => BY_KIND[m.kind])) { this.list = saved.list.map((m) => ({ ...m })); this.tier = saved.tier || 0; } else {
      this.list = []; this.tier = 0;
      for (let i = 0; i < 3; i++) this.list.push(this._draw(0));
    }
    this.g.run.missions = this.state();
  }
  state() { return { list: this.list, tier: this.tier }; }
  _draw(tier, avoid) {
    const taken = new Set(this.list.filter(Boolean).map((m) => m.kind)); if (avoid) taken.add(avoid);
    // the first goals of a run can all be done on the opening stretch; ramps, hoops, forks come later
    const opts = POOL.filter((p) => !taken.has(p.kind) && (tier > 0 || p.starter)), def = opts[Math.floor(Math.random() * opts.length)], goal = target(def, tier);
    return { kind: def.kind, goal, prog: 0, tier, pay: Math.round(def.pay * (1 + tier * 0.35)), done: false, doneT: 0 };
  }
  text(m) { return BY_KIND[m.kind].text(m.goal); }
  // add to a counter
  ev(kind, n = 1) { for (const m of this.list) if (m.kind === kind && !m.done && !BY_KIND[kind].max) this._set(m, m.prog + n); }
  // report a running value (distance, speed): progress is the best seen
  value(kind, v) { for (const m of this.list) if (m.kind === kind && !m.done && v > m.prog) this._set(m, v); }
  _set(m, v) {
    const before = m.prog; m.prog = Math.min(m.goal, v);
    // the phone panel peeks in on a whole step of a counted goal, not on every metre or km/h
    if (!BY_KIND[m.kind].max && Math.floor(m.prog) !== Math.floor(before)) this.changedT = this.g.time;
    if (m.prog >= m.goal) this._complete(m);
    // a halfway nudge for the counted goals, so the player knows it is moving
    else if (before < m.goal / 2 && m.prog >= m.goal / 2 && m.goal >= 4 && !BY_KIND[m.kind].max) this.g.addToast(`过半 · ${this.text(m)}`, 'pickup', `${fmt(m.prog)}/${m.goal}`);
  }
  _complete(m) {
    const g = this.g; m.done = true; m.doneT = g.time; this.changedT = g.time;
    const daily = g.progress.useDaily ? g.progress.useDaily() : false, pay = daily ? m.pay * 2 : m.pay; m.paid = pay; g._bank(pay, 'mission');
    g.run.score += 400 * (m.tier + 1); g.run.missionsDone = (g.run.missionsDone || 0) + 1; g.addToast(`✓ ${this.text(m)}`, 'discover', `+${pay} ◆${daily ? ' ×2' : ''}`);
    g.audio.blip('reward', 1); g.say && g.say('mission', ['任务完成！', '目标达成！', '又完成一个任务！'], 2); this.tier = Math.max(this.tier, m.tier + 1);
  }
  update() {
    for (let i = 0; i < this.list.length; i++) {  // a finished goal stays on show for a moment, then a harder one takes its slot
      const m = this.list[i];
      if (m.done && this.g.time - m.doneT > 3) { this.list[i] = null; this.list[i] = this._draw(this.tier, m.kind); this.changedT = this.g.time; }
    }
  }
}
function fmt(v) { return v % 1 ? v.toFixed(1) : String(v); }
