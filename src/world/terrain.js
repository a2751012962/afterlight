// Natural terrain defined in road-relative coordinates (w = lateral, z), carved around routes.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, noise1, noise2, fbm2 } from '../util.js';
import { biomeWeights } from './roads.js';

const SEA_FLOOR = -16;

function softcap(x, c) { return c * (1 - Math.exp(-x / c)); }

function natCoast(w, z, H) {  // Per biome natural height, relative to main road height H at this z.
  if (w >= 0) {
    const d = Math.max(0, w - 13), rise = softcap(d * 0.42 * (0.75 + 0.5 * noise2(w / 170, z / 260, 3)), 150);
    const far = smoothstep(150, 600, w) * 90 * (0.5 + 0.5 * fbm2(w / 520, z / 700, 3, 5));
    return H - 0.8 + rise + far + 4 * fbm2(w / 40, z / 40, 2, 7) * smoothstep(14, 40, w);
  }
  const d = -w, edge = 24 + 34 * (0.5 + 0.5 * noise1(z / 310, 21)), top = H - 0.8 - Math.max(0, d - 12) * 0.14 + 2.5 * fbm2(d / 30, z / 30, 2, 8) * smoothstep(12, 30, d);
  const t = smoothstep(edge, edge + 26, d); let h = lerp(top, SEA_FLOOR, t);
  return h;
}
function natForest(w, z, H) {
  const a = Math.abs(w), d = Math.max(0, a - 13), side = w > 0 ? 1 : 0.8, rise = softcap(d * 0.36 * side * (0.7 + 0.6 * noise2(w / 200, z / 240, 51)), 190);
  const ridges = smoothstep(120, 500, a) * 140 * (0.45 + 0.55 * fbm2(w / 380, z / 420, 4, 52));
  return H - 0.8 + rise + ridges + 3 * fbm2(w / 35, z / 35, 2, 53) * smoothstep(14, 40, a);
}
function natDesert(w, z, H) {
  const a = Math.abs(w); let h = H - 1.6 + 1.6 * fbm2(w / 60, z / 60, 2, 61) * smoothstep(12, 40, a); const m = fbm2(w / 300, z / 320, 3, 62);
  const mesa = smoothstep(0.08, 0.16, m) * (38 + 22 * noise2(w / 500, z / 500, 63)); h += mesa * smoothstep(55, 110, a);
  h += smoothstep(400, 1300, a) * 70 * (0.5 + 0.5 * fbm2(w / 600, z / 600, 3, 64));
  return h;
}
function natCity(w, z, H) { const a = Math.abs(w); return H - 0.7 + smoothstep(600, 1300, a) * 60 * (0.5 + 0.5 * fbm2(w / 500, z / 500, 3, 71)); }
const NAT = [natCoast, natForest, natDesert, natCity];

