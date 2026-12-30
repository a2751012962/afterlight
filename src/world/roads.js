// Road network: a deterministic, endless main route ("spine") parameterised by world z,
// plus fork-and-rejoin alternative routes defined as lateral offsets from it.
// Every route is monotonic in z, so the network never self-intersects. 
// Lateral coordinate convention: w = X_main(z) - x  (positive = right side of travel). Travel direction is +z. Right-hand normal at heading psi: (-cos psi, 0, sin psi).

import { RNG, clamp, lerp, smoothstep, noise1, hash2, hashf, setHashSalt } from '../util.js';
import { KINDS, SURFACE_THEMES } from './stunts.js';

export const WORLD_SEED = 20261216;
export const BIOME_LEN = 5000;
export const BIOMES = ['coast', 'forest', 'desert', 'city'];
const BIOME_BLEND = 900, MAX_HEADING = (62 * Math.PI) / 180;

export const ROUTE_SPECS = {
  main: { lanes: 4, laneW: 3.5, shoulder: 2.2, twoWay: true, label: '主路', risk: '安全 · 宽阔', reward: 1.0, traffic: 1.0 },
  mountain: { lanes: 2, laneW: 3.4, shoulder: 1.2, twoWay: true, label: '山路', risk: '弯道 · 漂移', reward: 1.4, traffic: 0.35 },
  tunnel: { lanes: 2, laneW: 3.4, shoulder: 0.7, twoWay: true, label: '隧道', risk: '狭窄 · 逆行', reward: 1.7, traffic: 0.8 },
  construction: { lanes: 2, laneW: 3.3, shoulder: 0.6, twoWay: false, label: '施工道', risk: '路障', reward: 1.8, traffic: 0.5 },
  scenic: { lanes: 2, laneW: 3.2, shoulder: 1.6, twoWay: true, label: '观景路', risk: '风景 · 收藏', reward: 1.0, traffic: 0.1 },
  // a closed stunt course: straight run-ups, a ramp every 130 m and a hoop to fly through after each
  stunt: { lanes: 2, laneW: 4.2, shoulder: 1.6, twoWay: false, label: '跳台道', risk: '跳台 · 光环', reward: 1.6, traffic: 0 },
  // a wide one-way bypass with boost pads in every lane: pure top speed
  speedway: { lanes: 3, laneW: 3.7, shoulder: 1.6, twoWay: false, label: '快线', risk: '加速带', reward: 1.3, traffic: 0.15 },
};
// ---------------- Biomes ----------------
// Which biome each 5 km stretch is. The default seed keeps the old coast -> forest -> desert -> city loop;
// any other run seed shuffles it (never the same biome twice in a row), so every run reads differently.
let bioSeed = WORLD_SEED; const bioSeq = [];
function bioAt(idx) {
  if (bioSeed === WORLD_SEED) return idx % 4;
  while (bioSeq.length <= idx) {
    const i = bioSeq.length, prev = i ? bioSeq[i - 1] : -1; let b = Math.floor(hashf(bioSeed, i, 9071) * (prev < 0 ? 4 : 3)); if (prev >= 0 && b >= prev) b++;
    bioSeq.push(b);
  }
  return bioSeq[idx];
}
// a whole run's road (layout, biome order and every hashed placement) comes from this one number
export function setRunSeed(seed) { bioSeed = seed; bioSeq.length = 0; setHashSalt(seed === WORLD_SEED ? 0 : seed); }
export function biomeIndexRaw(z) { return Math.floor(Math.max(0, z) / BIOME_LEN); }
const _bw = [0, 0, 0, 0];  // Returns weights for the 4 biomes at z (sums to 1)
export function biomeWeights(z, out = _bw) {
  out[0] = out[1] = out[2] = out[3] = 0; const zz = Math.max(0, z); const idx = Math.floor(zz / BIOME_LEN); const local = zz - idx * BIOME_LEN;
  const cur = bioAt(idx), prev = idx > 0 ? bioAt(idx - 1) : cur, next = bioAt(idx + 1);
  if (idx > 0 && local < BIOME_BLEND / 2) {
    const t = smoothstep(-BIOME_BLEND / 2, BIOME_BLEND / 2, local); out[cur] += t; out[prev] += 1 - t;
  } else if (local > BIOME_LEN - BIOME_BLEND / 2) {
    const t = smoothstep(BIOME_LEN - BIOME_BLEND / 2, BIOME_LEN + BIOME_BLEND / 2, local); out[next] += t; out[cur] += 1 - t;
  } else out[cur] = 1;
  return out;
}
export function biomeAt(z) { const w = biomeWeights(z); let bi = 0; for (let i = 1; i < 4; i++) if (w[i] > w[bi]) bi = i; return BIOMES[bi]; }
// ---------------- Sections (rhythm) & forks ----------------
// kinds: cruise -> build -> climax -> recovery Track themes: each section of road is one of these, and each asks something different of the driver.
// ideas taken from arcade racers in general (drift corners, S-bends, ramp runs, boost lanes, roller hills,
// traffic weaves), not copied from any one game. `w` = base weight, `len` = section length range (m),
// `traffic` = traffic density, `fork` = a fork/alt route may open inside it (the road stays gentle there).
export const THEMES = {
  drift: { w: 1.0, len: [900, 1250], traffic: 0.5, name: '漂移弯道', tip: '手刹＋氮气' }, switchback: { w: 0.8, len: [800, 1100], traffic: 0.35, name: '回头弯', tip: '左右连续急弯 · 早点甩尾' },
  chicane: { w: 0.9, len: [700, 1000], traffic: 0.6, name: 'S 弯', tip: '少打方向 · 贴内线' },
  sweep: { w: 1.0, len: [900, 1300], traffic: 0.7, name: '高速弯', tip: '按住氮气转向', fork: true }, esses: { w: 0.8, len: [900, 1300], traffic: 0.8, name: '连续大弯', tip: '一路不松油' },
  blast: { w: 0.9, len: [900, 1300], traffic: 0.6, name: '加速直道', tip: '车道上一串加速带', fork: true },
  jumps: { w: 0.9, len: [800, 1100], traffic: 0.25, name: '跳台连段', tip: '连跳 · 最后一个大跳台' },
  boostway: { w: 0.8, len: [800, 1100], traffic: 0.4, name: '加速带蛇行', tip: '左右换道吃加速带', fork: true },
  hills: { w: 0.8, len: [900, 1300], traffic: 0.6, name: '过山车坡道', tip: '起伏路 · 坡顶小心车流', fork: true },
  gauntlet: { w: 0.8, len: [800, 1100], traffic: 1.7, name: '车流穿梭', tip: '擦身得分', fork: true },
  neon: { w: 0.75, len: [900, 1300], traffic: 0.45, name: '霓虹隧道', tip: '沿着灯带 · 一路加速', fantasy: true },  // fantasy stretches that could not exist on a real road
  skyway: { w: 0.7, len: [1100, 1400], traffic: 0, name: '天空公路', tip: '云海之上 · 断桥飞跃', fantasy: true },
  rings: { w: 0.7, len: [900, 1200], traffic: 0.25, name: '巨环飞跃', tip: '冲上跳台 · 对准中央', fantasy: true },
  // Leave room for full-size loops, high banks, and a run-up between pieces.
  stunt: { w: 1.7, len: [6400, 8200], traffic: 0, name: '特技轨道', tip: '螺旋天梯 · 漩涡 · 莫比乌斯 · 断轨飞跃', fantasy: true },
};
const THEME_KEYS = Object.keys(THEMES);
const isSpecialTheme = k => THEMES[k].fantasy || k === 'jumps';
// a seed's personality: how often each theme comes up, how twisty its corners are, how long the
// breathers between themes run, how many ramps / boost pads it lays and how big its hills are
function personality(seed) {
  const r = new RNG(seed ^ 0x7e57), w = {};
  for (const k of THEME_KEYS) w[k] = THEMES[k].w * Math.exp((r.next() + r.next() + r.next() - 1.5) * 1.6);
  return { w, twist: r.range(0.85, 1.2), breath: r.range(0.7, 1.3), ramps: r.range(0.6, 1.5), pads: r.range(0.6, 1.5), hills: r.range(0.7, 1.4) };
}

