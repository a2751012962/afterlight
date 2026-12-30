import { CAR_LAYER } from '../render/carReflect.js';
import { mediumBody } from '../car/carAsset.js';
// Shared driving, collisions, stunts and damage standings for the elimination field.
import * as THREE from 'three';
import { stuntPose } from '../world/stunts.js';
import { CarModel, CAR_DIMS, flameGeometry, flameMaterial, rivalSilhouette } from '../car/carModel.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SHADOW_LAYER } from '../render/layers.js';
import { clamp, obbOverlap } from '../util.js';
import { skillImpulse, uBarge, uTractorContact } from './uniques.js';
import { BOSS_HL, BOSS_HW } from './boss.js';
import { syncTraffic } from './trafficDriver.js';
import { containWreck } from '../world/roadside.js';
import { RivalDriver } from './rivalDriver.js';
import { wreckDeck } from './wreckDeck.js';
import { RigidBox, tumbleSpin } from './crash.js';
import { shiftOnTrack } from '../car/trackBody.js';
import { rivalContact, resolveRoof, supportRoof, trafficNearby, trafficContact, wreckContact } from './vehicleContact.js';
const _gp = {}, _bq = new THREE.Quaternion(), _bp = new THREE.Vector3(), _bv = new THREE.Vector3();
const _bw = new THREE.Vector3();

const LANES = [1.75, 5.25], HL = 2.25, HW = 0.97, _s = {};
const _p = {};
const _hit = {};

let distantTyres;
export class RivalDetail {
  constructor(model, outline) {
    this.wheels = model.wheels;
    this.outline = outline;
    this.panels = [];
    this.midPanels = [];
    this.medium = false;
    model.body.traverse(o => {
      // Lights also feed the mirror. Leave them on both layers.
      if (o.isMesh && o.layers.isEnabled(0) && !o.layers.isEnabled(CAR_LAYER)) this.panels.push(o);
    });
    for(const mesh of this.panels) {
      const mid=mediumBody(mesh.geometry);
      if(mid)this.midPanels.push({mesh,mid,full:mesh.geometry});
    }
    // Replace four sets of calipers, rotors and spokes with one draw.
    const {wheelR, track, zFront, zRear} = CAR_DIMS;
    distantTyres ??= mergeGeometries([zFront,zRear].flatMap(z => [-1,1].map(side =>
      new THREE.CylinderGeometry(wheelR,wheelR,.27,12).rotateZ(Math.PI/2)
        .translate(side*track/2,wheelR,z))));
    this.tyres = new THREE.Mesh(distantTyres, model.mats.trim);
    this.tyres.visible = this.simpleBody = false;
    model.root.add(this.tyres);
  }
  update(distanceSq, compact) {
    // Hysteresis keeps cars travelling alongside the threshold from flickering.
    const tyres = distanceSq > ((compact ? 18 : 32) - (this.tyres.visible ? 4 : 0)) ** 2;
    if (tyres !== this.tyres.visible) {
      this.tyres.visible = tyres;
      for (const w of this.wheels) w.hub.visible = !tyres;
    }
    const medium = distanceSq > (this.medium ? 30 : 36) ** 2;
    if(medium !== this.medium) {
      this.medium=medium;
      for(const panel of this.midPanels)panel.mesh.geometry=medium?panel.mid:panel.full;
    }
    const simple = distanceSq > ((compact ? 76 : 135) - (this.simpleBody ? 10 : 0)) ** 2;
    if (simple !== this.simpleBody) {
      this.simpleBody = simple;
      if (simple) this.outline.layers.enable(0); else this.outline.layers.disable(0);
      for (const mesh of this.panels) {
        if (simple) mesh.layers.disable(0); else mesh.layers.enable(0);
      }
    }
  }
}

