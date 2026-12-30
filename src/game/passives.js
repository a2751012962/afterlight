// Passive skills: always-on effects that fire by themselves (no key). Skills.update calls passiveUpdate
// every frame; the event hooks (onKO, onGate, onContact, onStall, nearMiss, xpMul, cardCount) are called from game.js / race.js / rivals.js at the matching moments.
import * as THREE from 'three';
import { glowRingGeometry, glowRingMaterial } from '../render/fxrings.js';
import { clamp } from '../util.js';
import { TESLA_EVERY, TESLA_R, DRONE_EVERY, EMP_EVERY } from './skills.js';
import { relativeTarget, skillOrigin, skillTarget, skillImpulse } from './uniques.js';
import { rivalPropContact, trafficPropContact } from './vehicleContact.js';

const SEG = 10;
const point = new THREE.Vector3(), wake = new THREE.Vector3();

export function passiveInit(sk, scene) {
  // lightning bolt for the tesla coil: a jittered polyline redrawn on each zap
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 1) * 3), 3));
  sk.bolt = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: new THREE.Color(2.5, 3.5, 6), fog: false })); sk.bolt.frustumCulled = false; sk.bolt.visible = false;
  scene.add(sk.bolt); sk.boltT = 0;
  // wingman drone and its tracer
  sk.droneMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 3.2, 2.2) })); sk.droneMesh.visible = false;
  scene.add(sk.droneMesh); const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  sk.tracer = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: new THREE.Color(1, 4, 2.5), fog: false })); sk.tracer.frustumCulled = false; sk.tracer.visible = false;
  scene.add(sk.tracer); sk.tracerT = 0;
  // EMP ring
  sk.ring = new THREE.Mesh(glowRingGeometry(96).rotateX(-Math.PI / 2), glowRingMaterial(new THREE.Color(0.5, 1.1, 3))); sk.ring.visible = false; scene.add(sk.ring);
  sk.ringT = 0;
}

export function passiveReset(sk) {
  sk.teslaT = 0; sk.springCd = 0; sk.windLeft = sk.lv.secondwind || 0; sk.draftT = 0;
  sk.drafting = false; sk.flameCd = new Map(); sk.racerKO = false; sk.dj = false;
  sk.droneT = 0; sk.empT = 0; sk.launchCd = 0; sk.panicCd = 0;
  sk.chaining = false; sk.insLeft = sk.lv.insurance || 0; if (sk.bolt) sk.bolt.visible = false; if (sk.droneMesh) sk.droneMesh.visible = false;
}
// a new race: per-race charges come back
export function passiveNewRace(sk) { sk.windLeft = sk.lv.secondwind || 0; }

export function zap(sk, g, x, y, z) {
  const v = skillOrigin(g), a = sk.bolt.geometry.attributes.position, y0 = v.y + 1.2;
  for (let i = 0; i <= SEG; i++) {
    const t = i / SEG, j = i === 0 || i === SEG ? 0 : 1.1;
    a.setXYZ(i, v.x + (x - v.x) * t + (Math.random() - 0.5) * j, y0 + (y + 0.8 - y0) * t + (Math.random() - 0.5) * j, v.z + (z - v.z) * t + (Math.random() - 0.5) * j);
  }
  a.needsUpdate = true; sk.bolt.visible = true; sk.boltT = 0.16; g._sparks(x, y + 0.8, z, 20);
  g.audio.blip('burst', 0.5);
}

