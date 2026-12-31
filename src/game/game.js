// A journey: player car on the road network, collisions, damage, rewards, combo, nitro, pickups.
import { canvas, canvasTexture } from '../render/canvas.js';
import * as THREE from 'three';
import finish from '../car/finish.json' with { type: 'json' };
import { TrackBody, shiftOnTrack, canFinishTrick } from '../car/trackBody.js';
import { Vehicle } from '../car/physics.js';
import { tyreSpray } from '../car/tyreSpray.js';
import { CarModel, CAR_DIMS, flameGeometry, flameMaterial } from '../car/carModel.js';
import { syncTraffic } from './trafficDriver.js';
import { trafficNearby, trafficOffset, trafficLength, trafficContact, supportRoof, resolveRoof, applyTrick, propContact, ceilingPenetration, flightRailExtent } from './vehicleContact.js';
import { Traffic } from './traffic.js';
import { Pickups, PICKUP_TYPES } from './pickups.js';
import { BoostPads, PAD_KICK } from './boostpads.js';
import { Ramps, launchFromRamp } from './ramps.js';
import { Missions } from './missions.js';
import { SpeedTraps, TRAP_STARS } from './speedtraps.js';
import { Destructibles, DTYPES } from './destructibles.js';
import { Boss, BOSS_HL, BOSS_HW } from './boss.js';
import { rollPrize } from './prizes.js';
import { airWall, containWreck, railLimit } from '../world/roadside.js';
import { beginFall, recoverySpot } from './recovery.js';
import { Race } from './race.js';
import { Skills, SKILLS } from './skills.js';
import * as P from './passives.js';
import * as UQ from './uniques.js';
import { MetalSparks, Particles } from '../render/particles.js';
import { SkidMarks } from '../render/skidMarks.js';
import { ROUTE_SPECS, biomeAt, BIOMES, THEMES } from '../world/roads.js';
import { tunnelHeight } from '../world/tunnel.js';
import { groundAt, makeCtx } from '../world/terrain.js';
import { clamp, lerp, sign, wrapAngle, hashf, damp } from '../util.js';
import { PAINTS, RIMS } from './progression.js';
import { stuntPose, KINDS } from '../world/stunts.js';
import { FxRings, glowRingGeometry, glowRingMaterial } from '../render/fxrings.js';
import { Debris, RigidBox, tumbleSpin } from './crash.js';
const NM_GAP = 1.9, NM_GAP_ONCOMING = 1.2;  // side gap (m) under which an overtake counts as a near miss; a clean pass in the next lane is ~1.65 m

const HL = CAR_DIMS.length / 2;
const HW = CAR_DIMS.width / 2;
const STEP = 1 / 120, BIOME_NAMES = { coast: '蓝调海岸', forest: '松林山谷', desert: '赤岩荒漠', city: '城市边缘' };
const FORK_LINES = { stunt: '跳台赛道，飞过光环拿奖励', speedway: '高速快线，满路加速带', mountain: '山路，适合漂移', tunnel: '隧道，小心对向来车', construction: '施工绕行，路障多收益高' };
const ROUTE_LINES = { stunt: ['进入跳台赛道！', '跳台赛道，起飞吧！'], speedway: ['进入高速快线！', '高速快线，踩到底！'] };
const ROUTE_NAMES = { main: '主路', mountain: '山路', tunnel: '隧道', construction: '施工道', scenic: '观景路', stunt: '跳台道', speedway: '快线' };
// ---------- construction obstacles ----------
class Obstacles {
  constructor(scene, net) {
    this.scene = scene; this.net = net; const coneG = new THREE.ConeGeometry(0.22, 0.7, 10).translate(0, 0.35, 0);
    const coneM = new THREE.MeshStandardMaterial({ color: 0xe0601a, roughness: 0.6, emissive: 0x401000, emissiveIntensity: 0.4 });
    const barG = new THREE.BoxGeometry(2.6, 1.0, 0.5).translate(0, 0.5, 0), c = canvas(256, 64), x = c.getContext('2d');
    for (let i = 0; i < 8; i++) {
      x.fillStyle = i % 2 ? '#f2f0ea' : '#c8361e'; x.beginPath(); x.moveTo(i * 40 - 20, 64); x.lineTo(i * 40 + 12, 0);
      x.lineTo(i * 40 + 44, 0); x.lineTo(i * 40 + 12, 64); x.fill();
    }
    const t = canvasTexture(c), barM = new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.15 });
    const lampM = new THREE.MeshStandardMaterial({ color: 0x221100, emissive: 0xffa020, emissiveIntensity: 3 }); this.cones = new THREE.InstancedMesh(coneG, coneM, 260);
    this.bars = new THREE.InstancedMesh(barG, barM, 60); this.lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 8, 6), lampM, 60);
    for (const m of [this.cones, this.bars, this.lamps]) { m.count = 0; m.frustumCulled = false; m.castShadow = true; scene.add(m); }
    this.list = []; this.knocked = new Map();
  }
  build(pz) {  // deterministic barrier groups on construction routes: alternate lanes every ~70 m
    this.list.length = 0; const forks = this.net.forksNear(pz - 150, pz + 500).filter((f) => f.type === 'construction'); const s = {}; const m = new THREE.Matrix4();
    const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    let ci = 0, bi = 0;
    for (const f of forks) {
      const r = this.net.alt(f), start = f.z0 + f.ramp + 40, end = f.z1 - f.ramp - 40; let k = 0;
      for (let z = start; z < end; z += 72, k++) {
        if (z < pz - 150 || z > pz + 500) continue;
        const lane = (k + f.id) % 2, l = -r.half + r.spec.laneW * (lane + 0.5); r.sample(z, s); const yaw = Math.atan2(s.sin, s.cos);
        const bx = s.x + s.nx * l, bz = z + s.nz * l, id = `${f.id}:${k}`; this.list.push({ kind: 'bar', id, x: bx, z: bz, y: s.y, yaw, hl: 0.3, hw: 1.3 });
        if (bi < 60) {
          e.set(0, yaw, 0); q.setFromEuler(e); m.compose(v.set(bx, s.y, bz), q, one); this.bars.setMatrixAt(bi, m);
          m.compose(v.set(bx + s.nx * 1.1, s.y + 1.1, bz + s.nz * 1.1), q, one); this.lamps.setMatrixAt(bi, m); bi++;
        }
        for (let j = 1; j <= 5; j++) {  // taper cones leading into the closure
          const cid = `${id}:${j}`, zz = z - j * 4.5; r.sample(zz, s); const lt = l + (lane === 0 ? 1 : -1) * (j * 0.32);
          const kn = this.knocked.get(cid), cx = kn ? kn.x : s.x + s.nx * lt, cz = kn ? kn.z : zz + s.nz * lt;
          this.list.push({ kind: 'cone', id: cid, x: cx, z: cz, y: s.y, r: 0.3 });
          if (ci < 260) {
            e.set(kn ? Math.PI / 2 : 0, kn ? kn.yaw : 0, 0); q.setFromEuler(e); m.compose(v.set(cx, s.y + (kn ? 0.2 : 0), cz), q, one); this.cones.setMatrixAt(ci++, m);
          }
        }
      }
    }
    this.cones.count = ci; this.bars.count = bi; this.lamps.count = bi; this.cones.instanceMatrix.needsUpdate = true;
    this.bars.instanceMatrix.needsUpdate = true; this.lamps.instanceMatrix.needsUpdate = true;
  }
  reset() { this.knocked.clear(); }
}

const _s = {}, _wp = new THREE.Vector3();
// perfect-nitro timing window (seconds after the boost lights)
const PN_A = 0.55, PN_B = 0.9, PN_MUL = 1.6; // nitro input while a perfect burn lasts
// Mesh materials take sRGB hex; the final screen pass takes sRGB bytes.
const tint = hex => ({hex, rgb:[hex >> 16, (hex >> 8) & 255, hex & 255]});
const NITRO = tint(0x28cfff), PERFECT = tint(0xc78cff);
const BURST = tint(0xff4fd2), OVERDRIVE = tint(0xff7a3a);
const _s2 = {}, _p = {}, _hit = {}, _routes = [];
const _got = [];
// long-jump star thresholds (metres flown off the big ramp that ends a jump run): measured ~148 m at 240 km/h; roughly 1 star from ~240 km/h, 3 stars needs ~310 km/h
const LONGJUMP = [100, 150, 200];

