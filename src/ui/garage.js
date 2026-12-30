// Garage UI: the upgrade tree (branches, tiers gated by driver level, keystone pairs) and paints & rims.
import { PAINTS, RIMS } from '../game/progression.js';
import { BRANCHES, TIERS } from '../game/tree.js';
import { icon, fxChips, keyChips } from './icons.js';
import { formatInt } from '../util.js';

const $ = (id) => document.getElementById(id);

export class GarageUI {
  constructor(progress, audio, onLook) {
    this.p = progress; this.audio = audio; this.onLook = onLook; this.tab = 'up';
    this.branch = 'power'; this.body = $('gBody');
    document.querySelectorAll('#garage .tab').forEach((b) =>
      b.addEventListener('click', () => {
        this.tab = b.dataset.tab; document.querySelectorAll('#garage .tab').forEach((x) => x.classList.toggle('active', x === b)); this.render(); this.audio.blip('ui', 0.4);
      })
    );
  }
  render() {
    const d = this.p.data; $('gCurrency').textContent = formatInt(d.currency); const R = this.p.rating(); const prev = this.lastPi;
    this.lastPi = R.pi;
    $('gRating').innerHTML = `<b class="cls c-${R.cls === 'S+' ? 'S' : R.cls}">${R.cls}</b><span class="num">${R.pi}</span><small>${icon('wrench')}${R.lv}/${R.max}</small>`;
    if (prev && R.pi > prev) { $('gRating').classList.remove('up'); void $('gRating').offsetWidth; $('gRating').classList.add('up'); }
    this.body.innerHTML = '';
    if (this.tab === 'up') this._tree(); else this._looks();
    this._summary();
  }
  _summary() {
    const s = this.p.stats(), d = this.p.data;
    const lines = [
      ['gauge', '极速', `${Math.round(s.topSpeed)} km/h`], ['power', '功率', `${Math.round(s.params.power / 1000)} kW`], ['mass', '重量', `${Math.round(s.params.mass)} kg`],
      ['mu', '抓地', (s.grip * 100).toFixed(1)], ['brake', '制动', `${s.brakeDecel.toFixed(1)} m/s²`], ['dur', '耐久', s.durability],
      ['armor', '损伤', `${Math.round(s.armor * 100)}%`], ['cap', '氮气', s.nitroCap], ['burst', '爆发', `${s.burstTime.toFixed(1)} s`],
      ['drift', '漂移', `×${s.driftReward.toFixed(2)}`],
    ];
    $('gSummary').innerHTML =
      lines.map(([ic, a, b]) => `<div><span>${icon(ic)}${a}</span><b class="num">${b}</b></div>`).join('') +
      `<div style="margin-top:6px"><span>${icon('trophy')}最佳</span><b class="num">${(d.records.bestDist / 1000).toFixed(2)} km</b></div>`;
  }
  _bought(before, tag) {  // a purchase: sound, a flash on the card, the wallet ticking down
    this.audio.blip('reward', 1); this.justBought = tag; const y = this.body.scrollTop; this.render();
    this.body.scrollTop = y; this.justBought = null; this._countDown(before, this.p.data.currency);
  }
  _btn(price, can, locked) {  // price-only buttons: ◆ 120 · locked ◆ 450 · MAX
    const d = this.p.data, b = document.createElement('button'); b.className = 'btn nb';
    if (price == null) {
      b.innerHTML = `${icon('check')}<span>MAX</span>`; b.disabled = true; b.classList.add('max');
    } else if (locked) { b.innerHTML = `${icon('lock')}<span class="num">${formatInt(price)}</span>`; b.disabled = true; } else {
      b.innerHTML = `<span class="gem">◆</span><span class="num">${formatInt(price)}</span>`;
      if (can) b.classList.add('primary'); else { b.disabled = true; b.innerHTML += `<i class="fill" style="--f:${Math.min(1, d.currency / price).toFixed(3)}"></i>`; }
    }
    return b;
  }
  _tree() {
    const P = this.p, d = P.data, y = this.body.scrollTop;
    const L = P.driver(), top = document.createElement('div'); top.className = 'drv'; const nextT = TIERS.find((t) => t.lv > L.lv);  // driver level: ★ Lv 5 ───── 18/350
    top.innerHTML = `<b>${icon('star')}Lv ${L.lv}</b><span class="bar"><i style="--f:${L.need ? (L.cur / L.need).toFixed(3) : 1}"></i></span><small class="num">${L.need ? `${formatInt(L.cur)}/${formatInt(L.need)}` : 'MAX'}</small>${nextT ? `<em>${icon('lock')}${nextT.name} · Lv ${nextT.lv}</em>` : ''}`;
    top.title = '车手等级'; this.body.appendChild(top);
    const chips = document.createElement('div'); chips.className = 'br-chips'; const buyable = P.buyable();  // branch chips: icon + levels bought
    for (const br of BRANCHES) {
      const have = br.nodes.reduce((a, x) => a + P.lv(x.key), 0), max = br.nodes.reduce((a, x) => a + x.max, 0);
      const ready = buyable.some((x) => x.p <= d.currency && (x.kind === 'node' ? x.key.startsWith(br.id + '.') : br.keys.some((k) => k.id === x.key)));
      const c = document.createElement('button'); c.className = 'br-chip' + (this.branch === br.id ? ' sel' : '') + (ready ? ' ready' : '');
      c.style.setProperty('--c', br.color); c.title = br.name;
      c.innerHTML = `${icon(br.id)}<b>${br.name}</b><small class="num">${have}/${max}</small><i style="--f:${(have / max).toFixed(3)}"></i>`;
      c.addEventListener('click', () => { this.branch = br.id; this.audio.blip('ui', 0.4); this.render(); this.body.scrollTop = 0; }); chips.appendChild(c);
    }
    this.body.appendChild(chips); const br = BRANCHES.find((b) => b.id === this.branch);
    for (let t = 0; t < TIERS.length; t++) {
      const nodes = br.nodes.filter((x) => x.tier === t); if (!nodes.length) continue;
      const lock = P.tierLock(br.id, t), sec = document.createElement('div'); sec.className = 'tier' + (lock ? ' locked' : ''); sec.style.setProperty('--c', br.color);
      // header: "III" and, when closed, 🔒 ★15 · II 3/6
      const why = lock
        ? icon('lock') +
          lock.map((x) => (x.kind === 'level' ? `<span>${icon('star')}${x.need}</span>${t > 0 ? `<span>或 ${TIERS[t - 1].name} 满 ${x.below}/${x.full}</span>` : ''}` : `<span>${TIERS[t - 1].name} ${x.have}/${x.need}</span>`)).join('')
        : '';
      sec.innerHTML = `<h5><b>${TIERS[t].name}</b><small>${why}</small></h5>`; const grid = document.createElement('div'); grid.className = 'nt-grid';
      for (const nd of nodes) {
        const lv = P.lv(nd.key), price = P.nodePriceOf(nd.key), tile = document.createElement('div');
        tile.className = 'nt' + (this.justBought === nd.key ? ' bought' : '') + (price == null ? ' maxed' : ''); tile.title = nd.name;
        const pips = Array.from({ length: nd.max }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('');
        tile.innerHTML = `<b class="nt-name">${nd.name}</b><div class="nt-fx">${fxChips(nd.fx)}</div><div class="nt-sum"><span class="pips">${pips}</span>${lv ? `<small>${fxChips(nd.fx, lv)}</small>` : ''}</div>`;
        // a maxed node needs no button: the check mark sits with the pips
        if (price == null) tile.querySelector('.nt-sum').insertAdjacentHTML('afterbegin', `<span class="nt-max">${icon('check')}</span>`);
        else {
          const b = this._btn(price, P.canBuyNode(nd.key), !!lock);
          b.addEventListener('click', () => { const before = d.currency; if (P.buyNode(nd.key)) this._bought(before, nd.key); else this.audio.blip('deny', 0.6); });
          tile.appendChild(b);
        }
        grid.appendChild(tile);
      }
      sec.appendChild(grid);
      const keys = br.keys.filter((k) => k.tier === t);  // keystone pair: icons for the effect, one of the two equipped
      if (keys.length) {
        const row = document.createElement('div'); row.className = 'keys-row';
        keys.forEach((k, i) => {
          const owned = P.keyOwned(k.id), eq = P.keyEquipped(k.id), price = P.keyPrice(k.id), kc = document.createElement('div');
          kc.className = 'key-card' + (eq ? ' eq' : owned ? ' owned' : '') + (this.justBought === k.id ? ' bought' : ''); kc.title = `${k.name} · ${k.desc}`;
          kc.innerHTML = `<div class="k-ic">${icon(k.id)}<b>${k.name}</b></div><div class="k-fx">${keyChips(k.fx)}</div>`; const b = document.createElement('button');
          b.className = 'btn nb';
          if (eq) { b.innerHTML = `${icon('check')}<span>已装备</span>`; b.classList.add('on'); } else if (owned) b.innerHTML = '<span>装备</span>';
          else if (lock) { b.innerHTML = `${icon('lock')}<span class="num">${formatInt(price)}</span>`; b.disabled = true; } else {
            b.innerHTML = `<span class="gem">◆</span><span class="num">${formatInt(price)}</span>`;
            if (d.currency >= price) b.classList.add('primary');
            else { b.disabled = true; b.innerHTML += `<i class="fill" style="--f:${Math.min(1, d.currency / price).toFixed(3)}"></i>`; }
          }
          b.addEventListener('click', () => {
            const before = d.currency;
            if (owned) {
              P.equipKey(k.id); this.audio.blip('ui', 0.6); const yy = this.body.scrollTop; this.render();
              this.body.scrollTop = yy;
            } else if (P.buyKey(k.id)) this._bought(before, k.id); else this.audio.blip('deny', 0.6);
          });
          kc.appendChild(b); row.appendChild(kc);
          if (i === 0) { const or = document.createElement('span'); or.className = 'k-or'; or.textContent = '或'; row.appendChild(or); }
        });
        sec.appendChild(row);
      }
      this.body.appendChild(sec);
    }
    this.body.scrollTop = y;
  }
  _countDown(a, b) {  // the wallet ticks down to the new balance after a purchase
    const el = $('gCurrency'), t0 = performance.now(); el.classList.add('spend');
    const step = (t) => {
      const f = Math.min(1, (t - t0) / 450); el.textContent = formatInt(Math.round(a + (b - a) * (1 - Math.pow(1 - f, 3))));
      if (f < 1) requestAnimationFrame(step); else el.classList.remove('spend');
    };
    requestAnimationFrame(step);
  }
  _looks() {
    const d = this.p.data;
    const mk = (title, list, key) => {
      const g = document.createElement('div'); g.className = 'cfg-group'; g.innerHTML = `<h4>${title}</h4>`; const w = document.createElement('div');
      w.className = 'swatches';
      for (const it of list) {
        const ok = this.p.isUnlocked(it), b = document.createElement('button'); b.className = 'swatch' + (d[key] === it.id ? ' sel' : '');
        const pr = ok ? null : this.p.unlockProgress(it), prTxt = pr ? ` · ${pr.unit === 'km' ? pr.cur.toFixed(1) : pr.cur}/${pr.need}` : '';
        b.innerHTML = `<i style="background:#${it.hex.toString(16).padStart(6, '0')}"></i>${it.name}${ok ? '' : `<small>${it.unlock.text}${prTxt}</small>`}`;
        if (pr) b.style.setProperty('--f', Math.min(1, pr.cur / pr.need).toFixed(3));
        b.disabled = !ok; b.addEventListener('click', () => { d[key] = it.id; this.p.save(); this.audio.blip('ui', 0.5); this.onLook(); this.render(); }); w.appendChild(b);
      }
      g.appendChild(w); this.body.appendChild(g);
    };
    mk(`${icon('palette')}车漆`, PAINTS, 'paint'); mk(`${icon('mu')}轮毂`, RIMS, 'rim'); const n = document.createElement('div'); n.className = 'muted small';
    n.style.padding = '4px 2px'; n.innerHTML = `${icon('pin')}观景 ×${d.discovered.filter((x) => x.startsWith('lm')).length} · 支路尽头`; this.body.appendChild(n);
  }
}