export function passiveUpdate(sk, dt, g, ctl = {}) {
  const lv = sk.lv, v = g.vehicle, r = g.run, cap = g.stats.nitroCap;
  const race = g.race && g.race.on ? g.race : null, onMain = g.route === g.net.main, pz = g.routeProj.z, pl = g.routeProj.lateral;
  sk.racerKO = false;
  if (sk.boltT > 0) { sk.boltT -= dt; if (sk.boltT <= 0) sk.bolt.visible = false; }
  if (sk.tracerT > 0) { sk.tracerT -= dt; if (sk.tracerT <= 0) sk.tracer.visible = false; }
  if (sk.ringT > 0) {
    sk.ringT -= dt; const k = 1 - sk.ringT / 0.45; sk.ring.scale.setScalar(4 + k * sk.ringR); sk.ring.material.opacity = 1 - k;
    sk.ring.position.set(v.x, g.pos.y + 0.6, v.z); if (sk.ringT <= 0) sk.ring.visible = false;
  }
  wave2(sk, dt, g, ctl, race); if (g.wrecked) return;
  // ---- 电弧线圈: periodic zap on the nearest racer (or a traffic car when no racer is close) ----
  if (lv.tesla) {
    sk.teslaT += dt;
    if (sk.teslaT >= TESLA_EVERY[lv.tesla - 1]) {
      const R = TESLA_R[lv.tesla - 1], hits = [];
      if (race)
        for (const o of race.list) {
          if (!o.active || o.out || o.mode === 'down' || !o.model.root.visible) continue;
          const d = skillTarget(o, point).distanceTo(skillOrigin(g)); if (d < R) hits.push({ d, o });
        }
      hits.sort((a, b) => a.d - b.d); const n = sk.syn('storm') ? 2 : 1;
      if (hits.length) {
        sk.teslaT = 0;
        for (const h of hits.slice(0, n)) {
          if (h.o.mode === 'down') continue;
          const { x, y, z } = skillTarget(h.o, point);
          zap(sk, g, x, y, z); race.takedown(h.o, g, '被电弧击中', h.o.fx * h.o.v * 0.4, h.o.fz * h.o.v * 0.4);
          g._takedownReward(x, y, z, `电弧 · ${h.o.spec.name}`, 2, true);
        }
      } else {
        let best = null, bd = R;
        for (const c of g.traffic.cars) { if (c.taken || c.crashed) continue; const d = skillTarget(c, point).distanceTo(skillOrigin(g)); if (d < bd && d > 4) { bd = d; best = c; } }
        if (best) {
          const { x, y, z } = skillTarget(best, point);
          sk.teslaT = 0; zap(sk, g, x, y, z); g.traffic.launch(best, 0, 0, 7, (Math.random() - 0.5) * 3, (Math.random() < 0.5 ? -1 : 1) * 4, 0);
          g._takedownReward(x, y, z, '电弧', 1, true, best);
        }
      }
    }
  }
  // ---- 烈焰尾迹: nitro flame knocks out whatever tailgates ----
  if (lv.flamewake && g.air.y <= 0 && !g.trackBody.flight && (g.nitroOn || g.burstT > 0)) {
    const len = 10 + lv.flamewake * 6, { q, position } = g.trackBody.frame;
    wake.set(0, 0.4, -(len + 2) / 2).applyQuaternion(q).add(position);
    if (race)
      for (const o of race.list) {
        if (!o.active || o.out || o.mode === 'down' || !o.model.root.visible) continue;
        if (!(o.ghostT > 0) && !(sk.flameCd.get(o) > g.time) && rivalPropContact(g, o, wake, q, 2, 0.8, len - 2)) {
          const { x, y, z } = skillTarget(o, point);
          sk.flameCd.set(o, g.time + 4); race.takedown(o, g, '被尾焰掀飞', o.fx * o.v * 0.3, o.fz * o.v * 0.3); g._takedownReward(x, y, z, `尾焰 · ${o.spec.name}`, 2, true);
        }
      }
    for (const c of g.traffic.cars) {
      if (c.taken || c.crashed || !trafficPropContact(c, wake, q, 2, 0.8, len - 2)) continue;
      const { x, y, z } = skillTarget(c, point);
      g.traffic.launch(c, c.vx || 0, c.vz || 0, 6, (Math.random() - 0.5) * 3, (Math.random() < 0.5 ? -1 : 1) * 4, 0); g._takedownReward(x, y, z, '尾焰', 1, true, c);
    }
  }
  // ---- 自动弹簧: hop over a car about to be hit ----
  if (sk.springCd > 0) sk.springCd -= dt;
  if (lv.springs && sk.springCd <= 0 && g.air.y <= 0 && v.speed > 12) {
    const look = 6 + v.speed * 0.18;
    for (const c of g.traffic.cars) {
      if (c.taken || c.crashed) continue;
      const { x, y, z } = relativeTarget(g, c, point);
      if (z < 2.5 || z > look || Math.abs(x) > 1.8 || y >= 1.14 || y + c.T.h <= 0) continue;
      const cv = c.free ? Math.hypot(c.vx || 0, c.vz || 0) : c.v * Math.cos(c.psi - v.psi); if (v.speed - cv < 6) continue;
      g.air.vy = 9.5; g.air.y = 0.01; g.air.t = 0; g.air.t0 = g.time;
      sk.springCd = (lv.springs === 1 ? 9 : 6) * (sk.syn('acrobat') ? 0.5 : 1); g.addToast('自动弹簧', 'near'); g.audio.blip('burst', 0.5);
      break;
    }
  }
  // ---- 空中特技 ----
  if (lv.airtime && g.air.y > 0.6) {
    const k = lv.airtime * 6 * (sk.syn('acrobat') ? 2 : 1); r.score += k * 40 * dt * g._mult(); g._xp(k * dt);
    r.durability = Math.min(g.stats.durability, r.durability + k * 0.8 * dt);
  }
  // ---- 尾流: tow behind a car ----
  let tow = false;
  if (lv.draft && v.speed > 15 && g.air.y <= 0) {
    for (const c of g.traffic.cars) {
      if (c.taken || c.crashed || c.route !== g.route || c.driver?.trackBody.flight || c.yOff > 0.5) continue;
      const d = c.zr - pz;
      if (d > 4 && d < 30 && Math.abs(c.l - pl) < 1.6) { tow = true; break; }
    }
    if (!tow && race && onMain)
      for (const o of race.list) {
        if (!o.active || o.out || o.mode === 'down') continue;
        const d = o.s - pz;
        if (d > 4 && d < 30 && Math.abs(o.lat - pl) < 1.6) { tow = true; break; }
      }
  }
  if (tow) { sk.draftT += dt; r.nitro = Math.min(cap, r.nitro + lv.draft * 6 * dt); } else {
    if (sk.drafting && sk.draftT > 1 && sk.syn('slingshot')) {  // 弹弓超车: pulling out of a tow held for a second slingshots the car past
      const fx = Math.sin(v.psi), fz = Math.cos(v.psi); v.vx += fx * 6; v.vz += fz * 6;
      g.padT = Math.max(g.padT, 0.7); g.addToast('弹弓超车', 'near'); g.audio.blip('pad', 0.7);
    }
    sk.draftT = 0;
  }
  sk.drafting = tow; const basePow = g.stats.params.power; v.p.power = tow ? basePow * (1 + 0.08 * lv.draft) : basePow;
  // ---- 红线 ----
  if (lv.redline && g.speedKmh >= 200) { g._xp(lv.redline * 3 * dt); r.score += lv.redline * 60 * dt * g._mult(); }
}

