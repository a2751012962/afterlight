import { receiveHeadlights } from '../render/headlights.js';
// Raised stunt, neon and skyway decks replace the asphalt on their spans. The lane
// surface, its contact frame and the rendered cross sections share one arc-length
// table per shape and mirror direction. Local coordinates are [forward, up, right].
import { detailDeck } from '../render/deckSurface.js';
import { canvas } from '../render/canvas.js';
import * as THREE from 'three';
import { addCarReflection } from '../render/carReflect.js';

const TAU = Math.PI * 2, clamp01 = (x) => Math.min(1, Math.max(0, x)), ease = (t) => { t = clamp01(t); return t * t * t * (t * (t * 6 - 15) + 10); };
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const sin2 = (x) => Math.sin(x) ** 2;
// A loop must exit beside its approach, not through it. Keep separate lanes
// 30 m apart at the bottom and shift laterally during the climb and descent.
function loop(radius, turns = 1, lean = 0, jump = false) {
  const approach = 115, spacing = 100, tail = jump ? 200 : 0;
  const len = 2 * approach + (turns - 1) * spacing + tail;
  const circle = TAU * radius, total = len + turns * circle;
  return {
    len, verticalLoop: !lean, transition: 7, gaps: jump ? [[1 - 110 / total, 1 - 90 / total]] : undefined,
    curve(t, o, s) {
      const d = t * total, exit = d - total + tail;
      o[1] = 0;
      if (d < approach) {
        o[0] = d; o[2] = -s * 15 * ease(d / approach);
      } else if (exit >= -approach) {
        o[0] = len - tail + exit; o[2] = s * (turns % 2 ? 15 : -15) * ease(-exit / approach);
        if (exit > 0) o[1] = kicker(exit / tail);
      } else {
        const i = Math.floor((d - approach) / (circle + spacing));
        const local = d - approach - i * (circle + spacing);
        const theta = Math.min(local / radius, TAU), h = radius * (1 - Math.cos(theta));
        o[0] = approach + i * spacing + radius * Math.sin(theta) + Math.max(0, local - circle);
        o[1] = h * Math.cos(lean);
        o[2] = s * ((i % 2 ? 15 : -15) * Math.cos(theta / 2) + h * Math.sin(lean));
      }
    },
  };
}

// Roll around the inside of a cylinder. A continuous turn supplies the normal
// acceleration through the inverted section, including inside the glass tube.
function barrel(len, axis, angle) {
  return { len, axis, curve(t, o, s) {
    const a = angle(t) * s;
    o[0] = len * t; o[1] = axis * (1 - Math.cos(a)); o[2] = -axis * Math.sin(a);
  } };
}
const spin = t => TAU * (t - 0.8 * Math.sin(TAU * t) / TAU - 0.2 * Math.sin(2 * TAU * t) / (2 * TAU));

// Stack complete turns vertically. The rising/falling path has its own grade
// throughout the turn, with a clear overpass where it rejoins the straight.
function spiral(radius, turns, bank, rise, descending = false) {
  // Finish lateral movement on the level deck. A car taking off at the
  // crest has no tyre force available to follow a simultaneous lane change.
  const lead = 155, slope = descending ? 445 : 315;
  const entry = lead + (descending ? slope : 0), exit = lead + (descending ? 0 : slope);
  const len = entry + exit, arc = radius * TAU * turns, total = len + arc;
  return {
    len, upright: true, transition: 12,
    roll(t, s) {
      const d = t * total - entry;
      return s * bank * ease((d + 28) / 84) * ease((arc - d + 28) / 84);
    },
    curve(t, o, s) {
      const d = t * total - entry, theta = clamp01(d / arc) * turns * TAU;
      const pre = ease((d + entry) / lead), post = ease((d - arc) / lead);
      o[0] = entry + Math.min(0, d) + radius * Math.sin(theta) + Math.max(0, d - arc);
      o[2] = -s * radius * Math.cos(theta) * pre * (1 - post);
      const climb = sstep(0, arc, d);
      o[1] = rise * (descending ? climbRamp((d + slope) / slope) - climb : climb - ease((d - arc - lead) / slope));
    },
  };
}
// Save the gentle end of the climb for the crest to avoid launching early.
const climbRamp = t => { t = clamp01(t); return t * t * (6 - 8 * t + 3 * t * t); };
const kicker = t => 4.9 * sin2(Math.PI * clamp01((t - 0.24) / 0.52));
const steps = [0.42, 0.56, 0.70, 0.84];
export const KINDS = {
  loop: { ...loop(31), name: '大回环', pts: 500 },
  loop2: { ...loop(31, 2), name: '双回环', pts: 1000 },
  megaloop: { ...loop(43), name: '巨型回环', pts: 900 },
  gaploop: { ...loop(32, 1, 0, true), name: '飞跃回环', pts: 900 },
  corkscrew: { ...barrel(262, 18, spin), name: '螺旋翻滚', pts: 700 },
  twister: { ...barrel(490, 18, t => 2 * spin(t)), name: '双螺旋', pts: 1200 },
  tube: { ...barrel(282, 21, spin), name: '倒挂隧道', pts: 1200, shell: { R: 21, a0: 0, a1: TAU } },
  wallride: {
    len: 350, name: '飞檐走壁', pts: 900, upright: true,
    roll: (t, s) => s * 1.38 * ease((t - 0.29) / 0.19) * ease((0.71 - t) / 0.19),
    curve(t, o, s) { o[0] = 350 * t; o[1] = 10 * sin2(Math.PI * t); o[2] = -s * 36 * sin2(Math.PI * t) ** 2; },
  },
  halfpipe: {
    ...barrel(474, 18, t => 0.74 * Math.sin(4 * Math.PI * t) * ease(t / 0.19) * ease((1 - t) / 0.19)),
    name: 'U 型滑道', pts: 900, shell: { R: 18, a0: -2, a1: 2 },
  },
  wave: { len: 510, name: '过山巨浪', pts: 800, curve(t, o) { o[0] = 510 * t; o[1] = 7 * sin2(3 * Math.PI * t); o[2] = 0; } },
  vertical: {
    len: 620, name: '云端攀爬', pts: 1000,
    curve(t, o) { o[0] = 620 * t; o[1] = 38 * sin2(Math.PI * t); o[2] = 0; },
  },
  helix: { ...spiral(34, 2, 1.08, 44), name: '螺旋天梯', pts: 1300, nova: true },
  vortex: { ...spiral(33, 2, 1.2, 44, true), name: '漩涡漏斗', pts: 1400, nova: true },
  wallofdeath: { ...spiral(32, 1, 1.43, 26), name: '死亡之墙', pts: 1300, nova: true },
  mobius: { ...barrel(295, 24, t => TAU * ease(t)), name: '莫比乌斯环', pts: 1200, nova: true },
  zerog: { ...barrel(330, 25, spin), name: '零重力翻滚', pts: 900, nova: true },
  serpent: {
    len: 510, name: '巨蟒蛇行', pts: 900, nova: true, upright: true,
    roll: (t, s) => -s * 1.05 * Math.sin(4 * Math.PI * t) * sin2(Math.PI * t),
    curve(t, o, s) { o[0] = 510 * t; o[1] = 8 * sin2(Math.PI * t); o[2] = s * 32 * Math.sin(4 * Math.PI * t) * sin2(Math.PI * t); },
  },
  skyjump: {
    len: 600, name: '断轨飞跃', pts: 1300, nova: true, gaps: [0, 1, 2].map(i => [(i + 0.45) / 3, (i + 0.55) / 3]),
    curve(t, o) { o[0] = 600 * t; o[1] = kicker((t * 3) % 1); o[2] = 0; },
  },
  flyover: { ...spiral(40, 1, 0.93, 32), name: '苍穹立交', pts: 1500, nova: true },
  tiltloop: { ...loop(35, 1, 0.46), name: '斜倾回环', pts: 800, nova: true },
  stairs: {
    len: 600, name: '天阶飞降', pts: 1200, nova: true, gaps: steps.map(a => [a, a + 0.025]),
    curve(t, o) {
      o[0] = 600 * t; o[1] = 15 * climbRamp(t / 0.4); o[2] = 0;
      for (const a of steps) o[1] -= 3.75 * ease((t - a) / 0.065);
    },
  },
};
export const STUNT_NAME = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.name]));
export const SURFACE_THEMES = new Set(['stunt', 'neon', 'skyway']);
// ---------------- the curve tables ----------------
// small vector helpers on [f, h, l] arrays (a right-handed frame: f x h = l)
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function cross(a, b, o) {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]; o[0] = x;
  o[1] = y; o[2] = z;
  return o;
}
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; a[0] /= l; a[1] /= l; a[2] /= l; return a; }
const _kv = [0, 0, 0];
function rot(v, k, a) {  // rotate v about the unit axis k by angle a (Rodrigues)
  if (!a) return v;
  const c = Math.cos(a), s = Math.sin(a); cross(k, v, _kv); const d = dot(k, v) * (1 - c);
  v[0] = v[0] * c + _kv[0] * s + k[0] * d; v[1] = v[1] * c + _kv[1] * s + k[1] * d; v[2] = v[2] * c + _kv[2] * s + k[2] * d;
  return v;
}
// N made perpendicular to T
function orth(N, T) { const d = dot(N, T); N[0] -= T[0] * d; N[1] -= T[1] * d; N[2] -= T[2] * d; return norm(N); }

