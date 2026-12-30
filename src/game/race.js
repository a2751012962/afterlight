// Elimination race: the run is a string of races against a field of six rivals. Every GATE metres there
// is an elimination gate; once all but one of the cars still in the race have crossed it, the one left
// behind is out. Last car standing wins the race, a fresh (faster) field rolls in and the next race starts.
// The player crashing no longer ends a run: falling to last place at a gate does.
// All rivals run vehicle physics. Lane decisions and attacks stay local to the player.
import { canvas, canvasTexture } from '../render/canvas.js';
import * as THREE from 'three';
import { propContact } from './vehicleContact.js';
import { Rivals } from './rivals.js';
import { stuntPose } from '../world/stunts.js';
import { clamp } from '../util.js';
import { onKO, onGate, passiveNewRace, onPass, onHazard, insure } from './passives.js';
import { uHazard, uHazardHit, uAtkGapMul, uLockBonus, uOvertaken, uPass, uRaceStart, uRacerDown, uGate } from './uniques.js';

export const RACE_ROSTER = [
  { name: '夜枭', paint: 0x1f5fd8, rim: 0xd9dde3, rimDark: 0x2a2d33, skill: 1.0, css: '#5b9bff', trait: 'missile' },
  { name: '赤狐', paint: 0xe06a12, rim: 0x2b2b2e, rimDark: 0x111214, skill: 1.05, css: '#ff9a4a', trait: 'missile' },
  { name: '铁砧', paint: 0x2c7a52, rim: 0xc9a24a, rimDark: 0x3a2f18, skill: 0.95, css: '#4fd08e', trait: 'ram' },
  { name: '白鸦', paint: 0xe8e6e0, rim: 0x2b2b2e, rimDark: 0x111214, skill: 1.02, css: '#e8e6e0', trait: 'mine' },
  { name: '紫电', paint: 0x6a2bd0, rim: 0xd9dde3, rimDark: 0x2a2d33, skill: 0.98, css: '#b08aff', trait: 'boost' },
  { name: '金蜂', paint: 0xe0b51a, rim: 0x1a1a1c, rimDark: 0x0c0c0d, skill: 0.92, css: '#ffd23a', trait: 'mine' },
];
export const GATE = 1200;
const LANES = [1.75, 5.25], NEAR = 320; // rendering and local tactics range
const _s = {}, _pose = {}, _hit = {}, _beam = new THREE.Vector3();

function gateMesh() {
  const g = new THREE.Group(), glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.5, 0.18), fog: false });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.6, metalness: 0.4 });
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.7, 8, 0.7).translate(0, 4, 0), dark); post.position.x = sx * 9.6; post.userData.side = sx; g.add(post);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.2, 7.6, 0.74).translate(0, 4, 0), glow); strip.position.x = sx * 9.6 - sx * 0.3; strip.userData.side = sx;
    g.add(strip);
  }
  g.add(new THREE.Mesh(new THREE.BoxGeometry(20, 1.4, 0.8).translate(0, 8.4, 0), dark));
  const c = canvas(1024, 72), x = c.getContext('2d'); x.fillStyle = '#ff5a24'; x.fillRect(0, 0, 1024, 72);  // banner text on the crossbar
  x.fillStyle = '#140805'; x.font = 'bold 52px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('淘汰点 · ELIMINATION', 512, 38); const t = canvasTexture(c);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(19, 1.3), new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(2.2, 2.2, 2.2), fog: false }));
  sign.position.set(0, 8.4, 0.41); g.add(sign); const back = sign.clone(); back.rotation.y = Math.PI;
  back.position.z = -0.41; g.add(back); g.visible = false;
  return g;
}