function aliveRacers(race) { return race ? race.list.filter((o) => o.active && !o.out && o.mode !== 'down' && o.model.root.visible) : []; }

function wave2(sk, dt, g, ctl, race) {
  const lv = sk.lv, v = g.vehicle, r = g.run, fx = Math.sin(v.psi);
  const fz = Math.cos(v.psi);
  // ---- 无人僚机 ----
  sk.droneMesh.visible = !!lv.drone && !g.wrecked;
  if (lv.drone) {
    const a = g.time * 2.4, dx = Math.cos(a) * 2.2, dz = Math.sin(a) * 2.2;
    sk.droneMesh.position.set(v.x + dx, g.pos.y + g.air.y + 2.4 + Math.sin(g.time * 5) * 0.15, v.z + dz); sk.droneMesh.rotation.y += dt * 4; sk.droneT += dt;
    if (sk.droneT >= DRONE_EVERY[lv.drone - 1] && !g.wrecked) {
      const tg = aliveRacers(race) .map((o) => { const ox = o.x - v.x; const oz = o.zw - v.z; return { o, d: Math.hypot(ox, oz), along: ox * fx + oz * fz }; })
        .filter((t) => t.along > 3 && t.d < 70)
        .sort((a2, b) => a2.d - b.d)
        .slice(0, sk.syn('swarm') ? 2 : 1);
      if (tg.length) {
        sk.droneT = 0;
        for (const t of tg) {
          const p = sk.tracer.geometry.attributes.position; p.setXYZ(0, sk.droneMesh.position.x, sk.droneMesh.position.y, sk.droneMesh.position.z);
          p.setXYZ(1, t.o.x, t.o.y + 0.8, t.o.zw); p.needsUpdate = true; sk.tracer.visible = true; sk.tracerT = 0.12;
          race.takedown(t.o, g, '被僚机击落', t.o.fx * t.o.v * 0.4, t.o.fz * t.o.v * 0.4); g._takedownReward(t.o.x, t.o.y, t.o.zw, `僚机 · ${t.o.spec.name}`, 2, true);
        }
        g.audio.blip('burst', 0.4);
      }
    }
  }
  if (g.wrecked) return;
  // ---- 电磁脉冲 ----
  if (lv.emp) {
    sk.empT += dt; const R = lv.emp === 1 ? 35 : 50;
    if (sk.empT >= EMP_EVERY[lv.emp - 1]) {
      const near = aliveRacers(race).filter((o) => Math.hypot(o.x - v.x, o.zw - v.z) < R);
      if (near.length) {
        sk.empT = 0; sk.ring.visible = true; sk.ringT = 0.45; sk.ringR = R;
        g._flash('rgba(110,170,255,0.35)', 0.35); g.audio.blip('impact', 0.5);
        for (const o of near) {
          if (sk.syn('blackout')) { race.takedown(o, g, '断电瘫痪', o.fx * o.v * 0.3, o.fz * o.v * 0.3); g._takedownReward(o.x, o.y, o.zw, `断电 · ${o.spec.name}`, 2, true); } else {
            o.v *= 0.55; o.nitro = 0; o.boostT = 0; o.empT = 3;
          }
        }
        g.addToast(`电磁脉冲 · 命中 ${near.length} 台`, 'good');
      }
    }
  }
  // ---- 空中推进 ----
  if (lv.airdash && g.air.y > 0.5) { const add = (lv.airdash * 12) / 3.6; v.vx += fx * add * dt; v.vz += fz * add * dt; }
  // ---- 弹射起步 ----
  if (sk.launchCd > 0) sk.launchCd -= dt;
  if (lv.launch && sk.launchCd <= 0 && v.speed < 60 / 3.6 && v.speed > 0.5 && ctl.throttle > 0.5 && !(g.stallT > 0)) {
    const add = (lv.launch === 1 ? 45 : 65) / 3.6; v.vx += fx * add; v.vz += fz * add; g.padT = Math.max(g.padT, 0.8);
    sk.launchCd = 8; g.addToast('弹射起步', 'near'); g.audio.blip('pad', 0.8); g.camShake = Math.max(g.camShake || 0, 0.25);
  }
  // ---- 应急护盾 ----
  if (sk.panicCd > 0) sk.panicCd -= dt;
  if (lv.panic && sk.panicCd <= 0 && !r.shield && r.durability < g.stats.durability * 0.3) {
    r.shield = true; sk.panicCd = lv.panic === 1 ? 25 : 16; g.addToast('应急护盾', 'good'); g.audio.blip('pickup', 0.8);
  }
  // ---- 王者之心 ----
  if (lv.crown && race && g.hud && g.hud.race && g.hud.race.place === 1 && !race.won) g._xp(lv.crown * 2 * (sk.syn('champion') ? 2 : 1) * dt);
}

