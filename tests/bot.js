// Autoplay test driver (dev only). Loaded in the browser from the vite dev server:
//   const { Bot } = await import('/tests/bot.js'); const b = new Bot(__AL, { style: 'good' }); b.run(3000);
// It replaces the keyboard with a steering/throttle controller that drives the real physics, picks skill
// cards by a preference list, fires missiles and jumps over traffic, and logs what a player would feel:
// place changes, overtakes, crashes/stalls, margins at elimination gates, skill use.
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const PREFS = {
  attack: ['missile', 'drone', 'tesla', 'emp', 'chain', 'spikes', 'thorns', 'mines', 'flamewake', 'turbo', 'salvage', 'tank', 'armor', 'shield', 'drift', 'repair', 'jump', 'glide', 'slam'],
  flight: ['jump', 'springs', 'landing', 'airdash', 'stomp', 'airtime', 'doublejump', 'glide', 'slam', 'turbo', 'tank', 'armor', 'missile', 'shield', 'drift', 'repair', 'spikes', 'mines'],
  speed: ['turbo', 'draft', 'corner', 'vortex', 'daredevil', 'launch', 'redline', 'tank', 'drift', 'armor', 'shield', 'jump', 'missile', 'repair', 'glide', 'spikes', 'slam', 'mines'],
  fortune: ['insurance', 'surge', 'lucky', 'crown', 'streak', 'bounty', 'interest', 'scavenger', 'turbo', 'tank', 'salvage', 'secondwind', 'magnet', 'tesla'],
};

