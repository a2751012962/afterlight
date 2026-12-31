import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { PRIZES, PRIZE, rollPrize } from '../src/game/prizes.js';

function run({ durability = 40, shield = false, doubleT = 0 } = {}) {
  const taken = [], wallet = { n: 0 };
  return Object.assign(Object.create(Game.prototype), {
    taken, wallet, run: { earned: 0, durability, shield, ghostT: 0, prizes: [] }, stats: { durability: 100 },
    progress: { addCurrency(n) { wallet.n += n; } }, doubleT, overdriveT: 0, feedback: {}, _updateDamageLook() {},
    skills: { lv: {}, offer: () => ['turbo'], card: () => ({ name: '涡轮' }), take(id) { taken.push(id); } },
  });
}

test('the draw covers every prize and follows the weights', () => {
  const g = run(), n = {}, total = PRIZES.reduce((a, p) => a + p.w, 0), N = 5000;
  for (let i = 0; i < N; i++) { const p = rollPrize(g, undefined, () => (i + 0.5) / N); n[p.id] = (n[p.id] || 0) + 1; }
  for (const p of PRIZES) assert.ok(Math.abs(n[p.id] / N - p.w / total) < 0.002, p.id);
});

test('a prize that would do nothing, or the last one won, stays out of the draw', () => {
  const g = run({ durability: 100, shield: true });
  for (let i = 0; i < 1000; i++) assert.ok(!['repair', 'shield', 'gold'].includes(rollPrize(g, 'gold', () => i / 1000).id));
});

test('each prize changes the run', () => {
  const won = (id, opt, level = 0) => { const g = run(opt); g.text = PRIZE[id].give(g, level); return g; };
  assert.equal(won('gold', {}, 2).wallet.n, 500);
  assert.equal(won('gold', { doubleT: 5 }).text, '+600 ◆');
  assert.equal(won('skill').taken.length, 2);
  assert.equal(won('repair').run.durability, 100);
  assert.equal(won('shield').run.shield, true);
  assert.equal(won('double').doubleT, 30);
  assert.equal(won('overdrive').overdriveT, 12);
  assert.equal(won('ghost').run.ghostT, 15);
  const g = won('jackpot'); assert.equal(g.wallet.n, 1000); assert.equal(g.taken.length, 1);
});

test('one defeated boss records one prize and shows it', () => {
  const g = run();
  for (let i = 1; i <= 50; i++) {
    g.feedback = {}; g._bossPrize(0);
    assert.equal(g.run.prizes.length, i);
    assert.equal(g.feedback.prize.prize.id, g.run.prizes[i - 1]);
    assert.ok(g.feedback.prize.text);
    assert.notEqual(g.run.prizes[i - 1], g.run.prizes[i - 2]);
  }
});
