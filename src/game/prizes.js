// Boss prizes: bringing the hauler down hands out one random prize on top of the ◆ payout.
// w = weight in the draw; when(g) keeps a prize out of the draw while it would do nothing;
// give(g, level) applies it and returns the line shown on the prize card.
import { uDoubleMul } from './uniques.js';

function coins(g, n) {  // what really reached the wallet: the double pickup counts here too
  const before = g.run.earned; g._bank(n, 'boss');
  return `+${g.run.earned - before} ◆`;
}
function skills(g, n) {
  const names = [];
  for (let i = 0; i < n; i++) {
    const [id] = g.skills.offer(1); if (!id) break;
    names.push(g.skills.card(id).name); g.skills.take(id, g);
  }
  return names.join(' · ');
}

export const PRIZES = [
  { id: 'gold', name: '钱箱', icon: 'gem', css: '#ffb45a', w: 24, give: (g, level) => coins(g, 300 + 100 * level) },
  { id: 'skill', name: '技能箱', icon: 'skill', css: '#ff7ad0', w: 20, give: (g) => skills(g, 2) },
  {
    id: 'repair', name: '大修', icon: 'wrench', css: '#7be06a', w: 16, when: (g) => g.run.durability < g.stats.durability * 0.9,
    give(g) { g.run.durability = g.stats.durability; g._updateDamageLook(); return '耐久全满'; },
  },
  { id: 'shield', name: '护盾', icon: 'armor', css: '#7fe0d8', w: 12, when: (g) => !g.run.shield, give(g) { g.run.shield = true; return '挡一次撞击'; } },
  {
    id: 'double', name: '双倍', icon: 'star', css: '#ffd23a', w: 14,
    give(g) { const s = 30 * uDoubleMul(g.skills); g.doubleT = Math.max(g.doubleT, s); return `◆ 和分数 ×2 · ${s}s`; },
  },
  { id: 'overdrive', name: '超频', icon: 'burst', css: '#ff7a48', w: 12, give(g) { g.overdriveT = Math.max(g.overdriveT, 12); return '全速冲刺 · 12s'; } },
  { id: 'ghost', name: '幻影', icon: 'eye', css: '#9ff0ff', w: 10, give(g) { g.run.ghostT = Math.max(g.run.ghostT || 0, 15); return '穿过车流 · 15s'; } },
  { id: 'jackpot', name: '头奖', icon: 'trophy', css: '#ffe27a', w: 4, give: (g) => `${coins(g, 1000)} · ${skills(g, 1)}` },
];
export const PRIZE = Object.fromEntries(PRIZES.map((p) => [p.id, p]));

export function rollPrize(g, last, rng = Math.random) {  // weighted draw; never the same prize twice running
  const pool = PRIZES.filter((p) => p.id !== last && (!p.when || p.when(g)));
  let x = rng() * pool.reduce((a, p) => a + p.w, 0);
  return pool.find((p) => (x -= p.w) < 0) || pool[pool.length - 1];
}
