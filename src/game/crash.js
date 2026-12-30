// Crash physics: a real rigid box for every car that gets knocked flying, and the parts torn off it.
//   RigidBox  a box with mass and a full inertia tensor, integrated with gravity, its eight corners
//             colliding with the ground (impulses with restitution and Coulomb friction, so a car lands
//             on a corner, tips, cartwheels, grinds along on its roof and rocks to rest the way a real
//             one does), with contact callbacks for sparks / dust / sounds
//   Debris    a pool of wheels, panels (painted like the car), bumpers and glass that break off on big hits and bounce away as small rigid bodies of their own
import * as THREE from 'three';

const G = 9.81;
const _r = new THREE.Vector3(), _p = new THREE.Vector3(), _vp = new THREE.Vector3(), _rn = new THREE.Vector3();
const _t = new THREE.Vector3(), _J = new THREE.Vector3(), _a = new THREE.Vector3(), _qd = new THREE.Quaternion();
const _qi = new THREE.Quaternion(), _corner = new THREE.Vector3(), _cs = Array.from({ length: 8 }, () => ({ r: new THREE.Vector3(), normal: new THREE.Vector3(), x: 0, y: 0, z: 0, vn0: 0, vt: 0 }));

export class RigidBox {
  constructor(hx, hy, hz, mass = 1400) {  // hx, hy, hz: half extents (x across, y up, z along the body); mass in kg (only ratios matter)
    this.h = new THREE.Vector3(hx, hy, hz); this.m = mass; this.invM = 1 / mass;
    // solid box inertia (a car is heavy low down: a little less about the roll axis)
    this.invIb = new THREE.Vector3(3 / (mass * (hy * hy + hz * hz)), 3 / (mass * (hx * hx + hz * hz)), 3 / (mass * (hx * hx + hy * hy) * 0.85)); this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3(); this.q = new THREE.Quaternion(); this.w = new THREE.Vector3(); this.restitution = 0.28;
    this.friction = 0.55; this.rollDamp = 0.8; this.sleep = false; this.calm = 0;
    this.grounded = false; this.airT = 0; this.onContact = null; // (x, y, z, normalSpeed, slideSpeed) at each touching corner
  }
  reset(pos, q, vel, w) { this.pos.copy(pos); this.q.copy(q); this.vel.copy(vel); this.w.copy(w); this.grounded = false; this.sleep = false; this.calm = 0; this.airT = 0; return this; }
  // world inverse inertia applied to v (in place)
  _invI(v) { _qi.copy(this.q).invert(); v.applyQuaternion(_qi); v.x *= this.invIb.x; v.y *= this.invIb.y; v.z *= this.invIb.z; return v.applyQuaternion(this.q); }
  _impulse(r, J) { this.vel.addScaledVector(J, this.invM); _a.crossVectors(r, J); this.w.add(this._invI(_a)); }
  // ground(x, z) -> height of the ground there, or null where there is none (the body falls)
  step(dt, ground, deck = null) {
    if (this.sleep) return;
    const n = Math.min(16, Math.max(2, Math.ceil(dt / 0.006)));
    for (let s = 0; s < n; s++) this._sub(dt / n, ground, deck);
  }
  _sub(dt, ground, deck) {
    this.vel.y -= G * dt;
    // A broadside tumble sheds spin faster than a gentle roll. Use the
    // peripheral speed so long trailers dissipate more than small fragments.
    const tipSpeed = this.w.length() * Math.max(this.h.x, this.h.y, this.h.z);
    this.w.multiplyScalar(Math.exp(-(0.16 + 0.012 * tipSpeed) * dt));
    this.vel.multiplyScalar(1 / (1 + 0.003 * Math.hypot(this.vel.x, this.vel.z) * dt));
    this.pos.addScaledVector(this.vel, dt);
    // q += 0.5 * w * q * dt
    _qd.set(this.w.x, this.w.y, this.w.z, 0).multiply(this.q); this.q.x += 0.5 * _qd.x * dt; this.q.y += 0.5 * _qd.y * dt; this.q.z += 0.5 * _qd.z * dt;
    this.q.w += 0.5 * _qd.w * dt; this.q.normalize();
    // corner contacts: find the corners below the ground, then resolve them together over a few
    // passes (one pass of sequential impulses leaves flat bodies wobbling on their corners)
    const plane = deck && deck(this.pos);
    const normal = plane ? plane.N : _Yax;
    let maxPen = 0, touching = 0; const H = this.h;
    for (let i = 0; i < 8; i++) {
      _corner.set(i & 1 ? H.x : -H.x, i & 2 ? H.y : -H.y, i & 4 ? H.z : -H.z); _r.copy(_corner).applyQuaternion(this.q); _p.copy(this.pos).add(_r);
      let pen, faceNormal = normal;
      if (plane) {
        const face = deck.corner ? deck.corner(_p) : plane;
        if (!face || face.air) continue;
        faceNormal = face.N;
        pen = 0.02 - _a.subVectors(_p, face).dot(faceNormal);
      } else {
        const gy = ground(_p.x, _p.z); if (gy == null) continue;
        pen = gy - _p.y;
      }
      if (pen <= 0) continue;
      _p.addScaledVector(faceNormal, pen);
      const c = _cs[touching++]; c.r.copy(_r); c.normal.copy(faceNormal); c.x = _p.x; c.y = _p.y; c.z = _p.z;
      _vp.crossVectors(this.w, _r).add(this.vel); c.vn0 = _vp.dot(faceNormal); c.vt = 0;
      // Translate the whole box along the centre normal. Account for
      // how far that moves the corner along its own contact normal.
      maxPen = Math.max(maxPen, pen / Math.max(0.5, normal.dot(faceNormal)));
    }
    for (let it = 0; it < (touching > 1 ? 4 : 1); it++) {
      for (let k = 0; k < touching; k++) {
        const c = _cs[k], r = c.r, normal = c.normal; _vp.crossVectors(this.w, r).add(this.vel); const vn = _vp.dot(normal);
        if (vn >= 0) continue;
        _rn.crossVectors(r, normal);
        this._invI(_rn); _a.crossVectors(_rn, r); const kN = this.invM + _a.dot(normal); const e = it === 0 && c.vn0 < -3 ? this.restitution : 0;
        const jn = (-(1 + e) * vn) / kN; _J.copy(normal).multiplyScalar(jn); this._impulse(r, _J);
        // friction against the sliding velocity at the corner
        _vp.crossVectors(this.w, r).add(this.vel); _t.copy(_vp).addScaledVector(normal, -_vp.dot(normal)); const vt = _t.length(); if (it === 0) c.vt = vt;
        if (vt > 1e-4) {
          _t.divideScalar(vt); _rn.crossVectors(r, _t); this._invI(_rn); _a.crossVectors(_rn, r);
          const kT = this.invM + _a.dot(_t), jt = Math.min(vt / kT, this.friction * jn); _J.copy(_t).multiplyScalar(-jt); this._impulse(r, _J);
        }
      }
    }
    if (this.onContact) for (let k = 0; k < touching; k++) if (_cs[k].vn0 < 0) this.onContact(_cs[k].x, _cs[k].y, _cs[k].z, -_cs[k].vn0, _cs[k].vt);
    if (maxPen > 0) this.pos.addScaledVector(normal, maxPen);
    // a guard against a blow-up: never let a bad step fling the body about
    if (this.vel.lengthSq() > 40000) this.vel.setLength(200); if (this.w.lengthSq() > 3600) this.w.setLength(60);
    if (!Number.isFinite(this.pos.x + this.pos.y + this.pos.z + this.q.w)) { this.pos.set(0, -1000, 0); this.q.identity(); this.sleep = true; }
    this.grounded = touching > 0;
    if (touching) {  // rolling resistance and scrub: spin bleeds away while a corner drags on the ground
      this.w.multiplyScalar(Math.exp(-this.rollDamp * dt));
      const vn = this.vel.dot(normal);
      if (vn < 1) {
        const f = Math.exp(-this.rollDamp * 0.4 * dt);
        this.vel.multiplyScalar(f).addScaledVector(normal, vn * (1 - f));
      }
    }
    this.airT = this.grounded ? 0 : this.airT + dt;
    const e = this.vel.lengthSq() + this.w.lengthSq() * 2;  // rest: once it barely moves on the ground for a moment, it stops being simulated
    if (this.grounded && e < 0.25) this.calm += dt; else this.calm = 0;
    if (this.calm > 0.35) { this.sleep = true; this.vel.set(0, 0, 0); this.w.set(0, 0, 0); }
  }
  // a quaternion for heading psi (the game's yaw: forward = (sin psi, 0, cos psi))
  static yawQuat(psi, out = new THREE.Quaternion()) { return out.setFromAxisAngle(_Yax, psi); }
  // how upside down the body is (1 = on its roof)
  inverted() { _a.set(0, 1, 0).applyQuaternion(this.q); return clamp01(-_a.y); }
  // place a model whose origin is at the bottom centre of the box
  pose(obj, lift = 0) { _a.set(0, -this.h.y + lift, 0).applyQuaternion(this.q); obj.position.copy(this.pos).add(_a); obj.quaternion.copy(this.q); }
}
const _Yax = new THREE.Vector3(0, 1, 0), clamp01 = (x) => Math.min(1, Math.max(0, x));
// an angular velocity (world) from a hit: across = roll about the body's long axis, along = flip end over end, spin = yaw
export function tumbleSpin(q, roll, pitch, yaw, out = new THREE.Vector3()) { out.set(pitch, 0, roll).applyQuaternion(q); out.y += yaw; return out; }
// ---------------- debris ----------------
let DM = null;
function debrisAssets() {
  if (DM) return DM;
  const tyreGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 18).rotateZ(Math.PI / 2), rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.26, 14).rotateZ(Math.PI / 2);
  const panelGeo = new THREE.BoxGeometry(1.0, 0.04, 0.7, 6, 1, 1);  // a panel: a slab bent into a shallow curve, like a door skin or a bonnet
  { const p = panelGeo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - 0.12 * p.getX(i) * p.getX(i)); panelGeo.computeVertexNormals(); }
  const bumperGeo = new THREE.BoxGeometry(1.6, 0.22, 0.18, 8, 1, 1);
  { const p = bumperGeo.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - 0.16 * p.getX(i) * p.getX(i)); bumperGeo.computeVertexNormals(); }
  const glassGeo = new THREE.BufferGeometry();
  glassGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.18, 0, -0.12, 0.2, 0, -0.05, -0.02, 0, 0.17, -0.18, -0.01, -0.12, -0.02, -0.01, 0.17, 0.2, -0.01, -0.05], 3));
  glassGeo.setIndex([0, 2, 1, 3, 4, 5]); glassGeo.computeVertexNormals();
  DM = {
    tyreGeo, rimGeo, panelGeo, bumperGeo, glassGeo, tyre: new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.85, metalness: 0 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.25, metalness: 1, envMapIntensity: 1.6 }),
    bumper: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6, metalness: 0.1 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0xbfe8ff, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.55, clearcoat: 1, side: THREE.DoubleSide, envMapIntensity: 2 }),
  };
  return DM;
}
const KIND = {
  wheel: { hx: 0.12, hy: 0.34, hz: 0.34, m: 25 }, panel: { hx: 0.5, hy: 0.05, hz: 0.35, m: 12 }, bumper: { hx: 0.8, hy: 0.11, hz: 0.1, m: 14 },
  glass: { hx: 0.18, hy: 0.02, hz: 0.15, m: 1 },
};

