// Third wave of passives, each with its own mechanic (no shared "event -> action" templates).
// uUpdate runs every frame from Skills.update; the u* hooks are called by game.js / race.js / rivals.js / skills.js at the matching moments. All per-run state lives in sk.U.
import * as THREE from 'three';
import { clamp } from '../util.js';
import { rivalPropContact, trafficPropContact } from './vehicleContact.js';
import { AIR_CONTROL_BONUS } from '../car/trackBody.js';

let SK = {};
export function uBind(skills) { SK = skills; }
const D = (tree, name, max, desc, extra = {}) => ({ tree, name, max, passive: true, desc, ...extra });

export const UNIQ = {
  // ---------------- attack ----------------
  railgun: D('attack', '磁轨炮', 2, (l) => `满槽开炮 · 贯穿 120 m · 耗半槽 · 冷却 ${[6, 4][l - 1]}s`),
  harpoon: D('attack', '鱼叉', 2, (l) => `${[10, 7][l - 1]}s 一叉 15–45 m · 拽近 +25 km/h · 对手 −30%`),
  ricochet: D('attack', '跳弹', 2, (l) => `命中后弹射 40 m${l === 1 ? ' · 50%' : ''}`, { req: 'missile' }),
  lobber: D('attack', '抛射炸弹', 2, (l) => `每 ${[12, 8][l - 1]}s 抛弹 · 炸飞 ${[8, 11][l - 1]} m`), tractor: D('attack', '牵引光束', 2, (l) => `每 ${[6, 4][l - 1]}s 抓车 · 砸对手`),
  nemesis: D('attack', '宿敌', 1, () => '标记宿敌 · 击倒 +150 ◆ · +60 能量 · 多瘫 4s'), horn: D('attack', '震荡喇叭', 2, (l) => `擦身 · 震飞旁车${l === 2 ? ' · 20 m 对手减速' : ''}`),
  grinder: D('attack', '侧锯', 2, (l) => `并排 ${[0.9, 0.5][l - 1]}s 锯翻`), curse: D('attack', '诅咒', 2, (l) => `超车者 ${[3, 1.5][l - 1]}s 后翻车`),
  caltrop: D('attack', '漂移地刺', 2, (l) => `漂移撒刺 6s · 压中${l === 1 ? '减速' : '翻车'}`), lightningrod: D('attack', '引雷针', 2, (l) => `非第 1 · 每 ${[9, 6][l - 1]}s 雷劈领头`),
  boomcrate: D('attack', '爆破货物', 2, (l) => `撞碎路障 · 爆炸掀飞 ${[7, 10][l - 1]} m`), repulsor: D('attack', '斥力场', 2, (l) => `${[6, 8][l - 1]} m 斥开对手 · 减速`),
  trophy: D('attack', '战利品挂件', 3, (l) => `击倒 +2% 功率 · 上限 ${l * 10}%`),
  // ---------------- flight ----------------
  aircontrol: D('flight', '空中操控', 2, (l) => `空中转向 · 横移 +${AIR_CONTROL_BONUS[l]} m/s²`),
  roofbounce: D('flight', '踩车顶', 2, (l) => `踩车顶弹起 · +${[8, 14][l - 1]} 氮气`), moon: D('flight', '低重力', 2, (l) => `每 ${[25, 18][l - 1]}s 低重力 6s · 重力 40%`),
  bullettime: D('flight', '子弹时间', 1, () => '飞跃超过 2 米 · 最高点 +8 氮气 · 不减速'), dive: D('flight', '俯冲', 2, (l) => `空中刹车 · 落地 +${[12, 20][l - 1]} km/h`),
  rocketjump: D('flight', '火箭跳', 2, (l) => `中弹腾空 · 免伤${l === 1 ? ' · 50%' : ''}`), airdrop: D('flight', '空投补给', 2, (l) => `每 ${[30, 20][l - 1]}s 空投 · 氮气 +40 · 耐久 +20%`),
  airshield: D('flight', '云层护盾', 2, (l) => `滞空 ${[2.5, 1.5][l - 1]}s · 得护盾`), aerialpass: D('flight', '空中超车', 2, (l) => `空中超车 · +${l * 10} 氮气`),
  eject: D('flight', '弹射座椅', 1, () => '熄火弹射 · 保持车速'), airreload: D('flight', '空中装填', 2, (l) => `滞空冷却 ×${[2, 3][l - 1]}`),
  altitude: D('flight', '高度计', 2, (l) => `落地算高 >1.5 m · 每米 ${[2, 4][l - 1]} ◆ · ${[3, 5][l - 1]} 能量`),
  // ---------------- speed ----------------
  momentum: D('speed', '惯性', 3, (l) => `撞击减速 −${l * 25}%`), apex: D('speed', '出弯加速', 2, (l) => `出弯 +${[15, 25][l - 1]} km/h`),
  downhill: D('speed', '重力加速', 2, (l) => `下坡 ×${[1.6, 2.2][l - 1]}${l === 2 ? ' · 上坡不减速' : ''}`),
  brakeregen: D('speed', '动能回收', 2, (l) => `刹车充氮 · 每 10 km/h +${[3, 5][l - 1]}`), lanehop: D('speed', '变道冲刺', 2, (l) => `换道 +${[6, 10][l - 1]} km/h · 冷却 1.5s`),
  cruise: D('speed', '定速巡航', 2, (l) => `直行 3s · 功率 +${[8, 14][l - 1]}% · 转向失效`), bigburst: D('speed', '双涡轮', 2, (l) => `满槽爆发 +${l * 40}%`),
  record: D('speed', '极速纪录', 2, (l) => `每破 10 km/h · ${[20, 35][l - 1]} 能量 · 15 ◆`), splits: D('speed', '分段计时', 2, (l) => `每 400 m 计时 · 更快 +${[15, 25][l - 1]} 氮气`),
  offroad: D('speed', '越野胎', 2, (l) => `越野惩罚 −${l * 50}%`), tunnelrat: D('speed', '秘径', 2, (l) => `岔路功率 +${[12, 22][l - 1]}%`),
  greenwave: D('speed', '绿波', 3, (l) => `3s 连擦身 · 功率 +3%/层 · 最多 ${l + 2} 层`), surf: D('speed', '车流冲浪', 2, (l) => `贴车行驶 · 氮气 +${[8, 14][l - 1]}/s`),
  slipfuel: D('speed', '擦身续航', 2, (l) => `擦身后 ${[1.5, 2.5][l - 1]}s · 喷氮免耗`),
  // ---------------- guard ----------------
  decoy: D('guard', '全息诱饵', 2, (l) => `导弹 ${[40, 70][l - 1]}% 被骗走`), railride: D('guard', '护栏滑行', 2, (l) => `撞护栏免伤${l === 2 ? ' · 蹭栏 +12 氮气/s' : ''}`),
  rearguard: D('guard', '尾部缓冲', 2, (l) => `后撞者弹开${l === 2 ? ' · 翻车' : ' · 减速'} · 你 +15 km/h`), blade: D('guard', '推土铲', 2, (l) => `前 ${[5, 7][l - 1]} m 铲开来车`),
  reflex: D('guard', '危机感知', 2, (l) => `将撞时慢放 0.6s · 冷却 ${[10, 6][l - 1]}s`), plates: D('guard', '碎片装甲', 2, (l) => `击倒攒装甲 · 上限 ${l + 1} · 挡一击`),
  limp: D('guard', '跛行模式', 2, (l) => `熄火${l === 1 ? ' · 掉速 −15%' : ' · 不掉速 · 时间 ×0.5'}`), coolant: D('guard', '冷却液', 2, (l) => `喷氮回血 ${[1.5, 3][l - 1]}%/s`),
  stealth: D('guard', '隐形涂层', 2, (l) => `对手攻击 −${[35, 60][l - 1]}%`), karma: D('guard', '因果', 2, (l) => `中弹反噬 · 对手${l === 1 ? '减速 5s' : '翻车'}`),
  underdog: D('guard', '逆境装甲', 2, (l) => `末两名 · 受伤 −${[30, 50][l - 1]}%`), bufferzone: D('guard', '防撞气垫', 1, () => '撞车不受伤'),
  medkit: D('guard', '急救包', 2, (l) => `拾氮气 · 耐久 +${[15, 25][l - 1]}%`), earlywarn: D('guard', '雷达预警', 2, (l) => `导弹锁定 +${[0.8, 1.5][l - 1]}s`),
  // ---------------- fortune ----------------
  wager: D('fortune', '对赌', 2, (l) => `开赛押 ${[100, 200][l - 1]} ◆ · 夺冠返 ×4`), shardrain: D('fortune', '碎晶雨', 2, (l) => `击倒掉 ${[5, 9][l - 1]} 碎晶 · 各 8 ◆`),
  combobank: D('fortune', '连击存档', 2, (l) => `断连击 · 连击数 ×${[4, 8][l - 1]} ◆`), focus: D('fortune', '专精', 1, () => '升级 · 限两大流派'),
  doubletime: D('fortune', '双倍时光', 2, (l) => `双倍积分 ×${l + 1}`), consolation: D('fortune', '安慰奖', 2, (l) => `被超车 · +${[8, 15][l - 1]} ◆ · 6 能量`),
  lottery: D('fortune', '彩票', 2, (l) => `过淘汰点 ${[20, 35][l - 1]}% · 被动升级`), hype: D('fortune', '人气', 2, (l) => `攒满人气 · 双倍 ${[6, 9][l - 1]}s · ◆`),
  goldcar: D('fortune', '金色目标', 2, (l) => `每 ${[30, 20][l - 1]}s 金车 · 撞飞 80 ◆ · 30 能量`), firstblood: D('fortune', '首杀', 1, () => '首次击倒 · 得一技能'),
  bossloot: D('fortune', '猎巨', 2, (l) => `撞 Boss 车 ◆ ×${l + 1}`), shardnova: D('fortune', '晶核', 2, (l) => `每 ${[40, 25][l - 1]} 碎晶 · 20 m 冲击波`),
  slots: D('fortune', '老虎机', 2, (l) => `升档转盘 · 氮气/盾/◆ · ${l === 2 ? 10 : 5}% 升技能`),
};