export class Terrain {
  constructor(net) { this.net = net; this._bw = [0, 0, 0, 0]; }
  natural(w, z, H, ctx, bw = biomeWeights(z, this._bw)) {  // raw natural height incl. designed features (fs: features near, forks near)
    let h = 0;
    for (let i = 0; i < 4; i++) if (bw[i] > 0.001) h += bw[i] * NAT[i](w, z, H);
    if (ctx) {
      for (const f of ctx.features) {
        const win = smoothstep(f.zc - f.half - 140, f.zc - f.half + 15, z) * (1 - smoothstep(f.zc + f.half - 15, f.zc + f.half + 140, z)); if (win <= 0) continue;
        if (f.kind === 'headland') {
          const g = Math.exp(-((w / 170) ** 2)), target = H + (30 + 12 * noise1(z / 60, 81)) * f.amp; h = lerp(h, Math.max(h, target), win * g);
        } else {
          const coastW = bw[0], depth = lerp(H - 30, SEA_FLOOR, coastW), g = coastW > 0.5 ? 1 - smoothstep(60, 260, w) : Math.exp(-((w / 120) ** 2));
          const win2 = smoothstep(f.zc - f.half - 30, f.zc - f.half + 45, z) * (1 - smoothstep(f.zc + f.half - 45, f.zc + f.half + 30, z));
          h = lerp(h, Math.min(h, depth + 6 * noise2(w / 50, z / 50, 82)), win2 * g);
        }
      }
      for (const a of ctx.alts) {
        const f = a.fork; if (z < f.z0 - 60 || z > f.z1 + 60) continue;
        const wr = a.wAt(clamp(z, f.z0, f.z1)), yr = a.climbAt(clamp(z, f.z0, f.z1)) + H, l = Math.abs(w - wr);
        if (f.type === 'tunnel') {
          const win = smoothstep(f.z0 + f.ramp - 40, f.z0 + f.ramp + 90, z) * (1 - smoothstep(f.z1 - f.ramp - 90, f.z1 - f.ramp + 40, z)), g = Math.exp(-((l / 70) ** 2));
          h = lerp(h, Math.max(h, yr + 34 + 8 * noise1(z / 50, 83)), win * g);
        } else {
          // hillside road: keep terrain close to route height near it
          const cap = yr + 3 + Math.max(0, l - 14) * 0.65; if (h > cap) h = lerp(h, cap, 1 - smoothstep(40, 90, l));
          if (f.type === 'scenic') {
            // promontory: lift the ground up to the scenic road so it sits on a headland
            const win = smoothstep(f.z0 - 40, f.z0 + 120, z) * (1 - smoothstep(f.z1 - 120, f.z1 + 40, z));
            const lifted = yr - 1.2 - Math.max(0, l - 16) * 0.55 + 2 * noise2(w / 30, z / 30, 84); if (lifted > h) h = lerp(h, lifted, win);
          }
        }
      }
    }
    return h;
  }
}

export function makeCtx(net, z0, z1) {  // Shared context for a z-range: routes, structures, features
  const forks = net.forksNear(z0 - 80, z1 + 80);
  return { features: net.featuresNear(z0, z1), alts: forks.map((f) => net.alt(f)), structs: net.structuresNear(z0 - 10, z1 + 10) };
}

const _s = {}, _s2 = {}, _bwRow = [0, 0, 0, 0], _sections = [];
// Project the road and its forks just once per row. Finish the entire row before yielding.
function sampleRow(net, z, ctx) {
  net.main.sample(z, _s);
  biomeWeights(z, _bwRow);
  let count = 0;
  for (let i = -1; i < ctx.alts.length; i++) {
    const r = i < 0 ? net.main : ctx.alts[i];
    if (i >= 0 && (z < r.z0 - 2 || z > r.z1 + 2)) continue;
    const row = _sections[count++] ??= {};
    row.w = 0; row.y = _s.y; row.cosD = 1;
    if (i >= 0) {
      const zc = clamp(z, r.z0, r.z1);
      r.sample(zc, _s2); row.w = _s2.w; row.y = _s2.y;
      const wd = r.wAt(zc + 0.5) - r.wAt(zc - 0.5);
      row.cosD = 1 / Math.sqrt(1 + wd * wd);
    }
    row.edge = r.half + r.shoulder + 0.9;
    row.st = null;
    for (const st of ctx.structs) if (st.route === r.id && z >= st.z0 - 1 && z <= st.z1 + 1) row.st = st;
  }
  _sections.length = count;
  return net.skyW(z);
}

export function groundAt(terrain, net, w, z, ctx, flags) {
  return rowHeight(terrain, w, z, ctx, flags, sampleRow(net, z, ctx));
}