class SectionPlan {
  constructor(seed) {
    this.rng = new RNG(seed ^ 0x51ec); this.pers = personality(seed); this.list = []; this.forks = [];
    this.features = []; this.zEnd = -400; this.cycle = 0; this.lastTheme = null; this.specialRun = 0;
  }
  ensure(z) { while (this.zEnd < z + 4000) this._gen(); }
  _pickTheme() {
    const choices = THEME_KEYS.filter(k => k !== this.lastTheme && (this.specialRun < 2 || !isSpecialTheme(k)));
    const w = this.pers.w;
    let x = this.rng.next() * choices.reduce((total, k) => total + w[k], 0);
    for (const k of choices) { x -= w[k]; if (x <= 0) return k; }
    return choices.at(-1);
  }
  _gen() {
    const r = this.rng, P = this.pers;
    // themes and short breathers alternate; the very first section is an opening cruise with a fork
    const first = this.list.length === 0, breather = !first && this.cycle % 2 === 1; let sec;
    if (first) sec = { kind: 'cruise', len: 2300 };
    else if (breather) sec = { kind: 'recovery', len: r.range(280, 650) * P.breath };
    else {
      const theme = this._pickTheme(), T = THEMES[theme];
      const wantFork = T.fork && r.chance(0.9);  // a theme that can hold a fork usually gets one, and is stretched to fit it
      sec = { kind: wantFork ? 'cruise' : 'climax', theme, style: theme, len: wantFork ? r.range(1450, 1900) : r.range(T.len[0], T.len[1]), traffic: T.traffic };
      this.lastTheme = theme;
      // Short recovery sections do not interrupt a run of special themes.
      this.specialRun = isSpecialTheme(theme) ? this.specialRun + 1 : 0;
      if (theme === 'stunt') {
        // the stunt pieces along the section, in a shuffled order, a run-up with boost pads before each
        // (drawn from a shuffled bag of every kind, so a section never repeats one and the next section carries on through the kinds it did not get to)
        sec.pieces = []; sec.lift = r.range(14, 18); let z = this.zEnd + 460; const end = this.zEnd + sec.len - 320;
        for (let i = 0; ; i++) {
          if (!this.stuntBag || !this.stuntBag.length) {
            // (the first bag deals the impossible new kinds first)
            const shuffle = (a) => { for (let k = a.length - 1; k > 0; k--) { const j = Math.floor(r.range(0, k + 1)) % (k + 1); [a[k], a[j]] = [a[j], a[k]]; } return a; };
            const all = Object.keys(KINDS);
            this.stuntBag = this.stuntBag ? shuffle(all) : [...shuffle(all.filter((k) => !KINDS[k].nova)), ...shuffle(all.filter((k) => KINDS[k].nova))];
          }
          // Avoid back-to-back duplicates where two shuffled bags meet.
          const last = this.stuntBag.length - 1;
          if (last > 0 && this.stuntBag[last] === sec.pieces.at(-1)?.kind) {
            [this.stuntBag[0], this.stuntBag[last]] = [this.stuntBag[last], this.stuntBag[0]];
          }
          const kind = this.stuntBag[last], len = KINDS[kind].len; if (z + len > end) break;
          this.stuntBag.pop(); sec.pieces.push({ kind, z0: z, len, idx: i });
          // Leave a longer straight after each pair for the driver to settle.
          z += len + (i % 2 === 1 ? r.range(320, 370) : r.range(95, 145));
        }
      }
      if (theme === 'skyway') {
        // the road climbs into the sky; part-way along it simply stops: a broken bridge to jump
        const L = sec.len; sec.lift = r.range(14, 18); sec.gap0 = this.zEnd + L * r.range(0.55, 0.65); sec.gap1 = sec.gap0 + r.range(40, 50);
      }
      if (theme === 'hills') { sec.hillA = r.range(1.6, 2.4) * P.hills; sec.hillL = r.range(220, 280); }
    }
    sec.z0 = this.zEnd; sec.z1 = this.zEnd + sec.len; sec.idx = this.list.length; delete sec.len;
    this.list.push(sec);
    if (sec.kind === 'cruise') {  // fork placement
      const biome = biomeAt(sec.z0 + 600), start = sec.z0 + (first ? 1350 : r.range(200, 320)), types = ['mountain', 'tunnel', 'construction', 'stunt', 'speedway'];
      // the first three forks introduce the mountain road, the stunt course and the speedway in turn
      const intro = ['mountain', 'stunt', 'speedway'], shown = this.forks.filter((f) => f.type !== 'scenic').length;
      let type = shown < intro.length ? intro[shown] : r.pick(types); if (biome === 'city' && type === 'mountain') type = 'construction';
      const length = type === 'construction' ? r.range(650, 850) : type === 'tunnel' ? r.range(850, 1100) : type === 'stunt' ? r.range(1260, 1400) : r.range(900, 1150);
      const z1 = Math.min(start + length, sec.z1 - 180); if (z1 - start > 550) this._addFork(type, start, z1, biome, r);
    } else if (sec.kind === 'recovery' && sec.z1 - sec.z0 > 560 && r.chance(0.6)) {
      const biome = biomeAt(sec.z0 + 300), start = sec.z0 + r.range(60, 90), z1 = Math.min(start + r.range(480, 560), sec.z1 - 20);
      if (z1 - start > 420) this._addFork('scenic', start, z1, biome, r);
    }
    // structure features (headland -> tunnel, inlet -> bridge), never inside fork zones
    if (!breather && !first && !(sec.theme && THEMES[sec.theme].fantasy) && r.chance(0.6)) {
      const zc = lerp(sec.z0, sec.z1, r.range(0.35, 0.65)), half = r.range(70, 140), clash = this.forks.some((f) => zc + half + 250 > f.z0 && zc - half - 250 < f.z1);
      if (!clash) { this.features.push({ kind: r.chance(0.5) ? 'headland' : 'inlet', zc, half, amp: r.range(0.9, 1.2) }); }
    }
    this.zEnd = sec.z1; this.cycle++;
  }
  _addFork(type, z0, z1, biome, r) {
    let side;
    if (type === 'scenic') side = biome === 'coast' ? -1 : r.chance(0.5) ? 1 : -1; else side = biome === 'coast' ? 1 : r.chance(0.5) ? 1 : -1;
    const spec = ROUTE_SPECS[type], half = (spec.lanes * spec.laneW) / 2, mainHalf = (ROUTE_SPECS.main.lanes * ROUTE_SPECS.main.laneW) / 2;
    const fork = {
      id: this.forks.length + 1, type, side, z0, z1, half, shoulder: spec.shoulder,
      wEdge: mainHalf - half, // starts flush with the main road's outer lane edge
      wPeak:
        type === 'mountain' ? r.range(95, 130) :
        type === 'tunnel' ? r.range(70, 85) :
        type === 'construction' ? mainHalf + ROUTE_SPECS.main.shoulder + half + spec.shoulder + 3.2 :
        type === 'stunt' ? r.range(75, 95) : type === 'speedway' ? r.range(60, 75) : r.range(55, 70),
      ramp: type === 'construction' ? 170 : type === 'scenic' ? 160 : type === 'stunt' ? 230 : type === 'speedway' ? 260 : 300,
      climb: type === 'mountain' ? r.range(14, 22) : type === 'scenic' ? -4 : type === 'stunt' ? r.range(6, 10) : type === 'speedway' ? -3 : 0,
      wiggleA: type === 'mountain' ? r.range(16, 19) : type === 'scenic' ? 6 : type === 'speedway' ? r.range(8, 11) : 0,
      wiggleL: type === 'mountain' ? r.range(180, 200) : type === 'speedway' ? r.range(420, 480) : 220, phase: r.range(0, 6.28), biome, spec,
    };
    this.forks.push(fork);
  }
  sectionAt(z) {
    this.ensure(z); const l = this.list; let lo = 0; let hi = l.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (l[m].z0 <= z) lo = m; else hi = m - 1; }
    return l[lo];
  }
}
// ---------------- Spine (main road horizontal alignment) ----------------
class Spine {
  constructor(plan, seed) { this.plan = plan; this.rng = new RNG(seed ^ 0xa11c); this.pieces = []; this.state = { s: 0, x: 0, z: -400, psi: 0 }; this.turnDir = 1; }
  static kAt(p, t) {  // curvature at local arc offset t of piece p
    if (p.type === 'line') return 0; if (t < p.lin) return (p.k * t) / p.lin; if (t < p.lin + p.larc) return p.k;
    const u = t - p.lin - p.larc;
    return p.k * (1 - u / p.lout);
  }
  static psiAt(p, t) {
    if (p.type === 'line') return p.psi0;
    const { lin, larc, k } = p; if (t < lin) return p.psi0 + (k * t * t) / (2 * lin); if (t < lin + larc) return p.psi0 + (k * lin) / 2 + k * (t - lin);
    const u = t - lin - larc;
    return p.psi0 + (k * lin) / 2 + k * larc + k * (u - (u * u) / (2 * p.lout));
  }
  ensure(z) { while (this.state.z < z + 50) this._gen(); }
  _gen() {
    const st = this.state, r = this.rng, sec = this.plan.sectionAt(st.z + 40), inFork = this.plan.forks.some((f) => st.z + 600 > f.z0 - 150 && st.z < f.z1 + 150);
    let piece; const psi = st.psi;
    const mk = (R, dpsi, trans) => {
      const k = Math.sign(dpsi) / R, total = Math.abs(dpsi) * R; // arc length equivalent
      const lt = Math.min(trans, total * 0.45), larc = Math.max(0, total - lt); // lin/2 + larc + lout/2 = total
      return { type: 'curve', lin: lt, larc, lout: lt, k, len: lt + larc + lt };
    };
    const kind = st.z < 300 ? 'start' : sec.kind, tw = this.plan.pers.twist;
    // turn by `mag` radians toward whichever side keeps the heading inside the limit; alt = turn the other way from the last corner (S-bends, switchbacks, esses)
    const turn = (R, mag, trans, alt = false) => {
      let dir = alt && this.lastDir ? -this.lastDir : r.chance(0.5) ? 1 : -1; if (psi * dir > 0.25) dir = -dir;
      const cap = MAX_HEADING * 0.8; let target = clamp(psi + dir * mag, -cap, cap);
      if (Math.abs(target - psi) < mag * 0.5) target = clamp(psi - dir * mag, -cap, cap);  // too little room that way: turn the other way instead, still inside the limit
      const d = target - psi || -dir * 0.3; this.lastDir = Math.sign(d);
      return mk(Math.max(80, R * tw), d, trans);
    };
    const line = (a, b) => { const p = { type: 'line', len: r.range(a, b) }; this.lastLine = st.s + p.len; return p; }, lineDue = this.lastLine !== st.s;
    const theme = sec.theme;
    if (kind === 'start') { piece = { type: 'line', len: 120 }; } else if (inFork || kind === 'recovery' || kind === 'cruise') {
      // open road: mostly straight, the odd long sweeper, and the heading drifts back toward straight ahead
      if (r.chance(inFork ? 0.6 : 0.7) || Math.abs(psi) < 0.02) piece = { type: 'line', len: r.range(inFork ? 220 : 120, inFork ? 480 : 320) };
      else {
        let target = r.range(-0.35, 0.35); if (Math.abs(target - psi) < 0.08) target = -psi * 0.5;
        piece = mk(r.range(inFork ? 1000 : 800, inFork ? 1500 : 1300), target - psi, 110);
      }
    } else if (theme === 'drift') {
      // the run-up: long enough to see the corner, flick the handbrake and pop the nitro
      piece = lineDue ? line(170, 280) : turn(r.range(85, 140), r.range(0.95, 1.45), 30);
    } else if (theme === 'switchback') {
      // tight corners swapping side, a short straight between them to reset the car
      piece = lineDue ? line(110, 170) : turn(r.range(85, 110), r.range(0.8, 1.1), 25, true);
    } else if (theme === 'chicane') {
      piece = lineDue ? line(45, 80) : turn(r.range(140, 200), r.range(0.4, 0.62), 35, true);  // quick S-bends: one direction, then straight back the other
    } else if (theme === 'esses') {
      // flowing alternating sweepers with almost no straight between them
      piece = lineDue && r.chance(0.25) ? line(40, 90) : turn(r.range(340, 500), r.range(0.32, 0.52), 90, true); if (piece.type !== 'line') this.lastLine = st.s + piece.len;
    } else if (theme === 'sweep') { piece = lineDue ? line(90, 170) : turn(r.range(180, 290), r.range(0.5, 0.85), 50); } else if (theme === 'stunt') {
      piece = line(300, 500);  // dead straight: the stunt pieces hang over a ruler-straight road
    } else if (theme === 'neon') {
      // Gentle turns reveal the light banks on the outer shoulder.
      piece = lineDue && r.chance(0.4) ? line(80, 160) : turn(r.range(420, 620), r.range(0.25, 0.4), 100, true); if (piece.type !== 'line') this.lastLine = st.s + piece.len;
    } else if (theme === 'boostway') { piece = lineDue ? line(120, 220) : turn(r.range(480, 720), r.range(0.22, 0.38), 90, true); } else {
      piece = r.chance(0.75) ? line(260, 480) : turn(r.range(650, 1000), r.range(0.2, 0.35), 100);  // blast, jumps, hills, gauntlet: long straights, the odd gentle bend
    }
    // A sweeper started in the preceding recovery section can run well past
    // its boundary. Keep the unwrapped road straight under the first stunt.
    if (piece.type === 'curve') {
      const end = st.z + piece.len;
      const first = this.plan.sectionAt(end).pieces?.[0];
      if (first && end > first.z0 - 70) piece = { type: 'line', len: piece.len };
    }
    piece.s0 = st.s; piece.x0 = st.x; piece.z0 = st.z; piece.psi0 = st.psi;
    const ds = 0.5; let x = st.x; let z = st.z; const n = Math.ceil(piece.len / ds);  // integrate
    const step = piece.len / n;
    for (let i = 0; i < n; i++) { const pm = Spine.psiAt(piece, (i + 0.5) * step); x += Math.sin(pm) * step; z += Math.cos(pm) * step; }
    piece.x1 = x; piece.z1 = z; piece.psi1 = Spine.psiAt(piece, piece.len); this.pieces.push(piece);
    st.s += piece.len; st.x = x; st.z = z; st.psi = piece.psi1;
  }
  pieceIndexAt(z) {
    this.ensure(z); const l = this.pieces; let lo = 0; let hi = l.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (l[m].z0 <= z) lo = m; else hi = m - 1; }
    return lo;
  }
}
// ---------------- Pages: main route sampled at integer z ----------------
const PAGE = 256;
class Page {
  constructor(z0) {
    this.z0 = z0; this.X = new Float64Array(PAGE + 1); this.T = new Float32Array(PAGE + 1); // tan(heading) = dx/dz
    this.K = new Float32Array(PAGE + 1); // signed curvature (1/m)
    this.S = new Float64Array(PAGE + 1); // arc length
  }
}

