import { receiveHeadlights } from '../render/headlights.js';
import { CAR_LAYER } from '../render/carReflect.js';
// Boss: "熔炉" — an armoured heavy hauler that runs the main road ahead of the player, weaving across the
// player's lanes and throwing its cargo off the back. Ram its rear crash cushion (nitro hits hurt far more),
// draft in its slipstream to refill nitro, and bring it down across three phases.
import { canvasTex } from '../render/canvas.js';
import * as THREE from 'three';
import * as BGU from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp, hashf } from '../util.js';

export const BOSS_HL = 9.7; // collision half length
export const BOSS_HW = 1.32;
const LANES = [1.75, 5.25], FIRST_AT = 2200, EVERY = 3600;

function steelTex() {  // brushed / worn steel detail map (tiny streaks), shared by steel parts
  const t = canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#8a8e94'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 1400; i++) {
      const v = 110 + Math.random() * 60; x.fillStyle = `rgba(${v},${v + 3},${v + 8},0.18)`; x.fillRect(Math.random() * w, Math.random() * h, 20 + Math.random() * 80, 1);
    }
    for (let i = 0; i < 60; i++) {
      x.fillStyle = `rgba(70,45,30,${Math.random() * 0.18})`; x.beginPath(); x.arc(Math.random() * w, Math.random() * h, 2 + Math.random() * 10, 0, 7); x.fill();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace;
  return t;
}
function part(geo, x, y, z, rx = 0, ry = 0, rz = 0) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)); m.setPosition(x, y, z); g = g.clone().applyMatrix4(m);
  return g;
}
const box = (w, h, l, x, y, z, rx = 0, ry = 0, rz = 0) => part(new THREE.BoxGeometry(w, h, l), x, y, z, rx, ry, rz);
const cyl = (r1, r2, h, seg, x, y, z, rx = 0, ry = 0, rz = 0) => part(new THREE.CylinderGeometry(r1, r2, h, seg), x, y, z, rx, ry, rz);
function prof(pts, width, bevel = 0.06) {  // side profile (z,y) extruded across width, softly bevelled
  const sh = new THREE.Shape(); sh.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
  sh.closePath(); const depth = width - bevel * 2;
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.7, bevelSegments: 3, curveSegments: 1 });
  g.rotateY(-Math.PI / 2).translate(depth / 2, 0, 0);
  return part(g, 0, 0, 0);
}

