// Deterministic road pickups: amber shards (currency) and power-up tokens (nitro, overdrive, shockwave,
// double, shield, repair, magnet).
import { roadObjects } from './roadObjects.js';
import { canvas, canvasTexture } from '../render/canvas.js';
import * as THREE from 'three';
import { CAR_LAYER } from '../render/carReflect.js';
import { hashf, clamp } from '../util.js';

export const PICKUP_TYPES = {
  shard: { color: 0xffb45a, label: '◆' }, nitro: { color: 0x4aa8ff, label: '氮气' }, overdrive: { color: 0xff5a24, label: '超频' }, shockwave: { color: 0x5ef2ff, label: '冲击波' },
  double: { color: 0xffd23a, label: '双倍' }, shield: { color: 0x7fe0d8, label: '护盾' }, repair: { color: 0x7be06a, label: '维修' }, magnet: { color: 0xc49aff, label: '磁吸' },
  ghost: { color: 0x9ff0ff, label: '幻影' }, hop: { color: 0xa6ff4a, label: '弹跳' }, upgrade: { color: 0xff3dbe, label: '升级' },
};
const SLOT = 150;

function iconTexture(type, hex) {  // icon art for the power-up tokens: a coloured disc with a white glyph, drawn once per type
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');
  const col = '#' + hex.toString(16).padStart(6, '0'), g = x.createRadialGradient(S / 2, S * 0.62, 10, S / 2, S / 2, S / 2);
  g.addColorStop(0, '#142442'); g.addColorStop(0.42, '#173656'); g.addColorStop(0.77, col);
  g.addColorStop(1, '#14161c'); x.fillStyle = g; x.fillRect(0, 0, S, S);
  x.save(); x.translate(S/2,S/2);  // Alternating long and short index marks around the enamel face.
  for (let i=0;i<36;i++) { x.fillStyle = i%3 ? '#ffffff7a' : '#ffffffde'; x.fillRect(-1.5, -103, 3, i%3 ? 5 : 11); x.rotate(Math.PI/18); }
  x.restore(); x.strokeStyle = 'rgba(255,255,255,0.85)'; x.lineWidth = 7; x.beginPath();
  x.arc(S / 2, S / 2, S / 2 - 14, 0, Math.PI * 2); x.stroke(); x.fillStyle = '#fff'; x.strokeStyle = '#fff';
  x.lineJoin = 'round'; x.lineCap = 'round'; x.save(); x.translate(S / 2, S / 2);
  x.shadowColor = 'rgba(0,0,0,0.55)'; x.shadowBlur = 10;
  if (type === 'upgrade') {
    x.lineWidth = 20;  // stacked up-chevrons
    for (const o of [22, -26]) { x.beginPath(); x.moveTo(-46, o + 26); x.lineTo(0, o - 22); x.lineTo(46, o + 26); x.stroke(); }
  } else if (type === 'nitro') {
    x.beginPath(); x.roundRect(-30, -40, 60, 100, 16); x.strokeStyle = '#09437c'; x.lineWidth = 12;  // bottle
    x.stroke(); x.strokeRect(-12, -66, 24, 30); x.fill(); x.fillRect(-12, -66, 24, 30);
    x.fillStyle = '#075fbb'; x.fillRect(-30, -9, 60, 24);
  } else if (type === 'overdrive') {
    x.lineWidth = 22;  // double chevron
    for (const o of [-30, 18]) { x.beginPath(); x.moveTo(o - 20, -50); x.lineTo(o + 24, 0); x.lineTo(o - 20, 50); x.stroke(); }
  } else if (type === 'shockwave') {
    x.lineWidth = 14;
    for (const r of [22, 46, 70]) { x.globalAlpha = 1 - r / 110; x.beginPath(); x.arc(0, 0, r, 0, Math.PI * 2); x.stroke(); }
    x.globalAlpha = 1; x.beginPath(); x.arc(0, 0, 12, 0, Math.PI * 2); x.fill();
  } else if (type === 'double') {
    x.font = 'bold 118px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('×2', 0, 6);
  } else if (type === 'shield') {
    x.beginPath(); x.moveTo(0, -66); x.lineTo(54, -44); x.quadraticCurveTo(54, 30, 0, 66);
    x.quadraticCurveTo(-54, 30, -54, -44); x.closePath(); x.fill();
    x.fillStyle = '#139d95'; x.beginPath(); x.moveTo(0,-48); x.lineTo(36,-32);
    x.quadraticCurveTo(37,18,0,46); x.fill();
  } else if (type === 'repair') { x.fillRect(-16, -58, 32, 116); x.fillRect(-58, -16, 116, 32); } else if (type === 'ghost') {
    x.lineWidth = 12; x.setLineDash([16, 12]); x.beginPath(); x.roundRect(-34, -58, 68, 116, 18);  // a car outline drawn in dashes: you pass through the traffic
    x.stroke(); x.setLineDash([]); x.fillRect(-22, -30, 44, 22);
  } else if (type === 'hop') {
    x.lineWidth = 16; x.beginPath(); x.arc(0, 40, 56, Math.PI * 1.1, Math.PI * 1.9); x.stroke();  // an arc and an up-arrow: jump from flat road
    x.beginPath(); x.moveTo(0, -66); x.lineTo(30, -24); x.lineTo(-30, -24);
    x.closePath(); x.fill(); x.fillRect(-9, -28, 18, 44);
  } else if (type === 'magnet') {
    x.lineWidth = 30; x.beginPath(); x.arc(0, 0, 44, Math.PI, 0, true); x.stroke();
    x.fillRect(-59, -40, 30, 40); x.fillRect(29, -40, 30, 40); x.fillStyle = col; x.fillRect(-59, -40, 30, 14);
    x.fillRect(29, -40, 30, 14);
  }
  x.restore(); const t = canvasTexture(c, true, 4);
  return t;
}

