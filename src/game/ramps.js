// Ramps and hoops: kicker ramps laid on the road that throw the car into the air, each followed by a
// jump target where a car arriving at racing speed reaches the top of its arc.
// The stunt course has a full-width ramp every 140 m (every third one a big ramp with a higher hoop);
// the main road gets a single-lane ramp in most 620 m segments, sometimes a back-to-back pair. Placement is deterministic per route segment.
import { rimContact } from './vehicleContact.js';
import { roadObjects } from './roadObjects.js';
import { canvas, canvasTexture } from '../render/canvas.js';
import * as THREE from 'three';
import { hashf, clamp } from '../util.js';
import { mainPadSlots } from './boostpads.js';

const LEN = 7; // ramp length along the road
const H = 1.05; // lip height of a normal ramp
const H_BIG = 1.6, MAIN_SEG = 620, STUNT_STEP = 140, PAIR_GAP = 165; // second ramp of a main-road pair, just beyond the first one's landing at racing speed
// launch speed from the forward speed: faster cars fly higher and further
export function rampVy(u, big) { return Math.min(big ? 12.8 : 10.5, u * (big ? 0.18 : 0.135)); }
export function rampHeight(big, t = 1) { return 0.03 + (big ? H_BIG : H) * Math.pow(clamp(t, 0, 1), 1.35); }
// Both drivers leave the lip with a vertical component paid for by
// forward momentum. The free-flight solver takes over on the next tick.
export function launchFromRamp(g, ramp) {
  const { vehicle: v, air } = g;
  const speed = Math.max(0, v.vx * Math.sin(v.psi) + v.vz * Math.cos(v.psi));
  air.vy = rampVy(speed, ramp.big);
  air.y = rampHeight(ramp.big);
  air.t = 0;
  air.t0 = g.time;
  if (speed > 0) {
    const retain = Math.sqrt(1 - (air.vy / speed) ** 2);
    v.vx *= retain; v.vz *= retain;
  }
  return speed;
}
export const HOOP = { d: 30, h: 4.3, hBig: 6.2, r: 3.0 };  // hoop placement for a car arriving at ~200 km/h: distance after the lip, centre height above the road

