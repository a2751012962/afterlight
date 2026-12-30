// Persistent progression: save/load (localStorage), the upgrade tree, driver level, cosmetics.
import { BASE_PARAMS } from '../car/physics.js';

import { BRANCHES, NODES, KEYS, TIERS, nodePrice, tierNeed, levelInfo, levelReward, KEY_PRICE } from './tree.js';

const NODES_BY = Object.fromEntries(BRANCHES.map((b) => [b.id, b.nodes])), KEY = 'afterlight.save';
const VERSION = 4;  // v4: the six ten-level parts became the upgrade tree (tree.js); older saves get their parts refunded
// what the v3 parts cost, for the refund
const OLD_PARTS = ['engine', 'tires', 'brakes', 'body', 'armor', 'nitro'], OLD_PRICES = [200, 350, 550, 850, 1300, 1900, 2700, 3800, 5300, 7500];

export const PAINTS = [
  { id: 'ember', name: '余烬红', hex: 0x9c0c08, unlock: null }, { id: 'graphite', name: '石墨灰', hex: 0x3a3e44, unlock: null },
  { id: 'pearl', name: '珍珠白', hex: 0xd9d6cf, unlock: { dist: 3000, text: '单程 3 km' } }, { id: 'deepsea', name: '深海蓝', hex: 0x1d3a5f, unlock: { discover: 1, text: '观景 ×1' } },
  { id: 'amber', name: '琥珀金', hex: 0xb7772a, unlock: { dist: 8000, text: '单程 8 km' } }, { id: 'olive', name: '橄榄绿', hex: 0x4a5236, unlock: { discover: 3, text: '观景 ×3' } },
  { id: 'dusk', name: '暮光紫', hex: 0x4b3552, unlock: { total: 40000, text: '累计 40 km' } },
];
export const RIMS = [
  { id: 'silver', name: '银色锻造', hex: 0xc4c7cc, dark: 0x222428, unlock: null },
  { id: 'black', name: '哑光黑', hex: 0x26282b, dark: 0x111214, unlock: { dist: 5000, text: '单程 5 km' } },
  { id: 'bronze', name: '古铜', hex: 0x8a6a3e, dark: 0x2a2018, unlock: { discover: 2, text: '观景 ×2' } },
];

function defaults() {
  return {
    version: VERSION, currency: 0, lifetimeCurrency: 0, tree: {}, keys: { owned: [], eq: {} }, xp: 0, notice: null, paint: 'ember', rim: 'silver', discovered: [],
    startPoints: [{ z: 0, name: '海岸起点' }], startZ: 0,
    records: { bestDist: 0, bestScore: 0, bestCombo: 0, bestCurrency: 0, totalDist: 0, runs: 0, bestTrap: 0, totalMissions: 0 },
    settings: { master: 0.8, music: 0.5, sfx: 1, voice: 1, muted: false, quality: 'auto', minimap: true, steer: 'buttons', tiltSens: 0.5, autoGas: false, fullscreen: true, haptics: true },
    daily: { day: '', left: 3 }, nemesis: null, run: null,
  };
}