export class RoadNetwork {
  constructor(seed = WORLD_SEED) { this.main = new MainRoute(this); this.reseed(seed); }
  get pers() { return this.plan.pers; }
  reseed(seed) {  // a new road from scratch (same object, so everything holding the network keeps working)
    setRunSeed(seed); this.seed = seed; this.plan = new SectionPlan(seed); this.spine = new Spine(this.plan, seed);
    this.pages = new Map(); this.pageOrder = []; this.altRoutes = new Map(); // fork id -> AltRoute
  }
  _page(pi) {
    let p = this.pages.get(pi); if (p) return p;
    p = new Page(pi * PAGE); this._fillPage(p); this.pages.set(pi, p); this.pageOrder.push(pi);
    if (this.pageOrder.length > 120) { const old = this.pageOrder.shift(); this.pages.delete(old); }
    return p;
  }
  _fillPage(p) {
    const sp = this.spine; sp.ensure(p.z0 + PAGE + 10); let pi = sp.pieceIndexAt(p.z0); let piece = sp.pieces[pi];
    const ds = 0.5; let n = Math.ceil(piece.len / ds); let step = piece.len / n; let i = 0;
    let x = piece.x0, z = piece.z0, s = piece.s0, next = 0; // next integer index to fill
    const target = (k) => p.z0 + k;
    while (next <= PAGE) {
      if (i >= n) {
        pi++; sp.ensure(p.z0 + PAGE + 400); piece = sp.pieces[pi]; x = piece.x0;
        z = piece.z0; s = piece.s0; n = Math.ceil(piece.len / ds); step = piece.len / n;
        i = 0;
        continue;
      }
      const pm = Spine.psiAt(piece, (i + 0.5) * step), nx = x + Math.sin(pm) * step, nz = z + Math.cos(pm) * step;
      while (next <= PAGE && target(next) <= nz) {
        const tz = target(next);
        if (tz >= z) {
          const f = (tz - z) / (nz - z), tl = (i + f) * step; p.X[next] = x + (nx - x) * f; const ps = Spine.psiAt(piece, tl);
          p.T[next] = Math.tan(ps); p.K[next] = Spine.kAt(piece, tl); p.S[next] = s + f * step;
        }
        next++;
      }
      x = nx; z = nz; s += step; i++;
    }
  }
  mainAt(z, out) {  // main road horizontal: returns x, tan, k, s at z (Hermite)
    const zi = Math.floor(z), pi = Math.floor(zi / PAGE), p = this._page(pi); let k = zi - pi * PAGE;
    const f = z - zi; let x0 = p.X[k]; let t0 = p.T[k]; let x1, t1, k1, s1;
    if (k + 1 <= PAGE) { x1 = p.X[k + 1]; t1 = p.T[k + 1]; k1 = p.K[k + 1]; s1 = p.S[k + 1]; }
    const f2 = f * f, f3 = f2 * f, h00 = 2 * f3 - 3 * f2 + 1, h10 = f3 - 2 * f2 + f;
    const h01 = -2 * f3 + 3 * f2, h11 = f3 - f2; out.x = h00 * x0 + h10 * t0 + h01 * x1 + h11 * t1; out.tan = lerp(t0, t1, f);
    out.k = lerp(p.K[k], k1, f); out.s = lerp(p.S[k], s1, f);
    return out;
  }
  mainHeight(z) {  // main road elevation (pure function of z)
    const bw = biomeWeights(z, _bw2), amp = bw[0] * 1 + bw[1] * 1.25 + bw[2] * 0.8 + bw[3] * 0.35, base = 26 + bw[1] * 8 + bw[2] * 4 - bw[3] * 4, zz = z + 3000;
    const sec = this.plan.sectionAt(z);  // the sky road irons out the land's own rolls so its climb stays gentle
    const calm = sec.theme === 'skyway' || sec.theme === 'stunt' ? 1 - 0.75 * smoothstep(0, 550, z - sec.z0) * smoothstep(0, 450, sec.z1 - z) : 1;
    return base + calm * amp * (9 * noise1(zz / 620, 11) + 5 * noise1(zz / 260, 12) + 1.2 * noise1(zz / 90, 13)) + this.hillAt(z, sec) + this.liftAt(z, sec);
  }
  liftAt(z, sec = this.plan.sectionAt(z)) {  // the sky road: lifted above the land, eased up over its first 550 m and down over its last 450 m
    if (sec.theme !== 'skyway' && sec.theme !== 'stunt') return 0;
    return sec.lift * smoothstep(0, 550, z - sec.z0) * smoothstep(0, 450, sec.z1 - z);
  }
  // 0..1: how far into a stretch floating in the sky (sky road or stunt track) z is
  skyW(z) { return Math.max(this.themeW(z, 'skyway'), this.themeW(z, 'stunt')); }
  // 0..1: how far into a fantasy theme z is (faded over 150 m at both ends), for terrain and atmosphere
  themeW(z, theme) { const sec = this.plan.sectionAt(z); if (sec.theme !== theme) return 0; return smoothstep(0, 150, z - sec.z0) * smoothstep(0, 150, sec.z1 - z); }
  // the broken bridge of a sky road at z, if any: {z0, z1}
  gapAt(z) { const sec = this.plan.sectionAt(z); return sec.theme === 'skyway' && z >= sec.gap0 && z <= sec.gap1 ? { z0: sec.gap0, z1: sec.gap1 } : null; }
  stuntsNear(z0, z1) {
    this.plan.ensure(z1); const out = [];
    for (const s of this.plan.list) if (s.pieces && s.z1 >= z0 && s.z0 <= z1) for (const p of s.pieces) if (p.z0 + p.len >= z0 && p.z0 <= z1) out.push(p);
    return out;
  }
  // the track-surface theme at z (stunt track, neon glass, sky bridge), or null on plain asphalt
  surfaceAt(z) { const t = this.plan.sectionAt(z).theme; return SURFACE_THEMES.has(t) ? t : null; }
  // the stunt piece the road position z is on, if any
  stuntAt(z) { const sec = this.plan.sectionAt(z); if (!sec.pieces) return null; for (const p of sec.pieces) if (z >= p.z0 && z < p.z0 + p.len) return p; return null; }
  gapsNear(z0, z1) { this.plan.ensure(z1); return this.plan.list.filter((s) => s.theme === 'skyway' && s.gap1 >= z0 && s.gap0 <= z1).map((s) => ({ z0: s.gap0, z1: s.gap1 })); }
  hillAt(z, sec = this.plan.sectionAt(z)) {  // the roller-coaster theme: a run of crests and dips laid over the terrain, faded in and out at the ends
    if (sec.theme !== 'hills') return 0;
    const u = z - sec.z0, fade = smoothstep(0, 160, u) * smoothstep(0, 160, sec.z1 - z);
    return fade * sec.hillA * 0.5 * (1 - Math.cos((2 * Math.PI * u) / sec.hillL));
  }
  forkAt(z) { this.plan.ensure(z); for (const f of this.plan.forks) if (z >= f.z0 && z <= f.z1) return f; return null; }
  forksNear(z0, z1) { this.plan.ensure(z1); return this.plan.forks.filter((f) => f.z1 >= z0 && f.z0 <= z1); }
  featuresNear(z0, z1) { this.plan.ensure(z1); return this.plan.features.filter((f) => f.zc + f.half + 400 >= z0 && f.zc - f.half - 400 <= z1); }
  alt(fork) {
    let r = this.altRoutes.get(fork.id);
    if (!r) {
      r = new AltRoute(this, fork); this.altRoutes.set(fork.id, r);
      if (this.altRoutes.size > 12) { const first = this.altRoutes.keys().next().value; this.altRoutes.delete(first); }
    }
    return r;
  }
  structuresNear(z0, z1) {  // Explicit tunnels / bridges: {route:id, kind:'tunnel'|'bridge', z0, z1}
    const out = [];
    for (const f of this.featuresNear(z0, z1)) {
      const kind = f.kind === 'headland' ? 'tunnel' : 'bridge', biomeW = biomeWeights(f.zc, _bw3); if (biomeW[3] > 0.3) continue; // no designed structures in the city
      out.push({ route: 0, kind, z0: f.zc - f.half, z1: f.zc + f.half, feature: f });
    }
    for (const f of this.forksNear(z0 - 200, z1 + 200)) {
      if (f.type === 'tunnel') out.push({ route: f.id, kind: 'tunnel', z0: f.z0 + f.ramp + 70, z1: f.z1 - f.ramp - 70, fork: f });
    }
    return out;
  }
  structureAt(routeId, z) { for (const s of this.structuresNear(z - 1, z + 1)) if (s.route === routeId && z >= s.z0 && z <= s.z1) return s; return null; }
  routesAt(z, out = []) { out.length = 0; out.push(this.main); const f = this.forkAt(z); if (f) out.push(this.alt(f)); return out; }
  sectionAt(z) { return this.plan.sectionAt(z); }
}
const _bw2 = [0, 0, 0, 0], _bw3 = [0, 0, 0, 0];
// ---------------- Route classes ----------------
const _m = { x: 0, tan: 0, k: 0, s: 0 };