function rowHeight(terrain, w, z, ctx, flags, sky) {
  const H = _s.y;
  let h = terrain.natural(w, z, H, ctx, _bwRow), hole = false;
  for (const {w: wr, y: yr, cosD, edge, st} of _sections) {
    const l = Math.abs(w - wr) * cosD, inner = edge + 3.2;
    const target = yr - 0.35;
    if (st && st.kind === 'bridge') { if (l < inner + 4) h = Math.min(h, yr - 3.2); continue; }
    if (st && st.kind === 'tunnel' && z >= st.z0 + 0.5 && z <= st.z1 - 0.5) {
      if (l < edge + 2.5) hole = true;
      if (l < edge + 14) h = Math.max(h, yr + 9.5);  // keep terrain above the tube roof around the tunnel
      continue;
    }
    const diff = h - target, ramp = Math.max(5, Math.abs(diff) * (diff > 0 ? 0.85 : 1.7)), wgt = 1 - smoothstep(inner, inner + ramp, l); h = lerp(h, target, wgt);
  }
  // the sky road: the land falls away 75 m below it, so the road hangs in the air over the sea
  if (sky > 0) h = lerp(h, Math.min(h, H - 75), sky); if (flags) flags.hole = hole;
  return h;
}
// ---------------- Mesh building ----------------
// lateral sample positions (w)
export function buildWSamples() {
  const ws = [], push = (v) => ws.push(v);
  for (let w = -1500; w < -900; w += 60) push(w);
  for (let w = -900; w < -420; w += 24) push(w);
  for (let w = -420; w < -180; w += 14) push(w);
  for (let w = -180; w < -44; w += 4) push(w);
  for (let w = -44; w <= 44; w += 2) push(w);
  for (let w = 48; w <= 180; w += 4) push(w);
  for (let w = 194; w <= 420; w += 14) push(w);
  for (let w = 480; w <= 1500; w += 60) push(w);
  return ws;
}
const W_SAMPLES = buildWSamples();

const BIOME_COLORS = {
  coast: [new THREE.Color(0x667a24), new THREE.Color(0x8a7a64), new THREE.Color(0x86922c), new THREE.Color(0xc8b48c)],  // [low/flat, slope/rock, high, shore]
  forest: [new THREE.Color(0x526a26), new THREE.Color(0x70816d), new THREE.Color(0x6c8a2a), new THREE.Color(0x594330)],
  desert: [new THREE.Color(0xc8763e), new THREE.Color(0xa9432d), new THREE.Color(0xe5a148), new THREE.Color(0xe9b773)],
  city: [new THREE.Color(0x3b4036), new THREE.Color(0x55524d), new THREE.Color(0x3f4639), new THREE.Color(0x5a5a52)],
};
const BIOME_KEYS = ['coast', 'forest', 'desert', 'city'], _c = new THREE.Color(), _c2 = new THREE.Color(), _flags = { hole: false };

export function buildTerrainChunk(...args) {
  const steps = terrainSteps(...args); let step;
  do step = steps.next(); while (!step.done);
  return step.value;
}