export class Progress {
  constructor() { this.data = defaults(); this.loadError = null; this.load(); }
  load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) {
      this.loadError = 'storage';
      return;
    }
    if (!raw) return;
    try { const d = JSON.parse(raw); this.data = this._migrate(d); } catch (e) {
      // corrupted save: keep a backup copy, start fresh
      try { localStorage.setItem(KEY + '.corrupt', raw); } catch (_) {}
      this.loadError = 'corrupt'; this.data = defaults();
    }
  }
  _migrate(d) {
    const base = defaults(); if (!d || typeof d !== 'object') return base;
    const num = (v, def) => (typeof v === 'number' && isFinite(v) ? v : def), out = base; out.currency = Math.max(0, Math.floor(num(d.currency, 0)));
    out.lifetimeCurrency = Math.max(out.currency, Math.floor(num(d.lifetimeCurrency, out.currency))); const ver = num(d.version, 1);
    if (ver < 4) {
      let refund = 0;  // the old parts are gone: hand back everything they cost (v2 levels first become v3 levels)
      for (const k of OLD_PARTS) {
        let lv = d.upgrades ? num(d.upgrades[k], 0) : 0; if (ver < 3) lv = Math.round(Math.min(5, lv) * 5 / 3);
        lv = Math.max(0, Math.min(10, Math.floor(lv)));
        for (let i = 0; i < lv; i++) refund += OLD_PRICES[i];
      }
      out.currency += refund; out.lifetimeCurrency = Math.max(out.lifetimeCurrency, out.currency); if (refund > 0) out.notice = { kind: 'refund', amount: refund };
    } else {
      if (d.tree && typeof d.tree === 'object')
        for (const [k, v] of Object.entries(d.tree)) if (NODES[k]) out.tree[k] = Math.max(0, Math.min(NODES[k].max, Math.floor(num(v, 0))));
      if (d.keys && Array.isArray(d.keys.owned)) out.keys.owned = d.keys.owned.filter((id) => KEYS[id]);
      if (d.keys && d.keys.eq && typeof d.keys.eq === 'object')
        for (const [slot, id] of Object.entries(d.keys.eq)) if (KEYS[id] && KEYS[id].slot === slot && out.keys.owned.includes(id)) out.keys.eq[slot] = id;
      if (d.notice && typeof d.notice === 'object') out.notice = d.notice;
    }
    if (PAINTS.some((p) => p.id === d.paint)) out.paint = d.paint; if (RIMS.some((p) => p.id === d.rim)) out.rim = d.rim;
    if (Array.isArray(d.discovered)) out.discovered = d.discovered.filter((x) => typeof x === 'string').slice(0, 500);
    if (Array.isArray(d.startPoints))
      out.startPoints = [base.startPoints[0], ...d.startPoints.filter((p) => p && typeof p.z === 'number' && p.z > 0 && typeof p.name === 'string').slice(0, 30)];
    out.startZ = out.startPoints.some((p) => p.z === d.startZ) ? d.startZ : 0;
    if (d.records) for (const k of Object.keys(out.records)) out.records[k] = Math.max(0, num(d.records[k], 0));
    // driver XP: older saves are credited for the road they already drove
    out.xp = ver < 4 ? Math.round((out.records.totalDist / 1000) * 10 + out.records.totalMissions * 20) : Math.max(0, Math.floor(num(d.xp, 0)));
    if (d.settings) {
      const s = d.settings; out.settings.master = Math.min(1, Math.max(0, num(s.master, 0.8))); out.settings.music = Math.min(1, Math.max(0, num(s.music, 0.45)));
      out.settings.sfx = Math.min(1, Math.max(0, num(s.sfx, 1))); out.settings.muted = !!s.muted;
      out.settings.quality = ['auto', 'low', 'medium', 'high'].includes(s.quality) ? s.quality : 'auto';
      out.settings.minimap = s.minimap !== false;
      // phone controls and the announcer volume were added later: carry them over too
      out.settings.voice = Math.min(1, Math.max(0, num(s.voice, 0.9))); out.settings.steer = s.steer === 'tilt' ? 'tilt' : 'buttons';
      out.settings.tiltSens = Math.min(1, Math.max(0, num(s.tiltSens, 0.5))); out.settings.autoGas = !!s.autoGas; out.settings.fullscreen = s.fullscreen !== false;
      out.settings.haptics = s.haptics !== false;
    }
    if (typeof d.nemesis === 'string') out.nemesis = d.nemesis.slice(0, 8);
    if (d.daily && typeof d.daily.day === 'string') out.daily = { day: d.daily.day, left: Math.max(0, Math.min(3, Math.floor(num(d.daily.left, 3)))) };
    if (d.run && typeof d.run === 'object' && typeof d.run.z === 'number' && isFinite(d.run.z) && num(d.run.durability, 0) > 0) out.run = d.run;
    return out;
  }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); return true; } catch (e) { return false; } }
  get(k) { return this.data[k]; }
  addCurrency(n) { n = Math.max(0, Math.round(n)); this.data.currency += n; this.data.lifetimeCurrency += n; }
  // the first three goals finished each day pay double
  dailyLeft() { const day = new Date().toDateString(); if (this.data.daily.day !== day) this.data.daily = { day, left: 3 }; return this.data.daily.left; }
  useDaily() { if (this.dailyLeft() <= 0) return false; this.data.daily.left--; return true; }
  // ---------------- upgrade tree ----------------
  lv(key) { return this.data.tree[key] || 0; }
  driver() { return levelInfo(this.data.xp); }
  // levels bought in one tier of a branch
  tierLevels(branch, tier) { return NODES_BY[branch].filter((x) => x.tier === tier).reduce((a, x) => a + this.lv(x.key), 0); }
  tierLock(branch, tier) {  // why a tier is closed, or null when it is open
    const dl = this.driver().lv, need = tierNeed(branch, tier), have = tier > 0 ? this.tierLevels(branch, tier - 1) : 0, out = [];
    // maxing every node of the tier below waives the driver level: whoever runs out of things to buy never sits on ◆ waiting for XP
    const full = tier > 0 ? NODES_BY[branch].filter((x) => x.tier === tier - 1).reduce((a, x) => a + x.max, 0) : 0, mastered = tier > 0 && have >= full;
    if (dl < TIERS[tier].lv && !mastered) out.push({ kind: 'level', need: TIERS[tier].lv, have: dl, full, below: have });
    if (have < need) out.push({ kind: 'below', need, have });
    return out.length ? out : null;
  }
  nodePriceOf(key) { return nodePrice(NODES[key], this.lv(key)); }
  canBuyNode(key) { const nd = NODES[key]; const p = this.nodePriceOf(key); return p != null && !this.tierLock(nd.branch, nd.tier) && this.data.currency >= p; }
  buyNode(key) { if (!this.canBuyNode(key)) return false; this.data.currency -= this.nodePriceOf(key); this.data.tree[key] = this.lv(key) + 1; this.save(); return true; }
  // keystones: bought once each, one equipped per slot (switching is free)
  keyOwned(id) { return this.data.keys.owned.includes(id); }
  keyEquipped(id) { return this.data.keys.eq[KEYS[id].slot] === id; }
  keyPrice(id) { return KEY_PRICE[KEYS[id].tier]; }
  buyKey(id) {
    const k = KEYS[id]; if (this.keyOwned(id) || this.tierLock(k.branch, k.tier) || this.data.currency < this.keyPrice(id)) return false;
    this.data.currency -= this.keyPrice(id); this.data.keys.owned.push(id); this.data.keys.eq[k.slot] = id; this.save();
    return true;
  }
  equipKey(id) {
    const k = KEYS[id]; if (!this.keyOwned(id)) return false;
    if (this.data.keys.eq[k.slot] === id) delete this.data.keys.eq[k.slot]; else this.data.keys.eq[k.slot] = id;
    this.save();
    return true;
  }
  addXp(n) {  // driver XP at the end of a run; returns the levels gained and the ◆ they paid
    const before = this.driver().lv; this.data.xp += Math.max(0, Math.round(n)); const after = this.driver().lv; let paid = 0;
    for (let l = before + 1; l <= after; l++) paid += levelReward(l);
    if (paid) this.addCurrency(paid);
    const opened = TIERS.map((t, i) => i).filter((i) => TIERS[i].lv > before && TIERS[i].lv <= after);  // tiers that just opened, for the results screen
    return { before, after, paid, opened };
  }
  buyable() {  // everything buyable right now, cheapest first: [{ kind, key, name, p }]
    const out = [];
    for (const nd of Object.values(NODES)) {
      const p = this.nodePriceOf(nd.key);
      if (p != null && !this.tierLock(nd.branch, nd.tier)) out.push({ kind: 'node', key: nd.key, name: `${nd.name} Lv ${this.lv(nd.key) + 1}`, p });
    }
    for (const k of Object.values(KEYS)) {
      const slotFilled = !!this.data.keys.eq[k.slot];
      if (!this.keyOwned(k.id) && !slotFilled && !this.tierLock(k.branch, k.tier)) out.push({ kind: 'key', key: k.id, name: `特性 · ${k.name}`, p: this.keyPrice(k.id) });
    }
    return out.sort((a, b) => a.p - b.p);
  }
  // the next thing to save up for: { name, p } or null when everything open is bought
  cheapest() { return this.buyable()[0] || null; }
  affordable() { return this.buyable().filter((x) => x.p <= this.data.currency).length; }
  rating() {  // one number for the whole build: share of all tree levels bought
    let lv = 0, max = 0;
    for (const nd of Object.values(NODES)) { lv += this.lv(nd.key); max += nd.max; }
    const f = lv / max, cls = f >= 1 ? 'S+' : f >= 0.8 ? 'S' : f >= 0.55 ? 'A' : f >= 0.3 ? 'B' : f >= 0.1 ? 'C' : 'D';
    return { cls, pi: 100 + Math.round(f * 900), lv, max };
  }
  unlockProgress(item) {  // how far along an unlock is: { cur, need } in the unlock's own unit (km or places)
    const u = item.unlock, r = this.data.records; if (!u) return null; if (u.dist) return { cur: r.bestDist / 1000, need: u.dist / 1000, unit: 'km' };
    if (u.discover) return { cur: this.data.discovered.filter((x) => x.startsWith('lm')).length, need: u.discover, unit: '处' };
    if (u.total) return { cur: r.totalDist / 1000, need: u.total / 1000, unit: 'km' };
    return null;
  }
  isUnlocked(item) {
    const u = item.unlock; if (!u) return true;
    const r = this.data.records; if (u.dist) return r.bestDist >= u.dist; if (u.discover) return this.data.discovered.filter((x) => x.startsWith('lm')).length >= u.discover;
    if (u.total) return r.totalDist >= u.total;
    return false;
  }
  stats(tree = this.data.tree, eq = this.data.keys.eq) {  // Effective vehicle + gameplay stats for a tree state (keys: equipped keystone ids)
    const t = {};
    for (const [key, lv] of Object.entries(tree)) { const nd = NODES[key]; if (!nd) continue; for (const [f, v] of Object.entries(nd.fx)) t[f] = (t[f] || 0) + v * lv; }
    const g = (f) => t[f] || 0, perks = {};
    for (const id of Object.values(eq)) if (KEYS[id]) perks[id] = true;
    const p = { ...BASE_PARAMS }; p.power *= 1 + g('power'); p.maxDrive *= 1 + g('drive'); p.dragC *= 1 - g('drag');
    p.muF *= 1 + g('mu'); p.muR *= 1 + g('mu'); p.stiffF *= 1 + g('stiff'); p.stiffR *= 1 + g('stiff');
    p.stability *= 1 + g('stab'); p.brake *= 1 + g('brake'); p.mass *= 1 - g('mass'); p.inertia *= 1 - g('mass');
    let durability = 100 + g('dur'), armor = 1 - g('armor'), nitroCap = 100 + g('cap'), nitroGain = 1 + g('gain');
    let burstTime = 3.2 + g('burst'), driftReward = 1 + g('drift');
    if (perks.drift) { p.driftBias = 1; p.muF *= 0.97; p.muR *= 0.94; p.handbrakeGrip *= 0.92; driftReward *= 1.2; } else if (perks.grip) {
      p.muF *= 1.06; p.muR *= 1.06; p.stability *= 1.2; p.handbrakeGrip *= 1.08;
      driftReward *= 0.85;
    }
    if (perks.tank) { nitroCap *= 1.4; nitroGain *= 0.8; } else if (perks.quick) { nitroCap *= 0.75; nitroGain *= 1.35; }
    if (perks.light) { p.mass *= 0.88; p.inertia *= 0.88; durability *= 0.8; } else if (perks.heavy) { p.mass *= 1.1; p.inertia *= 1.1; durability *= 1.25; armor *= 0.9; }
    const top = Math.cbrt(p.power / p.dragC) * 3.6;
    return {
      params: p, durability: Math.round(durability), armor, nitroCap: Math.round(nitroCap), nitroGain, burstTime, driftReward, regen: 1 + g('regen'),
      // income multipliers by _bank label
      inc: { race: 1 + g('prize'), dist: 1 + g('dist'), mission: 1 + g('mission'), pickup: 1 + g('pickup') }, perks, topSpeed: top, accel: p.maxDrive / p.mass, grip: p.muR,
      brakeDecel: p.brake / p.mass,
    };
  }
}
