// The garage upgrade tree: five branches, five tiers each, gated by driver level.
// Sized for at least a month of regular play (simulated with a greedy buyer, see the report):
//   ~250 ◆/min at 40 min a day finishes everything in ~37 days, ~180 ◆/min at 30 min a day in ~68;
//   driver Lv 40 (the last tier) takes ~37k XP; nodes cost ~522k ◆, one keystone per slot 40k more.
// tier gates: driver level, and levels bought in the tier below of the same branch
export const TIERS = [{ name: 'I', lv: 1 }, { name: 'II', lv: 5 }, { name: 'III', lv: 15 }, { name: 'IV', lv: 28 }, { name: 'V', lv: 40 },];
const TBASE = [120, 450, 1100, 2400, 7000], MUL5 = [1, 1.35, 1.8, 2.4, 3.2], MUL3 = [1, 1.5, 2.2];
export const KEY_PRICE = { 1: 2000, 3: 8000 };

export const FX = {  // what one level of a node does (the unit decides how the garage prints it)
  power: { name: '功率', pct: 1 }, drive: { name: '加速', pct: 1 }, drag: { name: '风阻', pct: -1 }, mu: { name: '抓地', pct: 1 }, stiff: { name: '转向', pct: 1 },
  stab: { name: '稳定', pct: 1 }, brake: { name: '制动', pct: 1 }, mass: { name: '重量', pct: -1 }, dur: { name: '耐久', add: 1 }, armor: { name: '损伤', pct: -1 },
  regen: { name: '修复', pct: 1 }, cap: { name: '容量', add: 1 }, gain: { name: '补充', pct: 1 }, burst: { name: '爆发', sec: 1 }, drift: { name: '漂移', pct: 1 },
  prize: { name: '奖金', pct: 1 }, dist: { name: '里程', pct: 1 }, mission: { name: '任务', pct: 1 }, pickup: { name: '碎晶', pct: 1 },
};

const n = (id, name, tier, fx, max = tier === 4 ? 3 : 5) => ({ id, name, tier, fx, max });

export const BRANCHES = [
  {
    id: 'power', name: '动力', color: '#ff8a3a',
    nodes: [
      n('ecu', '引擎调校', 0, { power: 0.04 }), n('intake', '进气系统', 0, { drive: 0.03, power: 0.01 }), n('turbo', '涡轮增压', 1, { power: 0.04 }),
      n('gearbox', '短齿比', 1, { drive: 0.03 }), n('crank', '锻造曲轴', 2, { power: 0.03 }), n('aero', '空力套件', 2, { drag: 0.02 }),
      n('raceeng', '竞技引擎', 3, { power: 0.03, drive: 0.015 }), n('flywheel', '轻量飞轮', 3, { drive: 0.025 }), n('legend', '传奇引擎', 4, { power: 0.04, drag: 0.01 }),
    ],
    keys: [
      { id: 'launch', fx: [['', '起步 ×1.5']], tier: 1, name: '弹射', desc: '起步窗口↑ · 推力↑ · 滚动起步' },
      { id: 'draft', fx: [['', '跟车'], ['power', '+8%']], tier: 1, name: '尾流', desc: '跟车 · 动力 +8% · 充氮气' },
      { id: 'redline', fx: [['', '>88%'], ['gem', '+20%']], tier: 3, name: '红线', desc: '>88% 极速 · 收入 +20%' },
      { id: 'overclock', fx: [['', '爆发时'], ['power', '+15%']], tier: 3, name: '超频', desc: '爆发中 · 动力 +15%' },
    ],
  },
  {
    id: 'handling', name: '操控', color: '#5bb0ff',
    nodes: [
      n('tires', '运动轮胎', 0, { mu: 0.02, stiff: 0.02 }), n('brakes', '刹车片', 0, { brake: 0.07 }), n('susp', '运动悬挂', 1, { stab: 0.04, stiff: 0.02 }),
      n('caliper', '卡钳', 1, { brake: 0.06 }), n('slick', '赛道胎', 2, { mu: 0.015 }), n('lsd', '限滑差速器', 2, { drift: 0.04, stab: 0.02 }),
      n('coilover', '绞牙避震', 3, { mu: 0.01, stab: 0.03 }), n('ceramic', '陶瓷刹车', 3, { brake: 0.04, mass: 0.005 }), n('legend', '传奇底盘', 4, { mu: 0.015, stiff: 0.02 }),
    ],
    keys: [
      { id: 'drift', fx: [['drift', '+20%'], ['mu', '−6%']], tier: 1, name: '漂移', desc: '漂移 +20% · 抓地 −6%' },
      { id: 'grip', fx: [['mu', '+6%'], ['drift', '−15%']], tier: 1, name: '抓地', desc: '抓地 +6% · 漂移 −15%' },
      { id: 'lander', fx: [['', '判定↑'], ['cap', '+70%']], tier: 3, name: '落地', desc: '落地判定↑ · 氮气 +70%' },
      { id: 'skimmer', fx: [['star', '+40%'], ['cap', '+40%']], tier: 3, name: '擦身', desc: '擦身 · 分数/氮气 +40%' },
    ],
  },
  {
    id: 'body', name: '车身', color: '#4fd08e',
    nodes: [
      n('frame', '车身结构', 0, { dur: 10 }), n('bumper', '防撞梁', 0, { armor: 0.035 }), n('cage', '防滚架', 1, { dur: 10 }), n('plate', '装甲板', 1, { armor: 0.035 }),
      n('composite', '复合材料', 2, { dur: 8, mass: 0.01 }), n('coating', '修复涂层', 2, { regen: 0.15 }), n('chassis', '强化底盘', 3, { dur: 8 }),
      n('weld', '加固焊点', 3, { armor: 0.02, regen: 0.05 }), n('legend', '传奇车身', 4, { dur: 12, armor: 0.01 }),
    ],
    keys: [
      { id: 'light', fx: [['mass', '−12%'], ['dur', '−20%']], tier: 1, name: '轻量化', desc: '加速↑ · 耐久 −20%' },
      { id: 'heavy', fx: [['dur', '+25%'], ['armor', '−10%']], tier: 1, name: '加固', desc: '耐久 +25% · 损伤 −10%' },
      { id: 'rammer', fx: [['gem', '+50%']], tier: 3, name: '撞击', desc: '击倒 ◆ +50%' }, { id: 'ironheart', fx: [['', '免熄火×1']], tier: 3, name: '铁心', desc: '免熄火 1次/场' },
    ],
  },
  {
    id: 'nitro', name: '氮气', color: '#c18aff',
    nodes: [
      n('tank', '氮气储罐', 0, { cap: 8 }), n('nozzle', '喷嘴', 0, { gain: 0.05 }), n('valve', '增压阀', 1, { burst: 0.1, gain: 0.02 }), n('cooler', '中冷器', 1, { cap: 7 }),
      n('recover', '回收系统', 2, { gain: 0.05 }), n('stage', '双级喷射', 2, { burst: 0.12 }), n('racen', '竞技氮气', 3, { cap: 6, gain: 0.02 }),
      n('purge', '泄压阀', 3, { burst: 0.06, cap: 3 }), n('legend', '传奇氮气', 4, { cap: 8, gain: 0.04 }),
    ],
    keys: [
      { id: 'tank', fx: [['cap', '+40%'], ['gain', '−20%']], tier: 1, name: '大容量', desc: '容量 +40% · 补充 −20%' },
      { id: 'quick', fx: [['gain', '+35%'], ['cap', '−25%']], tier: 1, name: '快充', desc: '补充 +35% · 容量 −25%' },
      { id: 'fulltank', fx: [['cap', '100%']], tier: 3, name: '满罐', desc: '满槽出发' },
      { id: 'chain', fx: [['', '爆发后'], ['cap', '+25%']], tier: 3, name: '连锁', desc: '爆发后 · 返还 25%' },
    ],
  },
  {
    id: 'sponsor', name: '赞助', color: '#ffd27a',
    nodes: [
      n('contract', '赛事合同', 0, { prize: 0.05 }), n('mileage', '里程津贴', 1, { dist: 0.05 }), n('share', '任务分成', 2, { mission: 0.06 }), n('collector', '收藏家', 3, { pickup: 0.06 }),
      n('legend', '冠名赞助', 4, { prize: 0.05, dist: 0.03 }),
    ], keys: [],
  },
];