export class Debris {
  constructor(scene) {
    const A = debrisAssets(); this.items = [];
    const add = (kind, obj) => {
      const k = KIND[kind]; obj.visible = false; obj.traverse((o) => { if (o.isMesh) o.castShadow = kind !== 'glass'; });
      scene.add(obj); const body = new RigidBox(k.hx, k.hy, k.hz, k.m); body.restitution = kind === 'wheel' ? 0.45 : kind === 'glass' ? 0.15 : 0.25;
      body.friction = kind === 'wheel' ? 0.3 : 0.6; body.rollDamp = kind === 'wheel' ? 1.2 : 4;
      this.items.push({ kind, obj, body, life: 0, max: 0, mat: obj.userData.paint || null });
    };
    for (let i = 0; i < 10; i++) { const g = new THREE.Group(); g.add(new THREE.Mesh(A.tyreGeo, A.tyre), new THREE.Mesh(A.rimGeo, A.rim)); add('wheel', g); }
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshPhysicalMaterial({ color: 0xaa2020, roughness: 0.3, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.4, side: THREE.DoubleSide });
      const m = new THREE.Mesh(A.panelGeo, mat); m.userData.paint = mat; add('panel', m);
    }
    for (let i = 0; i < 8; i++) add('bumper', new THREE.Mesh(A.bumperGeo, A.bumper));
    for (let i = 0; i < 30; i++) add('glass', new THREE.Mesh(A.glassGeo, A.glass));
    this.next = { wheel: 0, panel: 0, bumper: 0, glass: 0 };
  }
  _take(kind) {
    const list = this.items.filter((d) => d.kind === kind);
    let best = list[0];  // the free one, or the oldest
    for (const d of list) { if (!d.obj.visible) return d; if (d.life / d.max > best.life / best.max) best = d; }
    return best;
  }
  spawn(kind, p, v, color, spin = 8) {  // throw one part from point p (Vector3) with velocity v; color for painted panels
    const d = this._take(kind); _qd.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
    d.body.reset(p, _qd, v, _a.set((Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin)); d.life = 0;
    d.max = kind === 'glass' ? 2.2 + Math.random() : 5 + Math.random() * 2; d.obj.visible = true; d.obj.scale.setScalar(1); if (d.mat && color != null) d.mat.color.copy(color);
    return d;
  }
  burst(c, v, color, k = 1, q = null) {  // a car comes apart: n parts thrown from around its centre c (Vector3) with velocity v
    const n = Math.round(2 + k * 5), th = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const r = Math.random(), kind = r < 0.18 * k ? 'wheel' : r < 0.55 ? 'panel' : r < 0.7 ? 'bumper' : 'glass';
      th.set((Math.random() - 0.5) * 2.2, 0.3 + Math.random() * 0.6, (Math.random() - 0.5) * 4); if (q) th.applyQuaternion(q);
      _p.copy(c).add(th); _vp.set((Math.random() - 0.5) * 9 * k, 3 + Math.random() * 7 * k, (Math.random() - 0.5) * 9 * k).add(v);
      this.spawn(kind, _p, _vp, color, kind === 'glass' ? 18 : 10);
    }
    for (let i = 0; i < Math.round(4 + k * 8); i++) {
      _p.copy(c).add(th.set((Math.random() - 0.5) * 1.6, 0.9 + Math.random() * 0.4, (Math.random() - 0.5) * 2.4));
      _vp.set((Math.random() - 0.5) * 8, 2 + Math.random() * 5, (Math.random() - 0.5) * 8).add(v); this.spawn('glass', _p, _vp, null, 20);
    }
  }
  update(dt, ground) {
    for (const d of this.items) {
      if (!d.obj.visible) continue;
      d.life += dt;
      if (d.life > d.max) { d.obj.visible = false; continue; }
      d.body.step(dt, ground);
      if (d.body.pos.y < -400) d.obj.visible = false;  // parts fallen off the edge of the world vanish
      d.obj.position.copy(d.body.pos); d.obj.quaternion.copy(d.body.q); const fade = clamp01((d.max - d.life) / 0.6); if (fade < 1) d.obj.scale.setScalar(Math.max(0.01, fade));
    }
  }
  clear() { for (const d of this.items) d.obj.visible = false; }
}