const NS = 1024, RAW = 3000;
function buildTable(K, s) {
  const raw = new Float64Array((RAW + 1) * 3), o = [0, 0, 0];
  for (let i = 0; i <= RAW; i++) { K.curve(i / RAW, o, s); raw.set(o, i * 3); }
  // Blend the straight-to-circle joins before resampling. This spreads the
  // onset of cornering force over several metres, including on the outer lane.
  if (K.transition) {
    const source = raw.slice();
    const radius = Math.round(K.transition / Math.hypot(raw[3] - raw[0], raw[4] - raw[1], raw[5] - raw[2]));
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let i = 0; i <= RAW; i++) {
        sum += source[i * 3 + c];
        if (i < 2 * radius) continue;
        const mid = 3 * (i - radius) + c;
        const fade = ease(Math.min(i - 2 * radius, RAW - i) / (3 * radius));
        raw[mid] += fade * (sum / (2 * radius + 1) - raw[mid]);
        sum -= source[(i - 2 * radius) * 3 + c];
      }
    }
  }
  const arc = new Float64Array(RAW + 1);
  for (let i = 1; i <= RAW; i++) arc[i] = arc[i - 1] + Math.hypot(raw[i * 3] - raw[i * 3 - 3], raw[i * 3 + 1] - raw[i * 3 - 2], raw[i * 3 + 2] - raw[i * 3 - 1]);
  const S = arc[RAW], P = new Float64Array((NS + 1) * 3), TP = new Float32Array(NS + 1); let j = 0;
  for (let k = 0; k <= NS; k++) {
    const target = (S * k) / NS;
    while (j < RAW - 1 && arc[j + 1] < target) j++;
    const fr = clamp01((target - arc[j]) / (arc[j + 1] - arc[j] || 1));
    for (let c = 0; c < 3; c++) P[k * 3 + c] = raw[j * 3 + c] + (raw[j * 3 + 3 + c] - raw[j * 3 + c]) * fr;
    TP[k] = (j + fr) / RAW;
  }
  const T = new Float32Array((NS + 1) * 3), tv = [0, 0, 0];  // tangents
  for (let k = 0; k <= NS; k++) {
    const a = Math.max(0, k - 1), b = Math.min(NS, k + 1);
    for (let c = 0; c < 3; c++) tv[c] = P[b * 3 + c] - P[a * 3 + c];
    norm(tv); T.set(tv, k * 3);
  }
  // surface normals: from the roll axis, or a rotation-minimising frame (double reflection) plus roll
  const N = new Float32Array((NS + 1) * 3), n = [0, 1, 0], t0 = [0, 0, 0], t1 = [0, 0, 0];
  const v1 = [0, 0, 0], rL = [0, 0, 0], tL = [0, 0, 0];
  for (let k = 0; k <= NS; k++) {
    t1[0] = T[k * 3]; t1[1] = T[k * 3 + 1]; t1[2] = T[k * 3 + 2];
    if (K.verticalLoop) {
      // A lateral lane change during a loop must not leave the connector
      // between two rings rolled onto its side.
      n[0] = -t1[1]; n[1] = t1[0]; n[2] = 0; norm(n);
    } else if (K.axis) { n[0] = 0; n[1] = K.axis - P[k * 3 + 1]; n[2] = -P[k * 3 + 2]; orth(n, t1); } else if (k === 0 || K.upright) {
      n[0] = 0; n[1] = 1; n[2] = 0; orth(n, t1);
    } else {
      for (let c = 0; c < 3; c++) v1[c] = P[k * 3 + c] - P[k * 3 - 3 + c];
      const c1 = dot(v1, v1);
      if (c1 > 1e-12) {
        const a1 = (2 / c1) * dot(v1, n), a2 = (2 / c1) * dot(v1, t0);
        for (let c = 0; c < 3; c++) { rL[c] = n[c] - a1 * v1[c]; tL[c] = t0[c] - a2 * v1[c]; }
        for (let c = 0; c < 3; c++) v1[c] = t1[c] - tL[c];
        const c2 = dot(v1, v1), a3 = c2 > 1e-12 ? (2 / c2) * dot(v1, rL) : 0;
        for (let c = 0; c < 3; c++) n[c] = rL[c] - a3 * v1[c];
      }
      orth(n, t1);
    }
    N[k * 3] = n[0]; N[k * 3 + 1] = n[1]; N[k * 3 + 2] = n[2]; t0[0] = t1[0];
    t0[1] = t1[1]; t0[2] = t1[2];
  }
  if (K.roll) {  // explicit roll
    for (let k = 0; k <= NS; k++) {
      const a = K.roll(TP[k], s); if (!a) continue;
      for (let c = 0; c < 3; c++) { t1[c] = T[k * 3 + c]; n[c] = N[k * 3 + c]; }
      rot(n, t1, a); N.set(n, k * 3);
    }
  }
  {  // whatever twist the frame picked up on the way is unwound evenly, so the piece ends level
    for (let c = 0; c < 3; c++) { t1[c] = T[NS * 3 + c]; n[c] = N[NS * 3 + c]; }
    const up = [0, 1, 0]; orth(up, t1); const cr = cross(n, up, [0, 0, 0]); const err = Math.atan2(dot(cr, t1), dot(n, up));
    if (Math.abs(err) > 1e-5) {
      for (let k = 0; k <= NS; k++) { for (let c = 0; c < 3; c++) { t1[c] = T[k * 3 + c]; n[c] = N[k * 3 + c]; } rot(n, t1, err * ease(k / NS)); N.set(n, k * 3); }
    }
  }
  // gaps: per sample, is there track here?
  const solid = new Uint8Array(NS + 1).fill(1); if (K.gaps) for (let k = 0; k <= NS; k++) for (const [a, b] of K.gaps) if (TP[k] > a && TP[k] < b) solid[k] = 0;
  let ext = 0, top = 0;  // the extent of the piece (for the scenery to keep out of its way)
  for (let k = 0; k <= NS; k++) { ext = Math.max(ext, Math.abs(P[k * 3 + 2])); top = Math.max(top, P[k * 3 + 1]); }
  return { P, T, N, TP, S, solid, ext, top };
}
const TABLES = new Map();
export function stuntTable(kind, side = 1) {
  const key = kind + (side < 0 ? '-' : '+'); let t = TABLES.get(key);
  if (!t) { t = buildTable(KINDS[kind], side < 0 ? -1 : 1); TABLES.set(key, t); }
  return t;
}
const sideOf = (p) => (p.idx % 2 ? -1 : 1), tableOf = (p) => stuntTable(p.kind, sideOf(p));

