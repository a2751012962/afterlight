// In-run skills. Upgrade tokens on the road open a pick of three cards; picks stack into builds:
// attack (missiles, ram spikes, mines), flight (jump, glide, landing slam), speed (turbo, nitro tank,
// drift charge) and guard (armour, shield generator, nano repair). Skills last for the run only.
import * as THREE from 'three';
import { weaponContact } from './vehicleContact.js';
import { stuntPose } from '../world/stunts.js';
import { clamp } from '../util.js';
import { passiveInit, passiveReset, passiveUpdate, cardCount, onContact, onLand } from './passives.js';
import { UNIQ, USYN, uBind, uInit, uReset, uUpdate, uLand, uMissileHit, uFly, relativeTarget, skillTarget, skillImpulse } from './uniques.js';

export const TREES = {
  attack: { name: '攻击', css: '#ff5a3c' }, flight: { name: '飞行', css: '#5ec8ff' }, speed: { name: '极速', css: '#ffd23a' }, guard: { name: '防护', css: '#7be06a' },
  fortune: { name: '运势', css: '#c59bff' },
};
const MISSILE_RELOAD = [12, 10, 8], SPIKE_KMH = [130, 110, 90], MINE_EVERY = [9, 7, 5], JUMP_CD = [6, 4.5, 3];
const SLAM_R = [22, 34], SHIELD_EVERY = [22, 14];
export const TESLA_EVERY = [7, 5.5, 4];
export const TESLA_R = [30, 36, 42];
export const DRONE_EVERY = [6, 4.5, 3];
export const EMP_EVERY = [16, 11];
export const SKILLS = {
  missile: { tree: 'attack', name: '追踪导弹', max: 3, key: 'Q', desc: (l) => `Q 发射 · 弹仓 ${l} · 装填 ${MISSILE_RELOAD[l - 1]}s${l === 3 ? ' · 齐射 2' : ''}` },
  spikes: { tree: 'attack', name: '冲撞尖刺', max: 3, desc: (l) => `${SPIKE_KMH[l - 1]}+ 撞飞 · 自伤 -${l * 15}%` },
  mines: { tree: 'attack', name: '尾部地雷', max: 3, desc: (l) => `每 ${MINE_EVERY[l - 1]}s 布雷` },
  jump: { tree: 'flight', name: '弹射跳跃', max: 3, key: 'E', desc: (l) => `E 起跳 · 冷却 ${JUMP_CD[l - 1]}s` },
  glide: { tree: 'flight', name: '滑翔翼', max: 2, req: 'jump', desc: (l) => `滞空 +${l * 45}% · 空中充能 ${l * 14}` },
  slam: { tree: 'flight', name: '落地冲击', max: 2, req: 'jump', desc: (l) => `落地震飞 ${SLAM_R[l - 1]} m` },
  turbo: { tree: 'speed', name: '涡轮增压', max: 3, desc: (l) => `功率 +${l * 10}%` }, tank: { tree: 'speed', name: '氮气扩容', max: 3, desc: (l) => `容量 +${l * 25}% · 加满` },
  drift: { tree: 'speed', name: '漂移充能', max: 2, desc: (l) => `漂移充能 ${l * 12}/s` }, armor: { tree: 'guard', name: '强化装甲', max: 3, desc: (l) => `伤害 -${l * 20}%` },
  shield: { tree: 'guard', name: '护盾发生器', max: 2, desc: (l) => `每 ${SHIELD_EVERY[l - 1]}s 护盾` },
  repair: { tree: 'guard', name: '纳米修复', max: 2, desc: (l) => `回复 ×${l + 2} · 2s 起` },
  // ---- passives ----
  tesla: { tree: 'attack', name: '电弧线圈', max: 3, passive: true, desc: (l) => `每 ${TESLA_EVERY[l - 1]}s 电击 ${TESLA_R[l - 1]} m` },
  thorns: { tree: 'attack', name: '反击装甲', max: 2, passive: true, desc: (l) => `被撞 ${l * 50}% 弹飞` },
  flamewake: { tree: 'attack', name: '烈焰尾迹', max: 2, passive: true, desc: (l) => `尾焰 ${10 + l * 6} m 掀飞` },
  springs: { tree: 'flight', name: '自动弹簧', max: 2, passive: true, desc: (l) => `自动避撞 · 冷却 ${l === 1 ? 9 : 6}s` },
  airtime: { tree: 'flight', name: '空中特技', max: 2, passive: true, desc: (l) => `滞空 +${l * 6}/s · 回血` },
  doublejump: { tree: 'flight', name: '二段跳', max: 1, req: 'jump', desc: () => '空中再按 E' },
  draft: { tree: 'speed', name: '尾流', max: 3, passive: true, desc: (l) => `跟车 · 功率 +${l * 8}% · 充能 ${l * 6}/s` },
  daredevil: { tree: 'speed', name: '惊险大师', max: 3, passive: true, desc: (l) => `擦身氮气 ×${1 + l * 0.5} · 能量 +${l * 5}` },
  redline: { tree: 'speed', name: '红线', max: 2, passive: true, desc: (l) => `200+ · 能量 ${l * 3}/s` },
  salvage: { tree: 'guard', name: '废料回收', max: 3, passive: true, desc: (l) => `击倒回血 ${1 + l * 4}` },
  secondwind: { tree: 'guard', name: '紧急重启', max: 2, passive: true, desc: (l) => `免熄火 ×${l}/场` },
  magnet: { tree: 'guard', name: '磁力场', max: 2, passive: true, desc: (l) => `吸碎晶 ${l === 1 ? 6 : 10} m` },
  bounty: { tree: 'fortune', name: '赏金猎人', max: 3, passive: true, desc: (l) => `击倒 +${l * 20} ◆` },
  surge: { tree: 'fortune', name: '能量涌动', max: 3, passive: true, desc: (l) => `能量 +${l * 20}%` },
  lucky: { tree: 'fortune', name: '幸运星', max: 2, passive: true, desc: (l) => `${l * 30}% 双技能` },
  // ---- passives, second wave ----
  drone: { tree: 'attack', name: '无人僚机', max: 3, passive: true, desc: (l) => `僚机 · 每 ${DRONE_EVERY[l - 1]}s 击落` },
  emp: { tree: 'attack', name: '电磁脉冲', max: 2, passive: true, desc: (l) => `每 ${EMP_EVERY[l - 1]}s 脉冲 ${l === 1 ? 35 : 50} m · 减速` },
  chain: { tree: 'attack', name: '连锁爆炸', max: 2, passive: true, desc: (l) => `击倒爆炸 ${l === 1 ? 10 : 15} m` },
  airdash: { tree: 'flight', name: '空中推进', max: 2, passive: true, desc: (l) => `空中加速 +${l * 12}/s` },
  landing: { tree: 'flight', name: '落地加速', max: 2, passive: true, desc: (l) => `落地冲刺 +${l * 15}` },
  stomp: { tree: 'flight', name: '践踏', max: 2, passive: true, desc: (l) => `落地震飞 ${l === 1 ? 8 : 12} m` },
  launch: { tree: 'speed', name: '弹射起步', max: 2, passive: true, desc: (l) => `<60 弹射 +${l === 1 ? 45 : 65} · 冷却 8s` },
  corner: { tree: 'speed', name: '过弯大师', max: 3, passive: true, desc: (l) => `抓地 +${l * 5}%` },
  vortex: { tree: 'speed', name: '涡流', max: 2, passive: true, desc: (l) => `超车充能 ${l * 12}` },
  rhythm: { tree: 'speed', name: '节奏大师', max: 2, passive: true, desc: (l) => `连击 +${l * 2}s` },
  chassis: { tree: 'guard', name: '重型底盘', max: 3, passive: true, desc: (l) => `撞车伤害 -${l * 20}%` },
  panic: { tree: 'guard', name: '应急护盾', max: 2, passive: true, desc: (l) => `<30% 护盾 · 冷却 ${l === 1 ? 25 : 16}s` },
  reactive: { tree: 'guard', name: '反应装甲', max: 2, passive: true, desc: (l) => `弹雷伤害 -50%${l === 2 ? ' · 免减速' : ''}` },
  insurance: { tree: 'fortune', name: '保险', max: 2, passive: true, desc: (l) => `免淘汰 ×${l}` },
  scavenger: { tree: 'fortune', name: '拾荒者', max: 2, passive: true, desc: (l) => `碎晶 ×${l + 1} · 道具能量 +${l * 20}` },
  streak: { tree: 'fortune', name: '连胜', max: 2, passive: true, desc: (l) => `夺冠 +${l * 60}◆×场 · 能量 +${l * 50}` },
  crown: { tree: 'fortune', name: '王者之心', max: 2, passive: true, desc: (l) => `第一 · 能量 ${l * 2}/s` },
  interest: { tree: 'fortune', name: '复利', max: 2, passive: true, desc: (l) => `过关 +${l * 15}◆×场 · 能量 +${l * 15}` },
};
Object.assign(SKILLS, UNIQ); uBind(SKILLS); const CASH = { tree: null, name: '奖金', desc: () => '◆ +200' };
export const SYNERGY = {  // cross-tree resonances: owning both skills of a pair unlocks a stronger combined effect
  meteor: { a: 'jump', b: 'spikes', name: '陨石坠击', desc: '砸车即撞飞' }, cluster: { a: 'missile', b: 'mines', name: '集束弹头', desc: '导弹 +1' },
  perpetual: { a: 'drift', b: 'turbo', name: '氮气永动', desc: '漂移充能 ×2' }, fortress: { a: 'shield', b: 'armor', name: '移动堡垒', desc: '护盾 ×2 · 破盾震飞' },
  skywalk: { a: 'glide', b: 'tank', name: '天行者', desc: '空中充能 ×2' }, storm: { a: 'tesla', b: 'flamewake', name: '连锁闪电', desc: '电击 ×2' },
  acrobat: { a: 'springs', b: 'airtime', name: '杂技演员', desc: '特技 ×2 · 弹簧 ½' }, tycoon: { a: 'bounty', b: 'interest', name: '大亨', desc: '赏金/复利 ×1.5' },
  juggernaut: { a: 'thorns', b: 'salvage', name: '无畏战车', desc: '回收 ×2' }, slingshot: { a: 'draft', b: 'daredevil', name: '弹弓超车', desc: '出尾流爆发' },
  swarm: { a: 'drone', b: 'missile', name: '蜂群', desc: '僚机 ×2' }, blackout: { a: 'emp', b: 'tesla', name: '全城断电', desc: '脉冲击倒' },
  comet: { a: 'landing', b: 'airdash', name: '彗星', desc: '落地冲刺 ×2' }, bulwark: { a: 'chassis', b: 'reactive', name: '铁壁', desc: '免疫弹雷' },
  champion: { a: 'streak', b: 'crown', name: '卫冕', desc: '王者 ×2' }, demolition: { a: 'chain', b: 'chassis', name: '拆迁队', desc: '爆炸 +50%' },
};
Object.assign(SYNERGY, USYN);