function stripeTexture() {
  const c = canvas(64, 64), x = c.getContext('2d'); x.fillStyle = '#16120c'; x.fillRect(0, 0, 64, 64);
  x.fillStyle = '#f2b21c';
  for (let i = -64; i < 128; i += 32) { x.beginPath(); x.moveTo(i, 64); x.lineTo(i + 16, 64); x.lineTo(i + 80, 0); x.lineTo(i + 64, 0); x.closePath(); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function deckTexture() {
  const c = canvas(128, 256), x = c.getContext('2d'); x.fillStyle = '#26282c'; x.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 3; i++) {  // orange chevrons pointing up the ramp
    const y0 = 40 + i * 70; x.fillStyle = i === 0 ? '#ffd27a' : '#ff8a2a'; x.beginPath(); x.moveTo(14, y0 + 40);
    x.lineTo(64, y0); x.lineTo(114, y0 + 40); x.lineTo(114, y0 + 58); x.lineTo(64, y0 + 18);
    x.lineTo(14, y0 + 58); x.closePath(); x.fill();
  }
  x.fillStyle = '#fff1c2'; x.fillRect(0, 0, 128, 10); const t = canvasTexture(c, true, 8);  // a hot lip line at the top edge
  return t;
}

// Four disconnected glass pointers. The bright face and deep bevel use
// the same tint so the whole target changes colour together on success.
export function jumpTargetGeometry() {
  const shapes = [];
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    const points = [[-1.54,-.27],[-.42,.36],[0,-.03],[.42,.36],[1.54,-.27],
      [.48,-.06],[0,-.39],[-.48,-.06]];
    shapes.push(new THREE.Shape(points.map(([x,y]) =>
      new THREE.Vector2(x, HOOP.r + .2 + y).rotateAround(origin, angle))));
  }
  const geo = new THREE.ExtrudeGeometry(shapes, {
    depth:.32, bevelSegments:2, bevelSize:.055, bevelThickness:.09,
  }).translate(0,0,-.16);
  const {normal} = geo.attributes, colors = [];
  for (let i = 0; i < normal.count; i++) {
    const facing = Math.abs(normal.getZ(i));
    const level = facing > .98 ? 1.35 : facing > .55 ? .32 : .075;
    colors.push(level, level, level);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  return geo;
}
const origin = new THREE.Vector2();

const _s = {}, _p = {}, hit = {};
export class Ramps {
  constructor(scene, net) {
    this.scene = scene; this.net = net; const deck = deckTexture();
    this.deckMat = new THREE.MeshStandardMaterial({ map: deck, emissive: 0xffffff, emissiveMap: deck, emissiveIntensity: 0.55, roughness: 0.55, metalness: 0.2 });
    this.sideMat = new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.6, metalness: 0.1, side: THREE.DoubleSide });
    this.hoopGeo = jumpTargetGeometry();
    const marker = color => new THREE.MeshBasicMaterial({ color, vertexColors:true, toneMapped:false });
    this.hoopMat = marker(new THREE.Color(2.2, .22, .64));
    this.hoopBigMat = marker(new THREE.Color(2.5, .95, .095));
    this.hoopDoneMat = marker(new THREE.Color(.12, 1.9, 1.65));
    this.live = new Map(); this.time = 0;
  }
  reset() { for (const r of this.live.values()) this._free(r); this.live.clear(); }
  _free(r) { this.scene.remove(r.mesh); r.mesh.geometry.dispose(); if (r.hoop) this.scene.remove(r.hoop); }
  _slots(route, z0, z1, out) {
    if (route.type === 'stunt') {
      const a = route.z0 + route.fork.ramp + 90, b = route.z1 - route.fork.ramp - 90;
      for (let k = Math.max(0, Math.floor((z0 - a) / STUNT_STEP)); ; k++) {
        const z = a + k * STUNT_STEP; if (z > b || z > z1) break; if (z < z0) continue;
        const big = k % 3 === 2; out.push({ id: `${route.id}:s${k}`, route, z, l: 0, w: route.half * 2 - 0.5, big, hoopL: 0 });
      }
      return;
    }
    if (route !== this.net.main) return;
    const net = this.net, spec = route.spec, fwdStart = spec.twoWay ? spec.lanes / 2 : 0, laneL = (lane) => -route.half + spec.laneW * (lane + 0.5);
    const junction = (z) => { const f = net.forkAt(z) || net.forkAt(z + 260) || net.forkAt(z - 260); return f && (Math.abs(z - f.z0) < 280 || Math.abs(z - f.z1) < 280); };
    const pads = mainPadSlots(net, z0 - 300, z1 + 300).map((p) => p.z);  // keep a ramp off a boost pad: nudge it forward past the pad
    const clear = (z) => { for (let i = 0; i < 3 && pads.some((p) => Math.abs(p - z) < 40); i++) z += 50; return z; };
    // no scattered ramps in tight corners, nor in the jump theme (it lays its own run)
    const NO_RAMP = new Set(['drift', 'switchback', 'chicane', 'jumps', 'skyway', 'rings', 'stunt']), dens = 0.62 * (net.pers ? net.pers.ramps : 1);
    const a = Math.floor(z0 / MAIN_SEG), b = Math.floor(z1 / MAIN_SEG);
    for (let k = a; k <= b; k++) {
      // anywhere in the middle of the slot, so ramps do not fall on the same beat in every seed
      let z = k * MAIN_SEG + MAIN_SEG * (0.15 + 0.55 * hashf(k, 7034)); if (z < 1100) continue; if (hashf(k, 7031) > dens) continue;
      if (NO_RAMP.has(net.sectionAt(z).theme) || junction(z)) continue;
      z = clear(z); const lane = fwdStart + Math.floor(hashf(k, 7032) * (spec.lanes - fwdStart)); const l = laneL(lane);
      out.push({ id: `m:${k}`, route, z, l, w: spec.laneW - 0.3, big: false, hoopL: l });
      const z2 = clear(z + PAIR_GAP);  // every so often a second ramp in the same lane just past the landing: back-to-back jumps
      if (hashf(k, 7033) < 0.75 && !junction(z2) && !NO_RAMP.has(net.sectionAt(z2).theme) && Math.floor(z2 / MAIN_SEG) === k)
        out.push({ id: `m:${k}b`, route, z: z2, l, w: spec.laneW - 0.3, big: false, hoopL: l });
    }
    net.plan.ensure(z1);  // the jump theme: a ramp every ~150 m swapping lanes, ending on a big full-width ramp (a long jump)
    for (const sec of net.plan.list) {
      // sky road: a big ramp across the whole deck, shoulders too, whose lip is the broken edge of the bridge
      if (sec.theme === 'skyway' && sec.gap0 >= z0 && sec.gap0 <= z1)
        out.push({ id: `g:${sec.idx}`, route, z: sec.gap0 - 0.5, l: 0, w: (route.half + route.shoulder) * 2, big: true, hoopL: 0, long: true, gap: true });
      if (sec.theme === 'rings') {  // giant rings: a full-width big ramp every ~170 m, each throwing you through a ring (ringZ = ramp + hoop distance)
        for (let i = 0, z = sec.z0 + 180; z < sec.z1 - 160; i++, z += 165 + 20 * hashf(sec.idx, i, 7036))
          if (z >= z0 && z <= z1 && !junction(z)) out.push({ id: `r:${sec.idx}:${i}`, route, z, l: 0, w: route.half * 2 - 0.6, big: true, hoopL: 0, ring: true });
      }
      if (sec.theme !== 'jumps' || sec.z1 < z0 || sec.z0 > z1) continue;
      const end = sec.z1 - 200, zs = [];
      for (let z = sec.z0 + 160; z < end; z += 140 + 40 * hashf(sec.idx, zs.length, 7035)) zs.push(z);
      zs.forEach((zr, i) => {
        if (zr < z0 || zr > z1 || junction(zr)) return;
        const last = i === zs.length - 1;
        if (last) out.push({ id: `j:${sec.idx}:${i}`, route, z: zr, l: 0, w: route.half * 2 - 0.6, big: true, hoopL: 0, long: true });
        else {
          const l = laneL(fwdStart + ((i + sec.idx) % (spec.lanes - fwdStart)));
          out.push({ id: `j:${sec.idx}:${i}`, route, z: zr, l, w: spec.laneW - 0.3, big: false, hoopL: l });
        }
      });
    }
  }
  _build(d) {
    const rows = 7, pos = [], uv = [];
    const idx = [], g = new THREE.BufferGeometry();
    for (let r = 0; r <= rows; r++) {  // deck: a curved kicker rising to the lip
      const t = r / rows, z = d.z - LEN + t * LEN; d.route.sample(z, _s); const y = _s.y + rampHeight(d.big, t);
      for (const c of [-1, 1]) { const l = d.l + c * d.w * 0.5; pos.push(_s.x + _s.nx * l, y, z + _s.nz * l); uv.push(c < 0 ? 0 : 1, 1 - t); }
    }
    for (let r = 0; r < rows; r++) { const a = r * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const deckCount = idx.length;
    const base = pos.length / 3;  // side walls and the back face, striped
    for (const c of [-1, 1]) {
      for (let r = 0; r <= rows; r++) {
        const t = r / rows, z = d.z - LEN + t * LEN; d.route.sample(z, _s); const l = d.l + c * d.w * 0.5;
        const x = _s.x + _s.nx * l, zz = z + _s.nz * l; pos.push(x, _s.y + rampHeight(d.big, t), zz, x, _s.y - 0.05, zz); uv.push(t * 3, 1, t * 3, 0);
      }
    }
    for (let side = 0; side < 2; side++) {
      const o = base + side * (rows + 1) * 2;
      for (let r = 0; r < rows; r++) {
        const a = o + r * 2;
        if (side === 0) idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); else idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const lb = pos.length / 3; d.route.sample(d.z, _s);  // back face at the lip
    for (const c of [-1, 1]) {
      const l = d.l + c * d.w * 0.5, x = _s.x + _s.nx * l, zz = d.z + _s.nz * l; pos.push(x, _s.y + rampHeight(d.big), zz, x, _s.y - 0.05, zz);
      uv.push(c < 0 ? 0 : d.w / 2, 1, c < 0 ? 0 : d.w / 2, 0);
    }
    idx.push(lb, lb + 2, lb + 1, lb + 1, lb + 2, lb + 3); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.addGroup(0, deckCount, 0); g.addGroup(deckCount, idx.length - deckCount, 1);
    g.computeVertexNormals(); const m = new THREE.Mesh(g, [this.deckMat, this.sideMat]); m.castShadow = true; m.receiveShadow = true;
    this.scene.add(m);
    // Orient the jump markers across the road.
    const hz = d.z + HOOP.d, hh = d.big ? HOOP.hBig : HOOP.h;
    d.route.sample(hz, _s);
    const hoop = new THREE.Group(), target = new THREE.Mesh(this.hoopGeo, d.big ? this.hoopBigMat : this.hoopMat);
    hoop.position.set(_s.x + _s.nx * d.hoopL, _s.y + hh, hz + _s.nz * d.hoopL);
    hoop.rotation.y = Math.atan2(_s.sin, _s.cos);
    hoop.add(target);
    this.scene.add(hoop);
    return { mesh: m, hoop, target, hz, hh };
  }
  update(dt, pz, routes) {
    this.playerZ = pz;
    this.time += dt; this.deckMat.emissiveIntensity = 0.45 + Math.sin(this.time * 6) * 0.15; const want = roadObjects(this, routes, pz - 80, pz + 650);
    for (const [id, d] of want) if (!this.live.has(id)) this.live.set(id, { ...d, ...this._build(d), hoopDone: false });
    const pulse = 1 + Math.sin(this.time * 5) * 0.05;
    for (const r of this.live.values()) {
      // Keep the original collision transform while the pointers stay level.
      r.hoop.rotation.z = this.time * .8;
      if (r.target) r.target.rotation.z = -r.hoop.rotation.z;
      if (!r.hoopDone) r.hoop.scale.setScalar(pulse);
    }
  }
  // Keep the same deterministic takeoffs for racers outside the mesh
  // streaming window. Only the descriptors are needed, never another mesh.
  forDriver(z, driver) {
    if (z >= this.playerZ - 70 && z <= this.playerZ + 630) return this;
    const view = driver.remoteRamps ??= { live: new Map(), surface: this.surface, hit: this.hit };
    const sector = Math.floor(z / 240);
    if (view.sector !== sector) {
      const slots = [];
      this._slots(this.net.main, sector * 240 - 120, (sector + 1) * 240 + 20, slots);
      view.live.clear();
      for (const slot of slots) view.live.set(slot.id, slot);
      view.sector = sector;
    }
    return view;
  }
  surface(route, z, lateral, frame) {
    for (const r of this.live.values()) {
      if (r.route !== route || z < r.z - LEN || z >= r.z || Math.abs(lateral - r.l) > r.w / 2 + 0.4) continue;
      const t = (z - r.z + LEN) / LEN;
      frame.rampHeight = rampHeight(r.big, t);
      frame.rampPitch = Math.atan(1.35 * (r.big ? H_BIG : H) * t ** 0.35 / LEN);
      return;
    }
  }
  // Fixed-step crossing test. A car can drive up the deck again after reversing.
  hit(route, from, to, lateral) {
    for (const r of this.live.values()) {
      if (r.route === route && from < r.z && to >= r.z && Math.abs(lateral - r.l) <= r.w / 2 + 0.4) return r;
    }
    return null;
  }
  checkHoops(g, from, to, score = true) {
    for (const r of this.live.values()) {
      if (!r.hoop || r.route !== g.route || r.broken || r.hoopDone || Math.abs(to.z - r.hz) > 6) continue;
      if (Math.abs(to.z - r.hz) < 4 && rimContact(g, r.hoop, HOOP.r, hit)) {
        r.broken = true;
        r.hoop.visible = false;
        g._breakFrame(hit.point, false);
        continue;
      }
      if (!score) continue;
      if (from.z < r.hz && to.z >= r.hz && g.air.y > 0.4) {
        const dl = to.lateral - r.hoopL, dh = g.air.y + 0.6 - r.hh;
        r.passed = Math.hypot(dl, dh) < HOOP.r * r.hoop.scale.x;
      }
      // A trailing corner can still catch the rim after the nose has passed.
      if (r.passed && to.z - r.hz > 3) {
        r.hoopDone = true;
        r.target.material = this.hoopDoneMat;
        r.hoop.scale.setScalar(1.35);
        g._hoopReward(r);
      }
    }
  }
}