export class Bot {
  constructor(A, opts = {}) {
    this.A = A;
    this.style = opts.style || 'good'; // good | sloppy
    this.build = opts.build || 'attack';
    this.skill = this.style === 'good' ? 1 : 0.8;
    this.s = {};
    this.lane = 1;
    this.laneT = 0;
    this.f = 0;
    this.ev = [];
    this.m = { frames: 0, overtakes: 0, overtaken: 0, stalls: 0, missiles: 0, jumps: 0, picks: [], gates: [], places: [], toasts: [], out: null, wins: 0, hits: 0 };
    this._place = null;
    this._stall = false;
    this._gateK = null;
    this._fire = false;
    this._jump = false;
    const self = this;
    A.input.controls = (dt) => self.controls(dt);
  }
  controls(dt) {
    const g = this.A.game;
    const ctl = { throttle: 1, brake: 0, steer: 0, handbrake: false, nitroHeld: false, nitroDouble: false, fire: false, jump: false, pick: 0 };
    if (!g || !g.active) return ctl;
    if (g.choice) {
      const prefs = PREFS[this.build];
      let best = 0;
      let bi = 99;
      g.choice.opts.forEach((id, i) => {
        const k = prefs.indexOf(id);
        const r = k < 0 ? 50 : k;
        if (r < bi) {
          bi = r;
          best = i;
        }
      });
      this.m.picks.push(g.choice.opts[best]);
      ctl.pick = best + 1;
      return ctl;
    }
    const v = g.vehicle;
    const route = g.route;
    const pr = g.routeProj;
    const spec = route.spec;
    const fwd = [];
    // forward lanes first, then (two-way roads) the oncoming lanes nearest the centre line for overtakes
    const nf = spec.twoWay ? spec.lanes / 2 : 0;
    for (let i = nf; i < spec.lanes; i++) fwd.push(-route.half + spec.laneW * (i + 0.5));
    const nFwd = fwd.length;
    if (spec.twoWay) fwd.push(-route.half + spec.laneW * (nf - 0.5));
    this.lane = clamp(this.lane, 0, fwd.length - 1);
    // traffic / rivals ahead in our lane: change lane, else slow (or jump)
    this.laneT -= dt;
    const blocked = (L, a0, a1) => {
      for (const c of g.traffic.cars) {
        if (c.taken || c.route !== route) continue;
        const d = c.zr - pr.z;
        if (d > a0 && d < a1 && Math.abs(c.l - L) < 2.3) return c;
      }
      if (g.race && g.race.on && route === g.net.main) {
        for (const h of g.race.hz) {
          const d = h.s - pr.z;
          if (h.kind === 'mine' && d > a0 && d < a1 && Math.abs(h.lat - L) < 1.8) return { v: 0, mine: true };
        }
      }
      if (g.race && g.race.on && route === g.net.main)
        for (const r of g.race.list) {
          if (!r.active || r.out || !r.model.root.visible) continue;
          const d = r.s - pr.z;
          if (d > a0 && d < a1 && Math.abs(r.lat - L) < 2.0) return { v: r.v, rival: true };
        }
      return null;
    };
    const look = 25 + v.speed * 1.0;
    // go for upgrade tokens like a player would
    for (const p of g.pickups.live.values()) {
      if (p.type !== 'upgrade' || p.route !== route) continue;
      const d = p.z - pr.z;
      if (d > 5 && d < 160) {
        const li = fwd.findIndex((x) => Math.abs(x - p.l) < 0.5);
        if (li >= 0) this.lane = li;
      }
    }
    const span = (i) => (i >= nFwd ? look * 2.6 + 60 : look);
    let blk = blocked(fwd[this.lane], 2, span(this.lane));
    // back out of the oncoming lane as soon as a forward lane is free
    if (this.lane >= nFwd && this.laneT <= 0) {
      for (let i = 0; i < nFwd; i++)
        if (!blocked(fwd[i], -10, look)) {
          this.lane = i;
          this.laneT = 0.8;
          break;
        }
    }
    if (blk && this.laneT <= 0) {
      for (let i = 0; i < fwd.length; i++) {
        if (i === this.lane) continue;
        if (!blocked(fwd[i], -8, span(i))) {
          this.lane = i;
          this.laneT = 1.2;
          blk = null;
          break;
        }
      }
    }
    // incoming rival missile: switch lane late (good driver) or hop it
    if (g.race && g.race.on && route === g.net.main)
      for (const h of g.race.hz) {
        const d = pr.z - h.s;
        if (h.kind !== 'missile' || d < 0 || h.botDodged) continue;
        if (d < (this.style === 'good' ? 14 : 6) && Math.abs(h.lat - fwd[this.lane]) < 1.6 && fwd.length > 1) {
          h.botDodged = true;
          this.lane = (this.lane + 1) % fwd.length;
          this.laneT = 1;
          this.m.dodges = (this.m.dodges || 0) + 1;
        }
      }
    // pure pursuit on the target lane
    const L = fwd[this.lane];
    const la = 10 + v.speed * 0.55;
    route.sample(pr.z + la, this.s);
    const px = this.s.x + this.s.nx * L;
    const pz = pr.z + la + this.s.nz * L;
    const want = Math.atan2(px - v.x, pz - v.z);
    const err = wrap(want - v.psi);
    ctl.steer = clamp(err * 3.2 * this.skill, -1, 1);
    // speed: corner limit from curvature ahead
    let kmax = 0;
    for (let d = 10; d <= 30 + v.speed * 2.2; d += 10) {
      route.sample(Math.min(route.z1 - 1, pr.z + d), this.s);
      kmax = Math.max(kmax, Math.abs(this.s.k || 0));
    }
    const vmax = kmax > 1e-4 ? Math.sqrt((this.style === 'good' ? 9.5 : 12) / kmax) : 999;
    let vt = Math.min(vmax, 95);
    if (blk && !blk.rival && !(g.skills.lv.jump && g.skills.jumpCd <= 0)) vt = Math.min(vt, (blk.v || 0) + (blk.rival ? 2 : -2));
    vt = Math.max(vt, 7); // never park behind a wreck: crawl and steer round it
    if (v.speed > vt + 1.5) {
      ctl.throttle = 0;
      ctl.brake = v.speed > vt + 6 ? 1 : 0.5;
    }
    ctl.nitroHeld = (this.style === 'good' || g.lastStand) && kmax < 1 / 300 && v.speed < vt - 3 && g.run.nitro > 30;
    // skills
    // flight build: hop over whatever is right in front (traffic or a rival) instead of only steering round it
    if (g.skills.lv.jump && g.skills.jumpCd <= 0 && g.air.y <= 0 && blocked(fwd[this.lane], 4, 10 + v.speed * 0.32)) ctl.jump = true;
    if (g.skills.lv.missile && g.skills.ammo > 0 && this.f % 30 === 0 && g.skills._targets(g, 1).some((t) => t.kind === 'rival')) ctl.fire = true;
    if (ctl.fire) this.m.missiles++;
    if (ctl.jump) this.m.jumps++;
    return ctl;
  }
  _observe() {
    const g = this.A.game;
    const R = g.hud && g.hud.race;
    if (R) {
      if (this._place !== null && R.num === this._num) {
        if (R.place < this._place) this.m.overtakes += this._place - R.place;
        if (R.place > this._place && !R.rows.find((x) => x.you && false)) this.m.overtaken += R.place - this._place;
      }
      this._place = R.place;
      this._num = R.num;
      if (this.f % 60 === 0) this.m.places.push(R.place);
      if (this._gateK !== null && g.race.gateK !== this._gateK && g.race.num === this._gnum) {
        // a gate just resolved: how far ahead of last place was the player?
        const rows = R.rows;
        const you = rows.find((x) => x.you);
        const last = rows[rows.length - 1];
        this.m.gates.push(Math.round(you.s - (last.you ? rows[rows.length - 2]?.s ?? you.s : last.s)));
      }
      this._gateK = g.race.gateK;
      this._gnum = g.race.num;
    }
    if (g.stallT > 0 && !this._stall) this.m.stalls++;
    this._stall = g.stallT > 0;
    if (g.wrecked && !this.m.out) this.m.out = g.run.wreckCause;
    this.m.wins = g.run.raceWins || 0;
  }
  run(frames) {
    const A = this.A;
    const t0 = performance.now();
    for (let i = 0; i < frames && A.state === 'driving' && !A.game.wrecked; i++) {
      A.tick(1);
      this.f++;
      this.m.frames++;
      this._observe();
      if (performance.now() - t0 > 30000) break;
    }
    const g = A.game;
    return this.report();
  }
  report() {
    const g = this.A.game;
    const r = g.run;
    const p = this.m.places;
    return {
      t: Math.round(this.m.frames / 60),
      km: +(r.dist / 1000).toFixed(2),
      race: g.race.num,
      wins: this.m.wins,
      out: this.m.out,
      place: g.hud && g.hud.race && g.hud.race.place,
      avgPlace: p.length ? +(p.reduce((a, b) => a + b, 0) / p.length).toFixed(2) : null,
      overtakes: this.m.overtakes,
      overtaken: this.m.overtaken,
      stalls: this.m.stalls,
      gates: this.m.gates,
      missiles: this.m.missiles,
      jumps: this.m.jumps,
      picks: this.m.picks.join(','),
      takedowns: r.takedowns || 0,
      kmh: Math.round(g.speedKmh),
      dura: Math.round(r.durability),
    };
  }
}
