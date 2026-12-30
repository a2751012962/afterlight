// Boost pads: glowing chevron strips laid into a lane. Driving over one kicks the car forward and
// gives a short burst of extra power. Placement is deterministic per route segment.
import { roadObjects } from './roadObjects.js';
import { canvas } from '../render/canvas.js';
import * as THREE from 'three';
import { hashf } from '../util.js';

const SEG = 240, LEN = 8, WID = 2.9;
const PAD_THEMES = { boostway: 55, blast: 95 }, NO_SCATTER = new Set(['boostway', 'blast', 'jumps', 'stunt']);  // themes that lay their own pads (and get no scattered ones)
// main-road pads: scattered ones, jittered inside their 240 m slot (so two seeds rarely put a pad on the
// same metre), plus the pad lines of the boost themes. Exported so ramps can keep out of their way.
export function mainPadSlots(net, z0, z1, out = []) {
  const route = net.main, spec = route.spec, fwdStart = spec.twoWay ? spec.lanes / 2 : 0, fwd = spec.lanes - fwdStart;
  const lw = spec.laneW;
  const nearJunction = (z, m) => { const f = net.forkAt(z) || net.forkAt(z + m) || net.forkAt(z - m); return f && (Math.abs(z - f.z0) < m || Math.abs(z - f.z1) < m); };
  const dens = 0.42 * (net.pers ? net.pers.pads : 1);
  for (let k = Math.floor(z0 / SEG); k <= Math.floor(z1 / SEG); k++) {
    const zc = k * SEG + SEG * (0.12 + 0.76 * hashf(route.id, k, 613)); if (zc < 300 || zc < z0 || zc > z1) continue; if (hashf(route.id * 31 + 7, k, 611) > dens) continue;
    if (NO_SCATTER.has(net.sectionAt(zc).theme)) continue; if (nearJunction(zc, 220)) continue;
    const lane = fwdStart + Math.floor(hashf(route.id, k, 612) * fwd); out.push({ id: `${route.id}:${k}`, route, z: zc, l: -route.half + lw * (lane + 0.5) });
  }
  net.plan.ensure(z1);  // themed pad lines
  for (const sec of net.plan.list) {
    // stunt track: a row of pads across the forward lanes 45 m before every piece
    if (sec.pieces && sec.z1 >= z0 && sec.z0 <= z1)
      for (const p of sec.pieces) {
        const z = p.z0 - 45; if (z < z0 || z > z1) continue;
        for (let k = 0; k < fwd; k++) out.push({ id: `${route.id}:s${sec.idx}:${p.idx}:${k}`, route, z, l: -route.half + lw * (fwdStart + k + 0.5) });
      }
    const step = PAD_THEMES[sec.theme]; if (!step || sec.z1 < z0 || sec.z0 > z1) continue;
    const fixedLane = fwdStart + Math.floor(hashf(sec.idx, 3, 614) * fwd);
    for (let i = 0; ; i++) {
      const z = sec.z0 + 130 + i * step; if (z > sec.z1 - 130) break; if (z < z0 || z > z1 || nearJunction(z, 220)) continue;
      // boostway: weave across the forward lanes; blast: one lane, a runway of pads
      const lane = sec.theme === 'boostway' ? fwdStart + [0, 1, 2, 1][i % 4] % fwd : fixedLane;
      out.push({ id: `${route.id}:t${sec.idx}:${i}`, route, z, l: -route.half + lw * (lane + 0.5) });
    }
  }
  return out;
}

function chevronTexture() {
  const c = canvas(128, 256), x = c.getContext('2d'); x.fillStyle = '#04121c'; x.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 2; i++) {  // three chevrons pointing up the texture (= forward along the road)
    const y0 = i * 128, g = x.createLinearGradient(0, y0 + 128, 0, y0); g.addColorStop(0, '#0b4f8a'); g.addColorStop(1, '#bff6ff');
    x.fillStyle = g; x.beginPath(); x.moveTo(8, y0 + 110); x.lineTo(64, y0 + 40);
    x.lineTo(120, y0 + 110); x.lineTo(120, y0 + 76); x.lineTo(64, y0 + 6); x.lineTo(8, y0 + 76);
    x.closePath(); x.fill();
  }
  x.fillStyle = '#7fe8ff'; x.fillRect(0, 0, 5, 256); x.fillRect(123, 0, 5, 256); const t = new THREE.CanvasTexture(c);  // side rails
  t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 2); t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const _s = {}, _p = {};