function frameAt(tab, u, F) {  // the frame at fraction u (0..1, by arc length) of a table: F.P, F.T, F.N, F.A (arrays), F.t, F.k
  const x = clamp01(u) * NS; let i = Math.floor(x); if (i >= NS) i = NS - 1;
  const f = x - i, a = i * 3;
  for (let c = 0; c < 3; c++) {
    F.P[c] = tab.P[a + c] + (tab.P[a + 3 + c] - tab.P[a + c]) * f; F.T[c] = tab.T[a + c] + (tab.T[a + 3 + c] - tab.T[a + c]) * f;
    F.N[c] = tab.N[a + c] + (tab.N[a + 3 + c] - tab.N[a + c]) * f;
  }
  norm(F.T); orth(F.N, F.T); cross(F.T, F.N, F.A); F.t = tab.TP[i] + (tab.TP[i + 1] - tab.TP[i]) * f;
  F.k = i;
  return F;
}
const mkF = () => ({ P: [0, 0, 0], T: [0, 0, 0], N: [0, 0, 0], A: [0, 0, 0], t: 0, k: 0 });

const _s = {};  // local [f, h, l] -> world, relative to a road position z0 (the road under a piece is straight)
function toWorld(route, z0, Q, out) { route.sample(z0 + Q[0], _s); out.x = _s.x + _s.nx * Q[2]; out.y = _s.y + Q[1]; out.z = z0 + Q[0] + _s.nz * Q[2]; return out; }
// Point of a track at road progress z (inside piece p, or flat when p is null), a metres across the track from its centre line and h metres off its surface
const _F = mkF(), _Q = [0, 0, 0];
export function trackPoint(route, p, z, a, h, out) {
  if (!p) { _Q[0] = 0; _Q[1] = h; _Q[2] = a; return toWorld(route, z, _Q, out); }
  frameAt(tableOf(p), (z - p.z0) / p.len, _F);
  for (let c = 0; c < 3; c++) _Q[c] = _F.P[c] + _F.A[c] * a + _F.N[c] * h;
  return toWorld(route, p.z0, _Q, out);
}
// Differentiate the actual lane in world space. On banked curves its speed
// and normal differ from the centreline, especially at the outside rails.
const _m4 = new THREE.Matrix4(), _vx = new THREE.Vector3(), _vy = new THREE.Vector3(), _vz = new THREE.Vector3();
const _qy = new THREE.Quaternion(), _Y = new THREE.Vector3(0, 1, 0);
const _before = new THREE.Vector3(), _after = new THREE.Vector3(), _across = new THREE.Vector3();
export function stuntPose(net, z, lat, out, yaw = null) {
  const p = net.stuntAt(z); if (!p) return null;
  const tab = tableOf(p), u = (z - p.z0) / p.len, dz = 2 * p.len / NS;
  // Sample the adjacent flat deck at either join, never clamp onto the end.
  trackPoint(net.main, z - dz < p.z0 ? null : p, z - dz, lat, 0, _before);
  trackPoint(net.main, z + dz > p.z0 + p.len ? null : p, z + dz, lat, 0, _after);
  trackPoint(net.main, p, z, lat + 1, 0, _across);
  trackPoint(net.main, p, z, lat, 0, out);
  _vz.subVectors(_after, _before);
  const ds = _vz.length() * 0.5;
  _vz.normalize();
  _vy.crossVectors(_across.sub(out), _vz).normalize();
  _vx.crossVectors(_vy, _vz);
  _m4.makeBasis(_vx, _vy, _vz);
  out.q ??= new THREE.Quaternion();
  out.T ??= new THREE.Vector3(); out.N ??= new THREE.Vector3();
  out.q.setFromRotationMatrix(_m4); out.T.copy(_vz); out.N.copy(_vy);
  if (yaw != null) { _qy.setFromAxisAngle(_Y, yaw - Math.atan2(_s.sin, _s.cos)); out.q.multiply(_qy); }
  out.stretch = ds / dz;
  out.curvature = _before.sub(out).add(_after.sub(out)).dot(_vy) / (ds * ds);
  out.dy = _Q[1]; out.u = u; out.t = _F.t; out.piece = p;
  out.air = !tab.solid[_F.k] || !tab.solid[_F.k + 1];
  return out;
}
// how far a piece swings out sideways and up (scenery keeps clear of it)
export function pieceExtent(p) { const t = tableOf(p); return { ext: t.ext, top: t.top }; }
// ---------------- materials ----------------
// procedural surfaces with wear: tyre rubber laid down along the racing lines, scuffs and scratches,
// paint chipped off the edges down to bright metal, panel seams and rivets - colour, a roughness map
// (polished where the tyres run, rough in the rubber and the seams) and a normal map from a height map
function rnd(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function normalFromHeight(hc, strength) {  // height (grey canvas, white = high) -> tangent-space normal map
  const W = hc.width, H = hc.height, src = hc.getContext('2d').getImageData(0, 0, W, H).data, out = canvas(W, H);
  const x = out.getContext('2d'), img = x.createImageData(W, H), hgt = (i, j) => src[(((j + H) % H) * W + ((i + W) % W)) * 4] / 255;
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const dx = (hgt(i + 1, j) - hgt(i - 1, j)) * strength, dy = (hgt(i, j + 1) - hgt(i, j - 1)) * strength, l = Math.hypot(dx, dy, 1), o = (j * W + i) * 4;
      img.data[o] = (-dx / l) * 127 + 128; img.data[o + 1] = (dy / l) * 127 + 128; img.data[o + 2] = (1 / l) * 127 + 128; img.data[o + 3] = 255;
    }
  x.putImageData(img, 0, 0);
  return out;
}
function tex(c, srgb) {
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}
const LANES = [0.25, 0.5, 0.75];
function trackTextures(kind) {
  const W = 512, H = 1024, R = rnd(kind === 'stunt' ? 7 : kind === 'neon' ? 11 : 13), col = canvas(W, H);
  const rough = canvas(W, H), hgt = canvas(W, H), metal = canvas(W, H), mt = metal.getContext('2d');
  const ST = kind === 'stunt'; mt.fillStyle = ST ? 'rgb(140,140,140)' : 'rgb(110,110,110)';
  mt.fillRect(0, 0, W, H); const x = col.getContext('2d'); const r = rough.getContext('2d'); const h = hgt.getContext('2d');
  h.fillStyle = '#808080'; h.fillRect(0, 0, W, H);
  // ---- base ----
  if (kind === 'stunt') {
    // graphite coated metal plate, satin, a little lighter down the middle where tyres polish it
    const g = x.createLinearGradient(0, 0, W, 0); g.addColorStop(0, '#16181e'); g.addColorStop(0.5, '#2a2e37'); g.addColorStop(1, '#16181e');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    // large plates, each a slightly different shade (seams drawn below)
    for (let py = 0; py < H; py += 256)
      for (const [px0, px1] of [[0, W / 2], [W / 2, W],]) {
        x.fillStyle = R() < 0.5 ? `rgba(0,0,0,${0.05 + R() * 0.14})` : `rgba(190,198,212,${0.03 + R() * 0.06})`; x.fillRect(px0, py, px1 - px0, 256);
      }
    r.fillStyle = 'rgb(100,100,100)';
  } else if (kind === 'neon') {
    x.fillStyle = '#17181d'; x.fillRect(0, 0, W, H); r.fillStyle = 'rgb(60,60,60)';  // graphite deck: the colour stays in the lights around it
  } else {
    const g = x.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, '#1e1f21'); g.addColorStop(0.5, '#2f3032'); g.addColorStop(1, '#1e1f21'); x.fillStyle = g;  // sky bridge: neutral graphite composite deck
    x.fillRect(0, 0, W, H); r.fillStyle = 'rgb(95,95,95)';
  }
  r.fillRect(0, 0, W, H);
  for (let i = 0; i < 1400; i++) {  // brushed grain along the track
    const px = R() * W, py = R() * H, len = 20 + R() * 140, a = 0.015 + R() * 0.04;
    x.fillStyle = kind === 'skyway' ? `rgba(200,206,218,${a * 0.5})` : ST ? `rgba(200,206,218,${a * 1.2})` : `rgba(255,255,255,${a * 0.25})`; x.fillRect(px, py, 1, len);
    r.fillStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,255,255'},${0.05 + R() * 0.06})`; r.fillRect(px, py, 1, len);
  }
  if (kind === 'neon') {
    x.strokeStyle = 'rgba(43,234,255,0.16)'; x.lineWidth = 2;
    for (let i = 0; i <= 8; i++) { x.beginPath(); x.moveTo((i / 8) * W, 0); x.lineTo((i / 8) * W, H); x.stroke(); }
    for (let j = 0; j <= 8; j++) { x.beginPath(); x.moveTo(0, (j / 8) * H); x.lineTo(W, (j / 8) * H); x.stroke(); }
  }
  // Plate edges and fasteners are evaluated in deckSurface at draw time.
  // ---- edge bands, worn: chipped paint shows the bright metal under it ----
  const edgeA = kind === 'stunt' ? '#12151e' : kind === 'neon' ? '#1c2029' : '#2a2f38', edgeB = kind === 'stunt' ? '#28f4ff' : kind === 'neon' ? '#3ff0ff' : '#35efff';
  x.fillStyle = edgeA; x.fillRect(0, 0, 26, H); x.fillRect(W - 26, 0, 26, H);
  if (ST) {
    // The narrow hazard bars are integrated analytically in the material.
    mt.fillStyle = 'rgb(200,200,200)'; mt.fillRect(0, 0, 26, H); mt.fillRect(W - 26, 0, 26, H);
  }
  if (!ST) { x.fillStyle = edgeB; x.fillRect(30, 0, 8, H); x.fillRect(W - 38, 0, 8, H); }
  for (let i = 0; i < (ST ? 140 : kind === 'neon' ? 40 : 520); i++) {
    const side = R() < 0.5, cx = side ? R() * 34 : W - R() * 34, cy = R() * H, rr = ST ? .35 + R() ** 2.5 * 2.2 : 1 + R() ** 2.5 * 9;
    x.fillStyle = `rgba(${200 + R() * 40},${200 + R() * 40},${215 + R() * 30},${0.5 + R() * 0.4})`; x.beginPath(); x.ellipse(cx, cy, rr, rr * (0.5 + R()), R() * 3, 0, TAU);
    x.fill(); r.fillStyle = 'rgb(35,35,35)'; r.beginPath(); r.ellipse(cx, cy, rr, rr * 0.8, 0, 0, TAU);
    r.fill(); h.fillStyle = 'rgba(40,40,40,0.6)'; h.beginPath(); h.ellipse(cx, cy, rr, rr * 0.8, 0, 0, TAU);
    h.fill(); mt.fillStyle = 'rgb(240,240,240)'; mt.beginPath(); mt.ellipse(cx, cy, rr, rr * 0.8, 0, 0, TAU);
    mt.fill();
  }
  if (ST) {
    for (const f of [0.375, 0.625]) {  // carbon-fibre bands where the tyres run: a dark twill weave, matte and not metallic
      const bx = W * f - 26; x.fillStyle = '#12151e'; x.fillRect(bx, 0, 52, H);
      r.fillStyle = 'rgb(105,105,105)';
      r.fillRect(bx, 0, 52, H); mt.fillStyle = 'rgb(0,0,0)'; mt.fillRect(bx, 0, 52, H);
    }
  }
  // ---- lane markings (worn thin where the tyres cross them) ----
  for (const f of kind === 'neon' ? [] : LANES) {
    const lx = W * f, solid = f === 0.5 && !ST;
    for (let py = 40; py < H; py += solid ? H : ST ? 256 : 320) {
      const len = solid ? H - 80 : ST ? 130 : 200; x.fillStyle = kind === 'skyway' ? 'rgba(235,238,242,0.85)' : ST ? 'rgba(255,236,190,0.95)' : 'rgba(255,255,255,0.85)';
      if (!ST) x.fillRect(lx - 3, py, 6, len);
      for (let k = 0; k < 60; k++) { x.fillStyle = `rgba(0,0,0,${0.15 + R() * 0.25})`; x.fillRect(lx - 3 + R() * 6, py + R() * len, 1 + R() * 2, 2 + R() * 6); }
    }
  }
  if (!ST) {
    // chevrons pointing forward (texture v grows forward)
    x.strokeStyle = kind === 'skyway' ? 'rgba(200,140,40,0.5)' : ST ? 'rgba(255,178,102,0.3)' : 'rgba(255,210,90,0.5)'; x.lineWidth = 14;
    for (const cy of [620, 800]) { x.beginPath(); x.moveTo(W * 0.34, cy + 60); x.lineTo(W * 0.5, cy); x.lineTo(W * 0.66, cy + 60); x.stroke(); }
  }
  // ---- tyre rubber along the two racing lines of each carriageway: dark, rough, a little raised ----
  for (const lane of [0.14, 0.36, 0.64, 0.86]) {
    for (let k = 0; k < 26; k++) {
      let px = W * lane + (R() - 0.5) * 40; const w = 6 + R() * 14; const a = 0.05 + R() * 0.1;
      x.strokeStyle = kind === 'skyway' ? `rgba(40,40,50,${a})` : `rgba(0,0,0,${a * 1.6})`; r.strokeStyle = `rgba(255,255,255,${a * 1.4})`; x.lineWidth = w; r.lineWidth = w;
      x.beginPath(); r.beginPath(); x.moveTo(px, -10); r.moveTo(px, -10);
      for (let py = 0; py <= H + 10; py += 32) { px += (R() - 0.5) * 6; x.lineTo(px, py); r.lineTo(px, py); }
      x.stroke(); r.stroke();
    }
    // the tyres polish the alloy between the rubber: a glossy band
    const gl = r.createLinearGradient(W * lane - 30, 0, W * lane + 30, 0); gl.addColorStop(0, 'rgba(0,0,0,0)'); gl.addColorStop(0.5, 'rgba(0,0,0,0.25)');
    gl.addColorStop(1, 'rgba(0,0,0,0)'); r.fillStyle = gl; r.fillRect(W * lane - 30, 0, 60, H);
  }
  // ---- scratches: thin bright gouges, mostly along the track, some across (spins, landings) ----
  for (let i = 0; i < (kind === 'skyway' ? 420 : 0); i++) {
    const px = R() * W, py = R() * H, along = R() < 0.75, ang = along ? Math.PI / 2 + (R() - 0.5) * 0.5 : R() * Math.PI;
    const len = (8 + R() ** 2 * 120)*(ST ? .48 : 1), ex = px + Math.cos(ang) * len, ey = py + Math.sin(ang) * len;
    x.strokeStyle = kind === 'skyway' ? `rgba(90,110,150,${0.15 + R() * 0.25})` : ST ? `rgba(190,215,220,${0.1 + R() * 0.25})` : `rgba(230,225,255,${0.08 + R() * 0.22})`;
    x.lineWidth = 0.6 + R() * 1.2; x.beginPath(); x.moveTo(px, py); x.lineTo(ex, ey);
    x.stroke(); r.strokeStyle = 'rgba(255,255,255,0.5)'; r.lineWidth = 1.5; r.beginPath();
    r.moveTo(px, py); r.lineTo(ex, ey); r.stroke(); h.strokeStyle = 'rgba(30,30,30,0.7)';
    h.lineWidth = 1.2; h.beginPath(); h.moveTo(px, py); h.lineTo(ex, ey);
    h.stroke(); mt.strokeStyle = 'rgba(255,255,255,0.8)'; mt.lineWidth = 1.2; mt.beginPath();
    mt.moveTo(px, py); mt.lineTo(ex, ey); mt.stroke();
  }
  for (let i = 0; i < (kind === 'neon' ? 0 : 90); i++) {  // grime: soft dark blotches
    const px = R() * W, py = R() * H, rr = 10 + R() * 60, gr = x.createRadialGradient(px, py, 0, px, py, rr);
    gr.addColorStop(0, ST ? `rgba(4,6,30,${0.06 + R() * 0.1})` : `rgba(10,6,20,${0.06 + R() * 0.1})`); gr.addColorStop(1, ST ? 'rgba(4,6,30,0)' : 'rgba(10,6,20,0)');
    x.fillStyle = gr; x.fillRect(px - rr, py - rr, rr * 2, rr * 2); const gq = r.createRadialGradient(px, py, 0, px, py, rr); gq.addColorStop(0, 'rgba(255,255,255,0.12)');
    gq.addColorStop(1, 'rgba(255,255,255,0)'); r.fillStyle = gq; r.fillRect(px - rr, py - rr, rr * 2, rr * 2);
  }
  const orm = canvas(W, H);  // roughness (green) and metalness (blue) packed into one map, the way three.js reads them
  {
    const o = orm.getContext('2d'), a = r.getImageData(0, 0, W, H).data, b = mt.getImageData(0, 0, W, H).data, im = o.createImageData(W, H);
    for (let i = 0; i < a.length; i += 4) { im.data[i] = 255; im.data[i + 1] = a[i]; im.data[i + 2] = b[i]; im.data[i + 3] = 255; }
    o.putImageData(im, 0, 0);
  }
  return { map: tex(col, true), roughnessMap: tex(orm, false), normalMap: tex(normalFromHeight(hgt, 3.5), false) };
}
let M = null;
function mats() {
  if (M) return M;
  const st = trackTextures('stunt'), ne = trackTextures('neon'), sk = trackTextures('skyway');
  const phys = (T, o) =>
    new THREE.MeshPhysicalMaterial({
      map: T.map, roughnessMap: T.roughnessMap, normalMap: T.normalMap, normalScale: new THREE.Vector2(0.55, 0.55), metalnessMap: T.roughnessMap, side: THREE.DoubleSide, ...o,
    });
  M = {
    // Satin graphite, exposed alloy in scratches and a flush centre guide.
    stunt: phys(st, { roughness: 1, metalness: 1, clearcoat: 0.3, clearcoatRoughness: 0.12, envMapIntensity: 0.55 }),
    neon: phys(ne, { emissiveMap: ne.map, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.75, metalness: 0.45, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.8 }),
    skyway: phys(sk, { emissiveMap: sk.map, emissive: 0xffffff, emissiveIntensity: 0.12, roughness: 0.8, metalness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.25, envMapIntensity: 0.9 }),
    // the slab's sides and underside: dark machined steel
    under: new THREE.MeshStandardMaterial({ color: 0x1c2233, roughness: 0.4, metalness: 0.6, envMapIntensity: 1.4, side: THREE.DoubleSide }),
    // truss walls and posts: silver titanium, orange-red joint plates via vertex colour
    steel: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.72, roughness: 0.31, envMapIntensity: 1.28 }),
    rail: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x9ff4ff, transparent: true, opacity: 0.14, roughness: 0.05, metalness: 0, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false }),
  };
  // Integrate the flush guide over the projected width of one pixel.
  M.stunt.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      float signedLaneX = (vMapUv.x-.5)*512.;
      float laneX = 256.-abs(signedLaneX);
      float laneY = -vMapUv.y*1024.;
      float widthY = max(fwidth(laneY),.001);
      float span = max(fwidth(signedLaneX),.001);
      float guide = clamp((min(laneX+.5*span,38.)-max(laneX-.5*span,30.))/span,0.,1.);
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.016,.66,.82),guide);
      totalEmissiveRadiance += vec3(.011,.5,.72)*guide;
      // Both lane paint and hazard bars have finite widths. Take the
      // footprint before repeating the pattern so its seam stays stable.
      // A continuous 72 mm inlay occupies the centre joint. Paint
      // belongs only on the two dashed lane dividers beside it.
      float centre = clamp((min(signedLaneX+.5*span,1.)-max(signedLaneX-.5*span,-1.))/span,0.,1.);
      // A milled channel, satin retaining lips and a narrower luminous core.
      // Integrate the nested widths before subtracting to preserve thin rims.
      vec2 inset=vec2(1.34,1.69);
      vec2 covered=clamp((min(vec2(signedLaneX+.5*span),inset)-
                          max(vec2(signedLaneX-.5*span),-inset))/span,0.,1.);
      float core=clamp((min(signedLaneX+.5*span,.54)-max(signedLaneX-.5*span,-.54))/span,0.,1.);
      float lip=covered.y-covered.x;
      diffuseColor.rgb=diffuseColor.rgb*(1.-covered.y)+vec3(.003,.006,.009)*(covered.x-centre)
        +vec3(.115,.17,.21)*lip+vec3(.018,.37,.51)*centre;
      roughnessFactor=mix(roughnessFactor,.27,lip+centre);
      metalnessFactor=mix(metalnessFactor,.84,lip)*(1.-centre);
      float spill=exp2(-.84*max(0.,abs(signedLaneX)-1.69))*(1.-covered.y);
      totalEmissiveRadiance += vec3(.008,.26,.42)*centre+vec3(.047,.38,.42)*core
        +vec3(.0006,.016,.026)*spill*(1.-roughnessFactor);
      float markD = laneX-128.;
      float mark = clamp((min(markD+.5*span,3.)-max(markD-.5*span,-3.))/span,0.,1.);
      float dash = clamp((65.-abs(mod(laneY+23.,256.)-128.))/widthY+.5,0.,1.);
      mark *= mix(dash,130./256.,smoothstep(96.,256.,widthY));
      float scuff = clamp(1.12-.74*roughnessFactor,.48,.98);
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.81,.76,.62)*scuff,mark);
      roughnessFactor = mix(roughnessFactor,.52,mark);
      metalnessFactor *= 1.-mark;
      totalEmissiveRadiance += vec3(.11,.093,.07)*mark;
      float stripeY = laneY-laneX*(14./26.);
      float widthH = max(fwidth(stripeY),.001);
      float slash = clamp((4.-abs(mod(stripeY+4.,16.)-8.))/widthH+.5,0.,1.);
      float bars = clamp((28.-abs(mod(laneY+36.,128.)-64.))/widthY+.5,0.,1.);
      float border = 1.-smoothstep(26.-.5*span,26.+.5*span,laneX);
      float signal = border*mix(bars,56./128.,smoothstep(48.,128.,widthY))
                           *mix(slash,.5,smoothstep(6.,16.,widthH));
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.95,.23,.038)*scuff,signal);
      totalEmissiveRadiance += vec3(.17,.038,.006)*signal;
    `);
  };
  M.stunt.customProgramCacheKey = () => 'stunt-inlay4';
  detailDeck(M.stunt,true);
  M.steel.userData.wear=.32;
  M.under.userData.wear=.26;
  M.rail.userData.probeType='guide';
  M.steel.userData.probeType='truss';
  M.stunt.userData.noWear = M.neon.userData.noWear = M.skyway.userData.noWear = true; addCarReflection(M.stunt, 1);
  M.skyway.onBeforeCompile = (sh) => {  // sky deck: graphite, not a blue floor - the sky's reflection on it is mostly grey sheen
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
  { float sl = dot(reflectedLight.indirectSpecular, vec3(0.2126, 0.7152, 0.0722));
    reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, vec3(sl), 0.7); }
  #ifdef USE_CLEARCOAT
  { float cl = dot(clearcoatSpecularIndirect, vec3(0.2126, 0.7152, 0.0722));
    clearcoatSpecularIndirect = mix(clearcoatSpecularIndirect, vec3(cl), 0.7) * 0.7; }
  #endif`,
    );
  };
  M.skyway.customProgramCacheKey = () => 'skyGrey1'; detailDeck(M.skyway); addCarReflection(M.skyway, 1);
  // Limit the solar lobe independently of the planar reflections.
  M.neon.defines = { ...M.neon.defines, NEON_DECK: 1 };
  M.neon.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      // Evaluate the lane paint separately from the polished graphite.
      vec2 lane=vec2(abs(vMapUv.x-.5)*512.,fract(-vMapUv.y)*1024.);
      vec2 span=max(fwidth(vMapUv)*vec2(512.,1024.),vec2(.001));
      float line=clamp((3.-abs(lane.x-128.))/span.x+.5,0.,1.)*min(1.,6./span.x);
      float centre=clamp((3.-lane.x)/span.x+.5,0.,1.)*min(1.,6./span.x);
      float dash=1.-smoothstep(100.-span.y*.5,100.+span.y*.5,abs(mod(lane.y+20.,320.)-160.));
      dash*=1.-smoothstep(960.-span.y*.5,960.+span.y*.5,lane.y);
      float paint=line*mix(dash,600./1024.,smoothstep(80.,280.,span.y))
                 +centre*smoothstep(40.-span.y*.5,40.+span.y*.5,min(lane.y,1024.-lane.y));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.67,.69,.73),paint);
      totalEmissiveRadiance=mix(totalEmissiveRadiance,vec3(.37,.38,.43),paint);
      roughnessFactor=mix(roughnessFactor,.5,paint);
    `);
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      vec3 glint = reflectedLight.directSpecular + clearcoatSpecularDirect;
      float peak = max(glint.r, max(glint.g, glint.b));
      float rolloff = .42 / (1. + 3.5 * peak);
      reflectedLight.directSpecular *= rolloff;
      clearcoatSpecularDirect *= rolloff;
      reflectedLight.indirectSpecular = min(reflectedLight.indirectSpecular, vec3(.5));
      clearcoatSpecularIndirect = min(clearcoatSpecularIndirect, vec3(.5));
    `);
  };
  M.neon.customProgramCacheKey = () => 'neonGlass3'; detailDeck(M.neon); addCarReflection(M.neon);
  for(const mat of [M.stunt,M.neon,M.skyway]) receiveHeadlights(mat,true);
  receiveHeadlights(M.steel);
  return M;
}
export function trackMaterials() { return mats(); }
// ---------------- geometry ----------------
class Geo {
  constructor(uv) { this.p = []; this.c = []; this.uv = uv ? [] : null; this.i = []; }
  rows(r0, r1, uv0, uv1, col) {  // a strip between two rows of points (each row: array of [x,y,z]); uvs: rows of [u,v]
    // Share successive deck rows to interpolate the lighting normal through
    // a bend. The trim and the underside keep their hard edges.
    const shared = this.uv && this.last === r0, k = r0.length;
    const n = this.p.length / 3 - (shared ? k : 0);
    for (const r of shared ? [r1] : [r0, r1]) for (const q of r) this.p.push(q[0], q[1], q[2]);
    if (this.uv) {
      for (const r of shared ? [uv1] : [uv0, uv1]) for (const q of r) this.uv.push(q[0], q[1]);
      this.last = r1;
    }
    if (col) for (let j = 0; j < 2 * k; j++) this.c.push(col.r, col.g, col.b);
    for (let j = 0; j < k - 1; j++) this.i.push(n + j, n + j + 1, n + k + j, n + j + 1, n + k + j + 1, n + k + j);
  }
  *build() {
    if (!this.i.length) return null;
    const g = new THREE.BufferGeometry();
    const origin = new THREE.Vector3(Math.round(this.p[0]),0,Math.round(this.p[2]));
    for(let i=0;i<this.p.length;i+=3){
      this.p[i]-=origin.x;
      this.p[i+2]-=origin.z;
    }
    g.userData.origin=origin;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    yield;
    if (this.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); if (this.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    yield;
    g.computeVertexNormals();
    yield;
    g.computeBoundingSphere();
    return g;
  }
}
const _pt = {}, _col = new THREE.Color();

function spans(net, z0, z1) {  // the stretches of [z0, z1] with a track surface: {theme, a, b, piece|null}, gaps of a sky road left out
  const out = []; net.plan.ensure(z1);
  for (const sec of net.plan.list) {
    if (!SURFACE_THEMES.has(sec.theme) || sec.z1 <= z0 || sec.z0 >= z1) continue;
    const cuts = []; if (sec.pieces) for (const p of sec.pieces) cuts.push([p.z0, p.z0 + p.len, p]); if (sec.gap0 !== undefined) cuts.push([sec.gap0, sec.gap1, null]);
    cuts.sort((x, y) => x[0] - y[0]); let z = sec.z0;
    for (const [c0, c1, p] of cuts) {
      if (c0 > z) out.push({ theme: sec.theme, a: z, b: c0, piece: null }); if (p) out.push({ theme: sec.theme, a: c0, b: c1, piece: p });
      z = c1;
    }
    if (z < sec.z1) out.push({ theme: sec.theme, a: z, b: sec.z1, piece: null });
  }
  // flat spans are clipped to the chunk; a piece is built whole by the chunk it starts in
  return out .map((s) => (s.piece ? (s.a >= z0 && s.a < z1 ? s : null) : s.b > z0 && s.a < z1 ? { ...s, a: Math.max(s.a, z0), b: Math.min(s.b, z1) } : null)) .filter(Boolean);
}
export function surfaceCuts(net, z0, z1) {  // is z on a track-surface stretch (the asphalt road is not built there)?
  const out = []; net.plan.ensure(z1);
  for (const sec of net.plan.list) if (SURFACE_THEMES.has(sec.theme) && sec.z1 > z0 && sec.z0 < z1) out.push({ z0: sec.z0, z1: sec.z1 });
  for (const g of net.gapsNear(z0, z1)) out.push(g);
  return out;
}

const ACROSS_F = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];  // one cross-section of the track: the surface, the slab's sides and underside, the edge rails
function section(route, z0, F, half) {
  const at = (a, h) => { for (let c = 0; c < 3; c++) _Q[c] = F.P[c] + F.A[c] * a + F.N[c] * h; toWorld(route, z0, _Q, _pt); return [_pt.x, _pt.y, _pt.z]; };
  const top = ACROSS_F.map((f) => at(f * half, 0.02)), lB = at(-half, -0.55), rB = at(half, -0.55), lT = at(-half - 0.02, 0.02);
  const rT = at(half + 0.02, 0.02);
  return {
    top, sideL: [lT, lB], sideR: [rB, rT], bot: [lB, rB],
    // the stunt theme: a gunmetal lip with a cyan LED strip set in its inner face
    lipL: [at(-half - 0.02, 0.0), at(-half - 0.06, 0.62), at(-half - 0.3, 0.66), at(-half - 0.3, -0.55)],
    lipR: [at(half + 0.3, -0.55), at(half + 0.3, 0.66), at(half + 0.06, 0.62), at(half + 0.02, 0.0)], ledL: [at(-half - 0.005, 0.12), at(-half - 0.02, 0.3)],
    ledR: [at(half + 0.02, 0.3), at(half + 0.005, 0.12)],
  };
}
const _bd = [0, 0, 0], _bu = [0, 0, 0], _bv = [0, 0, 0];
function beam(geo, a, b, w, col) {
  for (let c = 0; c < 3; c++) _bd[c] = b[c] - a[c];
  norm(_bd); cross(_bd, Math.abs(_bd[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], _bu); norm(_bu); cross(_bd, _bu, _bv);
  norm(_bv);
  // Capped rectangular section. Each face has its own corner normals.
  const ring = p => [[-1,-1],[1,-1],[1,1],[-1,1]].map(([s,t]) =>
    p.map((x,i) => x+w*(.78*s*_bu[i]+.62*t*_bv[i])));
  const start=ring(a), end=ring(b);
  for(let i=0;i<4;i++){
    const j=(i+1)%4;
    geo.rows([start[i],start[j]],[end[i],end[j]],null,null,col);
  }
  geo.rows([start[1],start[0]],[start[2],start[3]],null,null,col);
  geo.rows([end[0],end[1]],[end[3],end[2]],null,null,col);
}
function arch(route, z0, F, half, geo, col) {  // a glowing arch over the track at frame F (the car drives through a row of them)
  const Rg = half + 1.4, inner = [], outer = [], w0 = [];
  const w1 = [];
  for (let k = 0; k <= 16; k++) {
    const ang = (Math.PI * k) / 16, ca = Math.cos(ang), sa = Math.sin(ang);
    for (const [rad, df, arr] of [
      [Rg, 0, inner],
      [Rg + 0.32, 0, outer],
      [Rg + 0.16, -0.22, w0],
      [Rg + 0.16, 0.22, w1],
    ]) { for (let c = 0; c < 3; c++) _Q[c] = F.P[c] + (F.A[c] * ca + F.N[c] * sa) * rad + F.T[c] * df; toWorld(route, z0, _Q, _pt); arr.push([_pt.x, _pt.y, _pt.z]); }
  }
  geo.rows(inner, outer, null, null, col); geo.rows(w0, w1, null, null, col);
}

export const CAM_BLOCKERS = new Set();  // Only installed chunks participate in camera collision tests.
export function buildTracks(...args) {
  for (const _ of trackSteps(...args)) { /* synchronous build */ }
}

export function* trackSteps(net, z0, z1, objects, materials) {
  const route = net.main, list = spans(net, z0, z1); if (!list.length) return;
  const m = materials ?? mats(), half = route.half + route.shoulder, by = { stunt: new Geo(true), neon: new Geo(true), skyway: new Geo(true) }, under = new Geo(false);
  const rail = new Geo(false), glass = new Geo(false), steel = new Geo(false), F = mkF();
  // silver-titanium truss, orange-red only on the joint plates, cyan LEDs
  const STEEL = new THREE.Color(0xbdc9d5), AMBER = new THREE.Color(0xf76a3c), LED = new THREE.Color(0x28f4ff).multiplyScalar(2.2);
  for (const s of list) {
    const p = s.piece, tab = p ? tableOf(p) : null;
    // On broken decks sample every physics-table row so both gap lips agree.
    const n = p ? (KINDS[p.kind].gaps ? NS : Math.ceil(tab.S / 0.8)) : Math.max(1, Math.ceil((s.b - s.a) / 3));
    let prev = null;
    // Retain the texture phase while keeping interpolated UVs precise on long routes.
    let vAcc = p ? 0 : (s.a / 9) % 1; let lastC = null;
    let trussAcc = 0, lastPost = null; const ST = s.theme === 'stunt';
    for (let i = 0; i <= n; i++) {
      // One chunk can own a complete 625 m flyover. Keep the preceding
      // cross section and UV phase intact between batches.
      if (i % 24 === 0) yield;
      let zBase;
      if (p) { frameAt(tab, i / n, F); zBase = p.z0; } else {
        const z = s.a + ((s.b - s.a) * i) / n; F.P[0] = 0; F.P[1] = 0; F.P[2] = 0;
        F.T[0] = 1; F.T[1] = F.T[2] = 0; F.N[1] = 1; F.N[0] = F.N[2] = 0;
        F.A[2] = 1; F.A[0] = F.A[1] = 0; zBase = z;
      }
      const sec = section(route, zBase, F, half), cpt = sec.top[4];
      if (lastC) { const d = Math.hypot(cpt[0] - lastC[0], cpt[1] - lastC[1], cpt[2] - lastC[2]); vAcc += d / 9; trussAcc += d; }
      lastC = cpt; const uvRow = ACROSS_F.map((_, j) => [j / (ACROSS_F.length - 1), vAcc]); const gap = p ? !tab.solid[F.k] : false; const cur = { ...sec, uvRow, gap };
      if (prev && !prev.gap && !cur.gap) {
        by[s.theme].rows(prev.top, cur.top, prev.uvRow, cur.uvRow); under.rows(prev.sideL, cur.sideL); under.rows(prev.sideR, cur.sideR); under.rows(prev.bot, cur.bot);
        // every track theme: a dark machined lip with a thin LED strip, no glowing fence panels
        for (const lip of ['lipL','lipR']) for(let j=0;j<3;j++) {
          under.rows(prev[lip].slice(j,j+2),cur[lip].slice(j,j+2));
        }
        rail.rows(prev.ledL, cur.ledL, null, null, LED); rail.rows(prev.ledR, cur.ledR, null, null, LED);
      }
      // steel truss walls along both sides of every stunt piece: posts every ~7 m standing out of the
      // track's own plane, a top chord, diagonals, an amber bolt plate at each foot
      if (ST && p && !cur.gap && (trussAcc >= 7 || !lastPost)) {
        trussAcc = 0; const post = {};
        for (const sd of [-1, 1]) {
          const at = (a, hh) => { for (let c = 0; c < 3; c++) _Q[c] = F.P[c] + F.A[c] * a + F.N[c] * hh; toWorld(route, zBase, _Q, _pt); return [_pt.x, _pt.y, _pt.z]; };
          const base = at(sd * (half + 0.45), -0.5), top = at(sd * (half + 0.75), 3.4), mid = at(sd * (half + 0.6), 1.5); beam(steel, base, top, 0.24, STEEL);
          const pb = at(sd * (half + 0.49), 0.52), pt2 = at(sd * (half + 0.516), 0.85); beam(steel, pb, pt2, 0.285, AMBER); post[sd] = { base, top, mid };
          const lp = lastPost && lastPost[sd];
          if (lp) { beam(steel, lp.top, top, 0.22, STEEL); beam(steel, lp.mid, mid, 0.12, STEEL); beam(steel, lp.base, mid, 0.1, STEEL); beam(steel, lp.mid, top, 0.1, STEEL); }
        }
        lastPost = post;
      }
      if (cur.gap) lastPost = null;
      if (p && !gap && (prev?.gap || !tab.solid[F.k + 1])) {
        under.rows([cur.top[0], cur.top.at(-1)], cur.bot);
        _col.setHSL(0.13, 1, 0.65); arch(route, zBase, F, half, rail, _col);
      }
      prev = cur;
    }
    if (!p) continue;
    const sh = KINDS[p.kind].shell;  // a glass shell (with glowing hoops) round the roll axis of the tube and the half pipe
    if (sh) {
      const R = sh.R, segs = 40; let pr = null; const L = p.len;
      const clearance = Math.hypot(R + 0.8, half + 1) + 1;
      for (let f = 0, idx = 0; f <= L + 1e-6; f += 6, idx++) {
        if (idx % 8 === 0) yield;
        const row = [], outer = [];
        for (let k = 0; k <= segs; k++) {
          const ang = sh.a0 + ((sh.a1 - sh.a0) * k) / segs;
          for (const [rad, arr] of [[clearance, row], [clearance + 0.5, outer]]) {
            _Q[0] = f; _Q[1] = R - rad * Math.cos(ang); _Q[2] = -rad * Math.sin(ang); toWorld(route, p.z0, _Q, _pt);
            arr.push([_pt.x, _pt.y, _pt.z]);
          }
        }
        if (pr) glass.rows(pr, row);
        if (idx % 2 === 0) { _col.setHSL((0.5 + f * 0.004) % 1, 1, 0.6); rail.rows(row, outer, null, null, _col); }
        pr = row;
      }
    }
  }
  for (const [g, mat, shadow] of [
    [by.stunt, m.stunt, true], [by.neon, m.neon, false], [by.skyway, m.skyway, true], [under, m.under, false], [rail, m.rail, false], [glass, m.glass, false],
    [steel, m.steel, true],
  ]) {
    const geo = yield* g.build(); if (!geo) continue;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(geo.userData.origin);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    // solid track the stunt camera must not look through (it pulls in in front of it)
    const camBlocker = mat === m.stunt || mat === m.neon || mat === m.skyway || mat === m.under; mesh.receiveShadow = shadow; mesh.castShadow = shadow && mat !== m.rail;
    objects.push({ mesh, geo, camBlocker });
  }
}