export function onLand(sk, g, t) {  // landed after airtime t: 落地加速 / 践踏
  const lv = sk.lv, v = g.vehicle;
  if (lv.landing && t > 0.5) {
    const add = ((lv.landing * 15) / 3.6) * (sk.syn('comet') ? 2 : 1); v.vx += Math.sin(v.psi) * add; v.vz += Math.cos(v.psi) * add; g.padT = Math.max(g.padT, 0.6);
    g.addToast('落地加速', 'near'); g.audio.blip('pad', 0.6);
  }
  if (lv.stomp && t > 0.3 && g.race && g.race.on) {
    const R = lv.stomp === 1 ? 8 : 12, origin = skillOrigin(g);
    for (const o of aliveRacers(g.race)) {
      // Stomp travels along the supporting deck. An airborne rival or
      // the opposite side of a loop cannot receive the ground impact.
      const body = o.driver?.trackBody;
      if (o.mode === 'down' || o.ghostT > 0 || body?.flight || o.hop > 0) continue;
      if (body && g.trackBody && body.frame.N.dot(g.trackBody.frame.N) <= 0) continue;
      const { x, y, z } = skillTarget(o, point);
      if (point.distanceToSquared(origin) > R * R) continue;
      const push = skillImpulse(o, x - origin.x, y - origin.y, z - origin.z);
      g.race.takedown(o, g, '被践踏震飞', push.x * 2, push.z * 2);
      g._takedownReward(x, y, z, `践踏 · ${o.spec.name}`, 2, true);
    }
  }
}

function chainBlast(sk, g, x, z, y) {  // a knocked-out car blows up: 连锁爆炸
  const l = sk.lv.chain; if (!l || sk.chaining || x === undefined) return;
  y ??= skillOrigin(g).y;
  sk.chaining = true; const R = (l === 1 ? 10 : 15) * (sk.syn('demolition') ? 1.5 : 1); g._explodeFx(x, y, z, 0, 0, false);
  if (g.race && g.race.on)
    for (const o of aliveRacers(g.race)) {
      const p = skillTarget(o, point);
      if (o.mode === 'down' || Math.hypot(p.x - x, p.y - y, p.z - z) > R) continue;
      g.race.takedown(o, g, '被连爆波及', (p.x - x) * 1.5, (p.z - z) * 1.5); g._takedownReward(p.x, p.y, p.z, `连锁 · ${o.spec.name}`, 2, true);
    }
  for (const c of g.traffic.cars) {
    if (c.taken || c.crashed) continue;
    const p = skillTarget(c, point), d = Math.hypot(p.x - x, p.y - y, p.z - z); if (d > R || d < 0.5) continue;
    const push = skillImpulse(c, p.x - x, p.y - y, p.z - z).multiplyScalar(9 / d);
    g.traffic.launch(c, push.x, push.z, 7, (Math.random() - 0.5) * 3, (Math.random() < 0.5 ? -1 : 1) * 4, 0);
    g._takedownReward(p.x, p.y, p.z, '连锁', 1, true, c);
  }
  sk.chaining = false;
}
// passed a racer
export function onPass(sk, g) { const l = sk.lv.vortex; if (!l) return; g.run.nitro = Math.min(g.stats.nitroCap, g.run.nitro + l * 12); }
// rival missile / mine hit: returns [damage multiplier, keep the speed loss]
export function onHazard(sk) { const l = sk.lv.reactive || 0; if (sk.syn('bulwark')) return [0, false]; return [l ? 0.5 : 1, l < 2]; }