class RouteBase {
  sample(z, out) {  // fills out: x, y, z, tan, cos, sin (heading), nx, nz (right normal)
    this._planar(z, out);
    out.y = this.net.mainHeight(z);
    if (this.fork) out.y += this.climbAt(z);
    return out;
  }
  // Nearest-point iterations need only the horizontal tangent. Sample elevation once at convergence.
  _planar(z, out) {
    this._xz(z, out); const c = 1 / Math.sqrt(1 + out.tan * out.tan); out.cos = c; out.sin = out.tan * c;
    out.nx = -c; out.nz = out.sin; out.z = z;
  }
  project(px, pz, out) {  // project world point onto route. returns lateral (right positive), z on route, height
    let z = pz; const s = _ps;
    for (let it = 0; it < 4; it++) {
      this._planar(z, s); const dx = px - s.x; const dz = pz - z; const t = dx * s.sin + dz * s.cos; // distance along tangent
      z += t * s.cos; if (Math.abs(t) < 0.01) break;
    }
    this.sample(z, s); out.z = z; out.lateral = (px - s.x) * s.nx + (pz - z) * s.nz; out.y = s.y;
    out.cos = s.cos; out.sin = s.sin; out.tan = s.tan;
    return out;
  }
}
const _ps = {};

export class MainRoute extends RouteBase {
  constructor(net) {
    super(); this.net = net; this.type = 'main'; this.id = 0;
    this.spec = ROUTE_SPECS.main; this.half = (this.spec.lanes * this.spec.laneW) / 2; this.shoulder = this.spec.shoulder; this.z0 = -Infinity;
    this.z1 = Infinity;
  }
  _xz(z, out) { this.net.mainAt(z, out); out.w = 0; }
  arcAt(z) { this.net.mainAt(z, _m); return _m.s; }
  railAt(z) {  // rails: returns [hasLeft, hasRight] at z (false where an alt route merges in)
    const f = this.net.forkAt(z); if (!f) return RAIL_BOTH;
    const alt = this.net.alt(f); if (alt.gapAt(z) < alt.railGap) return f.side > 0 ? RAIL_LEFT_ONLY : RAIL_RIGHT_ONLY;
    return RAIL_BOTH;
  }
}
const RAIL_BOTH = [true, true], RAIL_LEFT_ONLY = [true, false], RAIL_RIGHT_ONLY = [false, true];