const _v = new THREE.Vector3(), _pose = {}, _mine = {}, _aim = new THREE.Vector3();

export class Skills {
  constructor(scene) {
    this.scene = scene; const mGeo = new THREE.CylinderGeometry(0.12, 0.16, 1.2, 8).rotateX(Math.PI / 2);
    const mMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.4, 0.4) }); this.missiles = []; this.mPool = [];
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(mGeo, mMat); m.visible = false; scene.add(m); this.mPool.push(m); }
    const mineGeo = new THREE.CylinderGeometry(0.55, 0.65, 0.22, 14); this.mineMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.15) }); this.mines = [];
    this.minePool = [];
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(mineGeo, this.mineMat); m.visible = false; scene.add(m); this.minePool.push(m); }
    passiveInit(this, scene); uInit(this, scene); this.reset();
  }
  reset(levels = {}) {
    this.lv = {};
    for (const k of Object.keys(SKILLS)) this.lv[k] = clamp(levels[k] | 0, 0, SKILLS[k].max);
    this.ammo = this.lv.missile; this.reload = 0; this.jumpCd = 0; this.mineT = 0;
    this.shieldT = 0;
    for (const m of this.missiles) m.mesh.visible = false;
    for (const m of this.mines) m.mesh.visible = false;
    this.mPool.push(...this.missiles.map((m) => m.mesh)); this.minePool.push(...this.mines.map((m) => m.mesh)); this.missiles.length = 0; this.mines.length = 0;
    passiveReset(this); uReset(this);
  }
  levels() { const o = {}; for (const [k, v] of Object.entries(this.lv)) if (v) o[k] = v; return o; }
  // three cards, leaning towards trees the player already invests in so builds come together
  contact(r, g) { if (this.contactCd > g.time) return false; this.contactCd = g.time + 0.5; return onContact(this, g, r); }
  synList() { const out = []; for (const [id, S] of Object.entries(SYNERGY)) if (this.syn(id)) out.push(S.name); return out; }
  syn(id) { const S = SYNERGY[id]; return this.lv[S.a] > 0 && this.lv[S.b] > 0; }
  _completes(k) {  // the resonance a pick would complete (for the card text and offer weighting)
    if (this.lv[k]) return null;
    for (const [id, S] of Object.entries(SYNERGY)) { if ((S.a === k && this.lv[S.b]) || (S.b === k && this.lv[S.a])) return id; }
    return null;
  }
  offer(n) {
    const pool = [], treePts = {};
    for (const [k, v] of Object.entries(this.lv)) if (v) treePts[SKILLS[k].tree] = (treePts[SKILLS[k].tree] || 0) + v;
    const top = this.lv.focus ? Object.entries(treePts).sort((a, b) => b[1] - a[1]).slice(0, 2).map((e) => e[0]) : null;  // 专精: only the two trees with the most points
    for (const [k, S] of Object.entries(SKILLS)) {
      if (this.lv[k] >= S.max) continue; if (top && !top.includes(S.tree)) continue; if (S.req && !this.lv[S.req]) continue;
      pool.push({ id: k, w: 1 + (treePts[S.tree] ? 1.2 : 0) + (this.lv[k] ? 0.6 : 0) + (S.req ? 0.8 : 0) + (this._completes(k) ? 1.5 : 0) });
    }
    const out = [], N = n || cardCount(this);
    while (out.length < N && pool.length) {
      const tot = pool.reduce((a, p) => a + p.w, 0); let x = Math.random() * tot; let i = 0;
      while (i < pool.length - 1 && (x -= pool[i].w) > 0) i++;
      out.push(pool.splice(i, 1)[0].id);
    }
    while (out.length < Math.min(n ? 1 : 3, N)) out.push('cash');
    return out;
  }
  card(id) {
    if (id === 'cash') return { id, name: CASH.name, tree: '', css: '#ffb45a', lv: 0, max: 0, desc: CASH.desc() };
    const S = SKILLS[id], l = this.lv[id] + 1, sy = this._completes(id);
    return { id, name: S.name, tree: TREES[S.tree].name, css: TREES[S.tree].css, lv: l, max: S.max, desc: S.desc(l), key: S.key, passive: !!S.passive, syn: sy ? `共鸣 ${SYNERGY[sy].name} · ${SYNERGY[sy].desc}` : '' };
  }
  take(id, g) {
    if (id === 'cash') { g._bank(200); g.addToast('奖金', 'pickup', '+200 ◆'); return; }
    const S = SKILLS[id], sy = this._completes(id); this.lv[id] = Math.min(S.max, this.lv[id] + 1); if (id === 'insurance') this.insLeft = (this.insLeft || 0) + 1;
    if (S.key && this.lv[id] === 1) { this.newKeyT = 7; this.newKeyHint = id === 'missile' ? 'Q 发射导弹' : 'E 起跳 · 压扁对手'; }
    if (sy) { g.feedback.raceBanner = { sub: '共鸣', text: SYNERGY[sy].name, win: true }; g.addToast(SYNERGY[sy].name, 'discover', SYNERGY[sy].desc); }
    if (id === 'missile') this.ammo = Math.min(this.lv.missile, this.ammo + 1);
    g._applySkillStats(); if (id === 'tank') g.run.nitro = g.stats.nitroCap;
    g.addToast(`${S.name} Lv${this.lv[id]}`, 'discover', S.desc(this.lv[id]));
  }
  // Consume the landing on its contact tick, before the car can move on
  // or take off again during the same rendered frame.
  land(g) {
    const { air } = g, { lv } = this;
    if (air.landing) {
      const { duration, impact } = air.landing;
      air.landing = null;
      this.dj = false;
      if (impact > 6) g.camShake = Math.max(g.camShake || 0, 0.25);
      if (lv.slam && duration > 0.5) g._shockwave(SLAM_R[lv.slam - 1], '落地冲击');
      onLand(this, g, duration); uLand(this, g, duration);
      if (duration > 1.1 && g.say) g.say('air', duration > 2 ? ['超级飞跃！', '飞得好远！'] : ['漂亮的飞跃！', '完美落地！', '稳稳落地！'], 1);
    }
  }
  update(dt, g, ctl) {  // per-frame: actives, air time, projectiles
    const lv = this.lv, v = g.vehicle, air = g.air;
    // ---- jump / glide / slam ----
    if (this.jumpCd > 0) this.jumpCd = Math.max(0, this.jumpCd - dt); if (this.newKeyT > 0) this.newKeyT -= dt;
    passiveUpdate(this, dt, g, ctl); uUpdate(this, dt, g, ctl);
    // 二段跳: a second kick while airborne
    if (lv.doublejump && ctl.jump && air.y > 0.3 && !this.dj && !g.wrecked) { this.dj = true; air.vy = Math.max(air.vy, 0) + 8.5; g.audio.blip('burst', 0.5); }
    if (lv.jump && ctl.jump && air.y <= 0 && this.jumpCd <= 0 && !g.wrecked) {
      this.dj = false; air.vy = 10 + lv.jump * 1.5; air.y = 0.01; air.t = 0;
      air.t0 = g.time; this.jumpCd = JUMP_CD[lv.jump - 1]; g.audio.blip('burst', 0.6); g.camShake = Math.max(g.camShake || 0, 0.15);
    }
    if (air.y > 0 && lv.glide) g.run.nitro = Math.min(g.stats.nitroCap, g.run.nitro + lv.glide * 14 * (this.syn('skywalk') ? 2 : 1) * dt);
    // ---- missiles ----
    if (lv.missile) {
      if (this.ammo < lv.missile) { this.reload += dt; if (this.reload >= MISSILE_RELOAD[lv.missile - 1]) { this.reload = 0; this.ammo++; } }
      if (ctl.fire && this.ammo > 0 && !g.wrecked) {
        const targets = this._targets(g, (lv.missile === 3 ? 2 : 1) + (this.syn('cluster') ? 1 : 0));
        if (targets.length) { this.ammo--; for (const t of targets) this._launch(g, t); g.audio.blip('burst', 0.5); } else g.addToast('无目标', 'bad');
      }
    }
    // ---- mines ----
    if (lv.mines && !g.wrecked && g.vehicle.speed > 8) {
      this.mineT += dt;
      if (this.mineT >= MINE_EVERY[lv.mines - 1] && g.air.y <= 0.1) { this.mineT = 0; this._dropMine(g); }
    }
    const blink = Math.sin(g.time * 14) > 0 ? 4 : 1; this.mineMat.color.setRGB(blink, 0.18, 0.12);
    // ---- passive guard ----
    if (lv.shield && !g.run.shield) {
      this.shieldT += dt;
      if (this.shieldT >= SHIELD_EVERY[lv.shield - 1] / (this.syn('fortress') ? 2 : 1)) { this.shieldT = 0; g.run.shield = true; g.addToast('护盾就绪', 'pickup'); }
    }
  }
  stepProjectiles(dt, g) {
    const v = g.vehicle;
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i]; m.life -= dt; const t = m.t; const tp = this._tpos(g, t);
      const dead = !tp || m.life <= 0;
      if (!dead) {
        _v.set(tp.x - m.x, tp.y - m.y, tp.z - m.z); const d = _v.length();
        _v.multiplyScalar(1 / Math.max(0.01, d)); const sp = 95; const k = Math.min(1, dt * 7); m.vx += (_v.x * sp - m.vx) * k;
        m.vy += (_v.y * sp - m.vy) * k; m.vz += (_v.z * sp - m.vz) * k;
      }
      m.x += m.vx * dt; m.y += m.vy * dt; m.z += m.vz * dt; m.mesh.position.set(m.x, m.y, m.z);
      m.mesh.lookAt(m.x + m.vx, m.y + m.vy, m.z + m.vz);
      if (!dead && weaponContact(g, m.mesh, true, t.r, t.c)) {
        this._hit(g, m); this._freeMissile(i); continue;
      }
      if (Math.random() < dt * 60) g.sparks.emit(m.x, m.y, m.z, -m.vx * 0.05 + (Math.random() - 0.5), (Math.random() - 0.5), -m.vz * 0.05 + (Math.random() - 0.5), 0.25, 0.35, 0.4, 0.9, 1, 0.55, 0.2, 0, 0);
      if (Math.random() < dt * 30) g.smoke.emit(m.x, m.y, m.z, 0, 0.4, 0, 0.4, 0.5, 1.6, 0.25, 0.7, 0.7, 0.72, 0.6, -0.2);
      if (dead) { if (m.life <= 0) g._explodeFx(m.x, m.y, m.z, 0, 0, false); this._freeMissile(i); }
    }
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const mn = this.mines[i]; mn.life -= dt; let boom = mn.life <= 0;
      if (!boom && g.race && g.race.on) {
        for (const r of g.race.list) {
          if (!r.active || r.out || r.mode === 'down' || !r.model.root.visible) continue;
          if (Math.abs(r.s - mn.s) < 5 && weaponContact(g, mn.mesh, false, r)) {
            g.race.takedown(r, g, '踩中地雷', r.fx * r.v * 0.4, r.fz * r.v * 0.4); g._takedownReward(mn.x, mn.y, mn.z, `地雷 · ${r.spec.name}`, 3, true); boom = true; break;
          }
        }
      }
      if (boom) {
        if (mn.life > 0) g._explodeFx(mn.x, mn.y, mn.z, 0, 0, Math.abs(mn.z - v.z) < 90);
        mn.mesh.visible = false; this.minePool.push(mn.mesh); this.mines.splice(i, 1);
      }
    }
  }
  spikeKmh() { return this.lv.spikes ? SPIKE_KMH[this.lv.spikes - 1] : Infinity; }
  onRivalDown() {}
  _flyover(g, air) {  // Clearance awards only. Impacts are resolved by the physics step.
    const under = (car, height) => {
      const p = relativeTarget(g, car, _v);
      if (p.y >= -height || Math.abs(p.x) >= 1.9 || Math.abs(p.z) >= 2.6) return false;
      // A solid deck between the vehicles blocks a flyover. Use its local
      // normal so high jumps and inverted sections keep the same rule.
      const f = g.trackBody?.frame;
      return !f || f.air || skillTarget(car, _v).sub(f.position).dot(f.N) >= -height;
    };
    const award = (label) => {
      this.flyN = (this.flyN || 0) + 1; g.run.nitro = Math.min(g.stats.nitroCap, g.run.nitro + 14 * g.stats.nitroGain); g.run.score += 300 * g._mult(); g._chainAdd(1);
      g._xp(10, label); g.addToast(label, 'near', '+氮气'); uFly(this, g); g.audio.blip('whoosh', 1);
    };
    if (air.y > 0.2) {
      for (const c of g.traffic.cars) {
        if (c.flownT === air.t0 || c.taken || c.crashed) continue;
        if (under(c, c.T.h)) { c.flownT = air.t0; award('飞越'); }
      }
    }
    if (g.race && g.race.on) {
      for (const r of g.race.list) {
        if (!r.active || r.out || r.mode === 'down' || !r.model.root.visible || r.flownT === air.t0) continue;
        if (g.route === g.net.main && under(r, 1.14)) { r.flownT = air.t0; award('飞越对手'); }
      }
    }
  }
  _targets(g, n) {
    const list = [];
    if (g.race && g.race.on) {
      for (const r of g.race.list) {
        if (!r.active || r.out || r.mode === 'down' || !r.model.root.visible) continue;
        const p = relativeTarget(g, r, _v), d = p.length(), ahead = p.z / (d || 1);
        if (d > 6 && d < 240 && ahead > 0.5) list.push({ kind: 'rival', r, d });
      }
    }
    list.sort((a, b) => a.d - b.d);
    if (list.length < n) {
      const cars = [];
      for (const c of g.traffic.cars) {
        if (c.taken || c.crashed) continue;
        const p = relativeTarget(g, c, _v), d = p.length(); if (d > 8 && d < 150 && p.z / d > 0.7) cars.push({ kind: 'car', c, id:c.id, d });
      }
      cars.sort((a, b) => a.d - b.d); list.push(...cars);
    }
    return list.slice(0, n);
  }
  _tpos(g, t) {
    if (t.kind === 'rival') {
      const r = t.r;
      if (!r.active || r.out || r.mode === 'down') return null;
      if (r.driver) {
        const b = r.driver.trackBody;
        return _aim.set(0, 0.7, 0).applyQuaternion(b.flight ? b.attitude : b.frame.q).add(r.driver.position);
      }
      const sp = stuntPose(g.net, r.s, r.lat, _pose);
      if (sp) return _aim.copy(sp).addScaledVector(sp.N, 0.7 + (r.hop || 0));
      return _aim.set(r.x, r.y + 0.7, r.zw);
    }
    if (t.c.taken || t.c.crashed || !t.c.active || t.id !== t.c.id) return null;
    if (t.c.driver) {
      const b = t.c.driver.trackBody;
      return _aim.set(0, 0.7, 0).applyQuaternion(b.flight ? b.attitude : b.frame.q).add(t.c.driver.position);
    }
    return _aim.set(t.c.x, t.c.y + (t.c.yOff || 0) + 0.7, t.c.z);
  }
  _launch(g, t) {
    const mesh = this.mPool.pop(); if (!mesh) return;
    const v = g.vehicle; mesh.visible = true; const side = this.missiles.length % 2 ? -0.6 : 0.6;
    const b = g.trackBody, q = b.flight ? b.attitude : b.frame.q;
    const origin = _v.set(side, 1.3, 0).applyQuaternion(q).add(b.flight || b.frame.position);
    const { x, y, z } = origin;
    _v.set(0, 6, v.speed + 30).applyQuaternion(q);
    this.missiles.push({ mesh, t, life: 3.5, x, y, z, vx: _v.x, vy: _v.y, vz: _v.z });
  }
  _hit(g, m) {
    const t = m.t; g._explodeFx(m.x, m.y, m.z, m.vx * 0.3, m.vz * 0.3, true);
    if (t.kind === 'rival') {
      const r = t.r; g.race.takedown(r, g, '被导弹击中', r.fx * r.v * 0.5 + m.vx * 0.08, r.fz * r.v * 0.5 + m.vz * 0.08);
      g._takedownReward(m.x, m.y, m.z, `导弹 · ${r.spec.name}`, 3, true); uMissileHit(this, g, r);
    } else {
      const c = t.c, push = skillImpulse(c, m.vx, m.vy, m.vz);
      g.traffic.launch(c, push.x * 0.15, push.z * 0.15, 9, (Math.random() - 0.5) * 3, (Math.random() < 0.5 ? -1 : 1) * 5, (Math.random() - 0.5) * 3);
      g._takedownReward(m.x, m.y, m.z, '导弹命中', 1, true, c);
    }
  }
  _freeMissile(i) { const m = this.missiles[i]; m.mesh.visible = false; this.mPool.push(m.mesh); this.missiles.splice(i, 1); }
  _dropMine(g) {
    const v = g.vehicle;
    const x = v.x - Math.sin(v.psi) * 3, z = v.z - Math.cos(v.psi) * 3;
    const pr = g.route.project(x, z, _mine);
    const here = g.route === g.net.main && stuntPose(g.net, g.routeProj.z, g.routeProj.lateral, _pose);
    if (here) pr.z = g.routeProj.z + (pr.z - g.routeProj.z) / (here.stretch * g.routeProj.cos);
    const sp = g.route === g.net.main && stuntPose(g.net, pr.z, pr.lateral, _pose);
    if (sp?.air || g.net.gapAt(pr.z) || g.air.y > 0.1) return;
    let mesh = this.minePool.pop();
    if (!mesh) mesh = this.mines.shift().mesh;
    if (sp) {
      mesh.position.copy(sp).addScaledVector(sp.N, 0.14);
      mesh.quaternion.copy(sp.q);
    } else {
      pr.rampHeight = 0;
      g.ramps?.surface(g.route, pr.z, pr.lateral, pr);
      mesh.position.set(x, pr.y + pr.rampHeight + 0.12, z);
      mesh.rotation.set(0, Math.atan2(pr.sin, pr.cos), 0);
    }
    mesh.visible = true;
    this.mines.push({ mesh, s:pr.z, x:mesh.position.x, y:mesh.position.y, z:mesh.position.z, life:30 });
  }
  hud() {
    // Only driver-operated abilities need live cooldowns.
    const out = [];
    const { missile, jump } = this.lv;
    if (missile) out.push({ id: 'missile', ready: this.ammo > 0,
      state: this.ammo > 0 ? '×' + this.ammo : Math.ceil(MISSILE_RELOAD[missile - 1] - this.reload) + 's' });
    if (jump) out.push({ id: 'jump', ready: this.jumpCd <= 0,
      state: this.jumpCd > 0 ? Math.ceil(this.jumpCd) + 's' : '就绪' });
    return out;
  }
}
