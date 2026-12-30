// Destructible props: biome-themed clusters on the hard shoulder (crates, water barrels, hay bales, signs, bins)
// plus loose items a boss drops onto the lanes. Smashed props burst into tumbling shards.
import { canvasTex } from '../render/canvas.js';
import * as THREE from 'three';
import { clamp, hashf } from '../util.js';
import { biomeAt } from '../world/roads.js';
import { propContact, wreckPropContact } from './vehicleContact.js';

const contact = {}, velocity = new THREE.Vector3(), deltaV = new THREE.Vector3();

const SEG = 45; // one placement chance per 45 m of main road
const BIOME_SETS = {
  coast: ['crate', 'barrel', 'sign', 'crate'], forest: ['hay', 'crate', 'sign', 'hay'], desert: ['hay', 'barrel', 'crate', 'barrel'], city: ['bin', 'barrel', 'sign', 'bin'],
};
export const DTYPES = {  // hl/hw: collision half extents; reward ◆, nitro, damage on impact; shard palette
  crate: { hl: 0.5, hw: 0.5, h: 1.0, reward: 6, nitro: 6, dmg: 0, drag: 0.975, shards: 12, cols: [0x9a6a3c, 0x7a5030, 0xb7834e], label: '木箱' },
  barrel: { hl: 0.42, hw: 0.42, h: 1.0, reward: 5, nitro: 5, dmg: 0.3, drag: 0.98, shards: 9, cols: [0xe0631c, 0xf2efe6, 0xc24c12], label: '水马' },
  hay: { hl: 0.6, hw: 0.75, h: 1.25, reward: 7, nitro: 6, dmg: 0, drag: 0.97, shards: 14, cols: [0xc9a35a, 0xa98440, 0xe0c27a], label: '草捆' },
  sign: { hl: 0.35, hw: 0.7, h: 1.3, reward: 4, nitro: 4, dmg: 0, drag: 0.99, shards: 8, cols: [0xe8b81e, 0x222222, 0xdcdcdc], label: '路牌' },
  bin: { hl: 0.4, hw: 0.4, h: 1.1, reward: 4, nitro: 4, dmg: 0.2, drag: 0.985, shards: 9, cols: [0x2f5a3e, 0x23402e, 0x6a7a6e], label: '垃圾桶' },
  tnt: { hl: 0.45, hw: 0.45, h: 1.0, reward: 3, nitro: 0, dmg: 10, drag: 0.93, shards: 14, cols: [0xb0221a, 0xf0c020, 0x2a2a2a], label: '爆炸桶', explosive: true },
};