export const USYN = {  // pairs among the third-wave passives: owning both unlocks an extra effect
  thunder: { a: 'lightningrod', b: 'repulsor', name: '雷暴', desc: '落雷 ×2 目标' }, whaler: { a: 'harpoon', b: 'tractor', name: '捕鲸', desc: '钩住即翻车' },
  stunt: { a: 'roofbounce', b: 'altitude', name: '特技演员', desc: '踩车顶奖励 ×2' },
  hotstreak: { a: 'slipfuel', b: 'greenwave', name: '热浪', desc: '绿波上限 +3' }, ironwall: { a: 'plates', b: 'rearguard', name: '铁幕', desc: '缓冲触发 +1 装甲' },
  jackpot: { a: 'slots', b: 'lottery', name: '头奖', desc: '头奖几率 ×3' }, bounty: { a: 'nemesis', b: 'shardrain', name: '赏金猎人', desc: '换新宿敌' },
};
const has = (sk, id) => sk.lv[USYN[id].a] > 0 && sk.lv[USYN[id].b] > 0;
export function uState(sk, k) {  // HUD chip text for third-wave passives that carry state
  const U = sk.U; if (!U) return ''; if (k === 'plates') return `×${U.plates}`; if (k === 'hype') return `${Math.round(U.hype)}%`;
  if (k === 'trophy') return `+${U.trophy}%`; if (k === 'moon') return U.moonT > 0 ? `${Math.ceil(U.moonT)}s` : '';
  if (k === 'greenwave') return U.stacks ? `×${U.stacks}` : ''; if (k === 'nemesis') return U.nemesis && !U.nemesis.out ? U.nemesis.spec.name : '';
  if (k === 'wager') return U.wager ? `${U.wager}◆` : ''; if (k === 'shardnova') return `${U.shards}`; if (k === 'airshield') return `${Math.round(U.airAcc * 10) / 10}s`;
  return '';
}
// ---------------- helpers ----------------
const _a = {}, _b = {};
// The route coordinates can describe a different level of a loop. Skill
// distances and offsets are measured from the physical wheel positions.
const fallbackOrigin = new THREE.Vector3(), localInverse = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
export function skillOrigin(g) {
  const b = g.trackBody;
  return b ? b.flight || b.frame.position : fallbackOrigin.set(g.vehicle.x, g.routeProj.y + g.air.y, g.vehicle.z);
}
export function skillTarget(c, out) {
  return c.driver ? out.copy(c.driver.position) : out.set(c.x, c.y + (c.yOff || 0), c.zw ?? c.z);
}
export function relativeTarget(g, c, out) {
  const b = g.trackBody;
  if (b) localInverse.copy(b.flight ? b.attitude : b.frame.q).invert();
  else localInverse.setFromAxisAngle(up, -g.vehicle.psi);
  return skillTarget(c, out).sub(skillOrigin(g)).applyQuaternion(localInverse);
}
// Traffic.launch and knock take velocities on the unwrapped driving plane.
// Convert a world-space throw or shove once, before the driver detaches.
const velocity = new THREE.Vector3();
export function skillImpulse(c, x, y, z) {
  velocity.set(x, y, z);
  if (!c.driver) return velocity;
  const { routeProj: p, trackBody: { frame: f } } = c.driver;
  const forward = velocity.dot(f.T), lateral = velocity.dot(f.right);
  return velocity.set(forward * p.sin - lateral * p.cos, velocity.dot(f.N), forward * p.cos + lateral * p.sin);
}
const bladeCenter = new THREE.Vector3(), bladeRight = new THREE.Vector3(), bladeForward = new THREE.Vector3();
const targetPoint = new THREE.Vector3(), targetVelocity = new THREE.Vector3(), sourcePoint = new THREE.Vector3();
function tractorAim(o) {
  if (!o.driver) {
    targetPoint.set(o.x, o.y, o.zw);
    targetVelocity.set(o.fx * o.v, 0, o.fz * o.v);
    return;
  }
  const frame = o.driver.trackBody.frame;
  targetPoint.copy(o.driver.position);
  targetVelocity.copy(frame.T).multiplyScalar(o.v).addScaledVector(frame.right, o.latV || 0);
}
function racers(g) { return g.race && g.race.on ? g.race.list.filter((o) => o.active && !o.out && o.mode !== 'down') : []; }
function down(g, o, label, k = 0.4) {
  const p = o.driver?.position;
  g.race.takedown(o, g, label, o.fx * o.v * k, o.fz * o.v * k);
  g._takedownReward(p?.x ?? o.x, p?.y ?? o.y, p?.z ?? o.zw, `${label} · ${o.spec.name}`, 2, true);
}
function slow(g, o, k = 0.7, t = 2.5) { o.v *= k; o.empT = Math.max(o.empT || 0, t); o.boostT = 0; g._sparks(o.x, o.y + 0.8, o.zw, 8); }
function burst(g, kmh) { const v = g.vehicle; v.vx += Math.sin(v.psi) * (kmh / 3.6); v.vz += Math.cos(v.psi) * (kmh / 3.6); g.padT = Math.max(g.padT, 0.5); }
function hop(g, vy) { const air = g.air; if (air.y > 0) return false; air.y = 0.01; air.vy = vy; air.t = 0; air.t0 = g.time; return true; }
function heal(g, pct) { g.run.durability = Math.min(g.stats.durability, g.run.durability + (g.stats.durability * pct) / 100); }
function nitro(g, n) { g.run.nitro = Math.min(g.stats.nitroCap, g.run.nitro + n); }
function launchNear(g, x, y, z, R, label) {
  let n = 0;
  for (const c of g.traffic.cars) {
    if (c.taken || c.crashed) continue;
    const p = skillTarget(c, targetPoint), d = Math.hypot(p.x - x, p.y - y, p.z - z); if (d > R || d < 0.3) continue;
    const push = skillImpulse(c, p.x - x, p.y - y, p.z - z).multiplyScalar(10 / d);
    g.traffic.launch(c, push.x, push.z, 7, (Math.random() - 0.5) * 3, (Math.random() < 0.5 ? -1 : 1) * 4, 0);
    g._takedownReward(p.x, p.y, p.z, label, 1, true, c); n++;
  }
  return n;
}
function blast(g, x, y, z, R, label) {
  g._explodeFx(x, y, z, 0, 0, true); let n = launchNear(g, x, y, z, R, label);
  for (const o of racers(g)) {
    const p = skillTarget(o, targetPoint);
    if (o.mode === 'down' || Math.hypot(p.x - x, p.y - y, p.z - z) > R) continue;
    down(g, o, label, 0.2); n++;
  }
  return n;
}
function line(color) {
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, fog: false })); l.frustumCulled = false; l.visible = false;
  return l;
}
function setLine(l, x0, y0, z0, x1, y1, z1) {
  const p = l.geometry.attributes.position; p.setXYZ(0, x0, y0, z0); p.setXYZ(1, x1, y1, z1); p.needsUpdate = true;
  l.visible = true;
}
// the player's lane index across the four lane centres (-5.25, -1.75, 1.75, 5.25)
function laneOf(lat) { return clamp(Math.round((lat + 5.25) / 3.5), 0, 3); }
// heading of the road at z (radians)
function roadHeading(route, z) { route.sample(z, _a); return Math.atan2(_a.sin, _a.cos); }
// ---------------- lifecycle ----------------
export function uInit(sk, scene) {
  const V = (sk.V = {}); V.beam = line(new THREE.Color(1, 4, 6)); V.tether = line(new THREE.Color(4, 3, 1));
  V.bomb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.2, 0.3) })); V.bomb.visible = false;
  V.ring = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.12, 6, 24).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.6, 0.6), fog: false }));
  V.ring.visible = false; V.gold = new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.6, 0.6), fog: false }));
  V.gold.visible = false; V.orbGeo = new THREE.OctahedronGeometry(0.42, 0);
  V.orbMat = { coin: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3, 0.8) }), box: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 4, 1.6) }) };
  V.orbs = [];
  for (let i = 0; i < 16; i++) { const m = new THREE.Mesh(V.orbGeo, V.orbMat.coin); m.visible = false; scene.add(m); V.orbs.push(m); }
  V.spikeGeo = new THREE.ConeGeometry(0.22, 0.4, 4); V.spikeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.6) }); V.spikes = [];
  for (let i = 0; i < 30; i++) { const m = new THREE.Mesh(V.spikeGeo, V.spikeMat); m.visible = false; scene.add(m); V.spikes.push(m); }
  // purple halos over cursed rivals, and a faint ring around the player for the repulsor field
  V.curse = []; const cg = new THREE.TorusGeometry(0.9, 0.08, 6, 20).rotateX(Math.PI / 2);
  const cm = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.5, 3.2), fog: false });
  for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(cg, cm); m.visible = false; scene.add(m); V.curse.push(m); }
  V.field = new THREE.Mesh(
    new THREE.RingGeometry(5.8, 6, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 1.6, 2.4), transparent: true, opacity: 0.1, depthWrite: false, fog: false }),
  );
  V.field.visible = false; scene.add(V.field);
  for (const k of ['beam', 'tether', 'bomb', 'ring', 'gold']) scene.add(V[k]);
}
export function uReset(sk) {
  sk.U = {
    t: {}, // per-skill timers / cooldowns
    orbs: [], // { kind, x, y, z, vy, life, mesh }
    spikes: [], // { life, mesh }
    bomb: null,
    flung: [], // tractor: { c, id, o, t }
    plates: 0, trophy: 0, hype: 0, shards: 0, stacks: 0, lastNear: -99, slipT: 0, airAcc: 0, maxY: 0, best: 0, lane: -1, cruiseT: 0, apexT: 0, split: null, moonT: 0, multK: 1,
    ejectT: 0, gold: null, nemesis: null, firstKO: false, wager: 0, prevSpd: 0,
  };
  if (sk.V) for (const k of ['beam', 'tether', 'bomb', 'ring', 'gold']) sk.V[k].visible = false;
  if (sk.V) for (const m of sk.V.orbs.concat(sk.V.spikes, sk.V.curse)) m.visible = false; if (sk.V) sk.V.field.visible = false;
}
const T = (sk, k, dt) => (sk.U.t[k] = (sk.U.t[k] || 0) + dt), Z = (sk, k) => (sk.U.t[k] = 0);
// ---------------- per frame ----------------
export function uUpdate(sk, dt, g, ctl = {}) {
  const U = sk.U, V = sk.V, lv = sk.lv, v = g.vehicle;
  const r = g.run, air = g.air, R = g.race && g.race.on ? g.race : null, fx = Math.sin(v.psi);
  const fz = Math.cos(v.psi), pz = g.routeProj.z, pl = g.routeProj.lateral, kmh = v.speed * 3.6;
  for (const k of ['beam', 'tether']) if (V[k].visible && (U.t[k + 'Vis'] = (U.t[k + 'Vis'] || 0) - dt) <= 0) V[k].visible = false;
  if (R && !R.won && !g.wrecked) g._xp(2 * dt);  // upgrades are automatic: energy also trickles in while racing, a steady stream of new passives
  orbsUpdate(sk, dt, g); spikesUpdate(sk, dt, g); bombUpdate(sk, dt, g); flungUpdate(sk, dt, g);
  markers(sk, g); if (g.wrecked) return;
  // ---- 惯性: give back part of the speed a collision just took ----
  if (lv.momentum && g.time - (g.lastHitT || -9) < 0.05 && U.prevSpd > v.speed + 1) {
    const want = v.speed + (U.prevSpd - v.speed) * lv.momentum * 0.25, k = want / Math.max(0.1, v.speed); v.vx *= k; v.vz *= k;
  }
  // ---- 动能回收 ----
  if (lv.brakeregen && ctl.brake > 0.2 && U.prevSpd > v.speed) nitro(g, ((U.prevSpd - v.speed) * 3.6 * [3, 5][lv.brakeregen - 1]) / 10);
  U.prevSpd = v.speed;
  // ---- 磁轨炮 ----
  if (lv.railgun && R && T(sk, 'rail', dt) > [6, 4][lv.railgun - 1] && r.nitro >= g.stats.nitroCap * 0.95) {
    const hit = racers(g).filter((o) => o.s > pz + 4 && o.s < pz + 120 && Math.abs(o.lat - pl) < 2);
    if (hit.length) {
      Z(sk, 'rail'); r.nitro *= 0.5; const far = hit.reduce((m, o) => (o.s > m.s ? o : m)); setLine(V.beam, v.x, g.pos.y + 1, v.z, far.x, far.y + 0.8, far.zw);
      U.t.beamVis = 0.25;
      for (const o of hit) down(g, o, '被磁轨贯穿', 0.6);
      g.camShake = Math.max(g.camShake || 0, 0.4); g.addToast(`磁轨炮 · 贯穿 ${hit.length} 台`, 'good');
    }
  }
  // ---- 鱼叉 ----
  if (lv.harpoon && R && T(sk, 'harp', dt) > [10, 7][lv.harpoon - 1]) {
    const o = racers(g) .filter((o) => o.s > pz + 15 && o.s < pz + 45) .sort((a, b) => a.s - b.s)[0];
    if (o) {
      Z(sk, 'harp'); setLine(V.tether, v.x, g.pos.y + 1, v.z, o.x, o.y + 0.8, o.zw); U.t.tetherVis = 0.6; burst(g, 25);
      if (has(sk, 'whaler')) down(g, o, '被鱼叉拖翻'); else slow(g, o, 0.7, 2);
      g.addToast(`鱼叉 · 勾住 ${o.spec.name}`, 'good');
    }
  }
  // ---- 抛射炸弹 ----
  if (lv.lobber && T(sk, 'lob', dt) > [12, 8][lv.lobber - 1] && !U.bomb && kmh > 40) {
    Z(sk, 'lob'); U.bomb = { x: v.x, y: g.pos.y + 1.5, z: v.z, vx: v.vx + fx * 14, vz: v.vz + fz * 14, vy: 9, R: [8, 11][lv.lobber - 1] };
  }
  // ---- 牵引光束 ----
  if (lv.tractor && R && T(sk, 'trac', dt) > [6, 4][lv.tractor - 1]) {
    const tgt = racers(g) .filter((o) => o.s > pz && o.s < pz + 70) .sort((a, b) => a.s - b.s)[0]; let car = null; let bd = 16;
    const p = skillOrigin(g);
    for (const c of g.traffic.cars) { if (c.taken || c.crashed) continue; const d = skillTarget(c, targetPoint).distanceTo(p); if (d < bd) { bd = d; car = c; } }
    if (tgt && car) {
      Z(sk, 'trac'); tractorAim(tgt);
      const { x, y, z } = skillTarget(car, sourcePoint);
      const tt = clamp(targetPoint.distanceTo(sourcePoint) / 40, 0.4, 1.2);
      const aim = targetPoint.sub(sourcePoint).divideScalar(tt).add(targetVelocity);
      const push = skillImpulse(car, aim.x, aim.y, aim.z);
      g.traffic.launch(car, push.x, push.z, 6, 0, 3, 0);
      U.flung.push({ c: car, id: car.id, o: tgt, t: tt + 0.4 });
      setLine(V.tether, p.x, p.y + 1, p.z, x, y + 0.8, z); U.t.tetherVis = 0.3;
    }
  }
  // ---- 侧锯 / 斥力场 / 宿敌 marker ----
  for (const o of racers(g)) {
    const along = (o.x - v.x) * fx + (o.zw - v.z) * fz, lat = (o.x - v.x) * fz - (o.zw - v.z) * fx;
    if (lv.grinder) {
      if (air.y < 0.3 && !(o.hop > 0.3) && Math.abs(along) < 3 && Math.abs(lat) > 1.4 && Math.abs(lat) < 4.6) {
        o.grindT = (o.grindT || 0) + dt; if (Math.random() < dt * 30) g._sparks((o.x + v.x) / 2, o.y + 0.5, (o.zw + v.z) / 2, 3);
        if (o.grindT > [0.9, 0.5][lv.grinder - 1]) { o.grindT = 0; down(g, o, '被侧锯锯翻'); }
      } else o.grindT = 0;
    }
    if (lv.repulsor && Math.hypot(along, lat) < [6, 8][lv.repulsor - 1] && o.mode === 'race') {
      // shove it off the player's line (rival lanes live in 0.9..6.1) and bleed its speed
      const away = o.lat >= pl ? 1 : -1; o.targetLat = clamp(pl + away * 3.5, 0.9, 6.1); o.lat = clamp(o.lat + away * 5 * dt, 0.9, 6.1); o.v = Math.max(0, o.v - 4 * dt);
    }
    if (o.curseT > 0 && (o.curseT -= dt) <= 0) down(g, o, '诅咒发作');  // 诅咒: delayed spin-out
  }
  // ---- 引雷针 ----
  if (lv.lightningrod && R && T(sk, 'rod', dt) > [9, 6][lv.lightningrod - 1]) {
    const ahead = racers(g) .filter((o) => o.s > pz) .sort((a, b) => b.s - a.s) .slice(0, has(sk, 'thunder') ? 2 : 1);
    if (ahead.length) {
      Z(sk, 'rod'); const lead = ahead[0]; setLine(V.beam, lead.x, lead.y + 40, lead.zw, lead.x, lead.y + 0.5, lead.zw); U.t.beamVis = 0.2;
      g._flash('rgba(200,220,255,0.35)', 0.25);
      for (const o of ahead) down(g, o, '被落雷劈中', 0.2);
    }
  }
  // ---- 漂移地刺: drop spikes while drifting ----
  if (lv.caltrop && v.drifting && kmh > 40 && !g.trackBody.flight && air.y <= 0 && T(sk, 'spike', dt) > 0.18) {
    Z(sk, 'spike'); const m = V.spikes.find((s) => !s.visible);
    if (m) {
      const frame = g.trackBody.frame;
      m.quaternion.copy(frame.q);
      m.position.set(0, 0.2, -2.4).applyQuaternion(frame.q).add(frame.position);
      m.visible = true; U.spikes.push({ life: 6, mesh: m });
    }
  }
  // ---- 空中: 操控 / 俯冲 / 子弹时间 / 云层护盾 / 装填 / 高度计 ----
  if (air.y > 0.3) {
    U.maxY = Math.max(U.maxY, air.y);
    if (lv.bullettime && !U.apexPaid && air.vy < 0 && U.lastVy >= 0 && air.y > 2) {
      nitro(g, 8);
      U.apexPaid = true;
    }
    if (lv.airshield) { U.airAcc += dt; if (U.airAcc >= [2.5, 1.5][lv.airshield - 1] && !r.shield) { U.airAcc = 0; r.shield = true; g.addToast('云层护盾', 'good'); } }
    if (lv.airreload) {
      const k = ([2, 3][lv.airreload - 1] - 1) * dt; if (lv.missile && sk.ammo < lv.missile) sk.reload += k; // missile reload counts up
      if (sk.jumpCd > 0) sk.jumpCd = Math.max(0, sk.jumpCd - k); if (sk.springCd > 0) sk.springCd -= k; if (lv.drone) sk.droneT += k; if (lv.emp) sk.empT += k;
      if (sk.panicCd > 0) sk.panicCd -= k;
    }
  }
  if (!air.y) U.apexPaid = false;
  U.lastVy = air.vy;
  // 弹射座椅: keep the speed while airborne after an eject
  if (U.ejectT > 0) { U.ejectT -= dt; if (air.y > 0 && U.ejectV) { const k = U.ejectV / Math.max(0.1, v.speed); if (k > 1) { v.vx *= k; v.vz *= k; } } }
  // ---- 低重力 ----
  if (lv.moon) { if (U.moonT > 0) U.moonT -= dt; else if (T(sk, 'moon', dt) > [25, 18][lv.moon - 1]) { Z(sk, 'moon'); U.moonT = 6; g.addToast('低重力 · 6s', 'good'); } }
  sk.gMul = U.moonT > 0 ? 0.4 : 1;
  // ---- 空投补给 ----
  if (lv.airdrop && T(sk, 'drop', dt) > [30, 20][lv.airdrop - 1] && kmh > 30) {
    Z(sk, 'drop'); spawnOrb(sk, 'box', v.x + fx * 70, g.pos.y + 18, v.z + fz * 70); g.addToast('空投补给 · 前方 70 m', 'pickup');
  }
  // ---- 出弯加速 ----
  if (lv.apex) {
    const h0 = roadHeading(g.route, pz), h1 = roadHeading(g.route, pz + 12); let dh = h1 - h0;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    const k = Math.abs(dh) / 12;
    if (k > 0.012 && kmh > 110) U.apexT += dt; else if (k < 0.004) { if (U.apexT > 0.8) { burst(g, [15, 25][lv.apex - 1]); g.addToast('出弯加速', 'near'); } U.apexT = 0; }
  }
  // ---- 变道冲刺 ----
  const lane = laneOf(pl);
  if (lv.lanehop && U.lane >= 0 && lane !== U.lane && (U.t.hopCd || 0) <= 0 && kmh > 40) { burst(g, [6, 10][lv.lanehop - 1]); U.t.hopCd = 1.5; }
  if (U.t.hopCd > 0) U.t.hopCd -= dt;
  U.lane = lane;
  // ---- 定速巡航 ----
  if (Math.abs(ctl.steer || 0) > 0.5) U.cruiseT = 0; else if (Math.abs(ctl.steer || 0) < 0.15 && ctl.throttle > 0.5) U.cruiseT += dt;
  // ---- 极速纪录 ----
  if (lv.record && kmh > 120) {
    const step = Math.floor(kmh / 10);
    if (!U.best) U.best = step; else if (step > U.best) { U.best = step; g._xp([20, 35][lv.record - 1], '极速纪录'); g._bank(15); g.addToast(`极速纪录 ${step * 10} km/h`, 'near'); }
  }
  // ---- 分段计时 ----
  if (lv.splits) {
    if (!U.split) U.split = { z: pz, t: g.time, last: 0 };
    else if (pz - U.split.z >= 400) {
      const took = g.time - U.split.t;
      if (U.split.last && took < U.split.last) { nitro(g, [15, 25][lv.splits - 1]); g.addToast(`分段 ${took.toFixed(1)}s · 更快`, 'near', '+氮气'); }
      U.split = { z: pz, t: g.time, last: took };
    } else if (pz < U.split.z - 50) U.split = null;
  }
  // ---- 绿波 decay ----
  if (g.time - U.lastNear > 3) U.stacks = 0;
  if (U.slipT > 0) { U.slipT -= dt; if (g.nitroOn) r.nitro = Math.min(g.stats.nitroCap, r.nitro + 24 * dt); }
  // ---- 车流冲浪 / 推土铲 / 危机感知 ----
  if (lv.surf || lv.blade || lv.reflex) {
    let surfing = false;
    const reach = lv.blade && !g.trackBody.flight && air.y <= 0 ? [5, 7][lv.blade - 1] : 0;
    if (reach) {
      const f = g.trackBody.frame;
      bladeCenter.set(0, 0.45, (reach + 2) / 2).applyQuaternion(f.q).add(f.position);
      bladeRight.set(1, 0, 0).applyQuaternion(f.q);
      bladeForward.set(0, 0, 1).applyQuaternion(f.q);
    }
    for (const c of g.traffic.cars) {
      if (c.taken || c.crashed) continue;
      // The plow pushes traffic in its reach. Only an actual impact in
      // the vehicle solver can award a takedown.
      if (reach && !c.free && trafficPropContact(c, bladeCenter, g.trackBody.frame.q, 2, 0.9, reach - 2)) {
        const dir = skillImpulse(c, bladeForward.x, bladeForward.y, bladeForward.z);
        const closing = v.speed - c.vx * dir.x - c.vz * dir.z;
        if (closing > 3) {
          const side = skillTarget(c, targetPoint).sub(bladeCenter).dot(bladeRight) >= 0 ? 1 : -1;
          const shove = targetPoint.copy(bladeRight).multiplyScalar(side * 7).addScaledVector(bladeForward, closing * 0.3);
          const push = skillImpulse(c, shove.x, shove.y, shove.z);
          g.traffic.knock(c, push.x, push.z, side * 1.5);
          continue;
        }
      }
      const { x: lat, y, z: along } = relativeTarget(g, c, targetPoint);
      if (Math.abs(along) > 30 || y >= 1.14 || y + c.T.h <= 0) continue;
      if (Math.abs(along) < 4 && Math.abs(lat) > 1.6 && Math.abs(lat) < 3.2) surfing = true;
      const closing = v.speed - (c.v || 0) * Math.cos((c.psi || 0) - v.psi);
      if (along > 2 && Math.abs(lat) < 1.9 && closing > 3) {
        if (lv.reflex && (U.t.reflexCd || 0) <= 0 && (along - 2.5) / closing < 0.35 && air.y <= 0) {
          U.t.reflexCd = [10, 6][lv.reflex - 1]; g.slowMo(0.6, 0.3); g.addToast('危机感知', 'near');
        }
      }
    }
    if (lv.surf && surfing) nitro(g, [8, 14][lv.surf - 1] * dt);
  }
  if (U.t.reflexCd > 0) U.t.reflexCd -= dt;
  // ---- 护栏滑行 Lv2 / 冷却液 ----
  if (lv.railride === 2 && g.scraping > 0) nitro(g, 12 * dt); if (lv.coolant && g.nitroOn) heal(g, [1.5, 3][lv.coolant - 1] * dt);
  // ---- 金色目标 ----
  if (lv.goldcar) {
    const c = U.gold;
    if (c && (c.taken || c.crashed)) {
      if (Math.hypot(c.x - v.x, c.z - v.z) < 40) { g._bank(80); g._xp(30, '金色目标'); g.addToast('金色目标 · +80 ◆', 'pickup'); }
      U.gold = null;
    } else if (c && Math.hypot(c.x - v.x, c.z - v.z) > 260) U.gold = null;
    if (!U.gold && T(sk, 'gold', dt) > [30, 20][lv.goldcar - 1]) {
      let best = null;
      for (const c2 of g.traffic.cars) {
        if (c2.taken || c2.crashed) continue;
        const along = (c2.x - v.x) * fx + (c2.z - v.z) * fz; if (along > 60 && along < 200 && (!best || along < best.a)) best = { c: c2, a: along };
      }
      if (best) { Z(sk, 'gold'); U.gold = best.c; g.addToast('金车出现', 'pickup'); }
    }
  }
  // ---- 老虎机: chain multiplier milestones ----
  const mk = Math.floor(g._mult() / (g.doubleT > 0 ? 2 : 1)); if (lv.slots && mk > U.multK) slotSpin(sk, g);
  U.multK = mk;
}