function buildModel(propMats) {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body); const steelMap = steelTex();
  const M = {
    paint: new THREE.MeshPhysicalMaterial({ color: 0x24272c, metalness: 0.55, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.2 }),
    accent: new THREE.MeshPhysicalMaterial({ color: 0xd6581a, metalness: 0.3, roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.2 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xe4e8ec, metalness: 1, roughness: 0.1, envMapIntensity: 1.6 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x6a6e74, map: steelMap, metalness: 0.75, roughness: 0.48, envMapIntensity: 0.9 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1c1e21, metalness: 0.4, roughness: 0.62 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.93, metalness: 0 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0a0e13, metalness: 0.15, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.8 }),
    head: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1d8, emissiveIntensity: 3 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1a10, emissiveIntensity: 2.2 }),
    beacon: new THREE.MeshStandardMaterial({ color: 0x402000, emissive: 0xffa010, emissiveIntensity: 3, transparent: true, opacity: 0.92 }),
    strap: new THREE.MeshStandardMaterial({ color: 0xc8501c, roughness: 0.8 }),
  };
  for (const k of ['paint','accent','steel','dark','chrome']) receiveHeadlights(M[k]);
  const chevTex = canvasTex(512, 128, (x, w, h) => {
    x.fillStyle = '#141414'; x.fillRect(0, 0, w, h); x.fillStyle = '#f2c21a';
    for (let i = -2; i < 14; i++) { x.beginPath(); x.moveTo(i * 48, h); x.lineTo(i * 48 + 24, h); x.lineTo(i * 48 + 24 + 40, 0); x.lineTo(i * 48 + 40, 0); x.fill(); }
    x.fillStyle = 'rgba(0,0,0,0.25)';
    for (let i = 0; i < 300; i++) x.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 8, 1);
  });
  // retroreflective chevrons: saturated amber/black, no white self-glow (that washed the print out)
  M.chev = new THREE.MeshStandardMaterial({ map: chevTex, roughness: 0.62, metalness: 0.05, emissive: 0xff8a10, emissiveMap: chevTex, emissiveIntensity: 0.04 });
  M.amber = new THREE.MeshStandardMaterial({ color: 0x3a2200, emissive: 0xffa018, emissiveIntensity: 2.4 }); const P = {}; const add = (k, g) => (P[k] || (P[k] = [])).push(g);
  // ---------- tractor (front at +z) ----------
  // chassis rails
  add('dark', box(1.05, 0.32, 13.6, 0, 0.92, 2.6));
  // cab shell: sloped nose, tall roof, rear wall
  add('paint', prof([[5.55, 1.12], [9.2, 1.12], [9.5, 1.45], [9.52, 2.25], [9.12, 3.25], [8.7, 3.5], [5.55, 3.55]], 2.5, 0.09));
  add('paint', prof([[5.6, 3.5], [8.4, 3.5], [7.0, 4.25], [5.6, 4.32]], 2.42, 0.08));  // roof fairing up to the trailer height
  // orange accent sweep along the cab sides
  for (const s of [-1, 1]) { add('accent', box(0.03, 0.2, 3.7, s * 1.255, 1.68, 7.35)); add('accent', box(0.03, 0.08, 3.4, s * 1.255, 1.9, 7.2)); }
  add('glass', box(2.22, 1.02, 0.05, 0, 2.77, 9.33, -0.41));  // windscreen and side windows
  for (const s of [-1, 1]) add('glass', box(0.04, 0.85, 1.2, s * 1.255, 2.75, 8.35));
  add('chrome', box(1.62, 1.12, 0.08, 0, 1.78, 9.53));  // grille: chrome surround with dark slats
  for (let i = 0; i < 6; i++) add('dark', box(1.42, 0.08, 0.1, 0, 1.36 + i * 0.17, 9.56));
  add('steel', box(2.56, 0.44, 0.42, 0, 0.98, 9.6));  // bumper with tow hooks
  for (const s of [-1, 1]) add('accent', box(0.12, 0.16, 0.1, s * 0.65, 0.92, 9.84));
  for (const s of [-1, 1]) add('head', box(0.36, 0.18, 0.06, s * 1.0, 1.42, 9.54));  // headlights
  // fenders over the steer axle
  for (const s of [-1, 1]) add('paint', part(new THREE.CylinderGeometry(0.66, 0.66, 0.42, 16, 1, true, 0, Math.PI), s * 1.08, 0.58, 8.3, 0, 0, Math.PI / 2));
  // fuel tanks + steps
  for (const s of [-1, 1]) { add('chrome', cyl(0.34, 0.34, 1.5, 20, s * 1.0, 0.82, 6.4, Math.PI / 2)); add('dark', box(0.4, 0.06, 0.5, s * 1.15, 0.55, 7.75)); }
  // exhaust stacks
  for (const s of [-1, 1]) { add('chrome', cyl(0.11, 0.11, 2.9, 14, s * 1.17, 3.0, 5.42)); add('dark', cyl(0.13, 0.13, 0.12, 14, s * 1.17, 4.48, 5.42)); }
  // mirrors
  for (const s of [-1, 1]) { add('dark', box(0.5, 0.06, 0.06, s * 1.45, 2.65, 8.9)); add('chrome', box(0.08, 0.42, 0.22, s * 1.7, 2.5, 8.9)); }
  add('dark', box(1.6, 0.12, 1.4, 0, 1.15, 3.9));  // fifth wheel plate
  // ---------- flatbed trailer ----------
  add('steel', box(2.56, 0.26, 12.6, 0, 1.42, -3.35));
  for (const s of [-1, 1]) {
    add('accent', box(0.05, 0.22, 12.6, s * 1.29, 1.42, -3.35));
    add('steel', box(0.06, 0.12, 5.2, s * 1.2, 0.86, -1.5)); add('steel', box(0.06, 0.12, 5.2, s * 1.2, 0.62, -1.5));  // side underrun guard
  }
  for (const s of [-1, 1]) add('dark', box(0.2, 0.5, 12.2, s * 0.5, 1.05, -3.35));  // under-frame beams
  add('steel', box(2.5, 1.5, 0.14, 0, 2.3, 2.75));  // headboard with grille
  for (let i = 0; i < 5; i++) add('dark', box(0.08, 1.4, 0.18, -1.0 + i * 0.5, 2.3, 2.75));
  // rear crash cushion (the target) on a frame truck-mounted attenuator: steel cage holding three crushable cartridges, face plate with chevrons
  for (const s of [-1, 1]) {
    add('steel', box(0.1, 0.1, 0.8, s * 1.05, 1.32, -10.0)); add('steel', box(0.1, 0.1, 0.8, s * 1.05, 0.62, -10.0)); add('dark', box(0.08, 0.8, 0.08, s * 1.05, 0.97, -10.36));
  }
  for (let i = 0; i < 3; i++) add('dark', box(2.02, 0.72, 0.2, 0, 0.97, -9.78 - i * 0.22));
  for (let i = 0; i < 3; i++) add('steel', box(2.1, 0.05, 0.05, 0, 1.35, -9.88 - i * 0.22));
  add('chev', box(2.3, 0.86, 0.1, 0, 0.98, -10.4)); add('rubber', box(2.36, 0.12, 0.14, 0, 0.5, -10.38));
  for (const s of [-1, 1]) {  // tail light clusters, amber light bar above the cushion
    add('tail', box(0.34, 0.16, 0.06, s * 0.92, 1.6, -9.67)); add('amber', box(0.14, 0.16, 0.06, s * 0.6, 1.6, -9.67)); add('dark', box(0.5, 0.06, 0.1, s * 0.85, 1.7, -9.66));
  }
  add('dark', box(2.2, 0.16, 0.14, 0, 1.92, -9.64));
  for (let i = 0; i < 8; i++) add('amber', box(0.16, 0.08, 0.04, -0.98 + i * 0.28, 1.92, -9.72));
  for (const s of [-1, 1]) for (const z of [2.45, -9.25]) add('rubber', box(0.6, 0.55, 0.03, s * 1.0, 0.55, z));  // mudflaps

  for (const k in P) {  // merge static parts per material
    const g = BGU.mergeGeometries(P[k]), m = new THREE.Mesh(g, M[k]); m.castShadow = true; m.receiveShadow = k !== 'head' && k !== 'tail';
    if(k==='head')m.layers.enable(CAR_LAYER);
    body.add(m);
  }
  // ---------- cargo: crates and drums strapped on the deck (hidden one by one as they are thrown) ----------
  const cargo = [];
  if (propMats) {
    const slots = [];
    for (let row = 0; row < 5; row++) { const z = 1.7 - row * 2.2; for (const s of [-1, 1]) slots.push([s * 0.62, z]); }
    slots.forEach(([x, z], i) => {
      const isDrum = i % 3 === 2, src = isDrum ? propMats.tnt : propMats.crate, m = new THREE.Mesh(src.geometry, src.material); m.position.set(x, 1.55, z);
      m.rotation.y = hashf(i, 41) * 0.3 - 0.15; m.scale.setScalar(isDrum ? 1.05 : 1.12); m.castShadow = true; body.add(m);
      cargo.push(m);
      if (!isDrum && i % 2 === 0) {
        const top = new THREE.Mesh(src.geometry, src.material); top.position.set(x, 2.7, z + 0.05); top.rotation.y = hashf(i, 42) * 0.4; top.castShadow = true;
        body.add(top); cargo.push(top);
      }
    });
    // straps
    for (let row = 0; row < 5; row++) { const s = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.03, 0.08), M.strap); s.position.set(0, 2.72, 1.7 - row * 2.2); body.add(s); }
  }
  // ---------- wheels: instanced tyres + rims, spun each frame ----------
  const axles = [8.3, 4.55, 3.25, -6.4, -7.7, -9.0], wheels = [];
  for (let a = 0; a < axles.length; a++) {
    for (const s of [-1, 1]) { const dual = a > 0; if (dual) { wheels.push([s * 0.98, axles[a]]); wheels.push([s * 0.66, axles[a]]); } else wheels.push([s * 1.0, axles[a]]); }
  }
  const R = 0.53, tyreG = new THREE.CylinderGeometry(R, R, 0.3, 22, 1).rotateZ(Math.PI / 2);
  // tread blocks: a slightly larger polygonal ring gives the tyre a chunky outline
  const rimG = BGU.mergeGeometries([
    part(new THREE.CylinderGeometry(0.33, 0.33, 0.31, 18).rotateZ(Math.PI / 2), 0, 0, 0), part(new THREE.CylinderGeometry(0.12, 0.16, 0.34, 10).rotateZ(Math.PI / 2), 0, 0, 0),
  ]);
  const tyres = new THREE.InstancedMesh(tyreG, M.rubber, wheels.length), rims = new THREE.InstancedMesh(rimG, M.chrome, wheels.length); tyres.castShadow = true;
  for (const im of [tyres, rims]) { im.frustumCulled = false; body.add(im); }
  const beaconG = new THREE.CylinderGeometry(0.11, 0.13, 0.2, 12);  // amber beacons on the roof + a real light for them
  const beacons = [-0.75, 0.75].map((x) => { const b = new THREE.Mesh(beaconG, M.beacon); b.position.set(x, 4.38, 7.4); body.add(b); return b; });
  const light = new THREE.PointLight(0xffa020, 0, 28, 1.8); light.position.set(0, 4.8, 7.2); const tailLight = new THREE.PointLight(0xff2010, 0, 16, 1.8);
  tailLight.position.set(0, 0.35, -12.5); root.add(light, tailLight);
  // Markers for the shared road lights. The tail illuminates the ground behind the truck.
  light.visible = tailLight.visible = false;
  return { root, body, M, cargo, wheels, tyres, rims, beacons, light, tailLight, R };
}