let _stIn = {}; const _stP = {}; const _stPose = {};  // stunt-track scratch objects
const _dg = {}, _cq = new THREE.Quaternion(), _cp = new THREE.Vector3(), _cv = new THREE.Vector3();  // crash scratch
const _cw = new THREE.Vector3();
export class Game {
  constructor(scene, world, progress, audio, events) {
    this.scene = scene; this.world = world; this.net = world.net; this.progress = progress;
    this.audio = audio;
    // exhaust crackle and gear shifts are decided by the audio engine; the car shows them
    audio.onPop = () => this._exhaustPop(); audio.onShift = () => this._shiftKick(); this.ev = events; // {toast, wreck, discover, ...}
    const pd = progress.data; this.model = new CarModel(PAINTS.find((p) => p.id === pd.paint).hex); const rim = RIMS.find((r) => r.id === pd.rim);
    this.model.setRim(rim.hex, rim.dark); scene.add(this.model.root); this.vehicle = new Vehicle(); this.traffic = new Traffic(scene, this.net);
    this.pickups = new Pickups(scene, this.net); this.obstacles = new Obstacles(scene, this.net); this.destr = new Destructibles(scene, this.net);
    this.boss = new Boss(scene, this.net, this.destr); this.pads = new BoostPads(scene, this.net); this.ramps = new Ramps(scene, this.net); this.traffic.ramps = this.ramps; this.traffic.game = this; this.missions = new Missions(this);
    this.traps = new SpeedTraps(scene, this.net); this.race = new Race(scene, this.net); this.skills = new Skills(scene); this.air = { y: 0, vy: 0, t: 0 };
    this.rammer = false; this.choice = null;
    // shockwave ring (expanding additive disc on the road)
    this.shockMesh = new THREE.Mesh(glowRingGeometry(96).rotateX(-Math.PI / 2), glowRingMaterial(0x7ff4ff, { opacity: 0 })); this.shockMesh.visible = false;
    scene.add(this.shockMesh); this.shockT = -1; this.timeScale = 1; this.slowT = 0;
    this.slowScale = 1; this.flashFx = null; this.smoke = new Particles(scene, 600, false); this.sparks = new Particles(scene, 900, true);
    this.metalSparks = new MetalSparks(scene);
    this.skidMarks = new SkidMarks(scene);
    this.fx = new FxRings(scene);
    this.waves = [];  // pooled shock rings: flat ground waves (heavy hits, big landings) and upright rings (nitro ignition, hoops)
    {
      const geo = glowRingGeometry(64);
      for (let i = 0; i < 8; i++) {
        const m = new THREE.Mesh(geo, glowRingMaterial(0xffffff, { opacity: 0 })); m.visible = false; m.renderOrder = 7; scene.add(m);
        this.waves.push({ m, t: 1, life: 0.3, r0: 1, r1: 3, a: 1 });
      }
    }
    this.jolt = { r: 0, p: 0, vr: 0, vp: 0 };
    this.debris = new Debris(scene);  // torn-off parts, and the crash effects of traffic launched into rigid-body tumbles
    this._debrisGround = (x, z) => {
      if (!Number.isFinite(x + z)) return null;
      this.net.main.project(x, z, _dg); if (this.net.stuntAt(_dg.z) || this.net.gapAt(_dg.z)) return null;
      return _dg.y;
    };
    this.traffic.fx = (kind, x, y, z, k, c) => {
      const v = this.vehicle, d = Math.abs(x - v.x) + Math.abs(z - v.z); if (d > 170) return;
      if (kind === 'grind') {
        if (Math.random() < 0.8)
          this.sparks.emit(x + (Math.random() - 0.5) * 0.6, y + 0.05, z + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 5, 1 + Math.random() * 3, (Math.random() - 0.5) * 5, 0.25 + Math.random() * 0.3, 0.22, -0.25, 1, 1, 0.75, 0.35, 1.3, 11);
        return;
      }
      const kk = clamp(k / 14, 0, 1);
      if (kind === 'land' && c && c.body && kk > 0.45 && (c._bursts = (c._bursts || 0) + 1) < 3) this.debris.burst(c.body.pos, c.body.vel, c.paintMat ? c.paintMat.color : null, kk * 0.6, c.body.q);
      if (d < 60 && !(kind === 'land' && c?.crashT < .15)) {
        this.audio.blip(kind === 'land' ? 'rebound' : 'impact', 0.2 + kk * 0.5);
      }
    };
    this.impactBlur = 0; this.nitroIgniteT = 0;
    this.hitFx = [];  // impact flashes: a hot star that blooms at the contact point for a few frames
    {
      const cv = document.createElement('canvas'); cv.width = cv.height = 128; const x = cv.getContext('2d'); const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,230,170,0.95)'); gr.addColorStop(0.45, 'rgba(255,140,50,0.35)');
      gr.addColorStop(1, 'rgba(255,80,20,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
      x.globalCompositeOperation = 'lighter';  // four streak rays
      for (const [w, h] of [[128, 6], [6, 128]]) {
        const lg = x.createLinearGradient(64 - w / 2, 64 - h / 2, 64 + w / 2, 64 + h / 2); lg.addColorStop(0, 'rgba(255,200,120,0)');
        lg.addColorStop(0.5, 'rgba(255,250,230,0.9)'); lg.addColorStop(1, 'rgba(255,200,120,0)'); x.fillStyle = lg; x.fillRect(64 - w / 2, 64 - h / 2, w, h);
      }
      const tex = canvasTexture(cv);
      for (let i = 0; i < 6; i++) {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(1.7, 1.35, 1.0), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
        sp.visible = false; sp.renderOrder = 8; scene.add(sp); this.hitFx.push({ sp, t: 1, life: 0.16, s: 1 });
      }
    }
    this.fovKick = 0; this.scraping = 0;
    // nitro flames additive cones whose vertex colour fades from a hot core at the nozzle to black at the tip:
    // with additive blending black is invisible, so the flame has no hard outline
    const flameMat = flameMaterial(NITRO.hex), flameGeo = flameGeometry();
    this.flames = this.model.exhausts.map((p) => { const m = new THREE.Mesh(flameGeo, flameMat); m.position.copy(p); this.model.body.add(m); return m; });
    this.flameMat = flameMat;
    this.spray = tyreSpray();
    this.model.root.add(this.spray);
    this.headL = new THREE.SpotLight(0xfff1dc, 0, 120, 0.4, 0.6, 1.85); this.headL.position.set(0, 0.7, 1.9); this.headL.target.position.set(0, -0.4, 30);  // headlights
    this.model.body.add(this.headL, this.headL.target);
    this.poolLights = [];  // pooled lamp lights (street lamps / tunnel lights near the car)
    this.distantLights = []; // Extra fixtures for the air pass only, outside the material light budget.
    for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xffb46a, 0, 26, 1.6); scene.add(l); this.poolLights.push(l); }
    this.flashLight = new THREE.PointLight(0xff8a30, 0, 45, 1.6); scene.add(this.flashLight); this.flashT = 0; this.pos = new THREE.Vector3();  // explosion flash
    this.active = false; this.stats = progress.stats(); this.acc = 0;
  }
  async prewarm(compile) {
    const type = 'nitro', mesh = this.pickups._get(type);
    const ramp=this.ramps._build({route:this.net.main,z:this.pos.z+14,l:0,w:3,hoopL:0,big:false});
    const group = this.traps._build({route:this.net.main, z:this.pos.z+14});
    try {
      await this.world.prewarmRoad(()=>this.traffic.prewarm(compile));
    } finally {
      this.traps._free({group});
      this.ramps._free(ramp);
      this.pickups._free({ type, mesh });
    }
  }
  applyCosmetics() {
    const pd = this.progress.data; this.model.setPaint(PAINTS.find((p) => p.id === pd.paint).hex); const rim = RIMS.find((r) => r.id === pd.rim);
    this.model.setRim(rim.hex, rim.dark);
  }
  // ---------------- run lifecycle ----------------
  newRun(startZ) {
    this.stats = this.progress.stats(); this.vehicle.p = { ...this.stats.params };
    const r = {
      seed: this.net.seed, startZ, z: startZ, maxZ: startZ, dist: 0, earned: 0, score: 0, chain: 0, bestChain: 0, bestMult: 1, nearMisses: 0, drifts: 0,
      durability: this.stats.durability, nitro: this.stats.nitroCap * 0.3, shield: false, magnetT: 0, ghostT: 0, collected: [], time: 0, rescues: 0,
      causes: { rail: 0, traffic: 0, obstacle: 0, boss: 0, explosion: 0, rival: 0 }, smashed: 0, takedowns: 0, bossKills: 0, nextBoss: 0, biomesSeen: [biomeAt(startZ)],
      lateral: 0, psi: 0, routeId: 0, distCredit: 0, cleanDist: 0, raceNum: 1, raceWins: 0, raceOut: 0, skills: {}, prizes: [],
    };
    this._setup(r, true); this.missions.start(null); this.skills.reset({}); this._applySkillStats();
    r.durability = this.stats.durability; if (this.stats.perks && this.stats.perks.fulltank) r.nitro = this.stats.nitroCap;
    this._ironRace = null; this.race.begin(this, 1);
  }
  _applySkillStats() {  // run stats = garage stats + in-run skill levels
    const lv = this.skills.lv, st = this.progress.stats(); st.params.power *= 1 + 0.1 * lv.turbo; st.params.maxDrive *= 1 + 0.05 * lv.turbo;
    st.nitroCap = Math.round(st.nitroCap * (1 + 0.25 * lv.tank)); st.armor *= 1 - 0.2 * lv.armor; this.stats = st; this.vehicle.p = { ...st.params };
  }
  _xp(n, label) {  // upgrade energy: racing well (passes, takedowns, near misses, gates) fills the bar; full = a skill pick
    const r = this.run; if (this.wrecked || !this.active) return;
    n *= P.xpMul(this.skills); r.xp = (r.xp || 0) + n; r.xpNeed = r.xpNeed || 40; if (label) this.feedback.xpTag = { label, n, t: this.time };
    if (r.xp >= r.xpNeed) {
      r.xp -= r.xpNeed; r.xpNeed = Math.min(150, Math.round(r.xpNeed + 10)); // capped: with 100 passives the stream must keep flowing
      this._autoPick();
    }
  }
  _autoPick() {  // upgrades are picked automatically (weighted toward the trees already owned and toward synergies)
    const sk = this.skills, n = 1 + (Math.random() < (sk.lv.lucky || 0) * 0.3 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const [id] = sk.offer(1); if (!id) break;
      const first = !sk.lv[id]; sk.take(id, this); this.audio.blip('discover', 0.9); if (first && SKILLS[id]) this.say('skill', `获得${SKILLS[id].name}`, 1);
      if (i) this.addToast('幸运星', 'discover', '+技能');
    }
  }
  pickChoice(i) {
    const c = this.choice; if (!c || !c.opts[i]) return;
    this.choice = null; this.skills.take(c.opts[i], this); this.run.skills = this.skills.levels(); this.audio.blip('discover', 0.8);
  }
  _eliminate(alive, num) {  // fell to last place at an elimination gate: the run ends here
    if (this.wrecked) return;
    const r = this.run; r.wreckCause = `R${num} · 第 ${alive} 名`; this.say('eliminated', '你被淘汰了', 3); r.outPlace = alive;
    const pz = this.routeProj ? this.routeProj.z : 0; let nem = null;  // the car that beat you to the gate becomes next run's nemesis
    for (const o of this.race.list) if (!o.out && o.s > pz && (!nem || o.s < nem.s)) nem = o;
    if (nem) this.progress.data.nemesis = nem.spec.name;
    r.outGate = this.race.gateK;
    r.outGap = Math.max(0, Math.round((this.race.gateZ ?? pz) - pz));
    this._finishLoss();
  }
  _finishLoss() {
    // Finish the run at the adjudicated position. The result shot owns the
    // camera and HUD only, and cannot trigger another reset or score a pass.
    this.run.outZ = this.routeProj.z;
    this._pX = undefined;
    if (this.model && !this.fall && !this.crashSeq) this._visual(0);
    if (this.fall && this.model) this._poseFall();
    this.fall = this.crashSeq = null;
    this.resetFade = 0;
    this.wrecked = true; this.wreckT = 0; this.choice = null; this.stopEffects();
    this.progress.data.run = null; this.progress.save();
  }
  _raceWon(num) {
    const r = this.run; r.raceWins = (r.raceWins || 0) + 1; this.missions.ev('race'); r.raceNum = num + 1;
    const prize = 120 + 80 * num; this._bank(prize, 'race'); r.score += 2000 * num; this.addToast(`第 ${num} 场冠军`, 'discover', `+${prize} ◆`);
    this.say('win', `冠军！拿下第 ${num} 场！`, 3); this.audio.blip('discover', 1); this._celebrate(); const st = this.race.stat || {};
    this.feedback.raceBanner = { sub: `RACE ${num} · 冠军 · 击倒 ${st.downs || 0} · 超车 ${st.passes || 0}`, text: '下一场', win: true };
    // a win is also a pit stop: body and nitro topped up for the next field
    r.durability = this.stats.durability; r.nitro = this.stats.nitroCap; this._updateDamageLook(); P.onRaceWon(this.skills, this, num);
    UQ.uRaceWon(this.skills, this);
    this._autoPick();  // a win also hands out a skill
  }
  resume(saved) {
    this.stats = this.progress.stats(); this.vehicle.p = { ...this.stats.params }; const r = { ...saved };
    r.causes = { rail: 0, traffic: 0, obstacle: 0, boss: 0, explosion: 0, ...(saved.causes || {}) }; r.smashed = saved.smashed || 0; r.bossKills = saved.bossKills || 0;
    r.takedowns = saved.takedowns || 0; r.collected = Array.isArray(saved.collected) ? saved.collected.slice(-400) : [];
    r.biomesSeen = Array.isArray(saved.biomesSeen) ? saved.biomesSeen : [biomeAt(saved.z)]; r.durability = clamp(saved.durability, 1, this.stats.durability);
    r.nitro = clamp(saved.nitro || 0, 0, this.stats.nitroCap); r.chain = 0; r.raceNum = saved.raceNum || 1; r.raceWins = saved.raceWins || 0;
    r.raceOut = saved.raceOut || 0; r.skills = saved.skills || {}; r.xp = saved.xp || 0; r.xpNeed = saved.xpNeed || 40;
    r.prizes = Array.isArray(saved.prizes) ? saved.prizes : [];
    this._setup(r, false); this.missions.start(saved.missions); this.skills.reset(r.skills); this._applySkillStats();
    r.durability = clamp(r.durability, 1, this.stats.durability); r.nitro = clamp(r.nitro, 0, this.stats.nitroCap); this.race.begin(this, r.raceNum, true);
  }
  _setup(r, fresh) {
    this.acc = 0; this._pX = undefined;
    this.fall = null; this.resetFade = 0; this.cameraReset = true;
    this._driftHeld = this._boostHeld = this._blockBoost = this._blockDrift = false;
    this.run = r; this.traffic.clear(); this.pickups.reset(r.collected); this.obstacles.reset();
    this.destr.reset(); this.smoke.clear(); this.sparks.clear();
    this.metalSparks.clear();
    this.skidMarks.clear();
    let route = this.net.main;  // place car on route
    if (!fresh && r.routeId) { const f = this.net.forkAt(r.z); if (f && f.id === r.routeId) route = this.net.alt(f); }
    this.route = route; const z = clamp(r.z, route.z0 + 1, route.z1 - 1); route.sample(z, _s); const lane = route.spec.twoWay ? route.spec.lanes - 1 : 0;
    let l = -route.half + route.spec.laneW * (lane + 0.5); if (fresh && route === this.net.main) l = -route.half + route.spec.laneW * (route.spec.lanes - 1.5);
    this.vehicle.reset(_s.x + _s.nx * l, z + _s.nz * l, Math.atan2(_s.sin, _s.cos)); this.pos.set(this.vehicle.x, _s.y, this.vehicle.z);
    this.routeProj = this._pickRoute(this.vehicle.x, this.vehicle.z); this.wrecked = false; this.wreckT = 0; this.nitroOn = this.nitroCue = this.nitroDry = false;
    this.perfectN = false; this.pnWin = null; this.nitroLatch = false; this.burstT = 0;
    this.chainT = 0; this.chainGrace = 5; this.chainMax = 5; this.drift = { pts: 0, t: 0, off: 0, angleSum: 0, valid: false };
    this.railContact = [0, 0]; this.railT = [-10, -10]; this.contactCool = 0; this.rescueCool = 0;
    this.lastHitT = -10; this.time = 0; this.saveT = 0; this.gravel = false;
    this.inTunnel = false; this.tunnelBlend = 0; this.pitch = 0; this.roll = 0;
    this.heave = 0; this.lastBiome = biomeAt(z); this.lastSection = null; this.forkNotice = null;
    this.curveWarn = null; this.toastQueue = []; this.obstaclesBuiltZ = -1e9; this.active = true;
    this.speedKmh = 0; this.feedback = { nearMiss: 0 }; this.model.root.visible = true; this.smashAgg = null;
    this.drafting = false; this.trick = null; this.crashRoll = null; this._stunt = null;
    this.pads.reset(); this.ramps.reset(); this.traps.reset(); this._trapPz = null;
    this.hoopChain = 0; this.hoopT = -99; this.race.reset();
    this.air = { y: 0, vy: 0, t: 0 }; this.choice = null; this.stallT = 0; this.graceT = 0;
    this.trackBody = new TrackBody(); this._airPrev = 0; this.hitStop = 0; this.crashSeq = null; if (this.debris) this.debris.clear();
    this.camPunch = { x: 0, z: 0 }; this.rammer = false; this.bossRank = null; this.overdriveT = 0;
    this.padT = 0; this.doubleT = 0; this.shockT = -1; this.shockMesh.visible = false;
    this.timeScale = 1; this.slowScale = 1; this.slowT = 0; this._routineSlowT = -99; this.stunt = null;
    this.flashFx = null; this.boss.reset(r, fresh); this.dmgVisual = -1; this._updateDamageLook();
    this.stopEffects();
  }
  stopEffects() {
    this.spray.visible=false;
    this.nitroOn = this.nitroCue = this.nitroDry = false; this.perfectN = false; this.pnWin = null; this.nitroLatch = false;
    this.burstT = 0; this.overdriveT = 0; this.padT = 0; this.padZoomUntil = 0; this.flameMat.opacity = 0;
    this.nitroIgniteT = this._burstPrev = this.popT = this.fovKick = 0;
    for (const w of this.waves) if (w.ignition) { w.t = 1; w.m.visible = false; }
  }
  // ---------------- helpers ----------------
  _pickRoute(x, z) {
    this.net.routesAt(z, _routes); let best = this.route; let bestScore = Infinity; let bestProj = null;
    for (const r of _routes) {
      const pr = {}; r.project(x, z, pr); if (pr.z < r.z0 - 0.5 || pr.z > r.z1 + 0.5) continue;
      // prefer staying on current route while inside its drivable band
      const inside = Math.abs(pr.lateral) - (r.half + r.shoulder); let score = Math.abs(pr.lateral); if (r === this.route && inside < 0) score -= 2;
      if (score < bestScore) { bestScore = score; best = r; bestProj = pr; }
    }
    if (!bestProj) { best = this.net.main; bestProj = {}; best.project(x, z, bestProj); }
    this.route = best;
    return bestProj;
  }
  addToast(text, kind = 'info', value = '') {
    if (typeof value === 'string' && /^\+[\d,]+$/.test(value)) value += ' 分';  // a bare "+1234" is score: say so, so it is never read as ◆ (◆ amounts always carry the ◆)
    this.ev.toast && this.ev.toast(text, kind, value);
  }
  launch() {  // lights out: throttle pressed inside the last second of the count = perfect launch, earlier = jumped the start
    const at = this.launchAt; this.launchAt = undefined; if (!this.launchHeld || at === undefined) return;
    const cat = !!(this.stats.perks && this.stats.perks.launch);
    if (at <= (cat ? 1.6 : 1.0)) {
      const v = this.vehicle, fx = Math.sin(v.psi), fz = Math.cos(v.psi), kick = cat ? 20 : 14;
      v.vx += fx * kick; v.vz += fz * kick; this.padT = Math.max(this.padT, cat ? 1.6 : 1.2); const nit = cat ? 35 : 20;
      this.run.nitro = Math.min(this.stats.nitroCap, this.run.nitro + nit); this.addToast(cat ? '弹射' : '完美起步', 'burst', `+${nit} 氮气`);
      this.say('launch', ['完美起步！', '起步漂亮！', '弹射起步！'], 2); this.audio.blip('pad', 1); this._flash('rgba(110,220,255,0.45)', 0.4); this.fovKick = -2;
    } else this.addToast('抢跑', 'info', '倒数完再踩');
  }
  rollingLaunch() {  // 弹射起步 keystone: the rolling start of the next race in a run kicks too
    if (!(this.stats.perks && this.stats.perks.launch) || this.wrecked) return;
    const v = this.vehicle, add = Math.max(0, Math.min(16, (this.stats.topSpeed / 3.6) * 1.1 - v.speed)); v.vx += Math.sin(v.psi) * add; v.vz += Math.cos(v.psi) * add;
    this.padT = Math.max(this.padT, 1.4); this.addToast('弹射', 'burst'); this.audio.blip('pad', 1);
  }
  // announcer line (key = cooldown family, prio 1 chatter .. 3 must-hear)
  say(key, text, prio = 1) { this.ev.say && this.ev.say(key, text, prio); }
  koVoice() {  // racer taken down by the player: single / double / triple call-outs within a 3 s window
    this.koN = this.time - (this.koT ?? -9) < 3 ? (this.koN || 0) + 1 : 1; this.koT = this.time; const n = this.koN;
    if (n >= 2) this.say('multi', n === 2 ? '双杀！' : n === 3 ? '三连击倒！' : '势不可挡！', 3); else this.say('ko', ['击倒！', '撞翻了！', '漂亮的击倒！', '干掉一个！', '送它出局！'], 2);
  }
  _bank(amount, label = 'skill') {  // label sorts the income for the results screen; skills and passives bank without one
    if (amount <= 0) return;
    const st = this.stats; let m = (st.inc && st.inc[label]) || 1;  // garage tree: sponsor branch multiplies its own income, keystones a few others
    if (st.perks) {
      if (st.perks.redline && (label === 'dist' || label === 'drive') && this.vehicle.speed * 3.6 > st.topSpeed * 0.88) m *= 1.2;
      if (st.perks.rammer && label === 'ko') m *= 1.5;
    }
    const a = Math.round(amount * m); if (a <= 0) return;
    const k = this.doubleT > 0 ? 2 : 1; this.progress.addCurrency(a * k); this.run.earned += a * k; const inc = this.run.income || (this.run.income = {});
    inc[label] = (inc[label] || 0) + a * k;
  }
  // brief slow motion for big moments (real-time seconds) routine = something that can happen every couple of seconds (knockdowns, takedowns, hoops): only the
  // first one in a 4 s window gets the slow motion, so a busy stretch never turns into a stutter
  get inFlight() { return !!(this.fall || this.trackBody?.flight || this.air?.y > 0); }
  slowMo(dur, scale, routine = false) {
    if (this.inFlight || this.wrecked) return false;
    if (routine) { if (this.time - (this._routineSlowT ?? -99) < 4) return false; this._routineSlowT = this.time; }
    this.slowT = Math.max(this.slowT, dur); this.slowScale = Math.min(this.slowT > dur ? this.slowScale : 1, scale);
  }
  _flash(color, a) { this.flashFx = { color, a }; }
  _routeMul() { return this.route.spec.reward; }
  _mult() { return Math.min(this.chainMax, 1 + Math.floor(this.run.chain / 2) * 0.5) * (this.doubleT > 0 ? 2 : 1); }
  _chainAdd(n = 1, grace = 5) {
    const r = this.run; grace += P.chainGrace(this.skills); r.chain += n; r.bestChain = Math.max(r.bestChain, r.chain);
    r.bestMult = Math.max(r.bestMult, this._mult()); this.chainT = grace; this.chainGrace = grace;
  }
  _chainBreak(reason) {
    UQ.uChainBreak(this.skills, this, this.run.chain); if (this.run.chain >= 2) this.addToast(reason || '连击中断', 'bad');
    this.run.chain = 0; this.chainT = 0;
  }
  _onFrontier(z) { return z >= this.run.maxZ - 140; }
  // ---------------- damage ----------------
  _damage(amount, cause, impactSpeed) {
    if (this.wrecked || amount <= 0) return;
    // Protection absorbs damage, but the contact still sounds. Rivals play their own cue.
    if (impactSpeed > 1.5 && cause !== 'rival') this.audio.blip(cause === 'rail' ? 'railHit' : 'impact', clamp(impactSpeed / 25, 0.1, 1));
    if (this.time < this.graceT) return;  // just restarted after a stall: a short grace so one crash cannot chain into the next
    const r = this.run;
    if (r.shield && amount > 2.5) {
      r.shield = false; this.addToast('护盾', 'good', '挡住撞击'); if (this.skills.syn('fortress')) this._shockwave(16, '护盾反冲');
      this.audio.blip('pickup', 0.8); this.lastHitT = this.time;
      return;
    }
    amount = UQ.uDamage(this.skills, this, amount, cause); if (amount <= 0) return;
    let a = amount * this.stats.armor * (1 - 0.15 * this.skills.lv.spikes); r.durability -= a; r.causes[cause] = (r.causes[cause] || 0) + a;
    // the HUD pops a damage number for real hits (scrapes add up silently)
    if (a > 1) this.dmgPop = (this.dmgPop || 0) + a; if (a > 4) this.ev.feel && this.ev.feel(Math.round(clamp(a * 2.2, 15, 70)));
    this.camShake = Math.min(1, (this.camShake || 0) + a / 30); if (a > 2.5) this._flash('rgba(255,36,20,0.75)', clamp(a / 22, 0.2, 0.75));
    if (a > 3 && this.drift.pts > 0) { this.drift.pts = 0; this.drift.valid = false; this.addToast('漂移中断', 'bad'); }
    if (a > 1.2) this._chainBreak();
    this.lastHitT = this.time;
    if (r.durability <= 0 && P.onStall(this.skills, this)) {  // crashes no longer end the run: a wrecked engine stalls, costing time in the race
      // 紧急重启 spent a charge: no stall
    } else if (r.durability <= 0 && this.stats.perks && this.stats.perks.ironheart && this._ironRace !== r.raceNum) {
      // 铁打引擎: the first stall of each race is shrugged off
      this._ironRace = r.raceNum; r.durability = this.stats.durability * 0.35; this.addToast('铁心', 'good', '免熄火'); this.say('iron', '引擎扛住了！', 2);
    } else if (r.durability <= 0) {
      r.durability = this.stats.durability * 0.7; const [keep, st] = UQ.uStall(this.skills, this); this.stallT = st; this.graceT = this.time + st + 3;
      // the speed the car had when it was hit: the crash tumble carries it on
      this._preStall = { vx: this.vehicle.vx, vz: this.vehicle.vz, speed: this.vehicle.speed }; this.vehicle.vx *= keep; this.vehicle.vz *= keep; this.vehicle.u *= keep;
      this.addToast('熄火', 'bad'); this.ev.feel && this.ev.feel([70, 40, 110]); this.camShake = Math.max(this.camShake || 0, 0.5);
      const kmh = this._preStall.speed * 3.6;
      if (kmh > 45 && !this.stunt && cause !== 'fall' && !this.air.y) {
        this._crashStart(Math.max(impactSpeed || 0, kmh / 7), st);
      } else {
        this.slowMo(0.75, 0.3);
      }
      this.say('crash', ['引擎熄火！', '撞坏了，快重启！', '熄火了！'], 2);
    }
    this._updateDamageLook();
  }
  _updateDamageLook() {
    const f = 1 - this.run.durability / this.stats.durability, lvl = Math.round(f * 10); if (lvl === this.dmgVisual) return;
    this.dmgVisual = lvl; const pm = this.model.mats.paint; const base = PAINTS.find((p) => p.id === this.progress.data.paint).hex;
    pm.color.set(base).lerp(new THREE.Color(0x2a2522), f * 0.45); pm.roughness = finish.paint.roughness + f * 0.45; pm.clearcoat = finish.paint.clearcoat - f * 0.8;
    pm.userData.wear = 0.12 + f * 0.88; if (pm.userData.wearU) pm.userData.wearU.value = pm.userData.wear;  // scuffs, chips and grime on the paint grow with the damage
  }
  _crashStart(impactSpeed, st) {
    const v = this.vehicle, root = this.model.root;
    if (!this._crashBody) {
      this._crashBody = new RigidBox(0.95, 0.6, 2.25, 1400);
      this._crashBody.onContact = (x, y, z, vn, vt) => {
        const C = this.crashSeq; if (!C) return; if (vn > C.land) C.land = vn;
        if (vt > C.grind) { C.grind = vt; C.gx = x; C.gy = y; C.gz = z; }
      };
    }
    const b = this._crashBody, k = clamp(impactSpeed / 25, 0.35, 1); root.updateMatrixWorld(); _cq.copy(root.quaternion);
    _cp.set(0, b.h.y, 0).applyQuaternion(_cq).add(root.position); const hn = this._lastHitN && this.time - this._lastHitN.t < 0.3 ? this._lastHitN : { nx: 0, nz: 0 };
    const ps = Math.sin(v.psi), pc = Math.cos(v.psi);
    // which way the blow pushed the car: across its body = a barrel roll, along it = a flip end over end
    let side = hn.nx * pc - hn.nz * ps; const fwd = hn.nx * ps + hn.nz * pc; if (Math.abs(side) + Math.abs(fwd) < 0.1) side = Math.random() < 0.5 ? -1 : 1;
    const rolly = Math.abs(side) >= Math.abs(fwd) * 0.6;
    // the body keeps the speed the car had before the stall cut it
    const pv = this._preStall || v; _cv.set(pv.vx * 0.7 + hn.nx * 6 * k, 5 + k * 5 + Math.random() * 2, pv.vz * 0.7 + hn.nz * 6 * k);
    const roll = rolly ? -Math.sign(side || 1) * (5 + k * 6 + Math.random() * 2) : (Math.random() - 0.5) * 3;
    const pitch = rolly ? (Math.random() - 0.5) * 2 : Math.sign(fwd || 1) * (4 + k * 5); b.reset(_cp, _cq, _cv, tumbleSpin(_cq, roll, pitch, (Math.random() - 0.5) * 4, _cw));
    // the sequence lasts the stall (game seconds; slow motion stretches its start)
    this.crashSeq = { t: 0, T: clamp(st + 0.3, 1.4, 2.6), land: 0, grind: 0, gx: 0, gy: 0, gz: 0, bursts: 0, flashed: false }; this.crashRoll = null;
    this.debris.burst(b.pos, b.vel, this.model.mats.paint.color, 0.6 + k * 0.5, b.q); this.slowMo(0.9, 0.28);
    this.hitStop = Math.max(this.hitStop || 0, 0.06);
  }
  _crashVisual(dt, root) {  // per frame while the car tumbles: the drawn car follows the rigid body, then is handed back
    const C = this.crashSeq, b = this._crashBody; C.t += dt; b.step(dt, this._debrisGround);
    containWreck(this.route,b);
    if (b.pos.y < this.pos.y - 25) C.t = Math.max(C.t, C.T - 0.35);  // went off the edge of a drop: cut the tumble short
    if (C.land > 3) {
      const kk = clamp(C.land / 14, 0, 1); this._impactFx(b.pos.x, b.pos.y - 0.4, b.pos.z, kk * 0.8); this.audio.blip('land', 0.3 + kk * 0.6);
      this.camShake = Math.max(this.camShake || 0, 0.2 + kk * 0.4); if (kk > 0.4 && C.bursts++ < 2) this.debris.burst(b.pos, b.vel, this.model.mats.paint.color, kk * 0.7, b.q);
    }
    if (C.grind > 3)
      for (let i = 0; i < 2; i++)
        this.sparks.emit(C.gx + (Math.random() - 0.5) * 0.5, C.gy + 0.05, C.gz + (Math.random() - 0.5) * 0.5, -b.vel.x * 0.3 + (Math.random() - 0.5) * 5, 1 + Math.random() * 3, -b.vel.z * 0.3 + (Math.random() - 0.5) * 5, 0.3 + Math.random() * 0.3, 0.22, -0.25, 1, 1, 0.75, 0.35, 1.3, 11);
    C.land = C.grind = 0;
    if (Math.random() < 0.6) this.smoke.emit(b.pos.x, b.pos.y + 0.4, b.pos.z, Math.random() - 0.5, 1.2 + Math.random(), Math.random() - 0.5, 1.4, 0.9, 2.5, 0.35, 0.12, 0.11, 0.11, 1.5, -0.6);
    b.pose(root);
    this.camPos.copy(root.position);
    if (C.t >= C.T) {
      // Cut under the fade instead of dragging the wreck through the rails.
      const spot = recoverySpot(this, this.routeProj.z);
      if (spot) {
        this.crashSeq = null;
        this._returnToRoad(spot);
        root.position.copy(this.trackBody.frame.position);
        root.quaternion.copy(this.trackBody.frame.q);
        this.camPos.copy(root.position);
        this.renderPsi = this.vehicle.psi;
      }
    }
  }
  // ---------------- main update ----------------
  // Integrate the real seconds up to each physics tick. A collision can start
  // slow motion halfway through a frame, including a second impact during recovery.
  _advanceDrive(seconds, ctl, choosing = false) {
    let remaining = Math.min(seconds, STEP * 12), elapsed = 0, slice = 0;
    this._hitFxDt = 0;
    let first = true;
    while (remaining > 1e-12) {
      if (this.inFlight) {
        this.slowT = this.hitStop = 0;
        this.timeScale = this.slowScale = 1;
      }
      const slow = this.slowT > 0, stop = !choosing && this.hitStop > 0;
      const factor = choosing ? 0.04 : stop ? 0.06 : 1;
      const scale = this.wrecked ? 1 : slow ? this.slowScale : this.timeScale;
      const rate = !slow && scale < 1 ? 4 : 0;
      // Split at the end of a pause, slow motion or the linear return to 1x.
      let span = remaining;
      if (slow) span = Math.min(span, this.slowT);
      if (stop) span = Math.min(span, this.hitStop);
      if (rate) span = Math.min(span, (1 - scale) / rate);
      const available = span * (scale + rate * span / 2) * factor;
      const need = STEP - this.acc, tick = available + 1e-12 >= need;
      if (tick) {
        // Invert the area under the speed curve to find the exact tick time.
        const area = need / factor;
        span = rate ? 2 * area / (scale + Math.sqrt(scale * scale + 2 * rate * area)) : area / scale;
      }
      remaining -= span;
      this.timeScale = Math.min(1, scale + rate * span);
      if (slow) this.slowT = Math.max(0, this.slowT - span);
      if (stop) this.hitStop = Math.max(0, this.hitStop - span);
      this._hitFxDt += span * factor;
      this.acc = tick ? 0 : this.acc + available;
      slice += tick ? need : available;
      if (tick || remaining <= 1e-12) {
        elapsed += slice;
        this.time += slice;
        this.run.time += slice;
        if (tick || first) this._driveSlice(ctl, first, tick);
        first = false;
        slice = 0;
      }
    }
    return elapsed;
  }
  _driveSlice(ctl, first, tick) {
    const v = this.vehicle, r = this.run;
    if (this.fall || this.crashSeq) {
      if (!tick) return;
      // Keep the field racing while the player is off the racing surface.
      this.destr.step(STEP, v.z);
      this.traffic.update(STEP, v, this.fall?.pos.y ?? this._crashBody.pos.y);
      if (this.race.on && !this.race.countT) this.race.playerHits(this, STEP);
      this._solveTrafficChain(false);
      if (this.fall) this._stepFall(STEP);
      return;
    }
    // Decide ownership before charging fuel. A held button cannot undo
    // the other action until released and pressed again.
    const driftHeld = !this.inFlight && v.speed > 9 && v.u > 0 &&
      (ctl.handbrake || (ctl.brake > .5 && Math.abs(ctl.steer) > .5 && v.speed > 18));
    if (first) {
      const boostEdge = (ctl.nitroTap || ctl.nitroDouble || (ctl.nitroHeld && !this._boostHeld)) && r.nitro > .5;
      if (!ctl.nitroHeld) this._blockBoost = false;
      if (!driftHeld) this._blockDrift = false;
      if (boostEdge) {
        this._blockBoost = false;
        this._blockDrift = driftHeld;
      }
      this._boostHeld = !!ctl.nitroHeld;
    }
    if (driftHeld && !this._blockDrift && (!this._driftHeld || this.burstT > 0 || this.padT > 0 || this.overdriveT > 0)) {
      this._blockBoost = !!ctl.nitroHeld;
      this.stopEffects();
    }
    this._driftHeld = driftHeld;
    // ---- nitro control ----
    const cap = this.stats.nitroCap;
    // perfect nitro: once the boost is lit, a second tap inside the timing window
    // (PN_A..PN_B s after ignition, shown on the nitro bar) upgrades it for the rest of this burn;
    // an early second tap is wasted, a late one switches the nitro off as before
    const since = this.nitroOn ? this.time - this.nitroOnT : -1;
    if (first && ctl.nitroTap) {
      if (this.nitroOn && !this.perfectN && since < PN_B && since > 0.12 && !ctl.nitroDouble) {
        if (since >= PN_A) this._perfectNitro(); else if (!this.pnTried) { this.pnTried = true; this.addToast('早了', 'bad'); }
      } else if (this.nitroLatch && this.time - this.latchT > 0.3) this.nitroLatch = false; else if (!this.nitroLatch) { this.nitroLatch = true; this.latchT = this.time; }
    }
    if (ctl.nitroRelease || this.wrecked || this.choice || r.nitro <= 0.5) this.nitroLatch = false;
    let wantNitro = !this._blockBoost && (ctl.nitroHeld || this.nitroLatch) && r.nitro > 0.5 && !this.wrecked;
    if (first && ctl.nitroDouble && r.nitro >= cap - 0.5 && this.burstT <= 0 && !this.wrecked) {
      this.burstT = this.stats.burstTime * UQ.uBurstMul(this.skills); this.burstDrain = cap / this.stats.burstTime; this.addToast('爆发', 'burst');
      for (let k = 0; k < 3; k++)
        this.fx.ring(v.x - Math.sin(v.psi) * (2 + k * 2.5), this.pos.y + 0.7, v.z - Math.cos(v.psi) * (2 + k * 2.5), this.nitroTint.hex, { r0: 1 + k * 0.5, r1: 6 + k * 2, T: 0.45 + k * 0.12, upright: true, yaw: v.psi, vx: v.vx * (0.6 - k * 0.15), vz: v.vz * (0.6 - k * 0.15) });
      this.say('burst', ['全速冲刺！', '氮气全开！', '满槽爆发，冲！'], 1); this.camShake = 0.25;
    }
    // A sub-tick frame still latches button edges, but it must not spend
    // fuel before deciding whether the next physics tick has thrust.
    if (!tick) return;
    const dt = STEP;
    if (this.burstT > 0) {
      this.burstT -= dt; r.nitro = Math.max(0, r.nitro - this.burstDrain * dt); wantNitro = false;
      if (this.burstT <= 0 || r.nitro <= 0) {
        this.burstT = 0;
        if (this.stats.perks && this.stats.perks.chain) { r.nitro = Math.min(cap, r.nitro + cap * 0.25); this.addToast('连锁', 'burst', '+25% 氮气'); }
      }
    } else if (wantNitro) { r.nitro = Math.max(0, r.nitro - 24 * dt); }
    if (this.overdriveT > 0) {
      this.overdriveT = Math.max(0, this.overdriveT - dt); wantNitro = false;  // overdrive: free full-power boost, nitro stays where it is
    }
    if (this.padT > 0) this.padT = Math.max(0, this.padT - dt); if (this.doubleT > 0) this.doubleT = Math.max(0, this.doubleT - dt);
    this._nitroFeedback(ctl.nitroHeld && !this._blockBoost,wantNitro,r.nitro);
    if (wantNitro && !this.nitroOn) { this.nitroOnT = this.time; this.pnTried = false; }
    if (!wantNitro) this.perfectN = false;
    this.nitroOn = wantNitro;
    // HUD: where the timing marker is (0..1 across the window), or null when there is nothing to hit
    this.pnWin = this.nitroOn && !this.perfectN && !this.pnTried && this.time - this.nitroOnT < PN_B ? (this.time - this.nitroOnT) / PN_B : null;
    // the announcer notices a full tank and heavy damage once each time they happen
    const full = r.nitro >= cap - 0.5; if (full && !this._nitroFull && this.time > 8 && !this.wrecked) this.say('nitrofull', ['氮气已满', '氮气满了，双击爆发！'], 1);
    this._nitroFull = full; const hurt = r.durability / this.stats.durability < 0.3; if (hurt && !this._hurt && !this.wrecked) this.say('hurt', ['车辆受损严重！', '车况危险，避开碰撞！'], 2);
    this._hurt = hurt;
    const rep = this.skills.lv.repair;  // slow self-repair: after 5 s without a hit the car regains 1.2% of its durability per second
    if (!this.wrecked && this.time - this.lastHitT > (rep ? 2 : 5) && r.durability < this.stats.durability) {
      r.durability = Math.min(this.stats.durability, r.durability + this.stats.durability * 0.012 * (rep ? rep + 2 : 1) * (this.stats.regen || 1) * dt);
      this._updateDamageLook();
    }
    let powerMul = (r.durability / this.stats.durability < 0.15 ? 0.82 : r.durability / this.stats.durability < 0.35 ? 0.9 : 1) * UQ.uPowerMul(this.skills, this);
    const pk = this.stats.perks || {}; if (pk.overclock && this.burstT > 0) powerMul *= 1.15;
    if (pk.draft) {
      const on = this._drafting();  // slipstream: tucked in 4-22 m behind a rival in the same lane
      if (on) {
        powerMul *= 1.08; r.nitro = Math.min(cap, r.nitro + 5 * this.stats.nitroGain * dt);
        if (!this._draftOn && this.time - (this._draftToastT || -99) > 8) { this._draftToastT = this.time; this.addToast('尾流', 'good', '+8% 动力'); }
      }
      this._draftOn = on;
    }
    if (this.stallT > 0) this.stallT = Math.max(0, this.stallT - dt);
    // comeback: in last place the car charges nitro fast (背水一战), so one crash before a gate is recoverable
    const RH = this.race.on && this.hud && this.hud.race, was = this.lastStand; this.lastStand = !!(RH && RH.danger && !this.choice);
    // everyone starts behind the pack: no "last place" nag on the grid or in the first seconds of a race
    const settled = !(this.race.countT > 0) && this.time - (this.race.goT ?? -99) > 6;
    if (this.lastStand && !was && !this.wrecked && settled) this.say('danger', '你在最后一名，快超车！', 2);
    const bf = !!(this.boss && this.boss.fighting); if (bf && !this._bossF) this.say('boss', 'Boss 来袭，撞它的车尾！', 3);
    this._bossF = bf; if (this.lastStand) r.nitro = Math.min(cap, r.nitro + 16 * dt);
    if (this.skills.lv.drift && v.drifting && v.speed > 9) r.nitro = Math.min(cap, r.nitro + this.skills.lv.drift * 12 * (this.skills.syn('perpetual') ? 2 : 1) * dt);
    this.rammer = this.burstT > 0 || this.overdriveT > 0 || this.padT > 0 || v.speed * 3.6 >= this.skills.spikeKmh();
    const grid = this.race.on && this.race.countT > 0;  // grid countdown: the car is held; note when the throttle went down for the launch timing
    if (grid) {
      v.vx = 0; v.vz = 0;  // parked on the line (brake at a standstill would reverse)
      // only a real press counts for the launch: auto throttle players tap the gas button in the last second
      const pressed = ctl.throttle > 0 && !ctl.gasAuto; if (pressed && this.launchAt === undefined) this.launchAt = this.race.countT; if (!pressed) this.launchAt = undefined;
      this.launchHeld = pressed;
    }
    const exitSlide = this.nitroOn || this.burstT > 0 || this.padT > 0 || this.overdriveT > 0;
    const input = {
      throttle: this.wrecked || this.stallT > 0 || grid ? 0 : ctl.throttle,
      brake: grid || this._blockDrift ? 0 : ctl.brake,
      steer: exitSlide && (v.drifting || v.driftMode) ? (ctl.steerTarget ?? ctl.steer) : ctl.steer,
      airSteer: grid || this.choice ? 0 : (ctl.steerTarget ?? ctl.steer),
      handbrake: grid || (ctl.handbrake && !this._blockDrift),
      nitro: this.nitroOn ? (this.perfectN ? PN_MUL : 1) : 0, burst: !this.wrecked && (this.burstT > 0 || this.overdriveT > 0 || this.padT > 0),
    };
    this._pX = v.x; this._pZ = v.z; this._pPsi = v.psi;
    this._physicsStep(STEP, input, powerMul);
    this.skidMarks?.sample(this);
    if (this.fall || this.crashSeq) return;
    // A 100 ms frame can skip the entire flyover or side pass. Score both
    // after contact resolution, before the next physics tick.
    if (this.air.y > 0) this.skills._flyover(this, this.air);
    this._nearMisses();
    this._airEvents(ctl);
    if (this.air.landing) this.skills.land(this);
  }
  update(seconds, ctl) {
    this._ctl = ctl; if (!this.active) return;
    if (this.wrecked) {
      this.wreckT += seconds;
      return;
    }
    this.resetFade = Math.max(0, (this.resetFade || 0) - seconds / .34);
    const choosing = !!this.choice;
    if (choosing && ctl.pick) this.pickChoice(ctl.pick - 1);
    const dt = this._advanceDrive(seconds, ctl, choosing), v = this.vehicle, r = this.run;
    // ---- frame-rate systems ----
    this.speedKmh = v.speed * 3.6; this.traffic.spawnAround({ z: v.z, vz: v.vz }, dt, r.dist);
    if (!this.fall && !this.crashSeq) {
      this._driftScore(dt); this._progress(dt); this._chainTimer(dt);
      this._pickupsUpdate(dt); this._padsUpdate(dt); this._shockUpdate(dt);
    }
    if (Math.abs(v.z - this.obstaclesBuiltZ) > 40) { this.obstacles.build(v.z); this.obstaclesBuiltZ = v.z; }
    this.destr.update(dt, v.z); this.boss.update(dt, this);
    if (!this.boss.present) this.drafting = false;
    this.race.update(dt, this);
    if (this.wrecked) { this._hud(); return; }
    if (this.fall || this.crashSeq) {
      this._effects(dt); this._visual(dt); this._hud();
      return;
    }
    this.skills.update(dt, this, this.choice ? {} : ctl);
    this._stuntTrack();
    if (this.air.y > 0.3) this.missions.ev('air', dt);  // missions: running values and the clock-driven goals
    this.missions.value('speed', Math.round(this.speedKmh)); this.missions.value('dist', Math.floor(r.dist / 100) / 10); this.missions.update();
    if (this.flashT > 0) this.flashT = Math.max(0, this.flashT - dt);
    this.flashLight.intensity = this.flashT > 0 ? (this.flashT / 0.35) * 220 : 0;
    if (this.flashT > 0) this.flashLight.position.set(this.flashLight.position.x + v.vx * dt * 0.7, this.flashLight.position.y, this.flashLight.position.z + v.vz * dt * 0.7);
    this._effects(dt); this._visual(dt); this._hud(); if (this.rescueCool > 0) this.rescueCool -= dt;
    if (r.magnetT > 0) r.magnetT = Math.max(0, r.magnetT - dt); if (r.ghostT > 0) r.ghostT = Math.max(0, r.ghostT - dt);
  }
  _airEvents(ctl) {
    const ay = this.air.y;  // take-off / touch-down sounds for every way of leaving the road (jump, springs, pads, passives)
    if (ay > 0 && !(this._airPrev > 0)) { this._airPk = 0; this._airVy = this.air.vy; if (this.air.vy > 7) this.audio.blip('takeoff', clamp(this.air.vy / 13, 0.5, 1)); }
    if (ay > 0) this._airPk = Math.max(this._airPk || 0, ay);
    else if (this._airPrev > 0 && (this._airPk || 0) > 0.6) {
      const k = clamp(0.45 + this._airPk / 5, 0.45, 1); this.audio.blip('land', k);
      const v = this.trackBody.frame.position, y = v.y, n = Math.round(10 + k * 14);  // touch-down: a ring of road dust thrown outwards, sparks off the floor pan on big drops
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, sp = 4 + Math.random() * 4 * k;
        this.smoke.emit(v.x + Math.sin(a) * 1.2, y + 0.25, v.z + Math.cos(a) * 1.8, Math.sin(a) * sp + this.vehicle.vx * 0.3, 0.6 + Math.random(), Math.cos(a) * sp + this.vehicle.vz * 0.3, 0.9 + k * 0.5, 0.9, 3.4, 0.3, 0.62, 0.58, 0.52, 2.4, -0.4);
      }
      if (this._airPk > 2.2) this._sparks(v.x, y + 0.2, v.z, Math.round(10 + this._airPk * 3));
      this.camShake = Math.max(this.camShake || 0, this.air.bigRamp ? 0.18 : 0.2 + k * 0.3);
      if (this._airPk > 1.4) {  // a ring of displaced air races out across the tarmac, the car squats on its springs
        this._wave(v.x, y + 0.06, v.z, { r0: 1.2, r1: 5 + this._airPk * 1.6, life: 0.4, color: 0xcfe6ff, a: 0.35 + k * 0.25 });
        this.impactBlur = Math.max(this.impactBlur, 0.2 + k * 0.3);
      }
      this.jolt.vp -= 0.5 + k * 0.6; if (this._airPk > 1.5) this._perfectLanding(ctl); if (this.trick) this._trickReward(this.trick);
      if (this.longJump && !this.net.gapAt(this.routeProj.z)) this._longJumpLanded();
    }
    if (ay <= 0) { this.trick = null; this.air.bigRamp = false; }
    this._airPrev = ay;
  }
  _physicsStep(dt, input, powerMul) {
    const v = this.vehicle;
    const pr = this._pickRoute(v.x, v.z), route = this.route;
    const piece = route === this.net.main && this.net.stuntAt(pr.z);
    if (piece) { Object.assign(_stIn, input); _stIn.steer = (input.steer || 0) * 0.52; input = _stIn; }
    this.gravel = !piece && Math.abs(pr.lateral) > route.half + 0.15;
    const off = UQ.uOffroad(this.skills), grip = (this.gravel ? 0.72 + 0.25 * off : 0.97) * (1 + 0.05 * (this.skills.lv.corner || 0));
    const body = this.trackBody ??= new TrackBody();
    // A dive can halve the airtime after the trick has already committed.
    // Finish the rotation first, then apply held braking on physics ticks.
    if (this.skills.lv.dive && input.brake > .3 && this.air.y > .3 && !this.choice &&
        !this.wrecked && (!this.trick || this.trick.t >= this.trick.T)) {
      if (this.air.vy > -25) this.air.vy = Math.max(-25, this.air.vy - 40 * dt);
      this.air.dived = true;
    }
    const re = this.routeProj = body.step(this, pr, dt, input, {
      edgeAssist: !this.wrecked && !this.crashSeq,
      grip, drag: this.gravel ? 4.5 - 3.5 * off : 1, powerMul, gradeFor: slope => UQ.uGrade(this.skills, slope),
    });
    this.pos.set(v.x, re.y, v.z);
    if (!body.flight && !this.wrecked && route === this.route && this.ramps.live.size) {
      const lip = this.ramps.hit(route, pr.z, re.z, re.lateral);
      if (lip) this._launchRamp(lip);
    }
    if (body.missed) {
      this._gapFall(body.missed);
      return;
    }
    if (this.trick && this.air.y > 0) this.trick.t += dt;
    const wall = airWall(this.route,re.z,body.frame);
    if (wall || (!body.frame.air && this.air.y < (body.frame.piece ? 3.4 : .85) &&
        (!body.flight || Math.abs(re.lateral) < this.route.half + this.route.shoulder + .5))) this._rails(re,dt);
    this.destr.step?.(dt, v.z);
    if (body.flight && this.air.y > 2.4 && !piece && this.net.structureAt?.(route.id, re.z)?.kind === 'tunnel') {
      const depth = ceilingPenetration(this);
      if (depth > 0) {
        const impact = Math.max(0, this.air.vy);
        this.air.y = Math.max(0.001, this.air.y - (depth + 0.005) / body.frame.N.y);
        this.air.vy = Math.min(this.air.vy, -impact * 0.22);
        body.syncContact(this);
        if (impact > 2) {
          this._damage(impact * 0.45, 'obstacle', impact);
          this._sparks(v.x, body.flight.y + 1.14, v.z, 12);
        }
      }
    }
    if (!this.wrecked && !this.crashSeq) {
      if (this.ramps.live.size && route === this.route) this.ramps.checkHoops(this, pr, re);
      this.traps?.checkFrame(this);
    }
    this._obstacleHits();
    if (!this.crashSeq) this._destrHits();
    this.traffic.update(dt, v, body.flight?.y ?? body.frame.position.y + this.air.y);
    const hitTraffic = this._trafficHits();
    if (this.boss?.present && !this.crashSeq) this._bossHits(dt);
    if (this.race.on && !this.race.countT) {
      this._syncHull();
      this.race.playerHits(this, dt);
      if (!this.race.won) this.race.stepHazards(dt, this);
    }
    this._solveTrafficChain(hitTraffic);
    if (this.skills.missiles?.length || this.skills.mines?.length) this.skills.stepProjectiles(dt, this);
    this._syncHull();
  }
  _rails(pr, dt) {
    const v = this.vehicle, route = this.route, rails = route.railAt(pr.z), limit = railLimit(route,this.trackBody.frame);
    route.sample(pr.z, _s); const nx = _s.nx; const nz = _s.nz; const sp = Math.sin(v.psi);
    const cp = Math.cos(v.psi); let maxL = -Infinity; let minL = Infinity; let maxC = null;
    let minC = null;
    for (const fl of [-1, 1]) {
      for (const fw of [-1, 1]) {
        const cx = sp * HL * fl + cp * HW * fw, cz = cp * HL * fl - sp * HW * fw, lat = pr.lateral + cx * nx + cz * nz;
        if (lat > maxL) { maxL = lat; maxC = [cx, cz]; }
        if (lat < minL) { minL = lat; minC = [cx, cz]; }
      }
    }
    if (this.trackBody.flight && Math.abs(pr.lateral) > limit - 2.6) {
      if (pr.lateral > 0) maxL = pr.lateral + flightRailExtent(this,1);
      else minL = pr.lateral - flightRailExtent(this,-1);
    }
    const sides = [{ has: rails[1], pen: maxL - limit, dir: 1, c: maxC, idx: 1 }, { has: rails[0], pen: -limit - minL, dir: -1, c: minC, idx: 0 },];
    for (const sd of sides) {
      if (!sd.has || sd.pen <= 0) { if (dt && this.railContact[sd.idx] > 0) this.railContact[sd.idx] = Math.max(0, this.railContact[sd.idx] - dt * 4); continue; }
      const ox = -nx * sd.dir * sd.pen, oz = -nz * sd.dir * sd.pen; v.x += ox; v.z += oz;  // push out
      const vn = (v.vx * nx + v.vz * nz) * sd.dir; // + into rail
      if (this.trackBody.airTrim * sd.dir > 0) this.trackBody.airTrim = 0;
      if (!dt || (!this.trackBody.frame.piece && this.air.y >= .85)) {
        // Solver corrections and the invisible extension above the steel
        // rail must not trigger scrape damage or replay impact effects.
        const outward = Math.max(0,vn)*sd.dir;
        v.vx -= nx*outward; v.vz -= nz*outward;
        if (dt) this.railContact[sd.idx] = 0;
        continue;
      }
      if (vn > 0) {
        const m = v.p.mass, e = 0.18, j = (1 + e) * vn * m, jx = -nx * sd.dir * j;
        const jz = -nz * sd.dir * j; v.applyImpulse(sd.c[0] * 0.35, sd.c[1] * 0.35, jx, jz);
        const tx = -nz, tz = nx, vt = v.vx * tx + v.vz * tz, dvt = Math.min(Math.abs(vt), vn * 0.35 + 3 * dt);  // friction along rail
        v.vx -= tx * sign(vt) * dvt; v.vz -= tz * sign(vt) * dvt;
        const since = this.time - this.railT[sd.idx];  // damage: impact vs scrape with contact protection
        if (vn > 1.4 && (since > 0.35 || vn > (this.railVn || 0) + 4)) {
          const dmg = Math.pow(vn, 1.3) * 0.75; this._damage(dmg, 'rail', vn); this.railT[sd.idx] = this.time; this.railVn = vn;
          this._impactFx(v.x + sd.c[0], this.pos.y + 0.58, v.z + sd.c[1], vn / 20, -nx * sd.dir, -nz * sd.dir, 'rail');
        }
      }
      const spd = v.speed;  // scrape
      if (spd > 4) {
        this._damage(0.5 * dt * (spd / 20), 'rail', 0);
        this.scraping = 0.15;
        // a constant shower off the panel that is grinding the rail
        if (Math.random() < dt * Math.min(90, spd * 2)) {
          this._metalContact(v.x + sd.c[0], this.pos.y + .54, v.z + sd.c[1], Math.min(1, spd / 60), -nx * sd.dir, -nz * sd.dir, 'scrape');
        }
      }
      this.railContact[sd.idx] = 1;
    }
  }
  _obstacleHits() {
    const v = this.vehicle;
    for (const o of this.obstacles.list) {
      const dx = o.x - v.x, dz = o.z - v.z; if (dx * dx + dz * dz > 49) continue;
      if (o.kind === 'cone') {
        if (this.obstacles.knocked.has(o.id)) continue;
        if (propContact(this, o, 0, 0.44, 0.7, 0.44, _hit)) {
          const sp = v.speed; this.obstacles.knocked.set(o.id, { x: o.x + v.vx * 0.12, z: o.z + v.vz * 0.12, yaw: Math.random() * 6 }); this.obstaclesBuiltZ = -1e9;
          this._damage(0.6, 'obstacle', 0); v.vx *= 0.985; v.vz *= 0.985; this.audio.blip('impact', 0.15);
          if (sp > 8) this._chainBreak('锥桶');
        }
      } else if (propContact(this, o, o.yaw, 2 * o.hw, 1, 2 * o.hl, _hit)) {
        if (this.air.y > 0 && _hit.rise < Math.min(_hit.depth, 0.15 + Math.max(0, -this.air.vy) * STEP)) {
          this.air.y += _hit.rise + 0.003;
          if (this.air.vy < 0) this.air.vy *= this.air.vy < -2 ? -0.18 : 0;
          this.trackBody.syncContact(this);
          continue;
        }
        v.x += _hit.nx * _hit.depth; v.z += _hit.nz * _hit.depth; const vn = -(v.vx * _hit.nx + v.vz * _hit.nz);
        if (vn > 0) {
          const j = 1.2 * vn * v.p.mass; v.applyImpulse(-_hit.nx * HL * 0.3, -_hit.nz * HL * 0.3, _hit.nx * j, _hit.nz * j);
          if (this.time - (this.obT || -10) > 0.4) {
            this._damage(Math.pow(vn, 1.35) * 0.95, 'obstacle', vn); this.obT = this.time;
            this._impactFx(v.x - _hit.nx * 2, this.pos.y + 0.5, v.z - _hit.nz * 2, vn / 18, _hit.nx, _hit.nz);
          }
        }
      }
    }
  }
  _syncHull() {
    const v = this.vehicle, body = this.trackBody;
    if (!body) return;
    if (v.x !== this.pos.x || v.z !== this.pos.z) {
      this.routeProj = this._pickRoute(v.x, v.z);
      // A pack can squeeze the player through a wall after the tyre step.
      // Constrain the corrected hull before the next pair is tested.
      const pr = this.routeProj;
      if (Math.abs(pr.lateral) > this.route.half + this.route.shoulder - 2.5 &&
          airWall(this.route,pr.z,body.frame)) {
        const x = v.x, z = v.z;
        this._rails(pr, 0);
        if (x !== v.x || z !== v.z) this.routeProj = this._pickRoute(v.x,v.z);
      }
      this.pos.set(v.x, this.routeProj.y, v.z);
      body.syncContact(this);
    } else if (body.flight) body.syncContact(this);
  }
  _solveTrafficChain(hitTraffic = true) {
    // The traffic solver can push a queue back into a racer. Re-test
    // nearby hulls without re-awarding the original collision.
    const rivals = this.race?.on ? this.race.list : null;
    const mixed = rivals?.length && !this.race.countT && this.traffic.cars.length;
    // A full grid compressed against a truck needs more iterations than
    // a single pair. Stop on the first clean pass in either case.
    const limit = mixed && rivals.length > 3 ? 80 : 24;
    for (let pass = 0; pass < limit; pass++) {
      const changed = this.traffic.solvePairs?.(rivals);
      // An AI may have moved the player into a previously clear car after
      // the first traffic check. Revisit all affected pairs in this tick.
      if (!changed && !hitTraffic && !pass && !mixed) break;
      let touched = false;
      if (!this.fall && !this.crashSeq) {
        this._syncHull();
        touched = this._trafficHits(true);
      }
      if (mixed && (changed || touched || pass)) {
        if (touched) this._syncHull();
        if (this.race.solvePack(this, rivals, 1, true)) touched = true;
      }
      if (!touched) break;
    }
  }
  _trafficHits(secondary = false) {
    const v = this.vehicle;
    if (this.crashSeq) return false;
    let touched = false;
    for (const c of this.traffic.cars) {
      if (!trafficNearby(this, c)) continue;
      const dx = c.x - v.x, dz = c.z - v.z;
      // Another impact in this substep may have moved the hull already.
      this._syncHull();
      if (!trafficContact(this, c, _hit)) {
        if (_hit.wreck) touched = true;
        continue;
      }
      // 幻影: the traffic is not there for you (a free near-miss as you slip through it)
      if (this.run.ghostT > 0) { if (!c.ghosted) { c.ghosted = true; this.run.score += 80 * this._mult(); } continue; }
      touched = true;
      c.nmContact = true;
      if (this.air.y > 0) c.flownT = this.air.t0;
      if (c.driver && supportRoof(c.driver, this.air.vy, _hit.drop, _hit.depth, this)) {
        c.driver.publish(c);
        continue;
      }
      if (secondary) {
        if (this.trackBody && supportRoof(this, c.vy || 0, _hit.rise, _hit.depth, c)) continue;
      } else if (resolveRoof(this, c, _hit) || this._tryTakedown(c)) continue;
      const mP = v.p.mass, mT = c.T.mass, tot = mP + mT;
      shiftOnTrack(this, _hit.nx, _hit.nz, _hit.depth * mT / tot);
      shiftOnTrack(c.driver, _hit.nx, _hit.nz, -_hit.depth * mP / tot, c);
      const cvx = c.vx, cvz = c.vz, rvx = v.vx - cvx, rvz = v.vz - cvz;  // relative velocity
      const vn = rvx * _hit.nx + rvz * _hit.nz; // <0 approaching
      if (vn < 0) {
        const e = 0.25, j = (-(1 + e) * vn) / (1 / mP + 1 / mT);
        // The centre of the contact patch is offset on a glancing blow.
        const lever = clamp((dx * _hit.nz - dz * _hit.nx) * 0.45, -HW, HW);
        v.applyImpulse(lever * _hit.nz, -lever * _hit.nx, _hit.nx * j, _hit.nz * j);
        this.traffic.knock(c, (-_hit.nx * j) / mT, (-_hit.nz * j) / mT, -lever * j / (mT * 2.5));
        const impact = -vn;
        // Launch and shed parts according to the change in speed of the
        // struck body. A loaded truck resists a blow that wrecks a hatch.
        if (j / mT > 12) {
          const k = Math.min(1, (j / mT) / 25);
          this.traffic.launch(c, c.vx, c.vz, (c.vy || 0) + 4 * k, c.spin, -_hit.nx * 3 * k, _hit.nz * 4 * k);
          this.debris.burst(c.body.pos, c.body.vel, c.paintMat.color, k, c.body.q);
        }
        const since = this.time - c.contactT;
        if (since > 0.6 || impact > (c.lastImpact || 0) + 4) {
          const dmg = Math.pow(impact, 1.35) * 0.8 * (c.type === 'truck' ? 1.25 : 1) * P.trafficDamageMul(this.skills); this._damage(dmg, 'traffic', impact);
          c.lastImpact = impact; this._impactFx(v.x - _hit.nx * 1.5, this.pos.y + 0.6, v.z - _hit.nz * 1.5, impact / 20, _hit.nx, _hit.nz);
        }
        c.contactT = this.time;
      } else syncTraffic(c);
    }
    return touched;
  }
  // ---------------- takedowns ----------------
  // boosting into traffic sends it flying instead of wrecking the player
  _tryTakedown(c) {
    const v = this.vehicle, hard = this.rammer; if (this.wrecked || (!hard && !this.nitroOn)) return false; if (c.type === 'truck' && !hard) return false;
    if (v.vx * _hit.nx + v.vz * _hit.nz >= -1) return false;
    const cvx = c.vx, cvz = c.vz;
    const impact = Math.max(0, -((v.vx - cvx) * _hit.nx + (v.vz - cvz) * _hit.nz)); if (impact < (hard ? 4 : 7)) return false;
    shiftOnTrack(this, _hit.nx, _hit.nz, _hit.depth);
    // Powered ramming adds effective inertia. Resolve only the closing
    // component, preserving both vehicles' tangential momentum.
    const mass = v.p.mass * (hard ? 7 : 4);
    const j = 1.18 * impact / (1 / mass + 1 / c.T.mass);
    v.vx += _hit.nx * j / mass; v.vz += _hit.nz * j / mass;
    const kick = j / c.T.mass, lift = Math.min(11, kick * 0.18);
    // Estimate r x impulse at bumper height in the struck car's local
    // frame. Lift acts at the struck end, opposing the pitch from the
    // horizontal push below the centre of mass. Use box inertia per kg.
    const { len, wid, h } = c.T, below = h / 2 - 0.55;
    const sin = Math.sin(c.psi), cos = Math.cos(c.psi);
    const side = _hit.nx * cos - _hit.nz * sin, end = _hit.nx * sin + _hit.nz * cos;
    const lever = ((v.x - c.x) * _hit.nz - (v.z - c.z) * _hit.nx) * 0.5;
    const yaw = 12 * lever * kick / (len ** 2 + wid ** 2);
    const roll = 12 * side * (wid * lift / 2 - below * kick) / (wid ** 2 + h ** 2);
    const pitch = 12 * end * (below * kick - len * lift / 2) / (len ** 2 + h ** 2);
    this.traffic.launch(c, cvx - _hit.nx * kick, cvz - _hit.nz * kick,
      (c.vy || 0) + lift, (c.spin || 0) + clamp(yaw, -4, 4), clamp(roll, -6, 6), clamp(pitch, -5, 5));
    this.debris.burst(c.body.pos, c.body.vel, c.paintMat.color, clamp(impact / 25, 0.25, 1), c.body.q);
    this.audio.blip('wreck', clamp(impact / 26, .5, 1));
    this._metalContact(v.x - _hit.nx * 1.6, this.pos.y + .6, v.z - _hit.nz * 1.6, Math.min(1, impact / 22), _hit.nx, _hit.nz);
    this._takedownReward(c.root.position.x, c.root.position.y, c.root.position.z, '', c.type === 'truck' ? 2 : 1, true, c);
    return true;
  }
  _takedownReward(x, y, z, label, k = 1, silent = false, traffic = null) {
    const r = this.run; P.onKO(this.skills, this, false, x, z, y); UQ.uKO(this.skills, this); r.takedowns++;
    this.missions.ev('ko'); const mult = this._mult(); const coins = 10 * k * this._routeMul() * (1 + (mult - 1) * 0.1); this._bank(coins, 'ko');
    const pts = 250 * k * mult; r.score += pts; if (this.overdriveT <= 0 && this.burstT <= 0) r.nitro = Math.min(this.stats.nitroCap, r.nitro + 10 * this.stats.nitroGain);
    this._chainAdd(1);
    if (traffic) return;
    // Keep feedback on the wreck. A chase camera can drive through the contact point.
    const n = this.trackBody?.frame.N ?? THREE.Object3D.DEFAULT_UP;
    this._sparks(x + n.x * .6, y + n.y * .6, z + n.z * .6, 10);
    if (silent) return;
    this.addToast(label, 'burst', `+${Math.round(pts)}`); this.camShake = Math.max(this.camShake || 0, 0.45);
    this.slowMo(0.22, 0.32, true);
  }
  // ---------------- boost pads ----------------
  // Skills can extend padT, but only track contact can start or refresh the zoom.
  get padZoom() { return this.padT > 0 && this.time < this.padZoomUntil; }
  _padsUpdate(dt) {
    const v = this.vehicle; this.net.routesAt(v.z, _routes); this.pads.update(dt, v.z, _routes); this.ramps.update(dt, v.z, _routes);
    this.traps.update(dt, v.z, _routes); if (this.wrecked) return;
    const tp = this.routeProj;
    if (tp) { const t = this.traps.cross(this._trapPz ?? tp.z, tp.z, this.route); if (t) this._trapHit(); this._trapPz = tp.z; }
    if (this.air.y > 0.05) return;
    const p = this.pads.hit(v.x, v.z, this.route); if (!p) return;
    const fx = Math.sin(v.psi), fz = Math.cos(v.psi), u = v.vx * fx + v.vz * fz, top = this.stats.topSpeed / 3.6;
    const add = Math.max(0, Math.min(PAD_KICK.add, top * 1.12 - u)); v.vx += fx * add; v.vz += fz * add; this.padT = PAD_KICK.time;
    this.padZoomUntil = this.time + PAD_KICK.time;
    this.missions.ev('pad'); this.run.score += 60 * this._mult(); this.audio.blip('pad', 1);
    this.camShake = Math.max(this.camShake || 0, 0.2); this._flash('rgba(110,220,255,0.45)', 0.4);
    if (!this.padNoticed) { this.padNoticed = true; this.addToast('加速带', 'pickup'); }
  }
  _drafting() {
    const pr = this.routeProj; if (!this.race.on || !pr || this.route !== this.net.main || this.vehicle.speed < 20) return false;
    for (const o of this.race.list) { if (!o.active || o.out) continue; const d = o.s - pr.z; if (d > 4 && d < 22 && Math.abs(o.lat - pr.lateral) < 1.8) return true; }
    return false;
  }
  // A clean landing grants speed and nitro without changing the lens.
  _perfectLanding(ctl) {
    const v = this.vehicle, pr = this.routeProj; if (!pr || this.wrecked) return;
    const rp = Math.atan2(pr.sin, pr.cos), hd = Math.abs(Math.atan2(Math.sin(v.psi - rp), Math.cos(v.psi - rp)));
    const lander = !!(this.stats.perks && this.stats.perks.lander);
    if (hd > (lander ? 0.24 : 0.14) || this.time - this.lastHitT < 0.6 || !((ctl && ctl.throttle) > 0.4) || v.speed < 15) {
      if (hd > 0.3) this.addToast('落地不稳', 'bad');
      return;
    }
    const fx = Math.sin(v.psi), fz = Math.cos(v.psi), u = v.vx * fx + v.vz * fz, top = this.stats.topSpeed / 3.6;
    const add = Math.max(0, Math.min(PAD_KICK.add * 0.6, top * 1.1 - u)); v.vx += fx * add; v.vz += fz * add; this.padT = Math.max(this.padT, 0.7);
    const r = this.run; r.nitro = Math.min(this.stats.nitroCap, r.nitro + this.stats.nitroCap * (lander ? 0.2 : 0.12)); r.score += 250 * this._mult(); this._chainAdd(1);
    this.missions.ev('land'); this.audio.blip('ignite', 0.6); this._igniteWave(0.7);
    this.addToast('完美落地', 'good', '+氮气');
  }
  _trapHit() {  // speed camera: the reading flashes up with a star rating; the best one ever is kept
    const kmh = Math.round(this.speedKmh), stars = TRAP_STARS.filter((t) => kmh >= t).length, rec = this.progress.data.records, best = rec.bestTrap || 0;
    const isRecord = kmh > best && best > 0; rec.bestTrap = Math.max(best, kmh); const r = this.run; r.bestTrap = Math.max(r.bestTrap || 0, kmh);
    this._flash('rgba(255,255,255,0.55)', 0.22); this.audio.blip(stars ? 'pad' : 'ui', stars ? 0.8 : 0.4); const starTxt = '★'.repeat(stars) + '☆'.repeat(3 - stars);
    this.addToast(`测速 ${kmh} km/h`, stars ? 'good' : 'pickup', starTxt + (isRecord ? ' · 新纪录' : '')); if (!stars) return;
    this._bank([0, 4, 8, 15][stars], 'drive'); r.score += 300 * stars * this._mult(); r.nitro = Math.min(this.stats.nitroCap, r.nitro + this.stats.nitroCap * 0.06 * stars);
    this._chainAdd(stars); this.missions.ev('trap', stars); if (stars === 3) this.say('trap', isRecord ? `测速新纪录，${kmh}！` : ['三星测速！', '极速通过！', `${kmh}，满分！`], 2);
  }
  _trickReward(tr) {
    this.trick = null; if (tr.t < tr.T * 0.97 || this.wrecked) return;
    const r = this.run; r.score += 600 * this._mult(); r.nitro = Math.min(this.stats.nitroCap, r.nitro + this.stats.nitroCap * 0.15); this._chainAdd(2);
    this.missions.ev('trick'); this.audio.blip('hoop', 0.8); this.addToast(tr.kind === 'spin' ? '360°' : '桶滚', 'good', '+600');
    this.say('trick', tr.kind === 'spin' ? ['漂亮的飞旋！', '三百六十度！', '空中转体！'] : ['桶滚！', '漂亮的翻滚！', '空中翻转！'], 2);
  }
  // ---------------- ramps & hoops ----------------
  _breakFrame(point, steel, driver = this) {
    const v = driver.vehicle;
    const speed = Math.hypot(v.vx, v.vz, driver.air.vy);
    const loss = clamp(speed / 80, 0.15, 1) * (steel ? 0.17 : 0.045);
    v.vx *= 1 - loss; v.vz *= 1 - loss;
    driver.air.vy *= 1 - loss;
    if (driver === this) this._damage(speed * loss * 0.6, 'obstacle', speed * loss);
    this._sparks(point.x, point.y, point.z, steel ? 26 : 14);
    if (steel && driver === this && speed > 4) this._metalContact(point.x, point.y, point.z, Math.min(1, speed / 60), 0, 0);
    if (this.debris) {
      const velocity = _cv.set(v.vx, driver.air.vy, v.vz).multiplyScalar(0.26);
      for (let i = 0; i < 9; i++) {
        _cp.copy(velocity);
        _cp.x += Math.random() * 8 - 4;
        _cp.y += Math.random() * 5;
        _cp.z += Math.random() * 6 - 3;
        this.debris.spawn('glass', point, _cp, null, 15);
      }
    }
    this.audio.blip('impact', clamp(speed / 90, 0.15, 0.9));
  }
  _launchRamp(rp) {
    const v = this.vehicle, air = this.air;
    if (launchFromRamp(this, rp) < 8) return;
    this.skills.dj = false;
    const st = (this._ctl && this._ctl.steer) || 0, T = (air.vy / 9.81) * 1.5;  // air tricks, picked at the lip: nitro lit = a flat 360, steering hard = a barrel roll that way
    this.trick = this.burstT > 0 || this.nitroOn ? { kind: 'spin', dir: st > 0.2 ? 1 : st < -0.2 ? -1 : Math.random() < 0.5 ? 1 : -1, T, t: 0 } : Math.abs(st) > 0.5 ? { kind: 'roll', dir: Math.sign(st), T, t: 0 } : null;
    if (this.trick && !canFinishTrick(this, T)) this.trick = null;
    this.run.score += (rp.big ? 120 : 60) * this._mult();
    // the last ramp of a jump run is a long jump: the distance flown is measured and starred
    this.longJump = rp.long ? { z0: this.routeProj.z } : null; this.audio.blip('ramp', rp.big ? 1 : 0.75);
    // Big ramps get one sustained pullback from the camera rig.
    air.bigRamp = !!rp.big;
    this.camShake = Math.max(this.camShake || 0, 0.18);
    if (!rp.big) this.fovKick = Math.max(this.fovKick, 4);
    if (!this.rampNoticed) { this.rampNoticed = true; this.addToast('跳台', 'pickup', '转向=桶滚 · 氮气=飞旋'); }
  }
  _hop() {  // 弹跳: a jump straight off flat road, over the traffic (tricks work as off a ramp)
    const air = this.air; if (air.y > 0.05) return;
    air.vy = 10.5; air.y = 0.01; air.t = 0; air.t0 = this.time;
    const st = (this._ctl && this._ctl.steer) || 0, T = (air.vy / 10) * 0.8;
    this.trick = this.nitroOn ? { kind: 'spin', dir: st >= 0 ? 1 : -1, T, t: 0 } : Math.abs(st) > 0.5 ? { kind: 'roll', dir: Math.sign(st), T, t: 0 } : null;
    if (this.trick && !canFinishTrick(this, T)) this.trick = null;
    this.addToast('弹跳', 'pickup', '空中转向=桶滚');
    this.fx.ring(this.vehicle.x, this.pos.y + 0.08, this.vehicle.z, 0xa8ff6a, { r0: 1, r1: 6, T: 0.4, vx: this.vehicle.vx * 0.7, vz: this.vehicle.vz * 0.7 });
    this.audio.blip('ramp', 0.9); this.fovKick = Math.max(this.fovKick, 5);
  }
  _resetContact() {
    this.skidMarks?.disconnect();
    this.cameraReset = true;
    this.longJump = this.stunt = this.trick = null;
    this.trackBody = new TrackBody();
    this.air = { y: 0, vy: 0, t: 0 };
    this._airPrev = 0;
    this._pX = undefined;
    this.routeProj = this._pickRoute(this.vehicle.x, this.vehicle.z);
    this.pos.set(this.vehicle.x, this.routeProj.y, this.vehicle.z);
  }
  _gapFall() {
    if (this.fall || this.wrecked || this.crashSeq) return;
    this.fall = beginFall(this);
    this.longJump = this.trick = null;
    this.stopEffects();
    this._damage(12, 'fall', 0);
    this._chainBreak();
    this.run.gapFalls = (this.run.gapFalls || 0) + 1;
    this.audio.blip('swoosh', .75);
  }
  _stepFall(dt) {
    const f = this.fall;
    f.t += dt;
    f.remaining = Math.max(0, f.duration-f.t);
    f.body.step(dt, () => null);
    if (f.remaining > 1e-8) return;
    const spot = recoverySpot(this, this.routeProj.z-12, clamp(this.vehicle.speed*.55, 16, 32));
    if (!spot) return;
    this.fall = null;
    this._returnToRoad(spot);
  }
  _poseFall() {
    const f = this.fall;
    f.body.pose(this.model.root);
    this.model.contact.visible = false;
    this.camPos.copy(this.model.root.position);
    this.stuntCamOn = true;
    // Keep the reusable stunt camera separate from the rigid body's position.
    this.stuntCam = f;
  }
  _returnToRoad({route,z,l,speed}) {
    this.route = route;
    const s = route.sample(z, {}), v = this.vehicle;
    v.reset(s.x+s.nx*l, z+s.nz*l, Math.atan2(s.sin,s.cos));
    v.u = speed; v.vx = speed*s.sin; v.vz = speed*s.cos;
    this.stopEffects();
    this._resetContact();
    this.trackBody.syncContact(this);
    this.stuntCam = null; this.stuntCamOn = false;
    this.railContact = [0,0]; this.railT = [-10,-10];
    this._trapPz = null; this.contactCool = 0;
    this.graceT = Math.max(this.graceT, this.time + 1.25);
    this.stallT = this.camShake = this.impactBlur = this.fovKick = 0;
    this.drift.pts = 0; this.drift.valid = false;
    this.resetFade = 1;
    const {position:p,N} = this.trackBody.frame;
    this.fx?.ring(p.x,p.y+.08,p.z,0x90ebff,{normal:N, r0:.7,r1:4.8,T:.55,a:.62});
    this.audio.blip('ui', .6);
  }
  get recoveryFade() {
    if (this.wrecked) return 0;
    if (this.fall) return clamp((.32-this.fall.remaining)/.24,0,1);
    if (this.crashSeq) return clamp((this.crashSeq.t-this.crashSeq.T+.28)/.22,0,1);
    return this.resetFade || 0;
  }
  _stuntTrack() {  // stunt pieces: track which piece the car is on, reward it when the car comes off its far end
    const z = this.routeProj.z, p = this.route === this.net.main ? this.net.stuntAt(z) : null, s = this.stunt;
    if (s && s.piece !== p) {
      this.stunt = null;
      if (z >= s.piece.z0 + s.piece.len - 2) {  // finished it (left by the far end, not by a rescue backwards)
        const pts = KINDS[s.piece.kind].pts * this._mult(); this.run.score += pts; this.run.nitro = Math.min(this.stats.nitroCap, this.run.nitro + 18);
        this.run.stunts = (this.run.stunts || 0) + 1; this.addToast(KINDS[s.piece.kind].name, 'good', `+${Math.round(pts)} 分 · +氮气`); this.audio.blip('land', 0.7);
        this.fovKick = Math.max(this.fovKick, 6);
      }
    }
    if (!this.stunt && p && !this.wrecked) {
      this.stunt = { piece: p, lat: this.routeProj.lateral };
      this.say && this.say('stunt', KINDS[p.kind].name + '！', 1);
    }
  }
  _longJumpLanded() {
    const d = Math.round(this.routeProj.z - this.longJump.z0); this.longJump = null; const stars = d >= LONGJUMP[2] ? 3 : d >= LONGJUMP[1] ? 2 : d >= LONGJUMP[0] ? 1 : 0;
    const r = this.run; r.bestLongJump = Math.max(r.bestLongJump || 0, d);
    if (!stars) { this.addToast(`跳远 ${d} m`, 'info', '再快一点'); return; }
    r.score += 1000 * stars * this._mult(); this._bank(15 * stars, 'stunt');
    this.addToast(`跳远 ${d} m ${'★'.repeat(stars)}`, stars === 3 ? 'discover' : 'good', `+${15 * stars} ◆`);
    this.say && this.say('trick', stars === 3 ? `跳远${d}米，三星！` : `跳远${d}米`, 2); this.missions && this.missions.ev('longjump', d);
  }
  _stuntTotal(route) { const out = []; this.ramps._slots(route, route.z0, route.z1, out); return out.length; }
  _stuntCard(st) {
    if (!st.total || this.wrecked) return;
    const all = st.hoops >= st.total; this.addToast(`光环 ${st.hoops}/${st.total}`, all ? 'discover' : 'good', all ? '全环 +50 ◆' : '');
    if (all) { this._bank(50, 'race'); this.run.score += 5000 * this._mult(); this.say('stunt', ['全部光环拿下！', '完美的跳台赛道！'], 3); }
  }
  _hoopReward(h) {
    const chain = this.time - this.hoopT < 9 ? this.hoopChain + 1 : 1; this.hoopChain = chain; this.hoopT = this.time; this.missions.ev('hoop');
    if (this._stunt) this._stunt.hoops++;
    const big = h.big, pts = (big ? 400 : 200) * Math.min(4, chain) * this._mult(); this.run.score += pts;
    this.run.nitro = Math.min(this.stats.nitroCap, this.run.nitro + this.stats.nitroCap * (big ? 0.35 : 0.2)); this._xp(big ? 3 : 2, '光环');
    this.audio.blip('hoop', Math.min(1, 0.6 + chain * 0.1));
    this._wave(h.hoop.position.x, h.hoop.position.y, h.hoop.position.z, { psi: h.hoop.rotation.y, r0: 2.9, r1: 4.6, life: 0.3, color: big ? 0xffd060 : 0xff60e0, a: 0.7 });
    if (big || chain >= 3) this.slowMo(0.35, 0.45, true);
    this._flash(big ? 'rgba(255,210,90,0.45)' : 'rgba(255,90,220,0.38)', 0.35);
    const v = this.vehicle, y = this.pos.y + this.air.y + 0.7, [cr, cg, cb] = big ? [1, 0.8, 0.3] : [1, 0.35, 0.9];  // a burst of sparks in the hoop's colour around the car
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      this.sparks.emit(v.x, y, v.z, Math.cos(a) * 9 + v.vx * 0.8, Math.sin(a) * 9, v.vz * 0.8 + (Math.random() - 0.5) * 3, 0.5 + Math.random() * 0.3, 0.3, -0.1, 1, cr, cg, cb, 1.2, 2);
    }
    const label = chain >= 3 ? `光环 ×${chain}` : big ? '金环' : '光环'; this.addToast(label, 'burst', `+${Math.round(pts)}`);
    if (chain >= 3) this.say('hoop', chain >= 5 ? '光环大师！' : `光环${['', '', '', '三', '四'][chain] || ''}连穿！`, 2); else if (big) this.say('hoop', '穿过金环！', 1);
  }
  // ---------------- shockwave ----------------
  _shockwave(rad = 48, label = '冲击波') {
    const v = this.vehicle, origin = UQ.skillOrigin(this);
    const { x, y, z } = origin;
    this.shockT = 0; this.shockRadius = rad; this.shockPos = [x, y, z]; this.shockMesh.visible = true; this.audio.blip('shock', 1);
    for (let k = 0; k < 3; k++) this.fx.ring(x, y + 0.15 + k * 0.4, z, k === 1 ? 0xffffff : 0x78f0ff, { r0: 2, r1: rad * (0.55 + k * 0.2), T: 0.55 + k * 0.15, vx: v.vx * 0.5, vz: v.vz * 0.5 });
    this.camShake = Math.max(this.camShake || 0, 0.6); this.slowMo(0.3, 0.4); this._flash('rgba(120,240,255,0.6)', 0.75); let n = 0;
    for (const c of this.traffic.cars) {
      if (c.taken) continue;
      const { x:cx, y:cy, z:cz } = UQ.skillTarget(c, _wp);
      const d = Math.hypot(cx-x, cy-y, cz-z) || 1;
      if (d > rad) continue;
      const f = 1 - d / (rad * 1.25);
      const push = UQ.skillImpulse(c, cx-x, cy-y, cz-z).multiplyScalar(16 * f / d);
      this.traffic.launch(c, c.vx * 0.6 + push.x, c.vz * 0.6 + push.z, 6 + 6 * f, (Math.random() - 0.5) * 4, (Math.random() < 0.5 ? -1 : 1) * (3 + Math.random() * 4), (Math.random() - 0.5) * 2);
      this._takedownReward(cx, cy, cz, '', c.type === 'truck' ? 2 : 1, true, c); n++;
    }
    let sm = 0;
    const propRadius = Math.min(rad, 34);
    for (const it of this.destr.items()) {
      const dx = it.x - x, dz = it.z - z; if (dx * dx + dz * dz + (it.y - y) ** 2 > propRadius ** 2) continue;
      const d = Math.hypot(dx, dz) || 1; this.destr.breakItem(it, (dx / d) * 14, (dz / d) * 14);
      if (DTYPES[it.type].explosive) this._explodeFx(it.x, it.y, it.z);
      else { this._bank(DTYPES[it.type].reward * this._routeMul(), 'smash'); this.run.smashed++; this.missions.ev('smash'); }
      sm++;
    }
    const b = this.boss;
    if (b.fighting && Math.hypot(b.x - x, b.zw - z) < 70) { const dmg = 14; b.hit(dmg); this.bossCredit(0, dmg); this.addToast('冲击波', 'burst', `熔炉 -${dmg}`); }
    this.race.shockwave(x, z, rad, this, y); this.addToast(n || sm ? `${label} ×${n + sm}` : label, 'burst', n ? `+${Math.round(250 * n * this._mult())}` : '');
  }
  _shockUpdate(dt) {
    if (this.shockT < 0) return;
    this.shockT += dt; const t = this.shockT / 0.65;
    if (t >= 1) { this.shockT = -1; this.shockMesh.visible = false; return; }
    const [x, y, z] = this.shockPos; this.shockMesh.position.set(x, y + 0.3, z); this.shockMesh.scale.setScalar(2 + Math.pow(t, 0.6) * (this.shockRadius - 2));
    this.shockMesh.material.opacity = (1 - t) * 0.9;
    if (t < 0.5) {
      const a = Math.random() * Math.PI * 2, rr = this.shockMesh.scale.x;
      for (let i = 0; i < 4; i++) {
        const aa = a + i * 1.57;
        this.sparks.emit(x + Math.sin(aa) * rr, y + 0.5, z + Math.cos(aa) * rr, Math.sin(aa) * 6, 2, Math.cos(aa) * 6, 0.4, 0.5, 1, 0.8, 0.5, 0.95, 1, 1, 2);
      }
    }
  }
  // boss damage bookkeeping: 0 = player, 1..n = rivals
  bossCredit(who, dmg) { const b = this.boss; if (!b.credit) b.credit = []; b.credit[who] = (b.credit[who] || 0) + dmg; }
  // ---------------- destructibles ----------------
  _destrHits() {
    const r = this.run, items = this.destr.items();
    for (const it of items) {
      if (!this.destr.strike(it, this)) continue;
      const T = DTYPES[it.type];
      this._dust(it.x, it.y, it.z, T);
      if (T.explosive) { this._explode(it.x, it.y, it.z); continue; }
      r.smashed++; this.missions.ev('smash'); UQ.uSmash(this.skills, this, it);
      if (T.dmg > 0) this._damage(T.dmg, 'obstacle', 0);
      const mult = this._mult(), coins = T.reward * this._routeMul() * (1 + (mult - 1) * 0.1); this._bank(coins, 'smash'); r.score += 30 * mult;
      r.nitro = Math.min(this.stats.nitroCap, r.nitro + T.nitro * this.stats.nitroGain); this.audio.blip('smash', clamp(this.vehicle.speed / 30, 0.4, 1)); const a = this.smashAgg;
      if (a && this.time - a.t < 0.9) { a.n++; a.coins += coins; a.t = this.time; } else {
        if (a) this._flushSmash();
        this.smashAgg = { n: 1, coins, t: this.time, label: T.label }; this._chainAdd(1);
      }
      this.camShake = Math.max(this.camShake || 0, 0.08);
    }
    if (this.smashAgg && this.time - this.smashAgg.t > 0.9) this._flushSmash();
  }
  _flushSmash() {
    const a = this.smashAgg; this.smashAgg = null; if (!a) return;
    this.addToast(a.n > 1 ? `撞碎${a.label} ×${a.n}` : `撞碎${a.label}`, 'good', `+${Math.round(a.coins)} ◆`);
  }
  _dust(x, y, z, T) {
    const c = new THREE.Color(T.cols[0]);
    for (let i = 0; i < 6; i++) {
      this.smoke.emit(x + (Math.random() - 0.5), y + 0.4 + Math.random() * 0.6, z + (Math.random() - 0.5), (Math.random() - 0.5) * 3, 0.8 + Math.random(), (Math.random() - 0.5) * 3, 0.9, 0.6, 3.2, 0.22, c.r * 0.7 + 0.25, c.g * 0.7 + 0.25, c.b * 0.7 + 0.25, 2.2, -0.2);
    }
  }
  _explodeFx(x, y, z, cvx = 0, cvz = 0, loud = true) {  // fireball, sparks and smoke; (cvx, cvz) is the velocity the fireball is carried along with
    if (loud) this.audio.blip('explode', 1);
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2, s = 4 + Math.random() * 12;
      this.sparks.emit(x, y + 0.6, z, Math.cos(a) * s + cvx * 0.4, 2 + Math.random() * 9, Math.sin(a) * s + cvz * 0.4, 0.5 + Math.random() * 0.5, 0.5, -0.2, 1, 1, 0.55 + Math.random() * 0.3, 0.15, 2.2, 8);
    }
    for (let i = 0; i < 26; i++) {  // fireball: additive glow that travels with the car for a moment so it is in frame, then black smoke
      this.sparks.emit(x + (Math.random() - 0.5) * 1.5, y + 0.6 + Math.random(), z + (Math.random() - 0.5) * 1.5, cvx * 0.75 + (Math.random() - 0.5) * 5, 1.5 + Math.random() * 4, cvz * 0.75 + (Math.random() - 0.5) * 5, 0.35 + Math.random() * 0.35, 1.6 + Math.random() * 1.6, 5, 0.55, 1, 0.42 + Math.random() * 0.2, 0.12, 2.5, -1.5);
    }
    for (let i = 0; i < 16; i++) {
      this.smoke.emit(x + (Math.random() - 0.5) * 2, y + 0.5 + Math.random() * 1.5, z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 4 + cvx * 0.5, 2 + Math.random() * 3, (Math.random() - 0.5) * 4 + cvz * 0.5, 2.6, 1.6, 4.5, 0.5, 0.09, 0.08, 0.08, 1.4, -1.2);
    }
    this.flashT = 0.35; this.flashLight.position.set(x + cvx * 0.1, y + 2, z + cvz * 0.1);
  }
  _explode(x, y, z) {
    const v = this.vehicle; this._explodeFx(x, y, z, v.vx, v.vz);
    // overdrive rides straight through the blast
    if (this.overdriveT > 0) { this.camShake = Math.max(this.camShake || 0, 0.5); return; }
    this.camShake = 1;
    const dx = v.x - x, dz = v.z - z, d = Math.hypot(dx, dz) || 1; v.vx = v.vx * 0.75 + (dx / d) * 2.5;  // the blast shoves the car sideways and kills some speed
    v.vz = v.vz * 0.75 + (dz / d) * 2.5; v.w = (v.w || 0) + (Math.random() - 0.5) * 1.2; this._damage(DTYPES.tnt.dmg, 'explosion', 9); this._chainBreak('爆炸');
  }
  // ---------------- boss ----------------
  _bossHits(dt) {
    const b = this.boss, v = this.vehicle, r = this.run; this.drafting = false;
    if (!b.present) return; if (b.ramCool > 0) b.ramCool -= dt;
    const sp = Math.sin(b.psi), cp = Math.cos(b.psi), dx = v.x - b.x, dz = v.z - b.zw;
    const along = dx * sp + dz * cp, side = dx * cp - dz * sp;
    if (b.fighting && along < -BOSS_HL - 1 && along > -BOSS_HL - 32 && Math.abs(side) < 1.5 && v.speed > 15) {  // slipstream: tucked in behind the trailer refills nitro
      this.drafting = true; r.nitro = Math.min(this.stats.nitroCap, r.nitro + 9 * this.stats.nitroGain * dt);
      if (!b.draftNoticed) { b.draftNoticed = true; this.addToast('尾流', 'good', '充能'); }
    }
    if (dx * dx + dz * dz > 400 || !propContact(this, b.m.root.position, b.m.root.quaternion,
      2 * BOSS_HW, 4.4, 2 * BOSS_HL, _hit)) return;
    if (this.air.y > 0 && _hit.rise < Math.min(_hit.depth, 0.15 + Math.max(0, -this.air.vy) * dt)) {
      this.air.y += _hit.rise + 0.003;
      this.air.vy = Math.max(0, this.air.vy);
      this.trackBody.syncContact(this);
      return;
    }
    // the truck is effectively immovable: push the car fully out
    v.x += _hit.nx * _hit.depth; v.z += _hit.nz * _hit.depth; const bvx = sp * b.v + cp * b.latV; const bvz = cp * b.v - sp * b.latV;
    const vn = (v.vx - bvx) * _hit.nx + (v.vz - bvz) * _hit.nz; if (vn >= 0) return;
    const mP = v.p.mass, j = (-(1 + 0.2) * vn) / (1 / mP + 1 / 32000); v.applyImpulse(-_hit.nx * HL * 0.2, -_hit.nz * HL * 0.2, _hit.nx * j, _hit.nz * j); const impact = -vn;
    const rear = along < -BOSS_HL + 0.5 && _hit.nx * sp + _hit.nz * cp < -0.3;  // anything that strikes the trailer's back end from behind counts, corners included
    this._impactFx(v.x - _hit.nx * 2, this.pos.y + 0.8, v.z - _hit.nz * 2, impact / 16, _hit.nx, _hit.nz);
    if (rear && b.fighting) {
      if (impact > 2 && b.ramCool <= 0) {
        b.ramCool = 0.45; const boost = this.burstT > 0 ? 3 : this.nitroOn ? 2.2 : 1;
        // relative speed is capped so a 270 km/h run-up is not a one-shot
        const dmg = Math.min(impact, 12) * 2.4 * boost; b.hit(dmg); this.bossCredit(0, dmg); this._damage(Math.pow(impact, 1.2) * 0.3, 'boss', impact);
        this._bank((2 + dmg * 0.25) * UQ.uBossMul(this.skills), 'boss'); r.score += dmg * 20 * this._mult(); this.audio.blip('bosshit', clamp(dmg / 25, 0.4, 1));
        this.addToast(boost > 1 ? '重击' : '撞尾', boost > 1 ? 'burst' : 'near', `-${Math.round(dmg)}`); this.camShake = Math.max(this.camShake || 0, clamp(dmg / 40, 0.2, 0.7));
      }
    } else if (impact > 1.5 && b.ramCool <= 0) { b.ramCool = 0.45; this._damage(Math.pow(impact, 1.35) * 0.9, 'boss', impact); }
  }
  onBossDefeated(b) {
    const r = this.run; r.bossKills++;
    // standings by damage dealt: the payout scales with the player's place
    const board = this.race.board(b), rank = board.findIndex((x) => x.you) + 1, total = board.reduce((a, x) => a + x.dmg, 0) || 1, you = board[rank - 1].dmg;
    const k = [1.6, 1.2, 1, 0.8][rank - 1] ?? 0.8; this.bossRank = { rank, n: board.length, share: you / total }; r.bestBossRank = Math.min(r.bestBossRank || 9, rank);
    const coins = Math.round((100 + b.level * 50) * k); this.missions.ev('boss'); this._bank(coins, 'boss'); r.score += 3000 * (b.level + 1);
    r.nitro = this.stats.nitroCap; this._chainAdd(3); this.addToast(board.length > 1 ? `BOSS 击破 #${rank}` : 'BOSS 击破', 'burst', `+${coins} ◆`);
    this.say('bossdown', 'Boss 被击破！', 3); this.audio.blip('explode', 1); this.audio.blip('discover', 1); this.camShake = 0.8;
    const sp = Math.sin(b.psi), cp = Math.cos(b.psi);  // the cargo goes up
    for (let i = 0; i < 6; i++) {
      const z = 1.7 - i * 2.2, it = { type: i % 2 ? 'tnt' : 'crate', x: b.x + sp * z, y: b.y + 1.6, z: b.zw + cp * z, dyn: true, stack: 1 };
      this.destr.breakItem(it, sp * b.v, cp * b.v);
    }
    for (const c of b.m.cargo) c.visible = false;
    this.flashT = 0.35; this.flashLight.position.set(b.x, b.y + 4, b.zw); this.feedback.boss = 1;
    this._bossPrize(b.level);
  }
  _bossPrize(level) {  // one random prize per boss; the HUD spins the card before it shows what was won
    const r = this.run, prize = rollPrize(this, r.prizes[r.prizes.length - 1]);
    r.prizes.push(prize.id); this.feedback.prize = { prize, text: prize.give(this, level) };
  }
  // one place for every crash: sparks thrown away from the contact, flying debris, a bloom of light,
  // a red vignette, a camera/FOV punch and, on the hardest hits, a few frames of hit-stop
  // race win: a few bursts of coloured sparks above and ahead of the car, staggered so they read as fireworks
  _celebrate() {
    const v = this.vehicle, fx = Math.sin(v.psi), fz = Math.cos(v.psi);
    const COLS = [
      [1, 0.5, 0.05], [0.05, 0.55, 1], [1, 0.1, 0.55], [0.25, 1, 0.2],  // pure hues: the sparks are additive, so anything paler washes out to white against the dusk sky
    ];
    this._flash('rgba(255,210,120,0.5)', 0.45); this.camShake = Math.max(this.camShake || 0, 0.25); this.fovKick = Math.min(this.fovKick, -4);
    this.celebrate = [0, 0.35, 0.7, 1.05, 1.4].map((t, i) => ({ t, i, c: COLS[i % COLS.length], side: i % 2 ? 1 : -1, fx, fz }));
  }
  _celebrateUpdate(dt) {
    if (!this.celebrate || !this.celebrate.length) return;
    const v = this.vehicle;
    for (const b of this.celebrate) b.t -= dt;
    const due = this.celebrate.filter((b) => b.t <= 0); if (!due.length) return;
    this.celebrate = this.celebrate.filter((b) => b.t > 0);
    for (const b of due) {
      // burst point: 25-40 m ahead (the car keeps moving forward into it), off to one side, 9-13 m up
      const ahead = 25 + Math.random() * 15 + v.speed * 0.4, x = v.x + b.fx * ahead + b.fz * b.side * (4 + Math.random() * 5);
      const z = v.z + b.fz * ahead - b.fx * b.side * (4 + Math.random() * 5), y = this.pos.y + (this.air ? this.air.y : 0) + 8 + Math.random() * 4, [cr, cg, cb] = b.c;
      for (let i = 0; i < 60; i++) {
        const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, rr = Math.sqrt(1 - u * u), sp = 7 + Math.random() * 3;
        this.sparks.emit(x, y, z, Math.cos(a) * rr * sp + v.vx * 0.6, u * sp + 2, Math.sin(a) * rr * sp + v.vz * 0.6, 0.9 + Math.random() * 0.5, 0.7, -0.25, 1, cr, cg, cb, 0.97, 4);
      }
      this.audio.blip('takeoff', 0.35);
    }
  }
  _metalContact(x, y, z, k, nx, nz, source = 'body') {
    if (!this.metalSparks) return;
    const scrape = source === 'scrape';
    if (!scrape) this.audio.metalHit?.(k);
    const v = this.vehicle, f = this.trackBody.frame, pr = this.routeProj;
    if (!nx && !nz) {
      // Steel frames supply a world point but no impulse normal.
      const speed = Math.hypot(v.vx, v.vz);
      nx = speed ? -v.vx / speed : -pr.sin;
      nz = speed ? -v.vz / speed : -pr.cos;
    } else if (f.piece) {
      // Contact impulses use the unfolded road. Lift the spray onto the actual deck.
      const dx = x - v.x, dz = z - v.z;
      _wp.copy(this.trackBody.flight || f.position)
        .addScaledVector(f.T, dx * pr.sin + dz * pr.cos)
        .addScaledVector(f.right, dz * pr.sin - dx * pr.cos)
        .addScaledVector(f.N, .58);
      x = _wp.x; y = _wp.y; z = _wp.z;
    } else if (this.trackBody.flight && source === 'body') {
      // Bumper contacts use road height. Rails already specify beam height.
      y += this.trackBody.flight.y - this.pos.y;
    }
    const count = scrape ? 2 : Math.round(9 + 26 * k);
    for (let i = 0; i < count; i++) {
      const angle = (Math.random() - .5) * 2.9;
      const speed = (3 + Math.random() * 15) * (.45 + .8*k);
      const normal = speed * Math.cos(angle), tangent = speed * Math.sin(angle);
      const carry = scrape ? -.18 : .14 + Math.random() * .32;
      const vx = nx * normal - nz * tangent + v.vx * carry;
      const vz = nz * normal + nx * tangent + v.vz * carry;
      _cv.copy(f.T).multiplyScalar(vx * pr.sin + vz * pr.cos)
        .addScaledVector(f.right, vz * pr.sin - vx * pr.cos)
        .addScaledVector(f.N, .4 + Math.random() * (2 + 6*k));
      this.metalSparks.emit(x, y, z, _cv.x, _cv.y, _cv.z, k);
    }
  }
  _impactFx(x, y, z, k, nx = 0, nz = 0, source = 'body') {
    k = clamp(k, 0.05, 1); const n = Math.round(10 + k * 42);
    if ((nx || nz) && k >= .075) this._metalContact(x, y, z, k, nx, nz, source);
    for (let i = 0; i < n; i++) {
      const sp = 5 + Math.random() * (6 + k * 12), a = Math.random() * Math.PI * 2, dx = Math.cos(a) * 0.6 + nx * 0.8, dz = Math.sin(a) * 0.6 + nz * 0.8;
      const hot = Math.random() < 0.3;
      this.sparks.emit(x, y, z, dx * sp, 1.5 + Math.random() * (3 + k * 5), dz * sp, 0.3 + Math.random() * 0.45, hot ? 0.3 : 0.2, -0.25, 1, 1.0, hot ? 0.9 : 0.6, hot ? 0.6 : 0.22, 1.3, 11);
    }
    const m = Math.round(k * 14);
    for (let i = 0; i < m; i++) {
      const a = Math.random() * Math.PI * 2, sp = 3 + Math.random() * 7 * k, glass = Math.random() < 0.35;  // dark shards of body panel and glass that tumble and fall
      this.smoke.emit(x, y + 0.2, z, Math.cos(a) * sp + nx * 3, 2 + Math.random() * 4, Math.sin(a) * sp + nz * 3, 0.7 + Math.random() * 0.5, glass ? 0.14 : 0.2, 0, 0.95, glass ? 0.75 : 0.16, glass ? 0.85 : 0.15, glass ? 0.95 : 0.17, 0.6, 16);
    }
    if (k > 0.25) {
      for (let i = 0; i < 3 + k * 5; i++) this.smoke.emit(x, y + 0.3, z, (Math.random() - 0.5) * 3, 0.8 + Math.random(), (Math.random() - 0.5) * 3, 0.9 + k * 0.6, 0.7, 3 + k * 2, 0.22 + k * 0.12, 0.5, 0.48, 0.46, 2, -0.3);
    }
    const f = this.hitFx.reduce((b, e) => (e.t > b.t ? e : b)); f.t = 0; f.life = 0.1 + k * 0.12; f.s = 1.1 + k * 2.2;
    f.sp.position.set(x, y, z); f.sp.visible = true; this.fovKick = Math.min(this.fovKick, -3 - k * 6); this.camShake = Math.max(this.camShake || 0, 0.15 + k * 0.55);
    if (k > 0.45 && !this.inFlight) this.hitStop = Math.max(this.hitStop || 0, Math.min(0.045, 0.025 + (k - 0.45) * 0.06));
    // the camera is knocked along the blow, then springs back
    this.camPunch = this.camPunch || { x: 0, z: 0 }; this.camPunch.x += -nx * k * 0.55; this.camPunch.z += -nz * k * 0.55;
    if (k > 0.55 && !this.flashFx) this._flash('rgba(255,244,230,0.55)', clamp((k - 0.4) * 0.7, 0.12, 0.4));
    // the body rocks away from the blow, the screen smears for a beat, heavy hits send a wave along the road
    const v = this.vehicle; if (nx || nz) this._lastHitN = { nx, nz, t: this.time };
    if (nx || nz) {
      const ps = Math.sin(v.psi), pc = Math.cos(v.psi), side = nx * pc - nz * ps; // + = pushed towards the car's right
      const fwd = nx * ps + nz * pc; this.jolt.vr += clamp(side, -1, 1) * k * 2.8; this.jolt.vp += clamp(fwd, -1, 1) * k * 1.8;
    }
    this.impactBlur = Math.max(this.impactBlur, 0.25 + k * 0.6);
    if (k > 0.35 && !this.trackBody?.frame.piece) this._wave(x, this.pos.y + 0.08, z, { r0: 0.5, r1: 2.5 + k * 4, life: 0.25 + k * 0.12, color: 0xffb070, a: 0.3 + k * 0.35 });
  }
  _nitroFeedback(held,wantNitro,fuel) {
    // A held trigger can consume trickle recharge every other tick. Keep the
    // simulation intact, but re-arm the ignition cue after 0.25 s of fuel has accumulated.
    this.nitroDry = !!(held || this.nitroLatch) && (fuel<=.5 || (this.nitroDry && fuel<6));
    const cue=wantNitro && !this.nitroDry && !(this.burstT > 0);
    if (cue && !this.nitroCue) { this.audio.blip('ignite', 0.7); this.fovKick = Math.max(this.fovKick, 3); this.nitroIgniteT = 0.35; this._igniteWave(0.8); }
    if (this.burstT > 0 && !(this._burstPrev > 0)) { this.audio.blip('burst', 1); this.nitroIgniteT = 0.5; this.fovKick = Math.max(this.fovKick, 6); this._igniteWave(1.4); }
    this._burstPrev = this.burstT;
    this.nitroCue = cue;
  }
  get nitroTint() {
    if (this.overdriveT > 0) return OVERDRIVE;
    if (this.burstT > 0) return BURST;
    return this.perfectN ? PERFECT : NITRO;
  }
  _igniteWave(k) {
    const v = this.vehicle, ps = Math.sin(v.psi), pc = Math.cos(v.psi), y = this.pos.y + this.air.y + 0.5;
    const col = this.nitroTint.hex;
    this._wave(v.x - ps * 2.6, y, v.z - pc * 2.6, { ignition:true, psi: v.psi, r0: 0.4, r1: 1.6 + k * 1.4, life: 0.32, color: col, a: 0.9 });
    if (k > 1) this._wave(v.x - ps * 3.4, y, v.z - pc * 3.4, { ignition:true, psi: v.psi, r0: 0.2, r1: 3.6, life: 0.45, color: col, a: 0.6 });
  }
  _wave(x, y, z, o) {  // a ring that grows and fades: flat on the road, or upright facing along heading psi
    const w = this.waves.reduce((b, e) => (e.t > b.t ? e : b)); w.ignition = !!o.ignition; w.t = 0; w.life = o.life || 0.3; w.r0 = o.r0 ?? 0.5;
    w.r1 = o.r1 ?? 3; w.a = o.a ?? 0.8; w.m.material.color.setHex(o.color ?? 0xffffff); w.m.position.set(x, y, z);
    if (o.psi === undefined) w.m.rotation.set(-Math.PI / 2, 0, 0); else w.m.rotation.set(0, o.psi, 0);
    w.m.scale.setScalar(w.r0); w.m.visible = true;
  }
  _hitFxUpdate(rdt) {
    this.fovKick *= Math.exp(-rdt * 7); this.impactBlur = Math.max(0, this.impactBlur - rdt * 2.4);
    if (this.nitroIgniteT > 0) this.nitroIgniteT = Math.max(0, this.nitroIgniteT - rdt);
    // body jolt: an under-damped spring back to rest
    const J = this.jolt; J.vr += (-J.r * 220 - J.vr * 16) * rdt; J.vp += (-J.p * 220 - J.vp * 16) * rdt; J.r = clamp(J.r + J.vr * rdt, -0.14, 0.14);
    J.p = clamp(J.p + J.vp * rdt, -0.08, 0.08);
    for (const w of this.waves) {
      if (w.t >= 1) continue;
      w.t = Math.min(1, w.t + rdt / w.life); const e = 1 - (1 - w.t) * (1 - w.t); w.m.scale.setScalar(w.r0 + (w.r1 - w.r0) * e);
      w.m.material.opacity = w.a * (1 - w.t) * (1 - w.t); if (w.t >= 1) w.m.visible = false;
    }
    if (this.scraping > 0) this.scraping = Math.max(0, this.scraping - rdt);
    for (const f of this.hitFx) {
      if (f.t >= 1) continue;
      f.t = Math.min(1, f.t + rdt / f.life); const e = f.t; const sc = f.s * (0.55 + Math.sin(Math.min(1, e * 1.6) * Math.PI * 0.5) * 0.7); f.sp.scale.set(sc, sc, 1);
      f.sp.material.opacity = 0.85 * (1 - e * e); f.sp.material.rotation = e * 0.6; if (f.t >= 1) f.sp.visible = false;
    }
  }
  // what is coming up on this road in the next few seconds: ramps, boost pads and power-up tokens,
  // nearest first, with the side of the road it is on (-1 left of the car, 0 in line, 1 right)
  _ahead() {
    const pr = this.routeProj; if (!pr || this.wrecked) return null;
    const pz = pr.z, reach = clamp(this.vehicle.speed * 4.5, 90, 380), out = this._aheadOut || (this._aheadOut = []); out.length = 0;
    const side = (l) => (Math.abs(l - pr.lateral) < 1.8 ? 0 : l < pr.lateral ? -1 : 1), add = (k, d, l) => d > 4 && d < reach && out.push({ k, d, s: side(l) });
    for (const r of this.ramps.live.values()) if (r.route === this.route) add(r.big ? 'bigramp' : 'ramp', r.z - pz, r.l);
    for (const [id, p] of this.pads.live) if (p.route === this.route && !this.pads.used.has(id)) add('pad', p.z - pz, p.l);
    for (const p of this.pickups.live.values())
      if (p.route === this.route && !this.pickups.collected.has(p.id) && (p.type === 'nitro' || p.type === 'shockwave' || p.type === 'overdrive')) add(p.type, p.z - pz, p.l);
    out.sort((a, b) => a.d - b.d); if (out.length > 3) out.length = 3;
    return out;
  }
  _perfectNitro() {
    this.perfectN = true; this.perfectNs = (this.perfectNs || 0) + 1; this.audio.blip('ignite', 0.85); this.audio.blip('combo', 0.8);
    this.fovKick = Math.max(this.fovKick, 5); this.nitroIgniteT = 0.45; this._igniteWave(1.2); this.camShake = Math.max(this.camShake || 0, 0.2);
    this.addToast('完美氮气', 'burst', '氮气 +40%');
    {
      const v = this.vehicle;  // a shock ring blown out behind the car and one on the road under it
      this.fx.ring(v.x - Math.sin(v.psi) * 2.5, this.pos.y + 0.7, v.z - Math.cos(v.psi) * 2.5, this.nitroTint.hex, { r0: 1, r1: 7, T: 0.5, upright: true, yaw: v.psi, vx: v.vx * 0.5, vz: v.vz * 0.5 });
      this.fx.ring(v.x, this.pos.y + 0.08, v.z, this.nitroTint.hex, { r0: 1.5, r1: 11, T: 0.55, vx: v.vx * 0.7, vz: v.vz * 0.7 });
    }
    this.say('perfect', ['完美氮气！', '时机完美！', '完美点火！'], 2); this._xp && this._xp(6, '完美氮气');
  }
  _exhaustPop() {  // overrun pop: a short orange flame tongue and a few embers out of each pipe
    if (!this.active || this.wrecked || !this.flames) return;
    const v = this.vehicle, sp = Math.sin(v.psi), cp = Math.cos(v.psi); this.popT = 0.07;
    for (const fl of this.flames) {
      fl.getWorldPosition(_wp);
      for (let i = 0; i < 3; i++) {
        const back = 2 + Math.random() * 3;
        this.sparks.emit(_wp.x, _wp.y, _wp.z, v.vx * 0.7 - sp * back + (Math.random() - 0.5), 0.3 + Math.random() * 0.8, v.vz * 0.7 - cp * back + (Math.random() - 0.5), 0.12 + Math.random() * 0.1, 0.2, -0.2, 1, 1, 0.55, 0.15, 2, 2);
      }
    }
  }
  // upshift: the nose lifts a touch as the next gear bites
  _shiftKick() { if (!this.active || this.wrecked) return; this.jolt.vp -= 0.35; }
  _sparks(x, y, z, n) {
    for (let i = 0; i < n; i++) {
      this.sparks.emit(x, y, z, (Math.random() - 0.5) * 8, Math.random() * 4 + 1, (Math.random() - 0.5) * 8, 0.35 + Math.random() * 0.3, 0.22, -0.2, 1, 1.0, 0.62, 0.25, 1.5, 9);
    }
  }
  // ---------------- near misses ----------------
  _nearMisses() {
    const v = this.vehicle, r = this.run; if (this.wrecked) return;
    const pz = this.routeProj ? this.routeProj.z : v.z;
    for (const c of this.traffic.cars) {
      if (c.free || c.awarded) continue;
      if (!trafficNearby(this, c)) {
        if (c.nm || c.nmPrev != null || c.nmContact) {
          c.nm = c.nmPrev = null;
          c.nmContact = false;
        }
        continue;
      }
      const { x: lat, y, z: along } = trafficOffset(this, c, _wp);
      const overlap = Math.abs(along) < (trafficLength(c) + CAR_DIMS.length) / 2;
      // A clean flyover is scored separately, never as a side squeeze.
      if (y <= -1.14 || y >= c.T.h || (this.air.y > 0 && c.flownT === this.air.t0)) {
        c.nm = c.nmPrev = null;
        if (!overlap) c.nmContact = false;
        continue;
      }
      if (overlap) {
        if (!c.nm) c.nm = { sign: sign(c.nmPrev ?? along), minGap: 99, rel: 0 };
        const gap = Math.abs(lat) - (c.T.wid + CAR_DIMS.width) / 2; c.nm.minGap = Math.min(c.nm.minGap, gap); c.nm.rel = Math.max(c.nm.rel, Math.hypot(v.vx - c.vx, v.vz - c.vz));
      } else if (c.nm) {
        const passed = sign(along) !== c.nm.sign;
        // oncoming traffic in its own lane passes ~1.65 m away during normal driving: only a centre-line squeeze counts
        const oncomingCar = Math.cos(c.psi - v.psi) < 0, gapLimit = oncomingCar ? NM_GAP_ONCOMING : NM_GAP;
        if (passed && !c.nmContact && c.nm.minGap < gapLimit && c.nm.rel > 7 && this._onFrontier(pz) && v.speed > 14) {
          const oncoming = c.dir !== undefined && Math.cos(c.psi - v.psi) < 0, closeness = clamp((gapLimit - c.nm.minGap) / (gapLimit - 0.3), 0, 1);
          const base = 40 + closeness * 70 + c.nm.rel * 1.6, skim = this.stats.perks && this.stats.perks.skimmer ? 1.4 : 1, pts = base * (oncoming ? 1.5 : 1) * skim;
          const mult = this._mult(); r.score += pts * mult * this._routeMul(); r.nearMisses++; this.missions.ev('near');
          const coins = (5 + closeness * 7) * (oncoming ? 1.5 : 1) * this._routeMul() * (1 + (mult - 1) * 0.1); this._bank(coins, 'drive');
          r.nitro = Math.min(this.stats.nitroCap, r.nitro + (8 + closeness * 10) * this.stats.nitroGain * P.nearMissNitro(this.skills) * skim); this._chainAdd(1);
          c.awarded = true; this.audio.blip('passby', 0.6 + closeness * 0.6); this.audio.blip('reward', 0.6);
          this.addToast(c.nm.minGap < 0.55 ? '极限擦身' : oncoming ? '逆向擦身' : '擦身', 'near', `+${Math.round(pts * mult)}`); this.feedback.nearMiss = 1;
          // only the really tight ones get a line: the announcer should not narrate every lane change
          if (closeness > 0.55 || oncoming) this.say('near', c.nm.minGap < 0.55 ? '极限擦身！' : oncoming ? '逆向擦身！' : '好险！', 1);
          this._xp(8 + closeness * 8 + P.nearMissXp(this.skills)); UQ.uNear(this.skills, this, c);
        }
        c.nm = null; c.nmContact = false;
      }
      c.nmPrev = along;
    }
  }
  // ---------------- drift scoring ----------------
  _driftScore(dt) {
    const v = this.vehicle, d = this.drift, r = this.run, pr = this.routeProj;
    if (!pr) return;
    // progress along the road (prevents circling)
    const tangVel = v.vx * pr.sin + v.vz * pr.cos, ok = v.drifting && !this.wrecked && tangVel > 9 && this._onFrontier(pr.z) && !this.gravel;
    if (ok) {
      this.route.sample(pr.z, _s); const kFactor = 0.55 + clamp(Math.abs(_s.k) * 140, 0, 0.9); d.pts += Math.abs(v.beta) * v.speed * dt * 8 * kFactor * this.stats.driftReward;
      // the slide itself pours nitro in (measured ~25% of the tank per second of drift at 170 km/h), kept even if a bump ends it
      if (this.burstT <= 0) r.nitro = Math.min(this.stats.nitroCap, r.nitro + clamp(Math.abs(v.beta) / 0.45, 0.4, 1.3) * clamp(v.speed / 50, 0.3, 1) * 0.16 * this.stats.nitroCap * this.stats.nitroGain * dt);
      d.t += dt; d.angleSum += Math.abs(v.beta) * dt; d.off = 0; d.valid = true;
      if (this.chainT > 0) this.chainT = Math.max(this.chainT, 1.5);  // drifting keeps the chain alive
    } else if (d.valid) {
      d.off += dt;
      if (d.off > 0.35 || this.nitroOn || this.burstT > 0 || this.wrecked) {
        if (d.t > 0.8 && d.pts > 20 && !this.wrecked) {
          const mult = this._mult(), avgAng = (d.angleSum / d.t) * 57.3, great = avgAng > 24 && d.t > 2, pts = d.pts * (great ? 1.25 : 1);
          r.score += pts * mult * this._routeMul(); r.drifts++; this.missions.ev('drift'); this._bank(pts * 0.04 * this._routeMul() * (1 + (mult - 1) * 0.1), 'drive');
          r.nitro = Math.min(this.stats.nitroCap, r.nitro + Math.min(15, pts * 0.02) * this.stats.nitroGain); this._chainAdd(1); this.audio.blip('drift', 0.7);
          this.addToast(great ? '完美漂移' : '漂移', 'drift', `+${Math.round(pts * mult)}`); if (great) this.say('drift', ['完美漂移！', '漂亮的甩尾！', '侧滑大师！'], 1);
          UQ.uDrift(this.skills, this);
        }
        d.pts = 0; d.t = 0; d.angleSum = 0; d.valid = false;
        d.off = 0;
      }
    }
  }
  // ---------------- distance / exploration ----------------
  _progress(dt) {
    const r = this.run, pr = this.routeProj; if (!pr || this.wrecked) return;
    const z = pr.z;
    if (z > r.maxZ) {
      const a0 = this.net.main.arcAt(r.maxZ), a1 = this.net.main.arcAt(z), gained = Math.max(0, a1 - a0); r.maxZ = z;
      r.dist += gained; r.distCredit += gained * this._routeMul(); r.cleanDist += gained;
      while (r.distCredit >= 50) { r.distCredit -= 50; this._bank(1, 'dist'); r.score += 10 * this._mult(); }
      if (r.cleanDist > 700) {  // clean driving bonus: 700 m without collisions at speed
        r.cleanDist = 0;
        if (this.time - this.lastHitT > 20 && this.vehicle.speed > 22) {
          this._chainAdd(1); r.score += 150 * this._mult(); this._bank(6, 'drive'); this.addToast('干净驾驶', 'good', '+150');
        }
      }
    }
    if (this.time - this.lastHitT < 0.1) r.cleanDist = 0;
    const b = biomeAt(z);  // biome discovery (first time ever => bonus)
    if (b !== this.lastBiome) {
      this.lastBiome = b; this.ev.region && this.ev.region(BIOME_NAMES[b]); const key = 'biome:' + b;
      if (!this.progress.data.discovered.includes(key)) {
        this.progress.data.discovered.push(key); this._bank(100, 'explore'); this.addToast(BIOME_NAMES[b], 'discover', '+100 ◆'); this.audio.blip('discover', 0.8);
      }
    }
    const nextSec = this.net.sectionAt(z + 180);  // the next stretch of road announces itself ~180 m before it starts: what it is and how to drive it
    if (nextSec.theme && nextSec.idx !== this._themeIdx && z + 180 >= nextSec.z0) {
      this._themeIdx = nextSec.idx; const T = THEMES[nextSec.theme]; this.addToast(T.name, 'discover', T.tip); this.say && this.say('theme', `前方${T.name}`, 1);
      this.run.themes = this.run.themes || {}; this.run.themes[nextSec.theme] = (this.run.themes[nextSec.theme] || 0) + 1;
    }
    for (const lm of this.world.landmarks) {  // landmarks
      if (this.progress.data.discovered.includes(lm.id)) continue;
      const dx = lm.pos.x - this.vehicle.x, dz = lm.pos.z - this.vehicle.z;
      if (dx * dx + dz * dz < 70 * 70) {
        this.progress.data.discovered.push(lm.id); this._bank(150, 'explore'); const sp = { z: Math.round(lm.fork.z1 + 80), name: lm.name };
        if (!this.progress.data.startPoints.some((p) => Math.abs(p.z - sp.z) < 50)) this.progress.data.startPoints.push(sp);
        this.addToast(lm.name, 'discover', '+150 ◆ · 新起点'); this.audio.blip('discover', 1); this.progress.save();
      }
    }
    const f = this.net.forksNear(z, z + 520).find((ff) => ff.z0 > z);  // fork notices
    if (f) {
      const spec = ROUTE_SPECS[f.type]; this.forkNotice = { dist: f.z0 - z, side: f.side, label: spec.label, risk: spec.risk, reward: spec.reward, type: f.type };
      if (f.z0 - z < 420 && this._forkSaid !== f.id && FORK_LINES[f.type]) {
        this._forkSaid = f.id; this.say('fork', `${f.side > 0 ? '右侧' : '左侧'}岔路，${FORK_LINES[f.type]}`, 1);
      }
    } else this.forkNotice = null;
    const rt = this.route.type;  // entering a special route
    if (rt !== this._routeType) {
      if (this._routeType === 'stunt' && this._stunt) this._stuntCard(this._stunt);  // leaving the stunt course: a score card, and a bounty for a clean sweep of its hoops
      this._stunt = rt === 'stunt' ? { hoops: 0, total: this._stuntTotal(this.route) } : null;
      if (ROUTE_LINES[rt] && this._routeType) { this.say('route', ROUTE_LINES[rt], 2); this.missions.ev('route'); }
      this._routeType = rt;
    }
    this.curveWarn = null;  // sharp curve warning ahead (on current route)
    if (this.route === this.net.main) {
      // the corner's tightest point decides what it asks for: a drift corner (handbrake, then nitro to
      // swing round) or a nitro sweeper (hold the boost and steer: the jet leans into the bend)
      for (let dz = 40; dz <= 300; dz += 20) {
        this.net.main.sample(z + dz, _s);
        if (Math.abs(_s.k) > 1 / 400) {
          let kMax = Math.abs(_s.k); const dir = _s.k > 0 ? -1 : 1;
          for (let d2 = dz + 10; d2 <= dz + 160; d2 += 10) { this.net.main.sample(z + d2, _s); kMax = Math.max(kMax, Math.abs(_s.k)); }
          const drift = kMax > 1 / 150; this.curveWarn = { dist: dz, dir, tight: drift, kind: drift ? '漂移弯' : '氮气弯', tip: drift ? '手刹＋氮气' : '按住氮气' };
          break;
        }
      }
    }
    this.saveT += dt;  // persist run periodically
    if (this.saveT > 2) { this.saveT = 0; this.persist(); }
  }
  persist() {
    const r = this.run, v = this.vehicle;
    if (this.wrecked) { this.progress.data.run = null; } else {
      const pr = this.routeProj || { z: v.z, lateral: 0 };
      const safe = this.fall || this.crashSeq || this.trackBody?.frame.piece || this.net.gapAt(pr.z)
        ? recoverySpot(this,pr.z) : null;
      this.progress.data.run = {
        seed: r.seed ?? this.net.seed, startZ: r.startZ, z: safe?.z ?? pr.z, maxZ: r.maxZ, dist: r.dist, earned: r.earned, score: r.score, bestChain: r.bestChain, bestMult: r.bestMult,
        nearMisses: r.nearMisses, drifts: r.drifts, durability: r.durability, nitro: r.nitro, shield: r.shield, magnetT: 0, collected: [...this.pickups.collected].slice(-400),
        missions: this.missions.state(), missionsDone: r.missionsDone || 0, income: r.income || {}, time: r.time, rescues: r.rescues, causes: r.causes,
        biomesSeen: r.biomesSeen, routeId: (safe?.route ?? this.route).id, distCredit: r.distCredit, cleanDist: 0, smashed: r.smashed, bossKills: r.bossKills, nextBoss: r.nextBoss,
        raceNum: this.race.num || r.raceNum || 1, raceWins: r.raceWins || 0, raceOut: r.raceOut || 0, skills: this.skills.levels(), xp: r.xp || 0, xpNeed: r.xpNeed || 40,
        prizes: r.prizes,
      };
    }
    this.progress.save();
  }
  _chainTimer(dt) {
    if (this.run.chain <= 0) return;
    const v = this.vehicle; let opportunity = false;  // freeze the timer when there is nothing to do ahead (no traffic and no curves)
    for (const c of this.traffic.cars) { const rel = c.z - v.z; if (rel > -10 && rel < 260 && !c.free) { opportunity = true; break; } }
    if (!opportunity) {
      const pz = this.routeProj ? this.routeProj.z : v.z;
      for (let dz = 0; dz <= 240; dz += 30) {
        this.route.sample(clamp(pz + dz, this.route.z0, this.route.z1), _s);
        if (Math.abs(_s.k) > 1 / 260) { opportunity = true; break; }
      }
    }
    if (opportunity || this.vehicle.speed < 5) this.chainT -= dt;
    if (this.chainT <= 0) { this.chainT = 0; if (this.run.chain > 0) { this.run.chain = Math.max(0, this.run.chain - 2); if (this.run.chain > 0) this.chainT = 2.5; } }
  }
  _pickupsUpdate(dt) {
    const v = this.vehicle, pz = v.z; this.net.routesAt(pz, _routes); this.pickups.update(dt, pz, _routes);
    if (this.wrecked) return;
    const magnet = Math.max(this.run.magnetT > 0 ? 9 : 2.4, P.magnetR(this.skills)); const point = this.trackBody.flight || this.trackBody.frame.position;
    this.pickups.collect(point.x, point.y, point.z, 2.4, magnet, dt, _got); const r = this.run;
    for (const p of _got) {
      if (p.type === 'shard') {
        this._bank(2 * this._routeMul() * P.shardMul(this.skills), 'pickup'); UQ.uShard(this.skills, this); r.score += 20 * this._mult(); this.audio.blip('pickup', 0.35);
        this.shardFlash = 0.3; this.fx.ring(p.x, p.y, p.zz, 0x9ff6ff, { r0: 0.3, r1: 2.2, T: 0.3, upright: true, yaw: v.psi, vx: v.vx * 0.8, vz: v.vz * 0.8, a: 0.8 });
      } else if (p.type === 'nitro') {
        r.nitro = Math.min(this.stats.nitroCap, r.nitro + 35); UQ.uNitroPickup(this.skills, this); this.addToast('氮气', 'pickup', '+35 氮气'); this.audio.blip('pickup', 0.8);
      } else if (p.type === 'shield') { r.shield = true; this.addToast('护盾', 'pickup', '×1'); this.audio.blip('pickup', 0.8); } else if (p.type === 'repair') {
        const add = this.stats.durability * 0.2; r.durability = Math.min(this.stats.durability, r.durability + add); this._updateDamageLook();
        this.addToast('维修', 'pickup', `+${Math.round(add)} 耐久`); this.audio.blip('pickup', 0.8);
      } else if (p.type === 'ghost') {
        r.ghostT = 6; this.addToast('幻影', 'pickup', '穿过车流 · 6s'); this.audio.blip('pickup', 0.9);
      } else if (p.type === 'hop') { this._hop(); } else if (p.type === 'magnet') {
        r.magnetT = 15; this.addToast('磁吸', 'pickup', '15s'); this.audio.blip('pickup', 0.8);
      } else if (p.type === 'overdrive') {
        this.overdriveT = 6; this.addToast('超频', 'burst', '6s'); this.audio.blip('burst', 1); this.camShake = Math.max(this.camShake || 0, 0.3);
      } else if (p.type === 'shockwave') { this._shockwave(); } else if (p.type === 'upgrade') {
        P.onUpgradeToken(this.skills, this); this._autoPick(); this.audio.blip('discover', 0.9);
      } else if (p.type === 'double') { this.doubleT = 15 * UQ.uDoubleMul(this.skills); this.addToast('双倍', 'pickup', '×2 · 15s'); this.audio.blip('discover', 0.7); }
      if (p.type !== 'shard' && p.type !== 'shockwave') {
        const col = new THREE.Color(PICKUP_TYPES[p.type].color); this.fx.ring(p.x, this.pos.y + 0.08, p.zz, col, { r0: 0.8, r1: 9, T: 0.6, vx: v.vx * 0.6, vz: v.vz * 0.6 });
        this.fx.ring(p.x, p.y, p.zz, col, { r0: 0.4, r1: 4.5, T: 0.45, upright: true, yaw: v.psi, vx: v.vx * 0.85, vz: v.vz * 0.85 });
        this.fx.pillar(p.x, this.pos.y, p.zz, col, { vx: v.vx * 0.85, vz: v.vz * 0.85 });
        this._flash(`rgba(${(col.r * 255) | 0},${(col.g * 255) | 0},${(col.b * 255) | 0},0.45)`, 0.35);
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2;
          this.sparks.emit(p.x, p.y, p.zz, Math.sin(a) * 5 + v.vx * 0.7, 1 + Math.random() * 2, Math.cos(a) * 5 + v.vz * 0.7, 0.45, 0.5, 0.5, 0.9, col.r, col.g, col.b, 2, 0);
        }
      }
    }
  }
  // ---------------- rescue ----------------
  canRescue() {
    return this.active && !this.wrecked && !this.fall && !this.crashSeq &&
      !(this.race.countT > 0) && this.rescueCool <= 0;
  }
  rescue() {
    if (!this.canRescue()) return false;
    const spot = recoverySpot(this, this.routeProj.z);
    if (!spot) return false;
    this._returnToRoad(spot);
    this.run.rescues++; this.rescueCool = 4;
    this._chainBreak();
    return true;
  }
  // ---------------- effects & visuals ----------------
  _effects(dt) {
    const v = this.vehicle, r = this.run;
    {
      const cols = this._auraCols || (this._auraCols = []); cols.length = 0; if (this.overdriveT > 0) cols.push(0xff8a3a); if (r.ghostT > 0) cols.push(0xc29bff);
      if (r.magnetT > 0) cols.push(0x6fd8ff); if (this.doubleT > 0 && cols.length < 3) cols.push(0xffd34a); if (r.shield && cols.length < 3) cols.push(0x6fffb0);
      const root = this.model.root, car = this.wrecked || this.stunt ? null : (this._auraCar = this._auraCar || {});
      if (car) { car.x = root.position.x; car.y = root.position.y; car.z = root.position.z; car.yaw = this.renderPsi ?? v.psi; }
      this.fx.update(dt, this.time, car, cols);
    }
    const sp = Math.sin(v.psi), cp = Math.cos(v.psi);
    if (!this.stunt && !this.air.y && (v.drifting || (Math.abs(v.slipR) > 0.25 && v.speed > 8))) {  // tyre smoke while drifting
      for (const s of [-1, 1]) {
        const slip = clamp(Math.abs(v.beta) / 0.5, 0.3, 1);
        for (let n = 0; n < (Math.random() < 0.5 ? 2 : 1); n++) {
          const wx = v.x - sp * 1.34 + cp * 0.85 * s, wz = v.z - cp * 1.34 - sp * 0.85 * s;
          this.smoke.emit(wx, this.pos.y + 0.25, wz, v.vx * 0.12 + (Math.random() - 0.5) * 1.4, 0.5 + Math.random() * 0.6, v.vz * 0.12 + (Math.random() - 0.5) * 1.4, 1.0, 0.7, 4.6, 0.135 * slip, 0.8, 0.8, 0.82, 1.4, -0.3);
        }
      }
    }
    // Emit pairs at a rate per second, so low frame rates do not lose one side of the spray.
    // only where the road is wet (rain-washed coast and forest), never on desert or city asphalt
    const wetBiome = this.lastBiome === 'coast' || this.lastBiome === 'forest';
    const wet = !this.stunt && this.air.y < 0.08 && !this.gravel && !this.inTunnel && wetBiome;
    const k = wet ? clamp((v.speed - 18) / 40, 0, 1) : 0;
    this.spray.userData.update(this.time,k,v.vx*cp-v.vz*sp);
    if (k>0) {
      const pairs = Math.min(10, Math.floor(k * dt * 265 + Math.random()));
      for (let n = 0; n < pairs*2; n++) {
        const s = n % 2 ? -1 : 1;
        // scatter spawn points over the distance travelled this frame so the trail is a mist, not a dotted line
        const back = 1.9 + Math.random() * v.speed * dt, wx = v.x - sp * back + cp * 0.82 * s, wz = v.z - cp * back - sp * 0.82 * s, spread = 0.45 + Math.random()*2.7;
        this.smoke.emit(
          wx, this.pos.y + 0.12, wz,
          v.vx * 0.78 + cp * spread * s, 0.4 + Math.random() * 0.8 * k, v.vz * 0.78 - sp * spread * s,
          0.24, 0.38, 2.2 + k * 1.75, 0.025 + 0.048 * k, 0.64, 0.77, 0.92, 2.8, 1.2,
        );
      }
    }
    const f = r.durability / this.stats.durability;  // damage smoke
    if (f < 0.4) {
      const rate = this.wrecked ? 1 : (0.4 - f) * 2.2;
      if (Math.random() < rate) {
        const ex = v.x - sp * 1.6, ez = v.z - cp * 1.6, dark = f < 0.15 || this.wrecked ? 0.12 : 0.35;
        this.smoke.emit(ex, this.pos.y + 1.0, ez, (Math.random() - 0.5) * 0.6, 1.2, (Math.random() - 0.5) * 0.6, 2.2, 1.0, 2.4, 0.35, dark, dark, dark + 0.02, 0.5, -0.4);
      }
    }
    if (this.gravel && v.speed > 6 && Math.random() < 0.5) {  // gravel dust
      this.smoke.emit(v.x - sp * 2.1, this.pos.y + 0.2, v.z - cp * 2.1, v.vx * 0.2, 0.6, v.vz * 0.2, 0.8, 0.6, 2, 0.18, 0.55, 0.5, 0.45, 2, 0);
    }
    this.smoke.update(dt); this.sparks.update(dt); this.debris.update(dt, this._debrisGround); this._hitFxUpdate(this._hitFxDt);
    this.metalSparks.update(dt);
    this.skidMarks.update(dt);
    this._celebrateUpdate(dt);
    if (this.popT > 0) this.popT -= dt;  // nitro flames
    const pop = this.popT > 0 && !this.nitroCue && this.burstT <= 0 && this.overdriveT <= 0 && this.padT <= 0;
    const nitroVis = this.overdriveT > 0 || this.burstT > 0 ? 1 : this.padT > 0 ? 0.8 : this.nitroCue ? (this.perfectN ? 0.85 : 0.6) : pop ? 0.75 : 0;
    this.flameMat.color.setHex(pop ? OVERDRIVE.hex : this.nitroTint.hex);
    this.flameMat.opacity = pop ? nitroVis : damp(this.flameMat.opacity, nitroVis, 18, dt); this.flameMat.userData.t.value += dt; const flick = 0.8 + Math.random() * 0.4;
    // ignition: the flame shoots long for a moment before settling
    const ign = this.nitroIgniteT > 0 ? this.nitroIgniteT / 0.5 : 0, fz = (0.4 + nitroVis * 1.5 + ign * 2.2) * flick;
    for (const fl of this.flames) {
      const phase = this.flameMat.userData.t.value*21 + Math.sign(fl.position.x)*1.47;
      const width = 1 + nitroVis*0.52 + ign*0.24;
      fl.scale.set(width,width,fz*(0.95+0.24*Math.sin(phase)+0.105*Math.sign(fl.position.x)));
      fl.rotation.y = Math.sin(phase*0.78)*0.036;
      fl.rotation.x = 0.013 + Math.cos(phase)*0.017;
    }
    this.model.mats.exhaust.emissive.copy(this.flameMat.color).multiplyScalar(.6 * nitroVis);
    if (nitroVis > 0.3 && !this.wrecked && v.speed > 5) {  // hot sparks streaming out of the pipes while boosting
      const color = this.flameMat.color, n = (nitroVis > 0.9 ? 2 : 1) + (ign > 0 ? 3 : 0);
      for (const fl of this.flames) {
        fl.getWorldPosition(_wp);
        for (let i = 0; i < n; i++) {
          const back = 4 + Math.random() * 6 + ign * 8;
          this.sparks.emit(_wp.x, _wp.y, _wp.z, v.vx * 0.55 - sp * back + (Math.random() - 0.5) * 1.6, 0.4 + Math.random() * 1.2, v.vz * 0.55 - cp * back + (Math.random() - 0.5) * 1.6, 0.16 + Math.random() * 0.14, 0.16, -0.25, 1, color.r, color.g, color.b, 2, 2);
        }
      }
    }
    if (this.air.y > 0.7 && v.speed > 18 && !this.wrecked) {  // flight: contrails off the rear corners and wing tips, laid along the path so they read as lines
      const pt = this.trackBody?.flight || this.model.root.position, y = pt.y + 0.55, k = clamp((this.air.y - 0.7) / 2.5, 0.25, 1);
      for (const s of [-1, 1]) {
        for (let j = 0; j < 3; j++) {
          const back = 2.1 + (j / 3) * v.speed * dt;
          this.sparks.emit(pt.x - sp * back + cp * 0.98 * s, y, pt.z - cp * back - sp * 0.98 * s, v.vx * 0.04, 0, v.vz * 0.04, 0.45, 0.09, 0.05, 0.5 * k, 0.75, 0.85, 1, 0.5, 0);
        }
      }
    }
  }
  _visual(dt) {
    if (this.fall) { this._poseFall(); return; }
    const v = this.vehicle, pr = this.routeProj; if (!pr) return;
    const y = pr.y;
    // pitch from road slope along heading + accel squat
    this.route.sample(pr.z + 1.4, _s); this.route.sample(pr.z - 1.4, _s2); const along = Math.sin(v.psi) * pr.sin + Math.cos(v.psi) * pr.cos;
    const slope = ((_s.y - _s2.y) / 2.8) * pr.cos * along, roadPitch = -Math.atan(slope), accPitch = clamp(v.ax * 0.0045, -0.035, 0.03);
    this.pitch = damp(this.pitch, roadPitch + accPitch, 10, dt); this.roll = damp(this.roll, clamp(v.ay * 0.0038, -0.05, 0.05), 8, dt);
    // render interpolation: physics runs at a fixed 120 Hz, so a frame holds a varying number of steps.
    // Showing the last step's pose makes the per-frame motion uneven (stutter); instead blend between
    // the pose before and after the last step by the leftover time (snaps after teleports/rescues).
    let rx = v.x, rz = v.z, rpsi = v.psi;
    if (this._pX !== undefined) {
      const dPsi = Math.atan2(Math.sin(v.psi - this._pPsi), Math.cos(v.psi - this._pPsi));
      if (Math.hypot(v.x - this._pX, v.z - this._pZ) < 5 && Math.abs(dPsi) < 0.5) {
        const a = clamp(this.acc / STEP, 0, 1); rx = this._pX + (v.x - this._pX) * a; rz = this._pZ + (v.z - this._pZ) * a; rpsi = v.psi - dPsi * (1 - a);
      }
    }
    this.renderPsi = rpsi; this.pos.set(rx, y, rz); const root = this.model.root; root.position.copy(this.pos);
    root.position.y += this.air.y; root.rotation.set(0, rpsi, 0);
    root.rotation.order = 'YXZ'; root.rotation.x = roadPitch;  // body pitch: road pitch applies to whole car (wheels too) → rotate root around x using order YXZ
    const cr = this.crashRoll;  // the crash barrel roll: up, over once or twice, down onto its wheels with a burst of sparks
    if (cr) {
      cr.t += dt; const f = clamp(cr.t / cr.T, 0, 1); const e = f * f * (3 - 2 * f); const a = e * Math.PI * 2 * cr.n * cr.dir;
      root.rotation.z += a; root.position.y += cr.h * 4 * f * (1 - f) + 0.7 * Math.abs(Math.sin(a));
      if (f >= 1) { if (!cr.landed) this._impactFx(root.position.x, root.position.y + 0.3, root.position.z, 0.7); this.crashRoll = null; }
    }
    this.camPos ??= new THREE.Vector3();
    this.camPos.copy(this.pos);
    this.stuntCamOn = false;
    const body = this.trackBody;
    if (body?.frame.rampHeight && !body.flight && !this.air.y) {
      root.position.y += body.frame.rampHeight;
      root.rotation.x -= body.frame.rampPitch;
      this.camPos.y += body.frame.rampHeight;
    }
    // Position, base attitude and stunt rotation must describe the same
    // instant. A one-tick lead on the spin can put the nose through a rail.
    const flightAlpha = body?.flight ? clamp(this.acc / STEP, 0, 1) : 1;
    if (body?.flight) {
      root.position.lerpVectors(body.previous, body.flight, flightAlpha);
      root.quaternion.slerpQuaternions(body.previousAttitude, body.attitude, flightAlpha);
      this.camPos.copy(root.position);
      this.camPos.y -= this.air.y;
    }
    if (this.route === this.net.main && (this.stunt || body?.frame.piece)) {
      this.net.main.project(rx, rz, _stP);
      const sp = stuntPose(this.net, _stP.z, _stP.lateral, _stPose, rpsi);
      if (sp) {
        const sc = this.stuntCam ??= { pos: new THREE.Vector3(), T: new THREE.Vector3(), N: new THREE.Vector3() };
        if (body?.flight) {
          sc.T.set(0, 0, 1).applyQuaternion(root.quaternion);
          sc.N.set(0, 1, 0).applyQuaternion(root.quaternion);
        } else {
          root.position.set(sp.x, sp.y, sp.z).addScaledVector(sp.N, this.air.y + 0.02);
          root.quaternion.copy(sp.q);
          sc.T.copy(sp.T); sc.N.copy(sp.N);
        }
        sc.pos.copy(root.position).addScaledVector(sc.N, 0.6);
        sc.air = !!body?.flight;
        this.camPos.copy(root.position);
        this.stuntCamOn = true;
      }
    }
    if (this.trick && this.air.y > 0)
      applyTrick(this.trick, root.position, root.quaternion, this.trick.t - (1-flightAlpha)*STEP);
    if (this.crashSeq) this._crashVisual(dt, root);
    this.model.contact.visible = !this.crashSeq && this.air.y < 0.06 && !body?.frame.air;
    this.model.update({
      steer: v.steer, wheelAngle: v.wheelAngle, pitch: accPitch * 0.9 + (this.pitch - roadPitch - accPitch) + this.jolt.p, roll: -this.roll + this.jolt.r, heave: -(this.trackBody?.compression || 0),
      brake: v.braking || (!this._blockDrift && (this._ctl?.brake > 0 || this._ctl?.handbrake)),
    });
    // headlights stronger in darker biomes / tunnels
    const night = this.world.atmoNight ?? 0.5, dmgF = this.run.durability / this.stats.durability, flicker = dmgF < 0.2 && Math.random() < 0.08 ? 0.2 : 1;
    // stunt / tunnel / sky decks are glossy: full beams would leave a bare white hot spot on them
    const secTheme = this.net.sectionAt(pr.z).theme, deckSec = secTheme === 'neon' || secTheme === 'skyway' || secTheme === 'stunt';
    this.headL.intensity = (this.wrecked ? 0 : 1) * (80 + night * 110 + this.tunnelBlend * 50) * flicker * (deckSec ? 0.3 : 1);
    this.model.mats.head.emissiveIntensity = this.wrecked ? 0.2 : 5 * flicker;
    const st = this.net.structureAt(this.route.id, pr.z); this.inTunnel = !!(st && st.kind === 'tunnel');  // tunnel detection for lighting
    this.tunnelBlend = damp(this.tunnelBlend, this.inTunnel ? 1 : 0, 4, dt);
    this._roadLights(deckSec);
  }
  _roadLights(deckSec) {
    const cand = [], px = this.vehicle.x, pz = this.vehicle.z;
    // no street lamps over a stunt / tunnel / sky deck (their posts are not there; the glossy deck would show a bare white hot spot)
    for (const l of deckSec ? [] : this.world.lamps) { const d = (l.x - px) ** 2 + (l.z - pz) ** 2; if (d < 140 * 140) cand.push([d, l.x, l.y, l.z, 0]); }
    // See the shafts through the portal before the direct lighting changes.
    const airOnly = [], tunnel = this.inTunnel || this.tunnelBlend > .05;
    for (const t of this.world.tunnelLights) {
      const d = (t[0] - px) ** 2 + (t[2] - pz) ** 2;
      if (d < 70 * 70) {
        const list = tunnel && d < 60 * 60 ? cand : airOnly;
        list.push([d * .5, t[0], t[1] - .3, t[2], 1]);
      }
    }
    // Share the nearest light slots with the truck. Varying the number of
    // visible lights recompiles the entire scene when it enters the race.
    if (this.boss.present) {
      const {light,tailLight}=this.boss.m;
      for (const marker of [light,tailLight]) {
        marker.getWorldPosition(_wp);
        const d=(_wp.x-px)**2+(_wp.z-pz)**2;
        if(d<100*100) cand.push([d*.35,_wp.x,_wp.y,_wp.z,2,marker]);
      }
    }
    cand.sort((a, b) => a[0] - b[0]);
    const slots = this.poolLights.length;
    const overflow = cand.splice(slots).concat(airOnly).sort((a,b)=>a[0]-b[0]);
    const extra = overflow.length;
    while(this.distantLights.length<extra)this.distantLights.push(new THREE.PointLight());
    for (let i = 0; i < slots+this.distantLights.length; i++) {
      const L = this.poolLights[i] ?? this.distantLights[i-slots];
      const c = i<slots ? cand[i] : overflow[i-slots];
      if (!c) { L.intensity=0; continue; }
      L.position.set(c[1], c[2], c[3]);
      const source=c[5];
      L.userData.overhead=!source;
      if (source) {
        L.intensity=source.intensity; L.distance=source.distance;
        L.color.copy(source.color); L.decay=source.decay;
      } else {
        L.intensity=c[4]?13:55; L.distance=c[4]?18:30;
        L.color.setHex(0xffb46a); L.decay=1.6;
      }
    }
  }
  _hud() {
    const r = this.run, v = this.vehicle;
    this.hud = {
      speed: Math.round(this.speedKmh), gear: v.reversing && v.u < -0.5 ? 'R' : String(v.gear), rpm: v.rpm, durability: r.durability / this.stats.durability,
      durabilityAbs: r.durability, nitro: r.nitro / this.stats.nitroCap, nitroFull: r.nitro >= this.stats.nitroCap - 0.5, burst: this.burstT > 0, nitroOn: this.nitroCue,
      pnWin: this.nitroCue ? this.pnWin : null, perfectN: this.perfectN, dist: r.dist, earned: r.earned, score: r.score, chain: r.chain, mult: this._mult(),
      chainFrac: this.chainGrace ? this.chainT / this.chainGrace : 0, shield: r.shield, magnet: r.magnetT, ghost: r.ghostT, overdrive: this.overdriveT, double: this.doubleT,
      fork: this.forkNotice, curve: this.curveWarn, route: this.route.type, routeName: ROUTE_NAMES[this.route.type], routeMul: this.route.spec.reward,
      drifting: this.drift.valid && this.drift.t > 0.3, driftPts: this.drift.pts, driftAngle: Math.abs(this.vehicle.beta) * 57.3, driftTime: this.drift.t,
      driftAvg: this.drift.t > 0 ? (this.drift.angleSum / this.drift.t) * 57.3 : 0, rescueCool: this.rescueCool, stopped: v.speed < 2,
      boss: this.boss.hudInfo(this.routeProj.z), bossRank: this.bossRank, drafting: this.drafting,
      race: this.race.hudInfo(this), skills: this.skills.hud(), choice: this.choice ? this.choice.opts.map((id) => this.skills.card(id)) : null,
      stall: this.stallT > 0, lastStand: this.lastStand, xp: r.xpNeed ? Math.min(1, (r.xp || 0) / r.xpNeed) : 0,
      xpTag: this.feedback.xpTag && this.time - this.feedback.xpTag.t < 1.4 ? `${this.feedback.xpTag.label} +${Math.round(this.feedback.xpTag.n)}` : '',
      grace: this.stallT <= 0 && this.time < this.graceT,
    };
  }
  groundAt(x, z) {  // helpers for camera
    // Query the boom's position, which may still be inside after the car exits.
    const route = this.route || this.net.main;
    const pr = route.project(x, z, _p);
    if (this.net.structureAt(route.id, pr.z)?.kind === 'tunnel') return pr.y;
    const ctx = this._camCtx || (this._camCtx = { z: -1e9 });
    if (Math.abs(ctx.z - z) > 60) { Object.assign(ctx, makeCtx(this.net, z - 100, z + 100)); ctx.z = z; }
    this.net.main.sample(z, _s); const w = (_s.x - x) * _s.cos;
    return groundAt(this.world.terrain, this.net, w, z, ctx);
  }
  ceilingAt(x, z) {
    const route = this.route || this.net.main;
    const pr = route.project(x, z, _p);
    return this.net.structureAt(route.id, pr.z)?.kind === 'tunnel'
      ? pr.y + Math.min(5.4, tunnelHeight(route, pr.lateral) - 0.45) : null;
  }
  endRun() { this.active = false; this.stopEffects(); }
  ambient(dt) {  // keeps the world alive behind result screens (traffic drives, smoke drifts)
    const v = this.vehicle; this.traffic.update(dt, { x: v.x, z: v.z, vx: 0, vz: 0 });
    if (this.wrecked && this.run.durability < this.stats.durability * 0.3 && Math.random() < 0.6) {
      const sp = Math.sin(v.psi), cp = Math.cos(v.psi);
      this.smoke.emit(v.x + sp * 1.4, this.pos.y + 1.0, v.z + cp * 1.4, (Math.random() - 0.5) * 0.5, 1.1, (Math.random() - 0.5) * 0.5, 2.4, 1.0, 2.6, 0.3, 0.14, 0.14, 0.15, 0.5, -0.4);
    }
    this.destr.step(dt, v.z); this.destr.update(dt, v.z); this.smoke.update(dt); this.sparks.update(dt);
    this.metalSparks.update(dt);
    this.skidMarks.update(dt);
  }
}