export class BoostPads {
  constructor(scene, net) {
    this.scene = scene; this.net = net; this.tex = chevronTexture();
    this.mat = new THREE.MeshStandardMaterial({
      map: this.tex, emissive: 0xffffff, emissiveMap: this.tex, emissiveIntensity: 1.1, roughness: 0.4, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    // a strip that follows the road surface: built per pad from route samples
    this.live = new Map(); this.pool = []; this.time = 0; this.used = new Map(); // id -> time used (one kick per pass)
  }
  reset() { for (const p of this.live.values()) this._free(p); this.live.clear(); this.used.clear(); }
  _free(p) { this.scene.remove(p.mesh); p.mesh.geometry.dispose(); }
  _slots(route, z0, z1, out) {
    if (route.type === 'speedway') {
      const S = 95, lanes = route.spec.lanes;  // the speedway: a pad every 95 m, weaving across all three lanes
      for (let k = Math.floor(z0 / S); k <= Math.floor(z1 / S); k++) {
        const zc = k * S + S * 0.5; if (zc < route.z0 + route.fork.ramp * 0.6 || zc > route.z1 - route.fork.ramp * 0.6) continue;
        const lane = [0, 1, 2, 1][((k % 4) + 4) % 4] % lanes; out.push({ id: `${route.id}:w${k}`, route, z: zc, l: -route.half + route.spec.laneW * (lane + 0.5) });
      }
      return;
    }
    if (route.type === 'stunt') return; // the stunt course has ramps instead
    if (route === this.net.main) { mainPadSlots(this.net, z0, z1, out); return; }
    const a = Math.floor(z0 / SEG), b = Math.floor(z1 / SEG);
    for (let k = a; k <= b; k++) {
      const zc = k * SEG + SEG * 0.37; if (zc < 300) continue; if (zc < route.z0 + 120 || zc > route.z1 - 120) continue; if (hashf(route.id * 31 + 7, k, 611) > 0.6) continue;
      const spec = route.spec, fwdStart = spec.twoWay ? spec.lanes / 2 : 0, lane = fwdStart + Math.floor(hashf(route.id, k, 612) * (spec.lanes - fwdStart));
      const l = -route.half + spec.laneW * (lane + 0.5); out.push({ id: `${route.id}:${k}`, route, z: zc, l });
    }
  }
  _build(d) {
    const cols = 2, rows = 6, pos = new Float32Array((cols + 1) * (rows + 1) * 3), uv = new Float32Array((cols + 1) * (rows + 1) * 2);  // 2 x 6 grid draped over the road
    let i = 0;
    for (let r = 0; r <= rows; r++) {
      const z = d.z - LEN / 2 + (r / rows) * LEN; d.route.sample(z, _s);
      for (let c = 0; c <= cols; c++) {
        const l = d.l + (c / cols - 0.5) * WID; pos[i * 3] = _s.x + _s.nx * l; pos[i * 3 + 1] = _s.y + 0.035; pos[i * 3 + 2] = z + _s.nz * l;
        uv[i * 2] = 1 - c / cols; uv[i * 2 + 1] = r / rows; i++;
      }
    }
    const idx = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = r * (cols + 1) + c; const b = a + cols + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals(); const m = new THREE.Mesh(g, this.mat); m.receiveShadow = true;
    this.scene.add(m);
    return m;
  }
  update(dt, pz, routes) {
    this.time += dt;
    // chevrons crawl forward and the strip breathes
    this.tex.offset.y = -((this.time * 1.6) % 1); this.mat.emissiveIntensity = 0.9 + Math.sin(this.time * 7) * 0.25; const want = roadObjects(this, routes, pz - 60, pz + 600);
    for (const [id, d] of want) { if (!this.live.has(id)) this.live.set(id, { ...d, mesh: this._build(d) }); }
    for (const [id, t] of this.used) if (this.time - t > 20) this.used.delete(id);
  }
  hit(x, z, route) {  // returns the pad the car is on (once per pad), or null
    for (const [id, p] of this.live) {
      if (p.route !== route || this.used.has(id)) continue;
      route.project(x, z, _p);
      if (Math.abs(_p.z - p.z) < LEN / 2 + 0.5 && Math.abs(_p.lateral - p.l) < WID / 2 + 0.6) { this.used.set(id, this.time); return p; }
    }
    return null;
  }
}
export const PAD_KICK = { add: 7, time: 1.3 };