const _s = {}, _s2 = {}, _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const _e = new THREE.Euler(), _v = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1);

export class Boss {
  constructor(scene, net, destr) {
    this.net = net; this.destr = destr; const pm = destr ? { crate: destr.meshes.crate, tnt: destr.meshes.tnt } : null; this.m = buildModel(pm);
    scene.add(this.m.root); this._hide(); this.level = 0;
    this.spin = 0; this.flash = 0;
  }
  get fighting() { return this.state === 'fight'; }
  get present() { return this.state === 'fight' || this.state === 'defeated'; }
  _hide() {
    this.state = 'idle';
    this.m.body.visible = false;
    this.m.light.intensity = this.m.tailLight.intensity = 0;
  }
  reset(r, fresh) {
    this._hide(); if (fresh || !r.nextBoss) r.nextBoss = r.dist + (fresh ? FIRST_AT : 1500);
    this.level = r.bossKills || 0;
    for (const c of this.m.cargo) c.visible = true;
    this.cargoI = 0;
  }
  name() { return '熔炉'; }
  _spawn(g) {
    const v = g.vehicle, main = this.net.main; this.state = 'fight';
    this.maxHp = 190 + this.level * 70; this.credit = []; this.hp = this.maxHp; this.phase = 1;  // tougher than a solo fight: three rivals are ramming it too
    this.z = g.routeProj.z + 300; this.lat = LANES[1]; this.targetLat = LANES[1]; this.latV = 0;
    this.v = Math.max(v.speed, 34); this.dropT = 4; this.laneT = 4; this.introT = 3.2;
    this.farT = 0; this.altT = 0; this.deadT = 0; this.ramCool = 0;
    this.flash = 0; this.draftNoticed = false; this.phaseNotice = 1;
    for (const c of this.m.cargo) c.visible = true;
    this.cargoI = 0; this.m.body.visible = true; main.sample(this.z, _s); this._place();
    g.audio.blip('alarm', 1);
  }
  _place() {
    const main = this.net.main; main.sample(this.z, _s); this.x = _s.x + _s.nx * this.lat; this.zw = this.z + _s.nz * this.lat;
    this.y = _s.y; main.sample(this.z + 6, _s2); const pitch = Math.atan2(_s2.y - _s.y, 6); this.psi = Math.atan2(_s.sin, _s.cos) + Math.atan2(this.latV, Math.max(5, this.v));
    const r = this.m.root; r.position.set(this.x, this.y, this.zw); r.rotation.set(-pitch, this.psi, 0, 'YXZ');
  }
  hit(dmg) {  // the hit: dmg already scaled by the caller
    if (this.state !== 'fight') return 0;
    this.hp = Math.max(0, this.hp - dmg); this.flash = 1; this.v = Math.max(22, this.v - Math.min(3, dmg * 0.08));
    return this.hp;
  }
  update(dt, g) {
    const r = g.run, v = g.vehicle;
    // The hauler and its cargo need a continuous road beneath them.
    if (this.state === 'idle') {
      if (r.dist < r.nextBoss || g.route !== this.net.main || g.wrecked) return;
      const z = g.routeProj.z;
      if (!this.net.stuntsNear(z, z + 800).length && !this.net.gapsNear(z, z + 800).length) this._spawn(g);
      return;
    }
    if (this.net.stuntAt(this.z + 20) || this.net.gapAt(this.z + 20)) {
      if (this.state === 'defeated') this.level++;
      this._hide();
      r.nextBoss = r.dist + 600;
      return;
    }
    const pz = g.routeProj.z, gap = this.z - pz; // >0: boss ahead
    if (this.state === 'fight') {
      if (this.introT > 0) this.introT -= dt;
      const frac = this.hp / this.maxHp, ph = frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
      if (ph !== this.phase) { this.phase = ph; g.addToast(ph === 2 ? '熔炉 · 投桶' : '熔炉狂暴', 'bad'); g.audio.blip('alarm', 0.8); }
      // speed: cruise ~100-125 km/h, ease off when far ahead, push when the player is on its tail
      // speed: cruise ~130-160 km/h, ease off when far ahead, push when the player is on its tail
      let target = 36 + this.level * 2 + (this.phase - 1) * 3;
      if (gap > 170) target -= 9; else if (gap > 0 && gap < 30) target += 3;
      if (gap < -40) target += 10; // overtaken: try to catch back up
      const acc = target > this.v ? 3.2 : 5; this.v += clamp(target - this.v, -acc * dt, acc * dt);
      this.laneT -= dt;  // lane weaving; from phase 2 it moves to block the player behind it
      if (this.laneT <= 0) {
        this.laneT = this.phase === 3 ? 1.8 + Math.random() * 1.5 : 3 + Math.random() * 3; const pl = g.routeProj.lateral;
        if (this.phase >= 2 && gap > 0 && gap < 70 && pl > 0) this.targetLat = pl > 3.5 ? LANES[1] : LANES[0];
        else this.targetLat = this.targetLat === LANES[0] ? LANES[1] : LANES[0];
      }
      const latMax = this.phase === 3 ? 2.6 : 1.7, want = clamp((this.targetLat - this.lat) * 1.6, -latMax, latMax); this.latV += clamp(want - this.latV, -3 * dt, 3 * dt);
      this.lat += this.latV * dt; this.z += this.v * dt;
      this.dropT -= dt;  // throw cargo while the player is chasing
      if (this.dropT <= 0 && this.introT <= 0) { this.dropT = this.phase === 1 ? 2.7 : this.phase === 2 ? 2.0 : 1.45; if (gap > 16 && gap < 150) this._drop(); }
      // escape: far behind for too long, or off on a side road
      this.farT = Math.abs(gap) > 420 ? this.farT + dt : 0; this.altT = g.route !== this.net.main ? this.altT + dt : 0;
      if (this.farT > 12 || this.altT > 28) { this._hide(); r.nextBoss = r.dist + 2500; g.addToast('被甩开', 'bad'); return; }
      if (this.hp <= 0) { this.state = 'defeated'; this.deadT = 0; g.onBossDefeated(this); }
    } else if (this.state === 'defeated') {
      this.deadT += dt; this.v = Math.max(0, this.v - 7 * dt); this.latV *= Math.exp(-2 * dt); this.lat += this.latV * dt;
      this.z += this.v * dt;
      if ((this.deadT > 8 && gap < -60) || this.deadT > 40) { this._hide(); this.level++; r.nextBoss = r.dist + EVERY; return; }
    }
    this._place(); this._plowTraffic(g); this._visual(dt, g);
  }
  _drop() {
    const ph = this.phase, roll = Math.random(), types = [];
    if (ph === 1) types.push(roll < 0.65 ? 'crate' : 'barrel');
    else if (ph === 2) types.push(roll < 0.45 ? 'tnt' : 'crate');
    else {
      types.push(roll < 0.6 ? 'tnt' : 'crate');
      if (Math.random() < 0.5) types.push('crate');  // a second item comes off the other side: always something worth smashing, never a wall of drums
    }
    const sp = Math.sin(this.psi), cp = Math.cos(this.psi);
    types.forEach((t, i) => {
      // drums are slung sideways into the other lane, crates fall straight back into the truck's own lane:
      // the ram line behind it stays clear and pays out, stepping aside is where the danger lands
      // (cp, -sp) points to decreasing route lateral, so the sign is flipped: toward the outer lane is -1 here
      const toOther = this.lat < 3.5 ? -1 : 1, side = t === 'tnt' ? toOther : (Math.random() - 0.5) * 1.2, bx = this.x - sp * (BOSS_HL - 0.3) + cp * side * 0.7;
      const bz = this.zw - cp * (BOSS_HL - 0.3) - sp * side * 0.7, lateral = t === 'tnt' ? toOther * (2.3 + Math.random() * 0.6) : side * 0.6;
      // leaves the deck at nearly the truck's speed and drifts back as it scrubs, so the chaser gets ~1.5 s to react
      this.destr.drop(t, bx, this.y + 1.7, bz, sp * this.v * 0.92 + cp * lateral, 2.4 + Math.random(), cp * this.v * 0.92 - sp * lateral, this.psi + Math.random());
      const cg = this.m.cargo;  // a visible crate or drum leaves the deck
      if (cg.length) { cg[this.cargoI % cg.length].visible = false; this.cargoI++; if (this.cargoI % cg.length === 0) for (const c of cg) c.visible = true; }
    });
  }
  _plowTraffic(g) {
    const sp = Math.sin(this.psi), cp = Math.cos(this.psi);
    for (const c of g.traffic.cars) {
      if (c.taken || c.y + c.yOff >= this.y + 4.4 || c.y + c.yOff + c.T.h <= this.y) continue;
      const dx = c.x - this.x, dz = c.z - this.zw; if (dx * dx + dz * dz > 160) continue;
      const along = dx * sp + dz * cp, side = dx * cp - dz * sp;
      if (Math.abs(along) < BOSS_HL + c.T.len / 2 && Math.abs(side) < BOSS_HW + c.T.wid / 2) {
        const s = side >= 0 ? 1 : -1;
        if (!c.free || Math.abs(c.vx - sp * this.v) + Math.abs(c.vz - cp * this.v) > 3)
          g.traffic.knock(c, cp * s * 7 + sp * this.v * 0.3, -sp * s * 7 + cp * this.v * 0.3, s * 1.2);
        c.x += cp * s * 0.25; c.z -= sp * s * 0.25;
      }
    }
  }
  _visual(dt, g) {
    const m = this.m; this.spin += (this.v / m.R) * dt;
    m.wheels.forEach(([x, z], i) => {
      _e.set(this.spin, 0, 0); _q.setFromEuler(_e); _m.compose(_v.set(x, m.R, z), _q, _one); m.tyres.setMatrixAt(i, _m);
      _m.compose(_v.set(x + Math.sign(x) * 0.005, m.R, z), _q, _one); m.rims.setMatrixAt(i, _m);
    });
    m.tyres.instanceMatrix.needsUpdate = true; m.rims.instanceMatrix.needsUpdate = true;
    // beacons strobe, tail lights glow, the body flashes on hits
    const t = g.time, on = this.state === 'fight' ? Math.max(0, Math.sin(t * 9)) : 0.15; m.M.beacon.emissiveIntensity = 0.6 + on * 4; m.light.intensity = on * 30;
    m.tailLight.intensity = this.state === 'fight' ? 3 : 1; this.flash = Math.max(0, this.flash - dt * 4); m.M.paint.emissive.setRGB(0.9, 0.2, 0.05);
    m.M.paint.emissiveIntensity = this.flash * 0.9; m.M.chev.emissiveIntensity = 0.04 + this.flash * 1.2;
    m.M.amber.emissiveIntensity = this.state === 'fight' ? 0.6 + Math.max(0, Math.sin(t * 6 + 1.5)) * 2.6 : 1.2;
    // damage: smoke from phase 2, fire and sparks in phase 3 / defeat
    const sp = Math.sin(this.psi), cp = Math.cos(this.psi), hurt = this.state === 'defeated' ? 3 : this.phase;
    if (hurt >= 2 && Math.random() < (hurt === 3 ? 0.9 : 0.4)) {
      const k = Math.random() * 2 - 1, z = -2 + k * 5;
      g.smoke.emit(this.x + sp * z, this.y + 2.6, this.zw + cp * z, sp * this.v * 0.6 + (Math.random() - 0.5), 1.6, cp * this.v * 0.6 + (Math.random() - 0.5), 2.2, 1.2, 3.2, 0.35, 0.12, 0.12, 0.13, 0.7, -0.6);
    }
    if (hurt === 3 && Math.random() < 0.7) {
      g.sparks.emit(this.x + sp * 5.4, this.y + 4.5, this.zw + cp * 5.4, sp * this.v * 0.8 + (Math.random() - 0.5) * 2, 1 + Math.random() * 2, cp * this.v * 0.8 + (Math.random() - 0.5) * 2, 0.45, 0.5, -0.3, 1, 1, 0.5, 0.15, 1, -1);
    }
    if (this.state === 'fight' && Math.random() < 0.5) {  // exhaust soot under load
      for (const s of [-1, 1]) g.smoke.emit(this.x + sp * 5.42 + cp * 1.17 * s, this.y + 4.6, this.zw + cp * 5.42 - sp * 1.17 * s, sp * this.v * 0.85, 1.2, cp * this.v * 0.85, 1.2, 0.5, 2.0, 0.16, 0.18, 0.18, 0.2, 0.8, -0.5);
    }
  }
  hudInfo(pz) {  // HUD snapshot
    if (!this.present) return null;
    return {
      state: this.state, name: this.name(), hp: this.hp / this.maxHp, phase: this.phase, gap: this.z - pz, intro: this.state === 'fight' && this.introT > 0,
      level: this.level + 1,
    };
  }
}