function makeMeshes() {
  const G = {}; G.shard = new THREE.LatheGeometry([[0,-0.48],[0.3,0.04],[0.31,0.1],[0.16,0.3],[0,0.3]] .map(([x,y]) => new THREE.Vector2(x,y)),8).toNonIndexed();
  G.shard.computeVertexNormals();
  // a standing token: thick disc facing down the road, bevelled metal rim
  G.token = new THREE.CylinderGeometry(0.74, 0.74, 0.18, 48).rotateX(Math.PI / 2); G.rim = new THREE.TorusGeometry(0.76, 0.055, 10, 56);
  // icon faces: plain planes so the glyph is never mirrored or turned (cylinder cap UVs are)
  G.face = new THREE.CircleGeometry(0.7, 48); G.ring = new THREE.RingGeometry(0.98, 1.065, 64).rotateX(-Math.PI / 2);
  G.beam = new THREE.PlaneGeometry(2.75, 4.6).translate(0, 2.3, 0); const M = {};
  for (const [k, v] of Object.entries(PICKUP_TYPES)) {
    if (k === 'shard') { M[k] = new THREE.MeshStandardMaterial({ color: v.color, emissive: 0xff740e, emissiveIntensity: 0.55, roughness: 0.17, metalness: 0.78 }); continue; }
    const icon = iconTexture(k, v.color);
    const face = new THREE.MeshStandardMaterial({ map: icon, emissive: 0xffffff, emissiveMap: icon, emissiveIntensity: 0.55, roughness: 0.3, metalness: 0.1 });
    const side = new THREE.MeshStandardMaterial({ color: v.color, emissive: v.color, emissiveIntensity: 0.2, roughness: 0.25, metalness: 0.8 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xf2f4f8, roughness: 0.15, metalness: 1 });
    const glow = new THREE.MeshBasicMaterial({ color: v.color, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beam = new THREE.MeshBasicMaterial({ map: beamTexture(), color: v.color, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    M[k] = { token: side, face, rim, glow, beam };
  }
  return { G, M };
}
let _beamTex = null;
function beamTexture() {
  if (_beamTex) return _beamTex;
  const c = canvas(128, 64), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.18)'); g.addColorStop(1, 'rgba(255,255,255,1)'); x.fillStyle = g; x.fillRect(0, 0, 128, 64);
  const falloff = x.createLinearGradient(0,0,128,0);
  for (const [u,a] of [[0,0],[0.3,0.52],[0.5,1],[0.7,0.52],[1,0]]) falloff.addColorStop(u,'rgba(255,255,255,'+a+')');
  x.globalCompositeOperation = 'destination-in'; x.fillStyle = falloff; x.fillRect(0,0,128,64); _beamTex = new THREE.CanvasTexture(c);
  return _beamTex;
}

const _s = {};
export class Pickups {
  constructor(scene, net) {
    this.scene = scene; this.net = net; this.live = new Map(); // id -> {mesh, type, x,y,z}
    this.collected = new Set(); const { G, M } = makeMeshes(); this.G = G; this.M = M;
    this.pool = {}; this.time = 0;
    // soft glow halos
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    this.haloTex = new THREE.CanvasTexture(c);
  }
  reset(collected) { for (const p of this.live.values()) this._free(p); this.live.clear(); this.collected = new Set(collected || []); }
  _get(type) {
    const list = (this.pool[type] = this.pool[type] || []); let o = list.pop();
    if (!o) {
      o = new THREE.Group();
      if (type === 'shard') { const m = new THREE.Mesh(this.G.shard, this.M.shard); o.add(m); o.userData.inner = m; } else {
        const M = this.M[type], spin = new THREE.Group(), tok = new THREE.Mesh(this.G.token, M.token), rim = new THREE.Mesh(this.G.rim, M.rim);
        // The glowing face and the pool of light below it should not cast an opaque disc.
        tok.castShadow = false;
        // front face looks back down the road at the driver, back face forward
        const f0 = new THREE.Mesh(this.G.face, M.face); f0.position.z = -0.095; f0.rotation.y = Math.PI; const f1 = new THREE.Mesh(this.G.face, M.face);
        f1.position.z = 0.095; spin.add(tok, rim, f0, f1); const ring = new THREE.Mesh(this.G.ring, M.glow.clone()); ring.position.y = -0.85;
        const beam = new THREE.Mesh(this.G.beam, M.beam); beam.position.y = -0.9;
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.haloTex, color: PICKUP_TYPES[type].color, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
        halo.scale.set(3, 3, 1); o.add(spin, ring, beam, halo); o.userData.inner = spin; o.userData.ring = ring;
        o.userData.beam = beam; o.scale.setScalar(type === 'upgrade' ? 1.18 : 1);
      }
      o.userData.inner.traverse(m => { if (m.isMesh) m.layers.enable(CAR_LAYER); });
    }
    this.scene.add(o);
    return o;
  }
  _free(p) { this.scene.remove(p.mesh); this.pool[p.type].push(p.mesh); }
  _slots(route, z0, z1, out) {  // enumerate deterministic pickups for a route within [z0,z1]
    const a = Math.floor(z0 / SLOT), b = Math.floor(z1 / SLOT);
    // A row can straddle a deck edge. Check each token at its own station.
    const supported = z => route !== this.net.main || (!this.net.stuntAt(z) && !this.net.gapAt(z));
    for (let k = a; k <= b; k++) {
      const h = hashf(route.id * 7919 + 13, k, 404), zc = k * SLOT + SLOT * 0.5; if (zc < 160) continue; // keep the start clean
      if (zc < route.z0 + 140 || zc > route.z1 - 140) continue;
      // keep away from fork transitions on the main road
      const f = this.net.forkAt(zc); if (route === this.net.main && f && (Math.abs(zc - f.z0) < 250 || Math.abs(zc - f.z1) < 250)) continue;
      const busy = route === this.net.main ? 0.55 : 0.8; if (h > busy) continue;
      const t = hashf(route.id, k, 405); let type;
      if (t < 0.4) type = 'shard';
      else if (t < 0.56) type = 'nitro';
      else if (t < 0.65) type = 'overdrive';
      else if (t < 0.73) type = 'shockwave';
      else if (t < 0.81) type = 'double';
      else if (t < 0.88) type = 'shield'; else if (t < 0.92) type = 'repair'; else if (t < 0.95) type = 'magnet'; else if (t < 0.98) type = 'ghost'; else type = 'hop';
      const lanes = route.spec.lanes;
      // forward lanes only for most pickups; the occasional prize sits in the oncoming lane (visible risk)
      let lane; const fwdStart = route.spec.twoWay ? lanes / 2 : 0; const riskRoll = hashf(route.id, k, 406);
      if (route.spec.twoWay && riskRoll < 0.18 && type !== 'shard') lane = Math.floor(hashf(route.id, k, 407) * (lanes / 2));
      else lane = fwdStart + Math.floor(hashf(route.id, k, 408) * (lanes - fwdStart));
      const l = -route.half + route.spec.laneW * (lane + 0.5);
      if (type === 'shard') {
        for (let i = 0; i < 7; i++) {
          const z = zc - 18 + i * 6;
          if (supported(z)) out.push({ id: `${route.id}:${k}:${i}`, type, route, z, l });
        }
      } else if (supported(zc)) out.push({ id: `${route.id}:${k}`, type, route, z: zc, l });
    }
    const U = 900;  // upgrade tokens: a skill pick roughly every half kilometre on every road, always in a forward lane
    for (let k = Math.floor(z0 / U); k <= Math.floor(z1 / U); k++) {
      const zc = k * U + U * 0.37; if (zc < 260 || zc < route.z0 + 140 || zc > route.z1 - 140 || !supported(zc)) continue;
      const f = this.net.forkAt(zc); if (route === this.net.main && f && (Math.abs(zc - f.z0) < 250 || Math.abs(zc - f.z1) < 250)) continue;
      const lanes = route.spec.lanes, fwdStart = route.spec.twoWay ? lanes / 2 : 0, lane = fwdStart + Math.floor(hashf(route.id, k, 409) * (lanes - fwdStart));
      out.push({ id: `u${route.id}:${k}`, type: 'upgrade', route, z: zc, l: -route.half + route.spec.laneW * (lane + 0.5) });
    }
  }
  update(dt, pz, routes) {
    this.time += dt; const want = roadObjects(this, routes, pz - 80, pz + 420);
    for (const [id, d] of want) {
      let p = this.live.get(id);
      if (!p) {
        d.route.sample(clamp(d.z, d.route.z0, d.route.z1), _s); const mesh = this._get(d.type);
        p = { ...d, mesh, x: _s.x + _s.nx * d.l, y: _s.y + (d.type === 'shard' ? 0.9 : 1.15), zz: d.z + _s.nz * d.l, pull: 0, psi: Math.atan2(_s.sin, _s.cos) };
        mesh.rotation.y = p.psi; mesh.position.set(p.x, p.y, p.zz); this.live.set(id, p);
      }
      const inner = p.mesh.userData.inner;
      if (p.type === 'shard') inner.rotation.y = this.time * 1.6 + (p.z % 7);
      else {
        // tokens rock instead of spinning so the icon always reads from the driver's seat
        inner.rotation.y = Math.sin(this.time * 2 + p.z) * 0.55; const ring = p.mesh.userData.ring; const k = (this.time * 0.9 + p.z * 0.1) % 1;
        ring.scale.setScalar(0.68 + k * 0.68); ring.material.opacity = 0.56 * Math.sin(Math.PI*k);
        // Keep the light pool on the pavement while the token floats.
        ring.position.y = (0.055 - 1.15 - Math.sin(this.time * 2.2 + p.z)*0.12)/p.mesh.scale.y; p.mesh.userData.beam.position.y = ring.position.y;
      }
      p.mesh.position.y = p.y + Math.sin(this.time * 2.2 + p.z) * 0.12;
    }
  }
  collect(px, py, pz, radius, magnetR, dt, out) {  // returns list of collected pickups this frame
    out.length = 0;
    for (const [id, p] of this.live) {
      // py is the car's wheel height. Use the bobbing solid mesh only,
      // excluding the floor glow and tall decorative beam.
      const shard = p.type === 'shard', y = p.mesh.position.y, rim = 0.815 * p.mesh.scale.y;
      if (py > y + (shard ? 0.3 : rim) || py + 1.24 < y - (shard ? 0.48 : rim)) continue;
      const dx = p.x - px, dz = p.zz - pz, d2 = dx * dx + dz * dz;
      if (shard && magnetR > radius && d2 < magnetR * magnetR) {
        const d = Math.sqrt(d2) || 1, k = Math.min(1, dt * 9); p.x -= (dx / d) * Math.min(d, d * k + 0.5); p.zz -= (dz / d) * Math.min(d, d * k + 0.5);  // attract
        p.mesh.position.x = p.x; p.mesh.position.z = p.zz;
      }
      if (d2 < radius * radius) { out.push(p); this.collected.add(id); this._free(p); this.live.delete(id); }
    }
    return out;
  }
}
