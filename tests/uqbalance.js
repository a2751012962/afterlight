// Build-balance probe: start a fresh run with one tree's third-wave passives maxed, let the bot drive, report outcomes.
import { setup } from './uqsetup.js';
import { Bot } from './bot.js';

export const BUILDS = {
  attack: ['railgun', 'harpoon', 'lobber', 'grinder', 'lightningrod', 'trophy', 'curse'],
  flight: ['aircontrol', 'roofbounce', 'moon', 'airshield', 'aerialpass', 'altitude', 'eject'],
  speed: ['momentum', 'apex', 'lanehop', 'cruise', 'greenwave', 'surf', 'slipfuel'],
  guard: ['decoy', 'railride', 'blade', 'plates', 'coolant', 'stealth', 'bufferzone'],
  fortune: ['shardrain', 'combobank', 'hype', 'goldcar', 'consolation', 'shardnova', 'slots'],
  none: [],
};

export async function probe(name, frames = 2400) {
  const T = await setup();
  const { g, sk, A } = T;
  const S = (await import('/src/game/skills.js')).SKILLS;
  for (const id of BUILDS[name]) sk.lv[id] = S[id].max;
  const c0 = A.progress.data.currency;
  const d = { hits: 0 };
  const dmg = g._damage.bind(g);
  g._damage = (a, cause, vn) => {
    const before = g.run.durability;
    dmg(a, cause, vn);
    d.hits += Math.max(0, before - g.run.durability);
  };
  const bot = new Bot(A, { style: 'good' });
  const r = bot.run(frames);
  return {
    build: name,
    t: r.t,
    km: r.km,
    place: r.place,
    avgPlace: r.avgPlace,
    out: r.out,
    stalls: r.stalls,
    takedowns: g.run.takedowns,
    earned: A.progress.data.currency - c0,
    dmgTaken: Math.round(d.hits),
    kmh: Math.round((r.km * 3600) / Math.max(1, r.t)),
  };
}