function bump(t, rampFrac) {
  return smoothstep(0, rampFrac, t) * (1 - smoothstep(1 - rampFrac, 1, t));  // 0 -> 1 plateau -> 0
}

export class AltRoute extends RouteBase {
  constructor(net, fork) {
    super(); this.net = net; this.fork = fork; this.type = fork.type;
    this.id = fork.id; this.spec = fork.spec; this.half = fork.half; this.shoulder = fork.shoulder;
    this.z0 = fork.z0; this.z1 = fork.z1; this.side = fork.side;
    this.railGap = ROUTE_SPECS.main.shoulder + this.shoulder + 0.9;  // rails only once the two carriageways are far enough apart for both rails to fit
  }
  wAt(z) {  // signed lateral offset from main centerline (w, right positive)
    const f = this.fork, L = f.z1 - f.z0, t = clamp((z - f.z0) / L, 0, 1), rf = f.ramp / L;
    const b = bump(t, rf); let w = f.wEdge + (f.wPeak - f.wEdge) * b;
    if (f.wiggleA) {
      const env = smoothstep(rf * 0.9, rf * 1.6, t) * (1 - smoothstep(1 - rf * 1.6, 1 - rf * 0.9, t));
      w += f.wiggleA * env * Math.sin(((z - f.z0) / f.wiggleL) * Math.PI * 2 + f.phase);
    }
    return w * f.side;
  }
  climbAt(z) {
    const f = this.fork; if (!f.climb) return 0;
    const L = f.z1 - f.z0, a = f.z0 + f.ramp * 0.6, b = f.z1 - f.ramp * 0.6, maxC = Math.max(0, 0.045 * (L / 2 - f.ramp * 0.6));
    const c = Math.sign(f.climb) * Math.min(Math.abs(f.climb), maxC), len = Math.max(250, Math.abs(c) / 0.04);
    return c * smoothstep(a, a + len, z) * (1 - smoothstep(b - len, b, z));
  }
  sepAt(z) { const f = this.fork; const L = f.z1 - f.z0; const t = clamp((z - f.z0) / L, 0, 1); return bump(t, f.ramp / L); }
  gapAt(z) {
    const w = Math.abs(this.wAt(z));  // free distance between main asphalt edge and this route's asphalt edge
    return w - this.half - ROUTE_SPECS.main.lanes * ROUTE_SPECS.main.laneW * 0.5;
  }
  _xz(z, out) {
    this.net.mainAt(z, out); const mx = out.x, mt = out.tan;
    const w = this.wAt(z), d = 0.5, wd = (this.wAt(z + d) - this.wAt(z - d)) / (2 * d);
    // w measured horizontally (x) relative to main, scaled by 1/cos so perpendicular offset ~ w
    const cm = Math.sqrt(1 + mt * mt); out.x = mx - w * cm; out.tan = mt - wd * cm; out.w = w;
  }
  arcAt(z) {
    if (!this._arc) {
      const n = Math.ceil(this.z1 - this.z0) + 2; this._arc = new Float64Array(n); const s = {}; let px = 0;
      let py = 0;
      for (let i = 0; i < n; i++) { this.sample(this.z0 + i, s); if (i > 0) this._arc[i] = this._arc[i - 1] + Math.hypot(s.x - px, 1, s.y - py); px = s.x; py = s.y; }
    }
    const t = clamp(z - this.z0, 0, this._arc.length - 1.001), i = Math.floor(t);
    return lerp(this._arc[i], this._arc[i + 1], t - i);
  }
  railAt(z) { if (this.gapAt(z) < this.railGap) return this.side > 0 ? RAIL_RIGHT_ONLY : RAIL_LEFT_ONLY; return RAIL_BOTH; }
}