function slotSpin(sk, g) {
  const p = Math.random(), lucky = [0.05, 0.1][sk.lv.slots - 1] * (has(sk, 'jackpot') ? 3 : 1);
  if (p < lucky) {
    const own = Object.keys(sk.lv).filter((k) => sk.lv[k] && SK[k] && sk.lv[k] < SK[k].max);
    if (own.length) { const k = own[Math.floor(Math.random() * own.length)]; sk.take(k, g); g.addToast('老虎机 · 头奖', 'discover'); return; }
  }
  const k = Math.floor(Math.random() * 3);
  if (k === 0) nitro(g, 40); else if (k === 1) g.run.shield = true; else g._bank(80);
  g.addToast(`老虎机 · ${['氮气 +40', '护盾', '+80 ◆'][k]}`, 'pickup');
}
// ---------------- pooled objects ----------------
function spawnOrb(sk, kind, x, y, z) {
  const m = sk.V.orbs.find((o) => !o.visible); if (!m) return;
  m.material = sk.V.orbMat[kind === 'box' ? 'box' : 'coin']; m.scale.setScalar(kind === 'box' ? 1.8 : 1); m.position.set(x, y, z); m.visible = true;
  sk.U.orbs.push({ kind, x, y, z, vy: kind === 'box' ? -6 : 5 + Math.random() * 3, vx: (Math.random() - 0.5) * 6, vz: (Math.random() - 0.5) * 6, life: kind === 'box' ? 30 : 14, mesh: m });
}
function orbsUpdate(sk, dt, g) {
  const U = sk.U, v = g.vehicle, rad = Math.max(3.2, g.run.magnetT > 0 ? 9 : 0);
  for (let i = U.orbs.length - 1; i >= 0; i--) {
    const o = U.orbs[i]; o.life -= dt; g.route.sample(g._pickRoute(o.x, o.z).z, _b); const ground = _b.y + 0.7;
    o.vy -= 14 * dt; o.y += o.vy * dt; o.x += o.vx * dt; o.z += o.vz * dt;
    o.vx *= 0.96; o.vz *= 0.96;
    if (o.y < ground) { o.y = ground; o.vy = 0; }
    o.mesh.position.set(o.x, o.y + Math.sin(g.time * 4 + i) * 0.15, o.z); o.mesh.rotation.y += dt * 3; const d = Math.hypot(o.x - v.x, o.z - v.z);
    // coins drift toward the car once it is close, so a scatter is actually collectable
    if (o.kind === 'coin' && d < 12 && d > 0.1) { const k = Math.min(1, (14 * dt) / d); o.x += (v.x - o.x) * k + v.vx * dt; o.z += (v.z - o.z) * k + v.vz * dt; }
    let gone = o.life <= 0 || d > 400;
    if (!gone && d < (o.kind === 'box' ? 4.5 : rad) && !g.wrecked) {
      gone = true;
      if (o.kind === 'box') {
        nitro(g, 40); heal(g, 20); g.addToast('补给箱', 'pickup', '氮气 +40 · 耐久 +20%'); g.audio.blip('pickup', 0.9);
      } else { g._bank(8); g.audio.blip('pickup', 0.4); }
    }
    if (gone) { o.mesh.visible = false; U.orbs.splice(i, 1); }
  }
}
function spikesUpdate(sk, dt, g) {
  const U = sk.U;
  for (let i = U.spikes.length - 1; i >= 0; i--) {
    const s = U.spikes[i]; s.life -= dt; let gone = s.life <= 0;
    if (!gone)
      for (const o of racers(g)) {
        if (o.ghostT > 0 || !rivalPropContact(g, o, s.mesh.position, s.mesh.quaternion, 0.44, 0.4, 0.44)) continue;
        if (sk.lv.caltrop >= 2) down(g, o, '地刺翻车'); else slow(g, o, 0.6, 2);
        gone = true;
        break;
      }
    if (gone) { s.mesh.visible = false; U.spikes.splice(i, 1); }
  }
}
function bombUpdate(sk, dt, g) {
  const b = sk.U.bomb, m = sk.V.bomb;
  if (!b) { m.visible = false; return; }
  b.vy -= 18 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
  m.visible = true; m.position.set(b.x, b.y, b.z); g.route.sample(g._pickRoute(b.x, b.z).z, _b);
  if (b.y < _b.y + 0.4) {
    const n = blast(g, b.x, b.y, b.z, b.R, '抛射炸弹'); if (n) g.addToast(`抛射炸弹 · 炸飞 ${n} 台`, 'good');
    g.camShake = Math.max(g.camShake || 0, 0.3); sk.U.bomb = null; m.visible = false;
  }
}
// Check before ordinary wreck separation moves the projectile clear of the
// target. Pooled traffic can return as a different car within the throw timer.
export function uTractorContact(g, o, c, throws = g.skills?.U?.flung) {
  if (!throws?.length || !c._bodyLive || c.active === false || !o.active || o.out || o.mode === 'down' || o.ghostT > 0) return false;
  const i = throws.findIndex(f => f.o === o && f.c === c && f.id === c.id);
  if (i < 0) return false;
  const b = c.body, h = b.h;
  if (!rivalPropContact(g, o, b.pos, b.q, 2 * h.x, 2 * h.y, 2 * h.z)) return false;
  throws.splice(i, 1);
  down(g, o, '被车砸中');
  return true;
}
function flungUpdate(sk, dt, g) {
  const F = sk.U.flung;
  for (let i = F.length - 1; i >= 0; i--) {
    const f = F[i]; f.t -= dt; const o = f.o; const c = f.c;
    if (!c._bodyLive || c.active === false || f.id !== c.id || !o.active || o.out || o.mode === 'down') {
      F.splice(i, 1); continue;
    }
    if (uTractorContact(g, o, c, F)) continue;
    if (c.air && f.t > 0.4) {
      const b = c.body;
      tractorAim(o);
      const left = Math.max(0.12, f.t - 0.4), k = Math.min(1, dt * 8);
      b.vel.x += ((targetPoint.x - b.pos.x) / left + targetVelocity.x - b.vel.x) * k;
      b.vel.z += ((targetPoint.z - b.pos.z) / left + targetVelocity.z - b.vel.z) * k;
    }
    if (f.t <= 0) F.splice(i, 1);
  }
}
function markers(sk, g) {
  const U = sk.U, V = sk.V, n = U.nemesis; V.ring.visible = !!(n && !n.out && n.active && sk.lv.nemesis && g.race && g.race.on);
  if (V.ring.visible) { V.ring.position.set(n.x, n.y + 2.6, n.zw); V.ring.rotation.y = g.time * 2; }
  let i = 0;
  if (g.race && g.race.on)
    for (const o of g.race.list) {
      if (i >= V.curse.length || !(o.curseT > 0) || o.out || o.mode === 'down') continue;
      const m = V.curse[i++]; m.visible = true; m.position.set(o.x, o.y + 2.2 + Math.sin(g.time * 6) * 0.15, o.zw); m.rotation.y = -g.time * 3;
    }
  for (; i < V.curse.length; i++) V.curse[i].visible = false;
  V.field.visible = !!sk.lv.repulsor && !g.wrecked;
  if (V.field.visible) {
    const R = [6, 8][sk.lv.repulsor - 1] / 6; V.field.position.set(g.vehicle.x, g.pos.y + 0.12, g.vehicle.z); V.field.scale.setScalar(R * (1 + Math.sin(g.time * 3) * 0.04));
  }
  const c = U.gold; V.gold.visible = !!(c && sk.lv.goldcar);
  if (V.gold.visible) { V.gold.position.set(c.x, c.y + 2.8 + Math.sin(g.time * 5) * 0.2, c.z); V.gold.rotation.y = g.time * 3; }
}
// ---------------- hooks ----------------
// damage about to be applied: returns the amount that gets through
export function uDamage(sk, g, a, cause) {
  const lv = sk.lv; if (cause === 'rail' && lv.railride) return 0; if (cause === 'rival' && lv.bufferzone) return 0;
  if (lv.underdog) { const H = g.race && g.race.on && g.hud && g.hud.race; if (H && H.place >= H.n - 1) a *= 1 - [0.3, 0.5][lv.underdog - 1]; }
  if (sk.U.plates > 0 && a > 3) { sk.U.plates--; g.addToast('装甲挡下', 'good', `剩余 ${sk.U.plates} 块`); return 0; }
  return a;
}
export function uHazard(sk, g, h) {  // a rival hazard is about to hit: 'decoy' (harmless), 'jump' (launched, no damage) or null
  const lv = sk.lv;
  if (h.kind === 'missile' && lv.decoy && Math.random() < [0.4, 0.7][lv.decoy - 1]) { g.addToast('全息诱饵 · 导弹被骗走', 'good'); return 'decoy'; }
  if (lv.rocketjump && (lv.rocketjump === 2 || Math.random() < 0.5) && hop(g, 13)) { g.addToast('火箭跳', 'near'); return 'jump'; }
  return null;
}
export function uHazardHit(sk, g, h) {  // a rival hazard did hit: 因果 punishes whoever fired it
  const o = h.owner; if (!sk.lv.karma || !o || o.out || o.mode === 'down') return;
  if (sk.lv.karma === 2) down(g, o, '遭到报应'); else slow(g, o, 0.5, 5);
}
export function uAtkGapMul(sk) { return sk && sk.lv.stealth ? 1 / (1 - [0.35, 0.6][sk.lv.stealth - 1]) : 1; }
export function uLockBonus(sk) { return sk && sk.lv.earlywarn ? [0.8, 1.5][sk.lv.earlywarn - 1] : 0; }
export function uOvertaken(sk, g, o) {  // a rival just overtook the player
  const lv = sk.lv;
  if (lv.curse) { o.curseT = [3, 1.5][lv.curse - 1]; g.addToast(`${o.spec.name} 被诅咒`, 'good'); }
  if (lv.consolation) { g._bank([8, 15][lv.consolation - 1]); g._xp(6, '安慰奖'); }
}
// the player just passed a rival
export function uPass(sk, g, o) { if (sk.lv.aerialpass && g.air.y > (o.hop || 0) + 1.14) nitro(g, sk.lv.aerialpass * 10); }
export function uNear(sk, g, c) {  // near miss on traffic car c
  const U = sk.U, lv = sk.lv, v = g.vehicle;
  if (lv.horn && !c.free) {
    const s = (c.x - v.x) * Math.cos(v.psi) - (c.z - v.z) * Math.sin(v.psi) >= 0 ? 1 : -1; g.traffic.knock(c, Math.cos(v.psi) * s * 9, -Math.sin(v.psi) * s * 9, s * 2);
    if (lv.horn === 2) for (const o of racers(g)) if (Math.hypot(o.x - c.x, o.zw - c.z) < 20) slow(g, o, 0.7, 2);
  }
  if (lv.greenwave) { U.stacks = g.time - U.lastNear < 3 ? Math.min(U.stacks + 1, lv.greenwave + 2 + (has(sk, 'hotstreak') ? 3 : 0)) : 1; }
  U.lastNear = g.time; if (lv.slipfuel) U.slipT = [1.5, 2.5][lv.slipfuel - 1];
  addHype(sk, g, 12);
}
export function uDrift(sk, g) { addHype(sk, g, 15); }
export function uFly(sk, g) { addHype(sk, g, 15); }
function addHype(sk, g, n) {
  if (!sk.lv.hype) return;
  sk.U.hype += n;
  if (sk.U.hype >= 100) { sk.U.hype = 0; g.doubleT = Math.max(g.doubleT, [6, 9][sk.lv.hype - 1]); g.addToast('人气爆棚 · 双倍', 'burst'); }
}
// any takedown credited to the player
export function uKO(sk, g) { addHype(sk, g, 10); }
export function uRacerDown(sk, g, o) {  // a racer was taken down by the player
  const U = sk.U, lv = sk.lv; if (lv.trophy) U.trophy = Math.min(lv.trophy * 10, U.trophy + 2); if (lv.plates) U.plates = Math.min(lv.plates + 1, U.plates + 1);
  if (lv.shardrain) for (let i = 0; i < [5, 9][lv.shardrain - 1]; i++) spawnOrb(sk, 'coin', o.x, o.y + 1, o.zw);
  if (lv.nemesis && U.nemesis === o) {
    U.nemesis = null; o.downT = -4; g._bank(150); g._xp(60, '宿敌');
    g.addToast(`击倒宿敌 ${o.spec.name}`, 'discover', '+150 ◆');
    if (has(sk, 'bounty')) {
      const L = racers(g).filter((x) => x !== o); U.nemesis = L[Math.floor(Math.random() * L.length)] || null; if (U.nemesis) g.addToast(`新宿敌 · ${U.nemesis.spec.name}`, 'bad');
    }
  }
  if (lv.firstblood && !U.firstKO) { U.firstKO = true; g.addToast('首杀', 'discover'); g._autoPick(); }
}
export function uMissileHit(sk, g, o) {
  if (!sk.lv.ricochet || (sk.lv.ricochet === 1 && Math.random() < 0.5)) return;
  const n = racers(g) .filter((x) => x !== o && Math.hypot(x.x - o.x, x.zw - o.zw) < 40)
    .sort((a, b) => Math.hypot(a.x - o.x, a.zw - o.zw) - Math.hypot(b.x - o.x, b.zw - o.zw))[0];
  if (!n) return;
  setLine(sk.V.beam, o.x, o.y + 1, o.zw, n.x, n.y + 0.8, n.zw); sk.U.t.beamVis = 0.25; down(g, n, '被跳弹击中');
}
export function uSmash(sk, g, it) { if (sk.lv.boomcrate) blast(g, it.x, it.y, it.z, [7, 10][sk.lv.boomcrate - 1], '爆破货物'); }
export function uShard(sk, g) { if (!sk.lv.shardnova) return; sk.U.shards++; if (sk.U.shards >= [40, 25][sk.lv.shardnova - 1]) { sk.U.shards = 0; g._shockwave(20, '晶核爆发'); } }
export function uStall(sk, g) {  // engine stalled: returns [speed kept, stall time]
  const lv = sk.lv;
  if (lv.eject && hop(g, 12)) { sk.U.ejectT = 3; sk.U.ejectV = g.vehicle.speed; g.addToast('弹射座椅', 'near'); }
  if (lv.limp === 2) return [1, 0.55]; if (lv.limp === 1) return [0.85, 1.1];
  return [0.55, 1.1];
}
export function uLand(sk, g, t) {  // landed after t seconds airborne
  const U = sk.U, lv = sk.lv; if (lv.dive && g.air.dived) burst(g, [12, 20][lv.dive - 1]);
  g.air.dived = false;
  if (lv.altitude && U.maxY > 1.5) { const m = U.maxY - 1.5; g._bank(m * [2, 4][lv.altitude - 1]); g._xp(m * [3, 5][lv.altitude - 1], `高度 ${U.maxY.toFixed(1)} m`); }
  U.maxY = 0; void t;
}
export function uNitroPickup(sk, g) { if (sk.lv.medkit) heal(g, [15, 25][sk.lv.medkit - 1]); }
export function uDoubleMul(sk) { return 1 + (sk.lv.doubletime || 0); }
export function uBossMul(sk) { return 1 + (sk.lv.bossloot || 0); }
export function uBurstMul(sk) { return 1 + 0.4 * (sk.lv.bigburst || 0); }
export function uChainBreak(sk, g, chain) {
  if (sk.lv.combobank && chain >= 3) { const c = chain * [4, 8][sk.lv.combobank - 1]; g._bank(c); g.addToast(`连击存档 ×${chain}`, 'pickup', `+${c} ◆`); }
}
export function uBarge(sk, g, o) {  // a rival rammed the player: 尾部缓冲 handles shoves from behind (true = no damage)
  if (!sk.lv.rearguard || o.s > g.routeProj.z || (sk.U.t.rearCd || 0) > g.time) return false;
  sk.U.t.rearCd = g.time + 1;
  if (sk.lv.rearguard === 2) down(g, o, '被缓冲弹翻'); else slow(g, o, 0.6, 2);
  if (has(sk, 'ironwall')) sk.U.plates = Math.min((sk.lv.plates || 0) + 1, sk.U.plates + 1);
  burst(g, 15);
  return true;
}
export function uGate(sk, g) {
  const l = sk.lv.lottery; if (!l || Math.random() > [0.2, 0.35][l - 1]) return;
  const own = Object.keys(sk.lv).filter((k) => sk.lv[k] && SK[k] && sk.lv[k] < SK[k].max && SK[k].passive); if (!own.length) return;
  const k = own[Math.floor(Math.random() * own.length)]; g.addToast('彩票中奖', 'discover'); sk.take(k, g);
}
export function uRaceStart(sk, g) {
  const U = sk.U; U.firstKO = false; U.nemesis = null;
  if (sk.lv.nemesis && g.race) {
    const L = g.race.list.filter((o) => !o.out); U.nemesis = L[Math.floor(Math.random() * L.length)] || null; if (U.nemesis) g.addToast(`宿敌 · ${U.nemesis.spec.name}`, 'bad');
  }
  U.wager = 0;
  if (sk.lv.wager) {
    const bet = [100, 200][sk.lv.wager - 1];
    if (g.progress.data.currency >= bet) {
      g.progress.data.currency -= bet; // addCurrency only adds
      U.wager = bet; g.addToast(`对赌 · 押 ${bet} ◆`, 'pickup');
    }
  }
  U.split = null;
}
export function uRaceWon(sk, g) { if (sk.U.wager) { g._bank(sk.U.wager * 4); g.addToast('对赌赢了', 'discover', `+${sk.U.wager * 4} ◆`); sk.U.wager = 0; } }
export function uPowerMul(sk, g) {  // multipliers fed into the physics step
  const U = sk.U, lv = sk.lv; let k = 1 + U.trophy / 100; if (lv.cruise && U.cruiseT > 3) k *= 1 + [0.08, 0.14][lv.cruise - 1];
  if (lv.tunnelrat && g.route !== g.net.main) k *= 1 + [0.12, 0.22][lv.tunnelrat - 1]; if (lv.greenwave) k *= 1 + 0.03 * U.stacks;
  return k;
}
export function uGrade(sk, grade) { const l = sk.lv.downhill; if (!l) return grade; if (grade < 0) return grade * [1.6, 2.2][l - 1]; return l === 2 ? 0 : grade; }
export function uOffroad(sk) { return (sk.lv.offroad || 0) * 0.5; }