export const BRANCH = Object.fromEntries(BRANCHES.map((b) => [b.id, b]));
// every node gets a global id "branch.node"
for (const b of BRANCHES) for (const nd of b.nodes) nd.key = `${b.id}.${nd.id}`;
export const NODES = Object.fromEntries(BRANCHES.flatMap((b) => b.nodes.map((nd) => [nd.key, { ...nd, branch: b.id }])));
export const KEYS = Object.fromEntries(BRANCHES.flatMap((b) => b.keys.map((k) => [k.id, { ...k, branch: b.id, slot: `${b.id}${k.tier}` }])));

export function nodePrice(nd, lv) { if (lv >= nd.max) return null; const mul = nd.max === 3 ? MUL3 : MUL5; return Math.round((TBASE[nd.tier] * mul[lv]) / 10) * 10; }
export function tierNeed(branch, tier) {  // levels needed in the tier below before a tier opens: 6 of 10 (3 of 5 where a tier has one node)
  if (tier === 0) return 0;
  const below = BRANCH[branch].nodes.filter((x) => x.tier === tier - 1).reduce((a, x) => a + x.max, 0);
  return Math.ceil(below * 0.6);
}

export const MAX_LEVEL = 50;  // driver level from XP: going from L to L+1 costs 150 + 40·L
export function xpFor(level) { return 150 + 40 * level; }
export function levelInfo(xp) {
  let lv = 1, rest = Math.max(0, xp);
  while (lv < MAX_LEVEL && rest >= xpFor(lv)) { rest -= xpFor(lv); lv++; }
  return { lv, cur: rest, need: lv < MAX_LEVEL ? xpFor(lv) : 0 };
}
// what a run is worth in driver XP
export function runXp(km, missions, wins) { return Math.round(km * 10 + missions * 20 + wins * 25); }
// ◆ handed out when a driver level is reached
export function levelReward(lv) { return 50 * lv; }

export function fxText(fx, k = 1) {
  return Object.entries(fx)
    .map(([key, v]) => {
      const f = FX[key], val = v * k; if (f.add) return `${f.name} +${Math.round(val)}`; if (f.sec) return `${f.name} +${val.toFixed(2).replace(/0$/, '')} s`;
      const p = Math.round(val * 1000) / 10;
      return `${f.name} ${f.pct < 0 ? '−' : '+'}${p}%`;
    })
    .join(' · ');
}