function grain(x, w, h, n, alpha) {
  for (let i = 0; i < n; i++) {
    x.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,240,210'},${Math.random() * alpha})`;
    x.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 40, 1 + Math.random() * 1.5);
  }
}
function makeMeshes() {
  const M = {};
  const crateTex = canvasTex(256, 256, (x, w, h) => {  // wooden crate: planks with a darker frame and a stencilled mark
    x.fillStyle = '#9a6a3c'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 5; i++) {
      x.fillStyle = i % 2 ? '#93633a' : '#a5743f'; x.fillRect(0, i * 51, w, 49); x.fillStyle = 'rgba(40,20,8,0.55)'; x.fillRect(0, i * 51 + 49, w, 2);
    }
    grain(x, w, h, 500, 0.12); x.strokeStyle = '#5c3a1e'; x.lineWidth = 22; x.strokeRect(11, 11, w - 22, h - 22);
    x.lineWidth = 18; x.beginPath(); x.moveTo(20, 20); x.lineTo(w - 20, h - 20);
    x.stroke(); x.fillStyle = 'rgba(30,20,10,0.55)'; x.font = 'bold 38px sans-serif'; x.textAlign = 'center';
    x.fillText('FRAGILE', w / 2 + 30, h / 2 + 70);
  });
  const crateM = new THREE.MeshStandardMaterial({ map: crateTex, bumpMap: crateTex, bumpScale: 3, roughness: 0.85, metalness: 0 });
  M.crate = { geo: new THREE.BoxGeometry(1, 1, 1, 1, 1, 1).translate(0, 0.5, 0), mat: crateM };
  const barrelTex = canvasTex(128, 256, (x, w, h) => {  // plastic water barrier drum: orange with retro-reflective bands
    x.fillStyle = '#e0631c'; x.fillRect(0, 0, w, h); x.fillStyle = '#f4f1e8'; x.fillRect(0, 60, w, 34);
    x.fillRect(0, 140, w, 34); x.fillStyle = 'rgba(0,0,0,0.12)';
    for (let i = 0; i < 6; i++) x.fillRect(0, 22 + i * 40, w, 3);
  });
  const barrelM = new THREE.MeshStandardMaterial({ map: barrelTex, roughness: 0.45, metalness: 0, emissive: 0xffffff, emissiveMap: barrelTex, emissiveIntensity: 0.06 });
  const bProfile = [[0, 0], [0.4, 0], [0.42, 0.06], [0.4, 0.2], [0.42, 0.5], [0.4, 0.8], [0.36, 0.95], [0.18, 1.0], [0, 1.0]].map((p) => new THREE.Vector2(p[0], p[1]));
  M.barrel = { geo: new THREE.LatheGeometry(bProfile, 18), mat: barrelM };
  const tntTex = canvasTex(128, 256, (x, w, h) => {  // explosive drum: red steel with a hazard band
    x.fillStyle = '#9e1f17'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 10; i++) {
      x.fillStyle = i % 2 ? '#f0c020' : '#1e1e1e'; x.beginPath(); x.moveTo(i * 16 - 16, 150); x.lineTo(i * 16, 110);
      x.lineTo(i * 16 + 16, 110); x.lineTo(i * 16, 150); x.fill();
    }
    x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(0, 40, w, 6); x.fillRect(0, 200, w, 6); grain(x, w, h, 200, 0.15);
  });
  const tntM = new THREE.MeshStandardMaterial({ map: tntTex, bumpMap: tntTex, bumpScale: 0.8, roughness: 0.42, metalness: 0.55, emissive: 0xff3010, emissiveIntensity: 0.12 });
  const tProfile = [[0, 0], [0.42, 0], [0.44, 0.03], [0.42, 0.06], [0.42, 0.3], [0.445, 0.32], [0.42, 0.34], [0.42, 0.66], [0.445, 0.68], [0.42, 0.7], [0.42, 0.95], [0.44, 0.97], [0.4, 1.0], [0, 1.0]].map((p) => new THREE.Vector2(p[0], p[1]));
  M.tnt = { geo: new THREE.LatheGeometry(tProfile, 20), mat: tntM };
  // round hay bale lying on its side: fine straw strands wrapped around, net-wrap bands, and a spiral on the flat ends (separate material for the cylinder caps)
  const hayTex = canvasTex(512, 256, (x, w, h) => {
    x.fillStyle = '#b8964f'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 5200; i++) {
      const r = Math.random(); x.strokeStyle = r < 0.45 ? `rgba(110,82,36,${0.25 + Math.random() * 0.35})` : `rgba(242,222,150,${0.2 + Math.random() * 0.4})`;
      x.lineWidth = 0.6 + Math.random() * 1.2; x.beginPath(); const px = Math.random() * w; const py = Math.random() * h;
      x.moveTo(px, py); x.lineTo(px + 8 + Math.random() * 22, py + (Math.random() - 0.5) * 3); x.stroke();
    }
    x.fillStyle = 'rgba(235,235,225,0.22)';
    for (const y of [0.18, 0.5, 0.82]) for (let k = 0; k < 6; k++) x.fillRect(0, h * y + k * 3 - 8, w, 1);
  });
  const hayEndTex = canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#a7843f'; x.fillRect(0, 0, w, h); x.translate(w / 2, h / 2);
    for (let i = 0; i < 2400; i++) {
      const t = Math.random() * 46, rr = t * 2.7 + (Math.random() - 0.5) * 3, a = t * 1.0 + Math.random() * Math.PI * 2;
      x.strokeStyle = Math.random() < 0.5 ? `rgba(95,70,30,${0.3 + Math.random() * 0.4})` : `rgba(235,210,140,${0.25 + Math.random() * 0.4})`;
      x.lineWidth = 0.8 + Math.random(); x.beginPath(); x.arc(0, 0, Math.max(1, rr), a, a + 0.15 + Math.random() * 0.3); x.stroke();
    }
    x.fillStyle = 'rgba(60,40,15,0.5)'; x.beginPath(); x.arc(0, 0, 7, 0, Math.PI * 2); x.fill();
  });
  const hayM = new THREE.MeshStandardMaterial({ map: hayTex, bumpMap: hayTex, bumpScale: 2.5, roughness: 1, metalness: 0 });
  const hayEndM = new THREE.MeshStandardMaterial({ map: hayEndTex, bumpMap: hayEndTex, bumpScale: 3, roughness: 1, metalness: 0 });
  M.hay = { geo: new THREE.CylinderGeometry(0.62, 0.62, 1.4, 28, 1).rotateZ(Math.PI / 2).translate(0, 0.62, 0), mat: [hayM, hayEndM, hayEndM] };
  const signTex = canvasTex(256, 256, (x, w, h) => {  // folding A-frame warning sign
    x.fillStyle = '#d9d6cc'; x.fillRect(0, 0, w, h); x.fillStyle = '#e8b81e'; x.beginPath();
    x.moveTo(w / 2, 26); x.lineTo(w - 26, h - 40); x.lineTo(26, h - 40); x.closePath();
    x.fill(); x.lineWidth = 12; x.strokeStyle = '#1e1e1e'; x.stroke();
    // exclamation mark drawn as a tapered bar and a dot (font glyphs vary per system)
    x.fillStyle = '#1e1e1e'; x.beginPath(); x.moveTo(w / 2 - 12, 92); x.lineTo(w / 2 + 12, 92);
    x.lineTo(w / 2 + 7, 168); x.lineTo(w / 2 - 7, 168); x.closePath(); x.fill();
    x.beginPath(); x.arc(w / 2, 190, 10, 0, Math.PI * 2); x.fill();
    grain(x, w, h, 260, 0.08);  // weathering
  });
  const signM = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.55, metalness: 0.1 }), s1 = new THREE.BoxGeometry(1.2, 1.2, 0.04).translate(0, 0.6, 0);
  const sg = s1.clone().rotateX(-0.22).translate(0, 0.06, 0.12), sb = s1.clone().rotateY(Math.PI).rotateX(0.22).translate(0, 0.06, -0.12);
  M.sign = { geo: mergeGeos([sg, sb]), mat: signM };
  const binM = new THREE.MeshStandardMaterial({ color: 0x2f5a3e, roughness: 0.55, metalness: 0 });  // wheelie bin
  const body = new THREE.CylinderGeometry(0.4, 0.33, 1.0, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0);
  const lid = new THREE.BoxGeometry(0.62, 0.06, 0.66).translate(0, 1.03, 0.02); M.bin = { geo: mergeGeos([body, lid]), mat: binM };
  return M;
}
function mergeGeos(list) {
  const g = new THREE.BufferGeometry(), pos = [], nor = [], uv = [];
  for (const s of list) {
    const n = s.index ? s.toNonIndexed() : s; pos.push(...n.attributes.position.array); nor.push(...n.attributes.normal.array);
    uv.push(...(n.attributes.uv ? n.attributes.uv.array : new Float32Array((n.attributes.position.count * 2))));
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3();
const _sc = new THREE.Vector3(), _c = new THREE.Color(), _s = {};

export class Destructibles {
  constructor(scene, net) {
    this.net = net; this.meshes = {}; const M = makeMeshes();
    for (const k in M) {
      const im = new THREE.InstancedMesh(M[k].geo, M[k].mat, k === 'tnt' ? 40 : 160); im.count = 0; im.castShadow = true; im.receiveShadow = true;
      im.frustumCulled = false; scene.add(im); this.meshes[k] = im;
    }
    // shards: splintered planks (wood, straw, signs) and torn irregular chunks (plastic, steel), per-instance colour
    this.maxShards = 320; const plankG = new THREE.BoxGeometry(1, 1, 1, 1, 1, 2);
    {
      const p = plankG.attributes.position;  // taper one end so planks read as splinters, not bricks
      for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0.4) p.setXYZ(i, p.getX(i) * 0.35, p.getY(i) * 0.6, p.getZ(i));
      plankG.computeVertexNormals();
    }
    const chunkG = new THREE.DodecahedronGeometry(0.5, 0); chunkG.scale(1, 0.45, 0.8);
    this.shardMeshes = [plankG, chunkG].map((geo, i) => {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: i ? 0.45 : 0.85, metalness: i ? 0.25 : 0, flatShading: true });
      const im = new THREE.InstancedMesh(geo, mat, this.maxShards); im.count = 0; im.castShadow = true; im.frustumCulled = false;
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.maxShards * 3), 3); scene.add(im);
      return im;
    });
    this.shards = []; this.statics = []; this.dyn = []; this.broken = new Set();
    this.builtZ = -1e9;
  }
  reset() { this.broken.clear(); this.statics.length = 0; this.dyn.length = 0; this.shards.length = 0; this.builtZ = -1e9; }
  _build(pz) {  // deterministic shoulder clusters on the main road around pz
    this.statics.length = 0; const main = this.net.main; const k0 = Math.floor((pz - 90) / SEG); const k1 = Math.floor((pz + 420) / SEG);
    for (let k = k0; k <= k1; k++) {
      if (k < 4 || hashf(k, 913) > 0.34) continue;
      const z = k * SEG + hashf(k, 914) * 20;
      const side = hashf(k, 915) < 0.28 ? -1 : 1;  // mostly on the player's own (right) shoulder; the far side means crossing oncoming lanes
      const f = this.net.forkAt(z); if (f && f.side === side) continue; if (z < main.z0 + 10 || this.net.surfaceAt(z)) continue;  // keep fork mouths clear
      const set = BIOME_SETS[biomeAt(z)], type = set[Math.floor(hashf(k, 916) * set.length) % set.length], n = 1 + Math.floor(hashf(k, 917) * (type === 'sign' ? 1 : 4));
      main.sample(z, _s); const lat = side * (main.half + main.spec.shoulder * 0.5); const yaw = Math.atan2(_s.sin, _s.cos);
      for (let i = 0; i < n; i++) {
        const zz = z + i * (DTYPES[type].hl * 2 + 0.35); main.sample(zz, _s); const jitter = (hashf(k, 920 + i) - 0.5) * 0.5; const x = _s.x + _s.nx * (lat + jitter);
        const zq = zz + _s.nz * (lat + jitter), id = `${k}:${i}`;
        if (!this.broken.has(id)) this.statics.push({ id, type, x, z: zq, y: _s.y, yaw: yaw + (hashf(k, 930 + i) - 0.5) * 0.5, stack: 0 });
        if (type === 'crate' && i % 2 === 0 && hashf(k, 940 + i) < 0.45 && !this.broken.has(id + 's')) {  // stack a second crate on some pairs
          this.statics.push({ id: id + 's', type, x, z: zq, y: _s.y + 1.0, yaw: yaw + (hashf(k, 950 + i) - 0.5) * 0.7, stack: 1 });
        }
      }
    }
  }
  drop(type, x, y, z, vx, vy, vz, yaw) {  // a loose item (dropped by a boss) on the road with its own velocity
    if (this.dyn.length > 40) this.dyn.shift();
    this.dyn.push({ id: 'd' + Math.random(), type, x, y, z, vx, vy, vz, yaw, spin: (Math.random() - 0.5) * 4, ground: y - 1.6, dyn: true, age: 0, tilt: 0 });
  }
  items() { return this.statics.concat(this.dyn); }
  // Test in world space, including on the returning side of a loop. Drivers
  // store velocity in the unfolded tyre plane, wrecks in world coordinates.
  strike(it, driver, body = null) {
    const track = driver?.trackBody, f = track?.frame;
    const at = body ? body.pos : track?.flight || f?.position || driver.vehicle;
    if (Math.abs(it.x - at.x) > 8 || Math.abs(it.z - at.z) > 8) return false;
    const T = DTYPES[it.type];
    if (body) {
      if (!wreckPropContact(body, it, T)) return false;
      velocity.copy(body.vel);
    } else {
      if (!propContact(driver, it, it.yaw, 2 * T.hw, T.h, 2 * T.hl, contact)) return false;
      const { vehicle:v, routeProj:p, air } = driver;
      if (f) velocity.copy(f.T).multiplyScalar(v.vx*p.sin + v.vz*p.cos)
        .addScaledVector(f.right, v.vz*p.sin - v.vx*p.cos).addScaledVector(f.N, air.vy);
      else velocity.set(v.vx, air.vy, v.vz);
    }
    this.breakItem(it, velocity.x, velocity.z);
    if (T.explosive) return true;
    deltaV.set(it.vx || 0, it.vy || 0, it.vz || 0).sub(velocity);
    deltaV.multiplyScalar((1 - T.drag) * clamp(deltaV.length() / 35, 0.2, 2));
    if (body) {
      body.vel.add(deltaV);
      body.sleep = false; body.calm = 0;
    } else {
      const { vehicle:v, routeProj:p, air } = driver;
      if (f) {
        const along = deltaV.dot(f.T), across = deltaV.dot(f.right);
        v.vx += along*p.sin - across*p.cos;
        v.vz += along*p.cos + across*p.sin;
      } else { v.vx += deltaV.x; v.vz += deltaV.z; }
      if (air.y > 0) air.vy += f ? deltaV.dot(f.N) : deltaV.y;
    }
    return true;
  }
  // No player score or takedown on ambient impacts. Scan backwards because
  // breaking a prop removes it immediately, even between two cars in a tick.
  ambientHits(game, driver, body = null) {
    let hit = null;
    for (let i = this.statics.length + this.dyn.length - 1; i >= 0; i--) {
      const it = i < this.statics.length ? this.statics[i] : this.dyn[i - this.statics.length];
      if (!this.strike(it, driver, body)) continue;
      hit = DTYPES[it.type];
      if (hit.explosive) {
        game._explodeFx(it.x, it.y, it.z, velocity.x, velocity.z, Math.abs(it.z - game.vehicle.z) < 80);
        if (body) {
          body.sleep = false; body.calm = 0;
          body.vel.multiplyScalar(.75); body.vel.y += 6;
        }
        break;
      }
    }
    return hit;
  }
  breakItem(it, vx, vz) {
    const T = DTYPES[it.type];
    if (it.dyn) {
      const i = this.dyn.indexOf(it);
      if (i >= 0) this.dyn.splice(i, 1);
    } else {
      if (this.broken.has(it.id)) return;
      this.broken.add(it.id);
      // A second physics tick or another racer must not see the broken prop.
      const i = this.statics.indexOf(it);
      if (i >= 0) this.statics.splice(i, 1);
    }
    const n = T.shards + 4, chunky = it.type === 'barrel' || it.type === 'tnt' || it.type === 'bin';
    for (let i = 0; i < n; i++) {
      const sz = 0.07 + Math.random() * (T.h * 0.17);
      this.shards.push({
        x: it.x + (Math.random() - 0.5) * T.hw, y: it.y + Math.random() * T.h, z: it.z + (Math.random() - 0.5) * T.hl,
        // thrown up and out to the sides so the burst reads from the chase camera, not hidden by the car
        vx: vx * (0.25 + Math.random() * 0.45) + (Math.random() - 0.5) * 11, vy: 3 + Math.random() * 6, vz: vz * (0.25 + Math.random() * 0.45) + (Math.random() - 0.5) * 11,
        rx: Math.random() * 6, ry: Math.random() * 6, wr: (Math.random() - 0.5) * 18, kind: chunky ? 1 : 0,
        sx: chunky ? sz * (0.8 + Math.random()) : sz * (0.5 + Math.random() * 0.5), sy: chunky ? sz * (0.6 + Math.random() * 0.6) : sz * 0.22,
        sz: chunky ? sz * (0.8 + Math.random()) : sz * (2.2 + Math.random() * 3), col: T.cols[i % T.cols.length], ground: it.y - (it.stack ? 1 : 0),
        life: 3.2 + Math.random() * 1.2, t: 0,
      });
    }
    if (this.shards.length > this.maxShards) this.shards.splice(0, this.shards.length - this.maxShards);
  }
  step(dt, pz) {
    for (let i = this.dyn.length - 1; i >= 0; i--) {  // loose items: fall, bounce, slide to rest
      const d = this.dyn[i]; d.age += dt; d.vy -= 9.81 * dt; d.x += d.vx * dt;
      d.y += d.vy * dt; d.z += d.vz * dt; d.yaw += d.spin * dt; this.net.main.sample(d.z, _s);
      if (this.net.stuntAt(d.z) || this.net.gapAt(d.z)) { this.dyn.splice(i, 1); continue; }
      const g = _s.y;
      if (d.y < g) { d.y = g; d.vy = Math.abs(d.vy) > 2 ? -d.vy * 0.3 : 0; const k = Math.exp(-0.7 * dt); d.vx *= k; d.vz *= k; d.spin *= k; }
      if (d.z < pz - 120 || d.age > 60) this.dyn.splice(i, 1);
    }
  }
  update(dt, pz) {
    if (Math.abs(pz - this.builtZ) > 30) { this._build(pz); this.builtZ = pz; }
    const counts = {};  // instances
    for (const k in this.meshes) counts[k] = 0;
    const all = this.statics.length + this.dyn.length;
    for (let i = 0; i < all; i++) {
      const it = i < this.statics.length ? this.statics[i] : this.dyn[i - this.statics.length], im = this.meshes[it.type], n = counts[it.type];
      if (n >= im.instanceMatrix.count) continue;
      _e.set(0, it.yaw, 0); _q.setFromEuler(_e); _m.compose(_v.set(it.x, it.y, it.z), _q, _sc.set(1, 1, 1)); im.setMatrixAt(n, _m);
      counts[it.type] = n + 1;
    }
    for (const k in this.meshes) { this.meshes[k].count = counts[k]; this.meshes[k].instanceMatrix.needsUpdate = true; }
    this.blink = (this.blink || 0) + dt; this.meshes.tnt.material.emissiveIntensity = Math.sin(this.blink * 11) > 0.2 ? 0.9 : 0.1;  // warning light on explosive drums
    const nk = [0, 0];  // shards
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i]; s.t += dt;
      if (s.t > s.life) { this.shards.splice(i, 1); continue; }
      s.vy -= 12 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      s.rx += s.wr * dt; s.ry += s.wr * 0.7 * dt;
      if (s.y < s.ground + s.sy * 0.5) {
        s.y = s.ground + s.sy * 0.5; s.vy = Math.abs(s.vy) > 1.5 ? -s.vy * 0.32 : 0; const k = Math.exp(-5 * dt); s.vx *= k;
        s.vz *= k; s.wr *= k;
      }
    }
    for (const s of this.shards) {
      const sm = this.shardMeshes[s.kind], n = nk[s.kind]; if (n >= this.maxShards) continue;
      const fade = clamp((s.life - s.t) / 0.6, 0, 1); _e.set(s.rx, s.ry, 0); _q.setFromEuler(_e);
      _m.compose(_v.set(s.x, s.y, s.z), _q, _sc.set(s.sx * fade, s.sy * fade, s.sz * fade)); sm.setMatrixAt(n, _m); sm.setColorAt(n, _c.set(s.col)); nk[s.kind] = n + 1;
    }
    this.shardMeshes.forEach((sm, i) => { sm.count = nk[i]; sm.instanceMatrix.needsUpdate = true; if (sm.instanceColor) sm.instanceColor.needsUpdate = true; });
  }
}