export function* terrainSteps(terrain, net, z0, z1, dz = 3) {
  const ctx = makeCtx(net, z0, z1), nw = W_SAMPLES.length, nz = Math.round((z1 - z0) / dz) + 1;
  const GW = nw + 2, GZ = nz + 2, P = new Float32Array(GW * GZ * 3), holes = new Uint8Array(GW * GZ);  // grid with 1-sample border for normals
  for (let j = 0; j < GZ; j++) {
    if (j && j % 6 === 0) yield;
    const z = z0 + (j - 1) * dz, sky = sampleRow(net, z, ctx), cm = 1 / _s.cos;
    for (let i = 0; i < GW; i++) {
      let w;
      if (i === 0) w = W_SAMPLES[0] - 60; else if (i === GW - 1) w = W_SAMPLES[nw - 1] + 60; else w = W_SAMPLES[i - 1];
      const h = rowHeight(terrain, w, z, ctx, _flags, sky), k = (j * GW + i) * 3; P[k] = _s.x - w * cm; P[k + 1] = h;
      P[k + 2] = z; holes[j * GW + i] = _flags.hole ? 1 : 0;
    }
  }
  const count = nw * nz, pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2), tmx = new Float32Array(count * 3), ax = new THREE.Vector3(), az = new THREE.Vector3();
  const n = new THREE.Vector3(), bw = [0, 0, 0, 0];
  for (let j = 1; j <= nz; j++) {
    if (j % 10 === 1) yield;
    const z = z0 + (j - 1) * dz; biomeWeights(z, bw);
    for (let i = 1; i <= nw; i++) {
      const k = (j * GW + i) * 3, kxm = (j * GW + i - 1) * 3, kxp = (j * GW + i + 1) * 3, kzm = ((j - 1) * GW + i) * 3;
      const kzp = ((j + 1) * GW + i) * 3; ax.set(P[kxp] - P[kxm], P[kxp + 1] - P[kxm + 1], P[kxp + 2] - P[kxm + 2]);
      az.set(P[kzp] - P[kzm], P[kzp + 1] - P[kzm + 1], P[kzp + 2] - P[kzm + 2]); n.crossVectors(az, ax).normalize(); if (n.y < 0) n.negate();
      const o = ((j - 1) * nw + (i - 1)) * 3; pos[o] = P[k]; pos[o + 1] = P[k + 1]; pos[o + 2] = P[k + 2];
      uv[((j - 1) * nw + (i - 1)) * 2] = P[k] / 9; uv[((j - 1) * nw + (i - 1)) * 2 + 1] = P[k + 2] / 9; nor[o] = n.x; nor[o + 1] = n.y;
      nor[o + 2] = n.z;
      const h = P[k + 1], slope = 1 - n.y; _c.setRGB(0, 0, 0);  // colour
      for (let b = 0; b < 4; b++) {
        if (bw[b] < 0.001) continue;
        const pal = BIOME_COLORS[BIOME_KEYS[b]]; _c2.copy(pal[0]); const nn = noise2(P[k] / 23, P[k + 2] / 23, 91 + b); _c2.lerp(pal[2], 0.5 + 0.5 * nn);
        _c2.lerp(pal[1], smoothstep(0.18, 0.42, slope)); if (b === 0) _c2.lerp(pal[3], 1 - smoothstep(1.5, 7, h)); // shore / beach rocks
        _c.r += _c2.r * bw[b]; _c.g += _c2.g * bw[b]; _c.b += _c2.b * bw[b];
      }
      // ground-texture mix: sand (desert + coast shore), desert (red strata rock), forest
      tmx[o] = Math.min(1, bw[2] + bw[0] * (1 - smoothstep(1.5, 7, h))); tmx[o + 1] = bw[2]; tmx[o + 2] = bw[1]; col[o] = _c.r;
      col[o + 1] = _c.g; col[o + 2] = _c.b;
    }
  }
  yield;
  const idx = new (count > 65535 ? Uint32Array : Uint16Array)((nz - 1) * (nw - 1) * 6);
  let used = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nw - 1; i++) {
      const a = j * nw + i, b = a + 1, c = a + nw, d = c + 1;
      const ha = holes[(j + 1) * GW + i + 1], hb = holes[(j + 1) * GW + i + 2], hc = holes[(j + 2) * GW + i + 1], hd = holes[(j + 2) * GW + i + 2];
      if (ha && hb && hc && hd) continue;
      if (ha || hb || hc || hd) {
        if (ha + hb + hc + hd >= 2) continue;  // partial holes: skip if most corners are holes
      }
      idx[used++] = a; idx[used++] = b; idx[used++] = c; idx[used++] = b; idx[used++] = d; idx[used++] = c;  // counter-clockwise seen from above (w grows toward -x, so a→b runs toward -x)
    }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('tmix', new THREE.BufferAttribute(tmx, 3)); geo.setIndex(new THREE.BufferAttribute(idx.subarray(0, used), 1));
  geo.computeBoundingSphere();
  return { geo, ctx };
}