export function insure(sk, g) {  // the player is about to be eliminated: 保险 sends the last rival out instead
  if (!(sk.insLeft > 0)) return false;
  sk.insLeft--; g.addToast('保险理赔 · 对手顶替', 'good', sk.insLeft ? `剩余 ${sk.insLeft} 次` : '保险已用完');
  return true;
}

export function shardMul(sk) { return 1 + (sk.lv.scavenger || 0); }
export function onUpgradeToken(sk, g) { if (sk.lv.scavenger) g._xp(sk.lv.scavenger * 20, '拾荒'); }
export function onRaceWon(sk, g, num) {
  const l = sk.lv.streak; if (!l) return;
  g._bank(l * 60 * num); g._xp(l * 50, '连胜'); g.addToast('连胜奖励', 'pickup', `+${l * 60 * num} ◆`);
}
export function chainGrace(sk) { return (sk.lv.rhythm || 0) * 2; }
export function trafficDamageMul(sk) { return 1 - (sk.lv.chassis || 0) * 0.2; }
// ---------------- event hooks ----------------
// any takedown credited to the player. Racer takedowns arrive twice for missiles/rams (race.takedown, then
// the reward call): the racer flag makes the second call a no-op for the per-takedown effects.
export function onKO(sk, g, racer, x, z, y) {
  if (!racer && sk.racerKO) { sk.racerKO = false; return; }
  chainBlast(sk, g, x, z, y); const lv = sk.lv;
  // A nested blast can award other cars first. Suppress only this racer's
  // second call once all of those rewards have been processed.
  if (racer) sk.racerKO = true;
  if (lv.salvage) { const heal = (1 + lv.salvage * 4) * (sk.syn('juggernaut') ? 2 : 1); g.run.durability = Math.min(g.stats.durability, g.run.durability + heal); }
  if (racer && lv.bounty) { const coins = lv.bounty * 20 * (sk.syn('tycoon') ? 1.5 : 1); g._bank(coins); g.addToast('赏金', 'pickup', `+${Math.round(coins)} ◆`); }
}

export function onGate(sk, g, num) {
  const l = sk.lv.interest; if (!l) return;
  const coins = l * 15 * num * (sk.syn('tycoon') ? 1.5 : 1); g._bank(coins); g._xp(l * 15, '复利'); g.addToast('复利', 'pickup', `+${Math.round(coins)} ◆`);
}

export function onContact(sk, g, rv) {  // a racer barged into the player: 反击装甲 may throw it off
  const l = sk.lv.thorns; if (!l || Math.random() > l * 0.5) return false;
  g.race.takedown(rv, g, '被反甲弹飞', rv.fx * rv.v * 0.4, rv.fz * rv.v * 0.4); g._takedownReward(rv.x, rv.y, rv.zw, `反击 · ${rv.spec.name}`, 2, true);
  return true;
}

export function onStall(sk, g) {  // durability ran out: 紧急重启 spends a charge instead of stalling
  if (!(sk.windLeft > 0)) return false;
  sk.windLeft--; g.run.durability = g.stats.durability; g.addToast('紧急重启', 'good', sk.windLeft ? `剩余 ${sk.windLeft} 次` : '本场已用完'); g.audio.blip('pickup', 0.9);
  return true;
}

export function nearMissNitro(sk) { return 1 + (sk.lv.daredevil || 0) * 0.5; }
export function nearMissXp(sk) { return (sk.lv.daredevil || 0) * 5; }
export function xpMul(sk) { return 1 + (sk.lv.surge || 0) * 0.2; }
export function cardCount(sk) { return 3 + (sk.lv.lucky || 0); }
export function magnetR(sk) { const l = sk.lv.magnet || 0; return l === 0 ? 0 : l === 1 ? 6 : 10; }
export { clamp };