class Rival {
  constructor(scene, spec, idx) {
    this.spec = spec; this.idx = idx; this.model = new CarModel(spec.paint, spec.rim); this.model.setRim(spec.rim, spec.rimDark);
    const { paint, tail } = this.model.mats;
    this.model.root.traverse(o => {
      if (o.isMesh) o.castShadow = false;
      if (o.material === tail || o.material === this.model.mats.head || o.material === this.model.mats.lens || o.material === this.model.mats.drl) o.layers.enable(CAR_LAYER);
    });
    this.outline = new THREE.Mesh(rivalSilhouette(), paint);
    this.outline.layers.set(SHADOW_LAYER);
    this.outline.layers.enable(CAR_LAYER);
    this.outline.castShadow = true;
    this.model.body.add(this.outline);
    this.detail = new RivalDetail(this.model, this.outline);
    this.model.root.rotation.order = 'YXZ'; this.model.root.visible = false; scene.add(this.model.root); this.flameMat = flameMaterial(0x28cfff);
    this.flames = this.model.exhausts.map((p) => { const m = new THREE.Mesh(flameGeometry(), this.flameMat); m.position.copy(p); this.model.body.add(m); return m; });
    this.active = false;
  }
}

const _stPose = {};
export class Rivals {
  constructor(scene, net, roster) { this.net = net; this.list = roster.map((sp, i) => new Rival(scene, sp, i)); this.active = false; }
  reset() { this.active = false; for (const r of this.list) this._hide(r); }
  _hide(r) { r._bodyLive = false; r.active = false; r.model.root.visible = false; }
  _place(r) {
    const main = this.net.main; main.sample(r.s, _s); r.x = _s.x + _s.nx * r.lat; r.zw = r.s + _s.nz * r.lat;
    r.y = _s.y + (r.hop || r.rampHeight || 0);
    r.psi = Math.atan2(_s.sin, _s.cos) - Math.atan2(r.latV, Math.max(5, r.v)); r.fx = Math.sin(r.psi); r.fz = Math.cos(r.psi);
  }
  _laneBlocked(r, lat, g, ahead0, ahead1) {
    for (const c of g.traffic.cars) {
      if (c.route !== this.net.main || c.taken) continue;
      const d = c.zr - r.s; if (d < ahead0 || d > ahead1) continue; if (Math.abs(c.l - lat) < 2.1) return c;
    }
    for (const d of g.destr.dyn) {
      if (d.type !== 'tnt') continue;
      this.net.main.project(d.x, d.z, _p); const a = _p.z - r.s; if (a > ahead0 && a < ahead1 && Math.abs(_p.lateral - lat) < 1.9) return d;
    }
    return null;
  }
  _collide(r, dt, g) {
    const b = g.boss;
    if (b?.present && r.y < b.y + 4.4 && r.y + 1.14 > b.y && obbOverlap(r.x, r.zw, r.psi, HL, HW, b.x, b.zw, b.psi, BOSS_HL, BOSS_HW, _hit)) {  // the truck's tail
      const along = (r.x - b.x) * Math.sin(b.psi) + (r.zw - b.zw) * Math.cos(b.psi), rel = r.v - b.v;
      if (along < -BOSS_HL && rel > 1.5 && b.fighting) {
        const dmg = clamp(rel, 3, 11) * 1.1 * (r.nitro ? 1.4 : 1); b.hit(dmg); g.bossCredit(r.idx + 1, dmg); g._sparks(r.x + r.fx * 2, r.y + 0.8, r.zw + r.fz * 2, 14);
        g.audio.blip('bosshit', 0.35); g.addToast(`${r.spec.name} 撞击熔炉`, 'info', `-${Math.round(dmg)}`); r.ramCool = (4.5 + Math.random() * 4) / r.spec.skill; r.backoff = 1.4;
      }
      const closing = (b.v * Math.sin(b.psi) - r.driver.vehicle.vx) * _hit.nx + (b.v * Math.cos(b.psi) - r.driver.vehicle.vz) * _hit.nz;
      r.driver.shift(r, _hit.nx, _hit.nz, _hit.depth + 0.002, Math.max(0, closing) * 1.12);
    }
    const hit = g.destr?.ambientHits?.(g, r.driver);
    if (hit?.explosive) Rivals.prototype.takedown.call(this, r, g, '被炸飞', 0, 0);
    else if (hit) r.driver.publish(r);
  }
  _trafficHits(r, g) {
    const d = r.driver ??= new RivalDriver(this.net, r, g);
    let changed = false;
    for (const c of g.traffic.cars) {
      if (!trafficNearby(d, c)) continue;
      if (c.taken && uTractorContact(g, r, c)) return true;
      if (!trafficContact(d, c, _hit)) {
        if (_hit.wreck) { d.sync(r); changed = true; }
        continue;
      }
      const { nx, nz, depth } = _hit;
      if (c.driver && supportRoof(c.driver, r.hopVy, _hit.drop, depth, r)) {
        c.driver.publish(c); changed = true; continue;
      }
      if (supportRoof(d, c.vy || 0, _hit.rise, depth, c)) { d.publish(r); changed = true; continue; }
      const v = d.vehicle;
      const closing = nx * (c.vx - v.vx) + nz * (c.vz - v.vz);
      const mass = v.p.mass;
      const split = depth / (1 / mass + 1 / c.T.mass);
      const impulse = 1.15 * Math.max(0, closing) / (1 / mass + 1 / c.T.mass);
      d.shift(r, nx, nz, split / mass, impulse / mass);
      shiftOnTrack(c.driver, nx, nz, -split / c.T.mass, c);
      const kick = impulse / c.T.mass;
      if (kick > 12) {
        syncTraffic(c);
        g.traffic.launch(c, c.vx - nx * kick, c.vz - nz * kick, (c.vy || 0) + Math.min(6, kick * 0.2), 0, -nx * 4, nz * 4);
      } else if (kick > 0 || c.free) {
        g.traffic.knock(c, -nx * kick, -nz * kick, 0);
      } else if (c.driver) syncTraffic(c);
      else {
        c.route.project(c.x, c.z, _p);
        c.zr = _p.z; c.l = _p.lateral;
      }
      if (!c.driver && !c._bodyLive) c.root.position.set(c.x, c.y + (c.yOff || 0), c.z);
      if (closing > 3) g._sparks(c.x, c.y + 0.6, c.z, 12);
      changed = true;
    }
    return changed;
  }
  _pair(a, b, g) {
    const da = a.driver, db = b.driver;
    if (da.position.distanceToSquared(db.position) > 29 || !rivalContact(da, b, _hit)) return false;
    const { nx, nz, depth, rise, drop } = _hit;
    if (supportRoof(da, b.hopVy, rise, depth, b)) { da.publish(a); return true; }
    if (supportRoof(db, a.hopVy, drop, depth, a)) { db.publish(b); return true; }
    const va = da.vehicle, vb = db.vehicle;
    const closing = (vb.vx - va.vx) * nx + (vb.vz - va.vz) * nz;
    const j = Math.max(0, closing) * 1.15;
    const share = vb.p.mass / (va.p.mass + vb.p.mass);
    da.shift(a, nx, nz, depth * share, j * share);
    db.shift(b, -nx, -nz, depth * (1 - share), j * (1 - share));
    // Keep both hulls in the solver until the whole pack has received
    // the impulse. Use the change in speed, not absolute road speed.
    if (j * share > 40) a.crush = true;
    if (j * (1 - share) > 40) b.crush = true;
    if (closing > 5 && a.model.root.visible) {
      _bp.lerpVectors(da.position, db.position, 0.5);
      g._sparks(_bp.x, _bp.y + 0.5, _bp.z, Math.min(20, Math.round(closing)));
    }
    return true;
  }
  _recover(r, g) {
    // Recover before the missed feature, never beyond a timing gate.
    const miss = r.driver.trackBody.missed;
    r.s = miss.z0 !== undefined ? miss.z0 - 65 : r.s - 12;
    r.lat = r.targetLat = LANES[r.idx % 2 || 0];
    r.latV = r.hop = r.hopVy = 0;
    r.v = 35; r.ghostT = 1.5; r.falls = (r.falls || 0) + 1;
    r.driver = new RivalDriver(this.net, r, g);
  }
  playerHits(g, dt = 0) {
    const live = this.liveDrivers ??= [];
    live.length = 0;
    for (const r of this.list) {
      if (!r.active) continue;
      if (r.mode === 'down') {
        if (dt) this._downStep(r, dt, g);
        continue;
      }
      if (dt) {
        r.driver ??= new RivalDriver(this.net, r, g);
        if (!r.driver.step(r, g, dt)) {
          if (r.out) { this._hide(r); continue; }
          this._recover(r, g);
        }
        if (r.ghostT > 0) r.ghostT = Math.max(0, r.ghostT - dt);
      }
      // Protection suppresses scoring and damage, not physical separation.
      if (!r.driver) { this._playerHit(r, g); continue; }
      if (!r.out && !(r.ghostT > 0) && r.model.root.visible && dt) this._collide(r, dt, g);
      if (r.mode !== 'down') { r.crush = false; live.push(r); }
    }
    // Contacts are simultaneous. Revisit earlier neighbours when a later
    // impulse pushes a car back into the pack in the same physics tick.
    // Wall pressure propagates back through each neighbour. The solver
    // stops on the first clean pass, including for an uncongested grid.
    this.solvePack(g, live, live.length >= 3 ? 64 : 24);
  }
  _wreckContacts(g, live) {
    let touched = false;
    for (const wreck of this.list) {
      if (!wreck.active || !wreck._bodyLive || wreck.out || wreck.mode !== 'down') continue;
      const body = wreck.body;
      let moved = false;
      if (g.trackBody && !g.crashSeq && !g.fall && !g.run.ghostT &&
          body.pos.distanceToSquared(g.trackBody.flight || g.trackBody.frame.position) < 64 &&
          wreckContact(g, body, _hit)) {
        g._syncHull?.();
        moved = true;
      }
      for (const r of live) {
        if (!r.active || !r.driver || body.pos.distanceToSquared(r.driver.position) >= 64) continue;
        if (wreckContact(r.driver, body, _hit)) {
          r.driver.sync(r);
          moved = true;
        }
      }
      if (moved) {
        if (!wreck.wreckDeck) containWreck(this.net.main,body);
        body.pose(wreck.model.root);
        wreck.x = body.pos.x; wreck.zw = body.pos.z;
        wreck.wx = body.vel.x; wreck.wz = body.vel.z;
        touched = true;
      }
    }
    return touched;
  }
  solvePack(g, live, iterations, secondary = false) {
    let touched = false;
    for (let pass = 0; pass < iterations; pass++) {
      let changed = this._wreckContacts(g, live);
      for (let i = 0; i < live.length; i++) {
        const a = live[i];
        if (!a.active || !a.driver || a.mode === 'down') continue;
        if (a.model.root.visible) {
          if (this._trafficHits(a, g)) changed = true;
          if (a.mode === 'down') continue;
          if (this._playerHit(a, g, secondary)) {
            g._syncHull?.();
            changed = true;
          }
        }
        if (a.mode === 'down') continue;
        for (let j = i + 1; j < live.length; j++) {
          const b = live[j];
          if (b.active && b.driver && b.mode !== 'down' && this._pair(a, b, g)) changed = true;
        }
        a.driver.rail(a);
      }
      if (!changed) break;
      touched = true;
    }
    for (const r of live) {
      if (!r.crush || !r.active || !r.driver || r.mode === 'down' || r.ghostT > 0 || r.out) continue;
      const v = r.driver.vehicle;
      // Do not run Race's player reward hooks for AI-only pileups.
      Rivals.prototype.takedown.call(this, r, g, '', v.vx, v.vz);
    }
    return touched;
  }
  _playerHit(r, g, secondary = false) {
    const v = g.vehicle;
    if (g.wrecked || g.crashSeq || g.fall || g.run.ghostT > 0) return;
    // The route projection can diverge from a car in free flight. Use the
    // same world-space broad phase as traffic when a physical pose exists.
    if (r.driver && !trafficNearby(g, r)) return;
    if (rivalContact(g, r, _hit)) {
      if (r.driver && supportRoof(r.driver, g.air.vy, _hit.drop, _hit.depth, g)) {
        r.driver.publish(r);
        return true;
      }
      if (secondary) {
        if (g.trackBody && supportRoof(g, r.hopVy, _hit.rise, _hit.depth, r)) {
          r.flownT = g.air.t0;
          return true;
        }
      } else if (resolveRoof(g, r, _hit)) { g.trackBody?.syncContact(g); return true; }
      const rvx = r.driver?.vehicle.vx ?? r.fx * r.v, rvz = r.driver?.vehicle.vz ?? r.fz * r.v;
      const vn = (v.vx - rvx) * _hit.nx + (v.vz - rvz) * _hit.nz; // < 0 approaching
      const hard = g.rammer;
      const arm = this === g.race ? r.armor || 0 : 0;  // race rivals are armoured: a glancing boosted touch only shoves them, it takes a real hit to send one flying
      const boosted = (hard && vn < -4 - arm) || (g.nitroOn && vn < -7 - arm * 1.5);
      const playerClosing = -(v.vx * _hit.nx + v.vz * _hit.nz);
      const protectedCar = secondary || r.out || r.ghostT > 0;
      if (!protectedCar && playerClosing > 1 && (boosted || vn < -25 - arm * 2)) {
        const j = boosted ? -vn * 0.18 : -vn * 0.58;
        shiftOnTrack(g, _hit.nx, _hit.nz, _hit.depth);
        v.vx += _hit.nx * j; v.vz += _hit.nz * j;
        if (g.trackBody && g._pickRoute) {
          g.routeProj = g._pickRoute(v.x, v.z);
          g.trackBody.syncContact(g);
        }
        if (!boosted) g._damage(Math.pow(-vn, 1.2) * 0.25, 'rival', -vn);
        g.audio.blip('wreck', clamp(-vn / 26, .5, 1));
        g._metalContact?.(v.x - _hit.nx * 1.6, g.pos.y + .6, v.z - _hit.nz * 1.6, Math.min(1, -vn / 22), _hit.nx, _hit.nz);
        this.takedown(r, g, '', rvx - _hit.nx * (-vn * 1.12 - j), rvz - _hit.nz * (-vn * 1.12 - j));
        const at = r.model.root.position;
        g._takedownReward(at.x, at.y, at.z, `撞飞 ${r.spec.name}`, 3); if (g.skills) g.skills.onRivalDown(r, g);
        return true;
      }
      const heavy = 1 + arm * 0.12;
      const along = _hit.nx * r.fx + _hit.nz * r.fz, across = -_hit.nx * r.fz + _hit.nz * r.fx;
      const shift = _hit.depth / (1 + heavy);
      shiftOnTrack(g, _hit.nx, _hit.nz, shift * heavy);
      const j = Math.max(0, -vn * 1.2 / (1 + heavy));
      if (r.driver) r.driver.shift(r, -_hit.nx, -_hit.nz, shift, j);
      else {
        r.s -= shift * along / (r.stretch || 1); r.lat -= shift * across;
        r.v -= along * j; r.latV -= across * j;
        this._place(r);
      }
      if (g.trackBody && g._pickRoute) {
        g.routeProj = g._pickRoute(v.x, v.z);
        g.trackBody.syncContact(g);
      }
      if (vn < 0) {
        // armoured racers are heavier: they shove the player more than they get shoved
        v.vx += _hit.nx * j * heavy; v.vz += _hit.nz * j * heavy;
        if (protectedCar) return true;
        // rival takes the opposite kick: along the road changes its speed, across it its lane
        r.targetLat = r.lat - across * 2 > 3.5 ? LANES[1] : LANES[0];
        if (-vn > 2.5 && g.race && g.race.on && this === g.race && g.skills && g.skills.contact(r, g)) return;
        if (-vn > 2.5 && g.race && g.race.on && this === g.race && g.skills && uBarge(g.skills, g, r)) return;
        if (-vn > 2.5) {
          if (-vn > 6) g._damage(Math.pow(-vn, 1.2) * 0.18, 'rival', -vn);  // racing contact: a hard shove, not a crash
          g._impactFx((v.x + r.x) / 2, r.y + 0.6, (v.z + r.zw) / 2, -vn / 16, _hit.nx, _hit.nz); g.audio.blip('impact', clamp(-vn / 12, 0.2, 0.8));
        }
      }
      return true;
    }
  }
  // sent flying; respawns behind the pack after a few seconds. The knock-down reads the hit: a blow from the side barrel-rolls the car, one from behind or in front
  // flips it end over end; harder hits launch it higher. It then bounces (sparks and torn-off panels at
  // every touchdown), grinds along on its roof or side, and rocks to rest on its wheels or its roof.
  takedown(r, g, label, vx, vz) {
    if (r.mode !== 'down') r.roll = r.pitchA = 0;  // a car already tumbling keeps its attitude; a fresh one starts upright
    r.mode = 'down'; r.downT = 0; vx ??= r.fx * r.v * 0.8;
    vz ??= r.fz * r.v * 0.8; r.wx = vx; r.wz = vz;
    // the hit relative to the car's own motion, split into across and along its heading
    const rx = vx - r.fx * r.v, rz = vz - r.fz * r.v, across = rx * Math.cos(r.psi) - rz * Math.sin(r.psi), along = rx * r.fx + rz * r.fz;
    const hard = Math.min(1, Math.hypot(rx, rz) / 25); r.vy = 8 + hard * 7 + Math.random() * 2.5; r.yOff = 0; const side = Math.abs(across) > Math.abs(along) * 0.7;
    const sa = across >= 0 ? 1 : -1, sl = along >= 0 ? 1 : -1; r.rollV = side ? -sa * (6 + hard * 6 + Math.random() * 2) : (Math.random() - 0.5) * 3;
    r.pitchV = side ? (Math.random() - 0.5) * 2.5 : sl * (5 + hard * 5 + Math.random() * 2); r.spin = (Math.random() - 0.5) * (2 + hard * 4); r.bounces = 0; r.nitro = 0;
    r.flameMat.opacity = 0; r.model.root.rotation.order = 'YXZ';
    // the rigid body starts from the car as it is drawn (on a stunt piece that may be upside down in a loop), keeps any tumble it already has, and gets the blow on top
    if (!r.body) {
      r.body = new RigidBox(0.95, 0.6, 2.25, 1420);
      r.body.onContact = (x, y, z, vn, vt) => { r._land = Math.max(r._land || 0, vn); if (vt > (r._grind || 0)) { r._grind = vt; r._gx = x; r._gy = y; r._gz = z; } };
    }
    const root = r.model.root, bd = r.body, wasDown = r._bodyLive && !bd.sleep;
    if (!wasDown) {
      // Physics may be several steps ahead of the last rendered transform.
      const sp = this._pose(r);
      r.wreckDeck = sp ? wreckDeck(this.net, r.s, r.lat) : null;
      _bv.set(vx, r.vy + (r.hopVy || 0), vz);
      if (sp) {
        this.net.main.sample(r.s, _s);
        const forward = vx * _s.sin + vz * _s.cos, right = vx * _s.nx + vz * _s.nz;
        _bv.copy(sp.T).multiplyScalar(forward).addScaledVector(sp.N, r.vy + (r.hopVy || 0)).addScaledVector(_bw.crossVectors(sp.T, sp.N), right);
      }
      _bq.copy(root.quaternion); _bp.set(0, bd.h.y, 0).applyQuaternion(_bq).add(root.position);
      bd.reset(_bp, _bq, _bv, tumbleSpin(_bq, r.rollV, r.pitchV, r.spin, _bw));
    } else {
      bd.vel.x += vx * 0.5; bd.vel.z += vz * 0.5; bd.vel.y = Math.max(bd.vel.y, r.vy * 0.7); bd.w.add(tumbleSpin(bd.q, r.rollV * 0.5, r.pitchV * 0.5, r.spin * 0.5, _bw));
    }
    r._bodyLive = true; r.driver = null;
    // panels and glass come off with the blow
    if (g.debris && Math.hypot(r.x - g.vehicle.x, r.zw - g.vehicle.z) < 120) g.debris.burst(bd.pos, bd.vel, r.model.mats.paint.color, 0.5 + hard * 0.6, bd.q);
    if (label) g.addToast(`${r.spec.name} ${label}`, 'good');
  }
  _downStep(r, dt, g) {
    r.downT += dt; const near = Math.abs(r.zw - g.vehicle.z) + Math.abs(r.x - g.vehicle.x) < 160; const b = r.body;
    // the wreck is a real rigid body: it lands on a corner, cartwheels, grinds along on its roof and
    // rocks to rest. Off the edge of a stunt piece there is nothing under it: it drops into the clouds
    const net = this.net;
    if (!this._ground)
      this._ground = (x, z) => {
        if (!Number.isFinite(x + z)) return null;
        net.main.project(x, z, _gp); if (net.stuntAt(_gp.z) || net.gapAt(_gp.z)) return null; if (Math.abs(_gp.lateral) > net.main.half + net.main.shoulder + 1.5) return null;
        return _gp.y;
      };
    b.step(dt, this._ground, r.wreckDeck);
    if (!r.wreckDeck) containWreck(net.main,b);
    g.destr?.ambientHits?.(g, null, b);
    // A corner can strike the deck on the first step of the launch. Fold it into the initial hit.
    if (r._land > 3 && r.downT >= .15) {
      const k = Math.min(1, r._land / 14); r.bounces++;
      if (near) g._sparks(b.pos.x, b.pos.y - 0.3, b.pos.z, Math.ceil(k * 8));
      if (near && g.debris && r.bounces < 4 && k > 0.35) g.debris.burst(b.pos, b.vel, r.model.mats.paint.color, k * 0.6, b.q);
      if (near && r.bounces < 4) {
        g.audio.blip('rebound', (0.25 + k * 0.5) / r.bounces);
      }
    }
    r._land = 0;
    // grinding along on the roof or a side: a stream of sparks while it still slides
    if (near && r._grind > 4 && Math.random() < 0.8)
      g.sparks.emit(r._gx + (Math.random() - 0.5) * 0.6, r._gy + 0.05, r._gz + (Math.random() - 0.5) * 0.6, -b.vel.x * 0.3 + (Math.random() - 0.5) * 4, 1 + Math.random() * 3, -b.vel.z * 0.3 + (Math.random() - 0.5) * 4, 0.25 + Math.random() * 0.3, 0.22, -0.25, 1, 1, 0.75, 0.35, 1.3, 11);
    r._grind = 0;
    r.x = b.pos.x; r.zw = b.pos.z; r.wx = b.vel.x; r.wz = b.vel.z;
    net.main.project(r.x, r.zw, _p); r.y = _p.y; r.yOff = Math.max(0, b.pos.y - b.h.y - r.y); const root = r.model.root;
    b.pose(root); if (r.model.contact) r.model.contact.visible = false;
    if (b.pos.y < r.y - 80 || r.downT > 3.2) {
      if (r.out) this._hide(r);
      else this._respawn(r, g);
    }
  }
  _pose(r) {
    const root = r.model.root;
    if (r.driver) {
      const b = r.driver.trackBody;
      root.position.copy(r.driver.position);
      root.quaternion.copy(b.flight ? b.attitude : b.frame.q);
      return b.frame.piece ? b.frame : null;
    }
    root.position.set(r.x, r.y, r.zw); root.rotation.set(-(r.rampPitch || 0), r.psi, 0);
    const sp = stuntPose(this.net, r.s, r.lat, _stPose, r.psi);  // rivals ride the stunt track pieces exactly as the player does
    if (sp) { root.position.set(sp.x, sp.y, sp.z).addScaledVector(sp.N, 0.02 + (r.hop || 0)); root.quaternion.copy(sp.q); }
    return sp;
  }
  _visual(r, dt) {
    const sp = this._pose(r);
    r.model.contact.visible = !sp?.air && !(r.hop > 0);
    const v = r.driver?.vehicle;
    r.wheel = v?.wheelAngle ?? 0;
    r.model.update({ steer: v?.steer || 0, wheelAngle: r.wheel,
      pitch: clamp(-(v?.ax || 0) * 0.002, -0.04, 0.04),
      roll: clamp(-(v?.ay || 0) * 0.003, -0.07, 0.07),
      heave: -(r.driver?.trackBody.compression || 0), brake: !!v?.braking });
    r.flameMat.opacity += ((r.nitro ? 1 : 0) - r.flameMat.opacity) * Math.min(1, dt * 12); const fl = 0.8 + Math.random() * 0.4;
    for (const f of r.flames) f.scale.set(1.5, 1.5, 1.9 * fl);
  }
  shockwave(x, z, rad, g, y = g.pos?.y ?? g.routeProj.y) {
    for (const r of this.list) {
      if (!r.active || r.out || r.mode === 'down' || r.ghostT > 0) continue;
      const pos = r.driver?.position;
      const cx = pos?.x ?? r.x, cy = pos?.y ?? r.y, cz = pos?.z ?? r.zw;
      const dx = cx - x, dy = cy - y, dz = cz - z;
      const distance = Math.hypot(dx, dy, dz);
      if (distance > rad) continue;
      const push = skillImpulse(r, dx, dy, dz).multiplyScalar(14 / (distance || 1));
      this.takedown(r, g, '', push.x + r.fx * r.v * 0.6, push.z + r.fz * r.v * 0.6);
      g._takedownReward(cx, cy, cz, `撞飞 ${r.spec.name}`, 3, true);
    }
  }
  board(b) {  // standings by damage dealt to the truck: [{name, dmg, you, css, down}]
    const cr = (b && b.credit) || [], rows = [{ name: '你', dmg: cr[0] || 0, you: true, css: '#ffb45a', down: false }];
    for (const r of this.list) if (r.active || cr[r.idx + 1]) rows.push({ name: r.spec.name, dmg: cr[r.idx + 1] || 0, you: false, css: r.spec.css, down: r.mode === 'down' });
    rows.sort((a, c) => c.dmg - a.dmg);
    return rows;
  }
}