export class Race extends Rivals {
  constructor(scene, net) {
    super(scene, net, RACE_ROSTER); this.gate = gateMesh(); scene.add(this.gate);
    // rival weapons: missiles chase the player's lane (a late lane change or a jump dodges), mines sit in a lane
    this.hz = []; this.hzPool = { missile: [], mine: [] }; const mGeo = new THREE.CylinderGeometry(0.13, 0.17, 1.3, 8).rotateX(Math.PI / 2);
    const mMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 2.4, 5) }), mineGeo = new THREE.CylinderGeometry(0.55, 0.65, 0.22, 14);
    this.mineMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.6, 4) });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(mGeo, mMat); m.visible = false; scene.add(m); this.hzPool.missile.push(m);
      const n = new THREE.Mesh(mineGeo, this.mineMat); n.visible = false; scene.add(n); this.hzPool.mine.push(n);
    }
    this.num = 0; this.on = false;
  }
  reset() { super.reset(); this.on = false; this.gate.visible = false; this._clearHz(); }
  _clearHz() { this.atkGap = 8; for (const h of this.hz) { h.mesh.visible = false; this.hzPool[h.kind].push(h.mesh); } this.hz.length = 0; }
  get late() { return this.num >= 5 || this.alive <= 3; }
  // ---- rival weapons ----
  _attack(r, dt, g, gap) {
    r.atkCd = (r.atkCd === undefined ? 6 + Math.random() * 6 : r.atkCd) - dt; const tr = r.spec.trait;  // gap = r.s - player z (positive: rival ahead)
    if (g.fall || g.crashSeq || g.wrecked || g.choice || g.run.ghostT > 0 || g.route !== this.net.main ||
        r.mode !== 'race' || r.ghostT > 0 || r.empT > 0 || this.won || Math.abs(gap) > NEAR) {
      r.lockT = r.ramT = 0;
      return;
    }
    const late = this.late;
    const toGate = this.gateZ - g.routeProj.z;
    // A sprint is independent of weapon cooldowns, but can only be spent once per gate.
    if (late && r.sprintGate !== this.gateK && toGate > 0 && toGate <= 320 &&
        gap > -140 && gap < 20 && r.s < this.gateZ) {
      r.sprintGate = this.gateK;
      r.boostT = Math.max(r.boostT, 3.4);
      if (gap < 0) g.feedback.threat = { side: 0, t: 1.4, name: r.spec.name };
    }
    if (r.ramT > 0) r.ramT -= dt;
    if (r.lockT > 0) {
      r.lockT -= dt;
      if (r.lockT <= 0 && gap < -5) this._fire(r, g);
      return;
    }
    if (r.atkCd > 0 || this.atkGap > 0) return;
    const lvl = Math.min(1.25, 0.75 + this.num * 0.12), fired = () => (this.atkGap = ((6.5 - Math.min(3.5, this.num * 0.8)) + Math.random() * 3) * uAtkGapMul(g.skills));
    if (tr === 'missile' && gap < -12 && gap > (late ? -155 : -90)) {
      r.lockLat = g.routeProj.lateral;
      r.lockT = 1.3 + uLockBonus(g.skills); r.atkCd = (11 + Math.random() * 6) / lvl;
      g.addToast(`⚠ ${r.spec.name} ${late ? '追猎导弹' : '导弹'}`, 'bad', '变道/起跳');
      g.say && g.say('lock', '导弹锁定！', 2); g.audio.blip('impact', 0.25); fired();
    } else if (late && tr === 'mine' && gap > -100 && gap < 90) {
      // Mark the current line once. The mine stays there even if the player moves.
      const s = g.routeProj.z + Math.max(55, g.vehicle.speed * 1.5, gap + 8);
      if (this.net.gapAt(s) || !this._spawn('mine', s, g.routeProj.lateral, 0, g, r)) return;
      r.atkCd = (8 + Math.random() * 5) / lvl; fired();
      g.addToast(`⚠ ${r.spec.name} 封路雷`, 'bad', '变道/起跳');
    } else if (tr === 'mine' && gap > 15 && gap < 70) {
      this._spawn('mine', r.s - 3, r.lat, 0, g, r); r.atkCd = (8 + Math.random() * 5) / lvl; fired();
    } else if (tr === 'boost' && gap < -4 && gap > (late ? -110 : -45)) {
      r.boostT = late ? 4 : 2.5; r.atkCd = (12 + Math.random() * 5) / lvl; g.addToast(`${r.spec.name} 突袭`, 'bad'); g.say && g.say('behind', ['身后有人冲上来了！', '后面有车突袭！'], 2);
      g.feedback.threat = { side: 0, t: 1.4, name: r.spec.name }; fired();
    } else if (tr === 'ram' && Math.abs(gap) < 5) {
      r.ramLat = clamp(g.routeProj.lateral, -6.1, 6.1);
      r.ramT = late ? 1.25 : dt; r.laneT = 1.6; r.atkCd = (9 + Math.random() * 5) / lvl;
      if (late) { r.boostT = Math.max(r.boostT, 1.25); fired(); }
      g.addToast(`⚠ ${r.spec.name} 冲撞`, 'bad');
      g.say && g.say('behind', ['小心，它要撞你！', '有人要把你挤出去！'], 2); g.feedback.threat = { side: r.lat < g.routeProj.lateral ? -1 : 1, t: 1.4, name: r.spec.name };
    }
  }
  _fire(r, g) {
    const speed = this.late ? Math.max(r.v + 26, g.vehicle.speed + 40) : r.v + 26;
    const h = this._spawn('missile', r.s + 2, r.lat, speed, g, r);
    if (!h) return;
    h.hunter = this.late;
    // Close shots have too little flight time for homing. Telegraph the
    // target at lock start and steer towards that fixed line only.
    if (h.hunter && g.routeProj.z - h.s < 65) h.aimLat = r.lockLat;
    g.audio.blip('burst', 0.45);
  }
  _spawn(kind, s, lat, v, g, owner = null) {
    const mesh = this.hzPool[kind].pop(); if (!mesh) return;
    const h = { kind, mesh, s, lat, v, owner, life: kind === 'mine' ? 30 : 5 };
    mesh.visible = true; this.hz.push(h);
    return h;
  }
  stepHazards(dt, g) {
    this._hzUpdate(dt, g);
    if (!this.gate.visible) return;
    this._gateContact(g);
    for (const r of this.list) {
      if (!this.gate.visible) break;
      if (!r.active || !r.driver || r.mode === 'down') continue;
      if (this._gateContact(r.driver)) r.driver.publish(r);
    }
  }
  _gateContact(g) {
    const gate = this.gate;
    if (!gate.visible || g.route !== this.net.main || Math.abs(g.routeProj.z - this.gateZ) > 5) return;
    const half = this.net.main.half + 1.4;
    const collides = (x, y, w, h, d) => {
      _beam.set(x, y, 0).applyQuaternion(gate.quaternion).add(gate.position);
      return propContact(g, _beam, gate.quaternion, w, h, d, _hit, true);
    };
    if (collides(0, 8.4, 2 * half + 0.7, 1.4, 0.8) ||
        collides(-half, 4, 0.7, 8, 0.7) || collides(half, 4, 0.7, 8, 0.7)) {
      gate.visible = false;
      _beam.x = g.vehicle.x;
      _beam.y = (g.trackBody.flight || g.trackBody.frame.position).y + 0.9;
      g._breakFrame(_beam, true);
      return true;
    }
  }
  _hzUpdate(dt, g) {
    if (this.atkGap > 0) this.atkGap -= dt;
    const pz = g.routeProj.z, pl = g.routeProj.lateral, onMain = g.route === this.net.main;
    for (let i = this.hz.length - 1; i >= 0; i--) {
      const h = this.hz[i]; h.life -= dt;
      if (h.kind === 'missile') {
        h.s += h.v * dt / (stuntPose(this.net, h.s, h.lat, _pose)?.stretch || 1);
        // Hunters turn faster at range, then fly straight for the last 30 metres.
        if (h.hunter && h.aimLat == null && pz - h.s <= 30) h.committed = true;
        if (onMain && !h.committed) {
          const turn = (h.aimLat != null ? 12 : h.hunter ? 5 : 2.2) * dt;
          h.lat += clamp((h.aimLat ?? pl) - h.lat, -turn, turn);
        }
      }
      const sp = stuntPose(this.net, h.s, h.lat, _pose), lift = h.kind === 'missile' ? 0.9 : 0.12;
      if (sp) {
        h.mesh.position.copy(sp).addScaledVector(sp.N, lift + 0.02);
        h.mesh.quaternion.copy(sp.q);
      } else {
        this.net.main.sample(h.s, _s);
        h.mesh.position.set(_s.x + _s.nx * h.lat, _s.y + lift, h.s + _s.nz * h.lat);
        h.mesh.rotation.set(0, Math.atan2(_s.sin, _s.cos), 0);
      }
      const y = h.mesh.position.y;
      if (h.kind === 'mine') h.mesh.rotateY(h.life * -3);
      let gone = h.life <= 0 || h.s < pz - (h.hunter ? 210 : 120);
      const missile = h.kind === 'missile';
      if (!gone && onMain && Math.abs(h.s - pz) < 5 && Math.abs(h.lat - pl) < 4) {
        const touches = missile
          ? propContact(g, h.mesh.position, h.mesh.quaternion, 0.34, 0.34, 1.3, _hit, true)
          : propContact(g, h.mesh.position, sp?.q || Math.atan2(_s.sin, _s.cos), 1.25, 0.22, 1.25, _hit, true);
        if (!touches) {
          if (missile && !h.dodged && Math.abs(h.s - pz) < 1 && Math.abs(h.lat - pl) < 1.1 && g.air.y > 1.07) {
            h.dodged = true;
            g._xp(10, '空中躲避');
          }
        } else {
          gone = true; g._explodeFx(h.mesh.position.x, y, h.mesh.position.z, g.vehicle.vx * 0.5, g.vehicle.vz * 0.5, true); const shielded = g.run.shield;
          const dodge = g.skills ? uHazard(g.skills, g, h) : null, [dm, slow] = dodge ? [0, false] : g.skills ? onHazard(g.skills) : [1, true];
          if (!dodge && dm > 0 && g.skills) uHazardHit(g.skills, g, h);
          if (dm > 0) g._damage((h.kind === 'missile' ? 16 : 11) * dm, 'weapon', 12); else if (!dodge) g.addToast('免疫', 'good');
          if (!shielded && slow) {
            const k = h.kind === 'missile' ? 0.62 : 0.75; g.vehicle.vx *= k; g.vehicle.vz *= k; g.vehicle.u *= k;
            g.camShake = Math.max(g.camShake || 0, 0.5); g.addToast(h.kind === 'missile' ? '中弹' : '地雷', 'bad');
          }
        }
      } else if (!gone && h.kind === 'missile' && h.s > pz + 3 && !h.dodged) {
        h.dodged = true; gone = true; g._xp(12, '躲开导弹');  // flew past: a dodge
      }
      if (gone) { h.mesh.visible = false; this.hzPool[h.kind].push(h.mesh); this.hz.splice(i, 1); }
    }
  }
  begin(g, num, rolling = false) {  // a new field: the player starts at the back of a rolling grid
    this._clearHz(); if (g.skills) passiveNewRace(g.skills); if (g.skills && g.skills.U) uRaceStart(g.skills, g);
    this.stat = { downs: 0, passes: 0 }; this.num = num; this.on = true; this.active = true;
    this.won = false; this.wonT = 0; const pz = g.routeProj.z; this.startZ = pz;
    this._gateCrossings = null; this.gateK = 1; this.alive = this.list.length + 1; const v0 = rolling ? Math.max(g.vehicle.speed, 25) : 0; const nem = g.progress && g.progress.data.nemesis;
    this.list.forEach((r, i) => {
      r.nemesis = !!nem && r.spec.name === nem;
      r.active = true; r.out = false; r.mode = 'race';
      r.s = pz + 12 + Math.floor(i / 2) * 11 + (rolling ? 20 : 0); r.lat = LANES[i % 2]; r.targetLat = r.lat; r.latV = 0;
      r.outline.castShadow = Math.abs(r.s - pz) < 28;
      r.driver = null; r.falls = 0; r.targetSpeed = null; r.wasAhead = undefined;
      r.empT = r.boostT = r.lockT = r.ramT = r.sprintGate = 0; r.atkCd = undefined; r.passK = r.downK = null;
      r.v = v0; r.nitro = 0; r.ramCool = 0; r.backoff = 0;
      r.rampHeight = r.rampPitch = r.hop = r.hopVy = r.ghostT = 0; r.roofT = r.flownT = null; r._bodyLive = false;
      r.laneT = 2 + Math.random() * 3; r.wheel = 0; r.downT = 0; r.y = 0;
      r.ph = Math.random() * 6.28;
      // each race the field gets quicker; every driver has a personal pace around it
      // tied to the player's own top speed, so a fully upgraded car still has a fight on its hands
      const top = (g.stats ? g.stats.topSpeed : 200) / 3.6;
      // races 1-5 climb fast; after that the field keeps creeping up (+2.5% of your top speed a race, up to
      // race 13) so a long winning streak ends against a pack as quick as your own car
      r.pace = Math.max(34 + Math.min(20, num * 3), top * (0.645 + Math.min(0.16, (num - 1) * 0.045) + Math.min(0.2, Math.max(0, num - 5) * 0.025))) * r.spec.skill;
      r.armor = Math.min(3.5, 1.6 + (num - 1) * 0.5) + Math.min(2, Math.max(0, num - 5) * 0.25);
      // how hard the pack is allowed to chase a runaway leader grows with the race number too
      r.chase = 30 + Math.min(40, Math.max(0, num - 5) * 5); r.model.root.visible = true; r.model.root.rotation.set(0, 0, 0);
      r.targetSpeed = r.pace; this._place(r);
    });
    this._placeGate(); g.addToast(`R${num} 淘汰赛`, 'discover', `${GATE / 1000} km 末位出局`); if (nem && this.list.some((r) => r.nemesis)) g.addToast(`仇敌 ${nem}`, 'bad', '+60 ◆');
    // a standing start gets a 3-2-1 on the grid; a rolling start (next race in the run) goes straight away
    this.countT = rolling ? 0 : 3.6; this.goT = g.time + this.countT; this.countShown = 4;
    if (rolling) {
      g.say && g.say('start', `第 ${num} 场淘汰赛，出发！`, 3); g.rollingLaunch && g.rollingLaunch(); g.feedback.raceBanner = { sub: `RACE ${num}`, text: '淘汰赛 开始', win: false };
    }
  }
  get gateZ() { return this.startZ + GATE * this.gateK; }
  _placeGate() {
    const m = this.net.main, z = this.gateZ;
    // Keep timing and the HUD on gaps and loops. A solid arch there would
    // cut through a second level of the track or hang over empty space.
    if (z > m.z1 - 5 || this.net.gapAt(z) || this.net.stuntsNear(z - 15, z + 15).length) { this.gate.visible = false; return; }
    m.sample(z, _s); this.gate.position.set(_s.x, _s.y, z); this.gate.rotation.y = Math.atan2(_s.sin, _s.cos);
    const w = m.half + 1.4;  // posts stand just outside the paved road
    for (const c of this.gate.children) { const sd = c.userData.side; if (sd) c.position.x = sd * w - (c.geometry.parameters.width < 0.5 ? sd * 0.3 : 0); }
    this.gate.children[4].scale.x = (w * 2 + 0.7) / 20; this.gate.visible = true;
  }
  standings(g) {  // race order: [{name, css, you, gap, out}] sorted front to back
    const pz = g.routeProj.z, rows = [{ name: '你', css: '#ffb45a', you: true, s: pz, out: false }];
    for (const r of this.list) if (!r.out) rows.push({ name: r.spec.name, css: r.spec.css, you: false, s: r.s, out: false, down: r.mode === 'down', nem: r.nemesis });
    rows.sort((a, b) => b.s - a.s);
    return rows;
  }
  takedown(r, g, label, vx, vz) {
    const location = r.driver?.position;
    super.takedown(r, g, label, vx, vz);
    if (this.on && !r.out && g.skills) { onKO(g.skills, g, true, location?.x ?? r.x, location?.z ?? r.zw, r.y); uRacerDown(g.skills, g, r); g.koVoice && g.koVoice(); }
    if (this.on && !r.out && g._xp) {
      // the first takedown of a racer in a gate section is worth a lot, repeats on the same car much less
      const first = r.downK !== this.gateK; r.downK = this.gateK; g._xp(first ? 25 : 6, '击倒');
    }
    if (this.stat) this.stat.downs++;
    if (this.on && Math.hypot(r.x - g.vehicle.x, r.zw - g.vehicle.z) < 35) {
      // the slow-mo shot only for the first knockdown in a while: a takedown every couple of seconds used to turn into a near-constant stutter
      if (g.slowMo(0.3, 0.4, true) !== false) g.hitStop = Math.max(g.hitStop || 0, 0.03);
      g.camShake = Math.max(g.camShake || 0, 0.4);
    }
  }
  playerPlace(g) { const pz = g.routeProj.z; let p = 1; for (const r of this.list) if (!r.out && r.s > pz) p++; return p; }
  update(dt, g) {
    if (!this.on) return;
    if (this.countT > 0) {
      this.countT -= dt; const n = Math.ceil(this.countT);  // on the grid: everyone waits for the lights
      if (n < this.countShown && n >= 1 && n <= 3) { this.countShown = n; g.audio.blip('ui', 1); g.say && g.say('cnt' + n, String(n), 3); }
      if (this.countT <= 0) {
        this.countT = 0; g.audio.blip('burst', 1);
        g.say && g.say('go', '出发！', 3); g.launch && g.launch();  // the big "出发！" call-out is the start signal; the race banner would sit on top of it
      }
      for (const r of this.list) { if (!r.active || r.out) continue; r.v = 0; this._place(r); this._visual(r, dt); }
      return;
    }
    const pz = g.routeProj.z; this._gateCalls(g, pz); const pv = g.vehicle.speed;
    for (const r of this.list) {
      if (!r.active) continue;
      if (r.out) {
        // eliminated: coast to a stop on the shoulder, vanish once well behind the player
        r.targetSpeed = 0; r.targetLat = 6.4;
        if (r.mode === 'down') continue;  // finish the tumble before retiring
        if (r.s < pz - 140 || Math.abs(r.s - pz) > NEAR) { this._hide(r); continue; }
        this._visual(r, dt);
        continue;
      }
      if (r.mode === 'down') { r.lockT = r.ramT = r.boostT = 0; continue; }
      const gap = r.s - pz;
      this._attack(r, dt, g, gap);
      let target = r.pace + Math.sin(g.time * 0.11 + r.ph) * 3;  // pace plus a slow personal rhythm so places swap, and a rubber band that keeps the pack in reach
      // Ease off far ahead and push harder behind a runaway leader.
      if (gap < -60) target = Math.max(target, Math.min(pv * (0.8 + 0.06 * r.spec.skill), target + (r.chase || 30))) + Math.min(20, (-gap - 60) * 0.07);
      if (gap > 90) target -= Math.min(16, (gap - 90) * 0.08);
      if (gap < -3 && gap > -40) target += 4;  // slipstream: a rival sitting right behind the player gets a tow and keeps the pressure on
      if (g.lastStand && gap > 0 && gap < 90) target -= 3;  // and the player gets one too: the pack just ahead of a last-placed player bunches up
      if (this.late && gap < -3) target = Math.max(target, pv + clamp(-gap * 0.12, 3, 10));
      if (r.boostT > 0) {
        r.boostT -= dt;
        target = Math.max(target, this.late ? pv : 0) + 15;
      }
      for (const o of this.list) {  // do not drive through another racer: queue behind it or take the other lane
        if (o === r || !o.active || o.out || o.mode === 'down') continue;
        const d = o.s - r.s;
        if (d > 0 && d < 9 && Math.abs(o.lat - r.targetLat) < 2) { target = Math.min(target, o.v - 0.5); if (r.laneT > 1) r.laneT = 0.3; }
      }
      const far = Math.abs(gap) > NEAR;
      if (!far) {
        r.laneT -= dt; let want = r.targetLat;
        if (r.laneT <= 0) { r.laneT = 3 + Math.random() * 4; want = Math.random() < 0.5 ? LANES[0] : LANES[1]; }
        const blk = this._laneBlocked(r, want, g, 0, 22 + r.v * 0.9);
        if (blk) {
          const other = want < 3.5 ? LANES[1] : LANES[0];
          if (!this._laneBlocked(r, other, g, -6, 22 + r.v * 0.9)) want = other; else if (blk.v !== undefined) target = Math.min(target, blk.v);
        }
        const pl = g.routeProj.lateral;  // the player directly ahead in our lane: go round, or sit behind
        if (r.ramT > 0) want = r.ramLat;
        else if (-gap > -4 && -gap < 18 && Math.abs(pl - want) < 2) {
          const other = want < 3.5 ? LANES[1] : LANES[0];
          if (Math.abs(pl - other) > 2.2) want = other; else target = Math.min(target, pv - 1);
        }
        r.targetLat = want;
      }
      // 电磁脉冲: a jammed car crawls for a few seconds
      if (r.empT > 0) { r.empT -= dt; target = Math.min(target, r.v * 0.6 + 4); }
      r.targetSpeed = Math.max(0, target);
      r.nitro = target > r.v + 5 ? 1 : 0;
      if (far) { r.model.root.visible = false; continue; }
      r.model.root.visible = true;
      if (r.mode !== 'down') this._visual(r, dt);
      r.outline.castShadow = Math.abs(gap) < 28;
    }
    if (this.won) { this.wonT += dt; if (this.wonT > 4) this.begin(g, this.num + 1, true); return; }
    if (!g.wrecked) this._gates(g, pz, dt);
    if (g.wrecked || g.fall || g.crashSeq) return;
    for (const r of this.list) {  // passing a racer charges upgrade energy (once per racer per gate section, so no farming)
      if (r.out || !r.active) continue;
      const ahead = r.s > pz;
      // the place change shows on every pass; the reward below only on the first pass per gate section
      if (r.wasAhead && !ahead && r.mode === 'race' && !g.wrecked) g.feedback.placePop = { n: this.playerPlace(g), up: true, k: (g.feedback.placePop?.k || 0) + 1 };
      if (r.wasAhead && !ahead && r.passK !== this.gateK && r.mode !== 'down') {
        r.passK = this.gateK; g.missions && g.missions.ev('pass'); g._xp(14, '超车');
        if (g.skills) { onPass(g.skills, g); uPass(g.skills, g, r); }
        g.audio && g.audio.blip('swoosh', 0.8);
        if (g.say) {
          const lead = !this.list.some((o) => !o.out && o.active && o !== r && o.s > pz);
          if (lead) g.say('lead', ['你现在领跑！', '冲到第一了！', '领先全场！'], 2); else g.say('pass', ['超车！', '漂亮的超车！', '又超一台！', '甩开了！', '过去了！'], 1);
        }
        this.stat.passes++;
      }
      if (r.wasAhead === false && ahead && r.mode === 'race' && !g.wrecked) {  // a rival coming past the player
        g.skills && uOvertaken(g.skills, g, r); g.feedback.placePop = { n: this.playerPlace(g), up: false, k: (g.feedback.placePop?.k || 0) + 1 };
      }
      r.wasAhead = ahead;
    }
  }
  _gates(g, pz, dt = 1 / 60) {
    const gz = this.gateZ;
    if (this._gateCrossings?.z !== gz) {
      this._gateCrossings = { z: gz, previous: new Map(), last: null, grace: 0 };
    }
    const gate = this._gateCrossings;
    if (!gate.last) {
      // Store route progress until the first crossing. A null entry is a
      // recorded finish even if the car rolls back or its projection jitters.
      let remaining = 0, trailing, latest, latestFraction = -1;
      for (let i = -1; i < this.list.length; i++) {
        const car = i === -1 ? 'you' : this.list[i];
        if (i >= 0 && car.out) continue;
        const prev = gate.previous.get(car);
        if (prev === null) continue;
        const s = i === -1 ? pz : car.s;
        if (s < gz) {
          gate.previous.set(car, s);
          remaining++; trailing = car;
          continue;
        }
        gate.previous.set(car, null);
        // If the final cars cross in one update, rank by time within that
        // frame. The player is considered first on an exact tie.
        const from = prev ?? (gz - GATE);
        const fraction = (gz - from) / (s - from);
        if (fraction >= latestFraction) { latest = car; latestFraction = fraction; }
      }
      if (remaining > 1 || (!remaining && !latest)) return;
      gate.last = remaining ? trailing : latest;
    }
    let lastCar = gate.last;
    if (lastCar === 'you') {
      // The grace period delays the result. Crossing during it cannot
      // change who reached this gate last.
      gate.grace += dt;
      if (gate.grace < 0.35) return;
      if (g.skills && g.skills.insLeft > 0) {  // 保险: the rival in last place goes out instead
        let worst = null;
        for (const r of this.list) if (!r.out && (!worst || r.s < worst.s)) worst = r;
        if (worst && insure(g.skills, g)) lastCar = worst;
        else { g._eliminate(this.alive, this.num); return; }
      } else { g._eliminate(this.alive, this.num); return; }
    }
    if (lastCar) {
      lastCar.out = true; lastCar.nitro = 0; lastCar.flameMat.opacity = 0; this.alive--;
      g.addToast(`${lastCar.spec.name} 出局`, 'good', `剩 ${this.alive}`);
      if (lastCar.nemesis) {  // revenge on the car that knocked you out last run: a bounty, and the grudge is settled
        lastCar.nemesis = false; if (g.progress) g.progress.data.nemesis = null;
        g._bank(60, 'race'); g.run.score += 3000; g.addToast(`复仇 · ${lastCar.spec.name}`, 'discover', '+60 ◆');
        g.say && g.say('revenge', ['复仇成功！', `${lastCar.spec.name}，这次轮到你了！`, '一雪前耻！'], 3);
      }
      if (g.say) { const mp = this.playerPlace(g); g.say('out', mp >= this.alive - 1 && this.alive > 1 ? `${lastCar.spec.name}出局，你险些出局！` : `${lastCar.spec.name}出局，晋级！`, 2); }
      const myPlace = this.playerPlace(g);
      if (this.alive > 1)
        g.feedback.raceBanner = {
          sub: `⚑${this.gateK} · ${lastCar.spec.name} 出局`, text: myPlace >= this.alive - 1 ? `险! ${myPlace}/${this.alive}` : `晋级 ${myPlace}/${this.alive}`,
          win: myPlace < this.alive - 1,
        };
      g.run.raceOut = (g.run.raceOut || 0) + 1; g._xp(20, '晋级');
      if (g.skills) { onGate(g.skills, g, this.num); uGate(g.skills, g); }
    }
    this.gateK++;
    if (this.alive <= 1) { this.won = true; this.wonT = 0; this.gate.visible = false; g._raceWon(this.num); } else this._placeGate();
  }
  _respawn(r) {  // sent flying: respawn where it landed, back to racing from a crawl (the crash cost it the time)
    r.mode = 'race'; r.lat = LANES[Math.random() < 0.5 ? 0 : 1]; r.targetLat = r.lat; r.latV = 0;
    r.driver = null;
    const piece = this.net.stuntAt(r.s), gap = this.net.gapAt(r.s);
    r.s = piece ? piece.z0 - 45 : gap ? gap.z0 - 65 : r.s - 10;
    r.v = piece || gap ? 35 : 8; r.ghostT = 3; r.rampHeight = r.rampPitch = r.hop = r.hopVy = 0; r._bodyLive = false; r.model.root.rotation.set(0, 0, 0);
    this._place(r);
  }
  _gateCalls(g, pz) {  // announcer on the run-in to a gate, only when the player is the one at risk
    const gd = this.gateZ - pz; if (this.won || !(gd > 0) || !g.say) return;
    const mark = gd < 200 ? 200 : gd < 500 ? 500 : 0, id = this.num * 1000 + this.gateK * 10 + (mark === 200 ? 2 : 1); if (!mark || this.gateCall === id) return;
    this.gateCall = id; const place = this.playerPlace(g);
    if (place >= this.alive) g.say('gate' + mark, mark === 500 ? '淘汰点还有五百米，你在最后一名！' : '最后两百米，快超车！', 3);
    else if (place === this.alive - 1 && mark === 200 && this.alive > 2) g.say('gate' + mark, '后车逼近，守住位置！', 2);
  }
  hudInfo(g) {  // dev / HUD helpers
    if (!this.on) return null;
    const pz = g.routeProj.z, rows = this.standings(g), place = rows.findIndex((x) => x.you) + 1, n = rows.length;
    const ahead = place > 1 ? rows[place - 2].s - pz : 0, behind = place < n ? pz - rows[place].s : 0, gd = this.won ? 0 : Math.max(0, this.gateZ - pz);
    const crunch = !this.won && gd < 300 && place >= n - 1 && n > 2;  // final stretch to a gate while in the bottom two: a countdown the HUD shouts about
    let mineD = 0, lockD = 0, lock = false;
    if (!this.won && g.route === this.net.main) {
      for (const h of this.hz) {
        const d = h.s - pz;
        if (h.kind === 'missile' && d < 0 && !h.dodged) lockD = Math.min(lockD || Infinity, -d);
        if (h.kind === 'mine' && d > 0 && d < 220 && Math.abs(h.lat - g.routeProj.lateral) < 1.8)
          mineD = Math.min(mineD || Infinity, d);
      }
      lock = lockD > 0 || this.list.some(r => r.active && !r.out && r.lockT > 0);
    }
    return { crunch, num: this.num, place, n, gate: this.won ? 0 : Math.max(0, this.gateZ - pz), ahead, behind, rows, won: this.won, danger: place === n && !this.won, lock, lockD, mineD };
  }
}
