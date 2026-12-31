// Driving readouts, warnings and route map.
import { PRIZES } from '../game/prizes.js';
import { icon } from './icons.js';

const PRIZE_SPIN = 1.1, PRIZE_HOLD = 3.4;  // seconds the boss prize card spins, then stays
// These labels have no event handlers. A fresh wrapper restarts the CSS animation
// without a synchronous layout read. Keep child nodes referenced by the HUD.
function replay(el) {
  const next = el.cloneNode(false);
  next.append(...el.childNodes);
  el.replaceWith(next);
  return next;
}

export class Hud {
  constructor(net) {
    this.net = net; this.el = {};
    for (const el of document.querySelectorAll('#hud, #hud [id], #touch [id]')) this.el[el.id] = el;
    this.cache = new Map(); this.ctx = this.el.minimap.getContext('2d'); this.mapT = 0;
    this._s = {};
    // skill cards: click / tap picks
    this.el.hChoice.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b && this.onPick) this.onPick(+b.dataset.i); });
  }
  show(v) { this.el.hud.classList.toggle('hidden', !v); }
  _text(id, v) { if (this.cache.get(id) === v) return; this.cache.set(id, v); this.el[id].textContent = v; }
  _html(id, v) { if (this.cache.get(id + ':h') === v) return; this.cache.set(id + ':h', v); this.el[id].innerHTML = v; return true; }
  _width(id, f) {
    const v = Math.round(Math.max(0, Math.min(1, f)) * 1000) / 10; if (this.cache.get(id + ':w') === v) return;
    this.cache.set(id + ':w', v); this.el[id].style.width = v + '%';
  }
  _toggle(id, cls, on) { const k = id + ':' + cls; if (this.cache.get(k) === on) return; this.cache.set(k, on); this.el[id].classList.toggle(cls, on); }
  reset() {
    this.cache.clear();
    this.mapT = this.toastT = this.calloutT = this.ghostHold = 0;
    this.ghost = this.bossHp = undefined;
    this.prize = null;
    this.el.hCallout.className = 'callout';
  }
  callout(text) {
    const e = this.el.hCallout = replay(this.el.hCallout);
    e.textContent = text.replace(/[！!]+$/, '');
    e.className = 'callout show';
    this.calloutT = .9;
  }
  toast(text, kind = 'info', value = '') {
    // Keep one short message. Scoring and pickups already have sound and visual cues.
    if (['near','drift','pickup','burst'].includes(kind) || /锁定|连击中断|漂移中断/.test(text)) return;
    if (this.toastT > 0 && this.toastKind === 'bad' && kind !== 'bad') return;
    this.toastT = 1.6;
    this.toastKind = kind;
    this._text('toasts', text + (value && kind === 'info' ? ' · ' + value : ''));
    this._toggle('toasts','bad',kind === 'bad');
  }
  _prizeCard(dt, fb, audio) {  // boss prize: names flick past, slow down and stop on the one that was won
    if (fb.prize) { this.prize = { ...fb.prize, t: matchMedia('(prefers-reduced-motion: reduce)').matches ? PRIZE_SPIN : 0 }; fb.prize = null; }
    const p = this.prize; if (p && (p.t += dt) > PRIZE_SPIN + PRIZE_HOLD) this.prize = null;
    this._toggle('hPrize', 'hidden', !this.prize); if (!this.prize) return;
    const won = p.t >= PRIZE_SPIN, k = 1 - p.t / PRIZE_SPIN, face = won ? p.prize : PRIZES[Math.floor(14 * (1 - k * k)) % PRIZES.length];
    if (won && !p.landed) { p.landed = true; audio.blip('reward', 1); }
    this._text('hPrizeName', face.name); this._text('hPrizeText', won ? p.text : '抽奖中…');
    if (this._html('hPrizeIcon', icon(face.icon))) this.el.hPrize.style.setProperty('--c', face.css);
    this._toggle('hPrize', 'won', won);
  }
  update(dt, h, game, settings) {
    if (!h) return;
    const touch = document.body.classList.contains('touch');
    const R = h.race;
    this._toggle('hRace','hidden',!R || game.wrecked);
    if (R) {
      this._text('hPlace', R.won ? '冠军' : 'P' + R.place);
      this._text('hField', R.won ? '' : '/' + R.n);
      this._toggle('hGate','hidden',R.won);
      this._text('hGateDist', String(Math.round(R.gate)));
      const closing = R.crunch && !game.race.countT;
      this._toggle('hRace','danger', R.danger && !game.race.countT);
      this._toggle('hGap','hidden',!closing);
      if (closing) this._text('hGap', R.danger ? '末位 · 前车 ' + Math.round(R.ahead) + ' m' : '后车 ' + Math.round(R.behind) + ' m');
    }
    const missile = h.skills.find(s => s.id === 'missile');
    const jump = h.skills.find(s => s.id === 'jump');
    this._toggle('tMissile','hidden',!missile);
    this._toggle('tJump','hidden',!jump);
    if (missile) {
      this._text('tAmmo',missile.state);
      this._toggle('tMissile','cd',!missile.ready);
    }
    if (jump) {
      this._text('tJumpState',jump.ready ? '跳跃' : jump.state);
      this._toggle('tJump','cd',!jump.ready);
    }
    if (!touch) this._text('hSkills', [
      missile && 'Q  导弹 ' + missile.state, jump && 'E  跳跃 ' + jump.state
    ].filter(Boolean).join('　'));
    const C = h.choice; this._toggle('hChoice', 'hidden', !C);  // skill pick
    if (C) {
      this._html(
        'hChoice',
        `<div class="ch-title">选一项${touch ? '' : ` · ${C.map((_, i) => i + 1).join(' / ')}`}</div><div class="ch-cards">` +
          C.map((c, i) => `<button class="card" data-i="${i}" style="--c:${c.css}"><small>${c.tree || '额外'}${c.passive ? ' · 被动' : c.key ? ` · ${c.key}` : ''}</small><b>${c.name}</b>${c.max ? `<em>Lv ${c.lv} / ${c.max}</em>` : ''}<p>${c.desc}</p>${c.syn ? `<p class="syn">${c.syn}</p>` : ''}${touch ? '' : `<kbd>${i + 1}</kbd>`}</button>`).join('') +
          '</div>'
      );
    }
    // wreck: dim the driving HUD and name the cause
    const warning = !!(game.fall || game.crashSeq);
    this._toggle('hud', 'returning', !!warning);
    this._toggle('hRecovery', 'hidden', !warning);
    this.el.hResetShade.style.opacity = game.recoveryFade;
    if (warning) {
      const event = game.fall || game.crashSeq;
      const duration = event.duration ?? event.T;
      const left = Math.max(0,duration-event.t);
      this._text('hRecoveryLabel', game.fall?.label || '车辆受损');
      this._text('hRecoveryTime', (Math.ceil(10*left)/10).toFixed(1)+' 秒后复位');
      this.el.hRecovery.style.setProperty('--remain',left/duration);
      this._toggle('hRecovery','urgent',left<.5);
    }
    this._toggle('hud', 'wrecked', !!game.wrecked);
    this._toggle('hWreck', 'hidden', !game.wrecked);
    if (game.wrecked) {
      const r = game.run;
      this._text('hWreckLocation', (r.outGate ? '第 '+r.outGate+' 个淘汰点' : '赛道外')+'  /  '+(r.dist/1000).toFixed(2)+' km');
      this._text('hWreckTitle', r.outPlace ? '末位淘汰' : '挑战失败');
      this._text('hWreckCause', r.wreckCause + (r.outGap ? ' · 距淘汰点 '+r.outGap+' m' : ''));
    }
    const B = h.boss; this._toggle('hBoss', 'hidden', !B || game.wrecked);  // boss
    if (B) {
      this._width('hBossHp', B.hp); this._text('hBossName', `${B.name}${B.level > 1 ? ' Lv' + B.level : ''}`); const gap = Math.round(B.gap);
      this._text('hBossGap', B.state === 'defeated' ? '击破' : gap > 25 ? `↑ ${gap} m` : gap < -25 ? `↓ ${-gap} m` : '近身');
      this._toggle('hBoss', 'hit', (this.bossHp ?? B.hp) - B.hp > 0.001); this.bossHp = B.hp;
    } else this.bossHp = undefined;
    const fb = game.feedback || {};
    if (fb.raceBanner) { this.toast(fb.raceBanner.text); fb.raceBanner = null; }
    if (fb.boss) { fb.boss = 0; this.toast('熔炉已击破'); }
    this._prizeCard(warning ? 0 : dt, fb, game.audio);  // hidden during a recovery, so it waits
    const th = fb.threat;
    const side = th?.t > 0 ? (th.side < 0 ? 'l' : th.side > 0 ? 'r' : 'b') : '';
    if (side) th.t -= dt;
    if (this.threatSide !== side) { this.threatSide = side; this.el.hThreat.className = 'threat ' + side; }
    this._text('hSpeed', String(h.speed));
    this._text('hStatus', h.stall ? '熄火' : h.shield ? '护盾' : h.ghost > 0 ? '幻影' : h.overdrive > 0 ? '超频' : '');
    this._toggle('hud', 'boosting', !!(h.burst || h.nitroOn));
    this._width('hDura', h.durability); this._text('hDuraNum', String(Math.ceil(h.durabilityAbs)));
    // ghost bar: the chunk just lost stays lit for a beat, then drains away
    const now = performance.now(); if (this.ghost === undefined || h.durability > this.ghost) this.ghost = h.durability;
    if (h.durability < this.ghost - 0.001) {
      if (!this.ghostHold) this.ghostHold = now + 450; if (now > this.ghostHold) this.ghost = Math.max(h.durability, this.ghost - dt * 0.6);
    } else this.ghostHold = 0;
    this._width('hDuraGhost', this.ghost);
    if (game.dmgPop) {
      const n = Math.round(game.dmgPop); game.dmgPop = 0;
      if (n > 0) {
        const e = this.el.hDmgPop; e.textContent = `-${n}`; e.className = 'dmgpop num show' + (n >= 15 ? ' big' : '');
        this.el.hDmgPop = replay(e); this.hitAt = now; this.el.hDuraMeter.classList.add('hit'); replay(this.el.hDura.parentElement);
      }
    }
    this.el.hDura.parentElement.classList.toggle('low', h.durability < 0.3); this._width('hNitro', h.nitro);
    const pn = this.el.hPN;  // perfect-nitro strip
    if (pn) {
      const on = h.pnWin != null; if (on) pn.style.setProperty('--p', (Math.min(1, h.pnWin) * 100).toFixed(1) + '%');
      if (h.perfectN && !this._pnWas) this._pnHitT = now + 350;
      const hit = now < (this._pnHitT || 0);
      pn.classList.toggle('on', on || hit);
      pn.classList.toggle('hit', hit); this._pnWas = h.perfectN;
    }
    this._toggle('hud', 'perfect', !!h.perfectN); this.el.hNitro.parentElement.classList.toggle('full', h.nitroFull);
    this._text('hNitroTag', h.burst ? '爆发' : h.perfectN ? '完美' : h.pnWin != null ? '再点!' : game.nitroLatch && h.nitroOn ? '常开' : h.nitroOn ? '喷射' : h.nitroFull ? '满·双击' : '');
    this._toggle('hud', 'latched', !!(game.nitroLatch && h.nitroOn));
    // Reserve a single line above the horizon. Urgent controls win over notifications.
    if (this.calloutT > 0 && (this.calloutT -= dt) <= 0) this.el.hCallout.classList.remove('show');
    const lock = (R?.lock || R?.mineD) && !h.choice;
    const air = game.air.y > 1 && game.trackBody?.flight;
    const fork = h.fork?.dist < 480 ? h.fork : null;
    const turn = fork || h.curve;
    const cue = lock ? 'hLock' : this.calloutT > 0 ? 'hCallout' :
      air ? 'hHint' : turn ? 'hCurve' : this.toastT > 0 ? 'toasts' :
      (h.stopped && game.run.dist > 30) || (!touch && game.race.countT > 0) ? 'hHint' : '';
    if (this.toastT > 0 && (this.toastKind !== 'bad' || (cue === 'toasts' && !warning))) this.toastT -= dt;
    this._toggle('hLock','hidden',cue !== 'hLock');
    this._toggle('hCurve','hidden',cue !== 'hCurve');
    this._toggle('hHint','hidden',cue !== 'hHint');
    this._toggle('toasts','hidden',cue !== 'toasts');
    if (lock) this._text('hLock', R.mineD ? '地雷 ' + Math.ceil(R.mineD) + ' m · 变道' :
      R.lockD ? '导弹 ' + Math.ceil(R.lockD) + ' m · 变道' : '锁定 · 变道');
    if (cue === 'hCurve') {
      const arrow = (fork ? fork.side : turn.dir) < 0 ? '↖ ' : '↗ ';
      const label = fork ? fork.label : turn.kind || (turn.tight ? '急弯' : '弯道');
      this._text('hCurve', arrow + label + '  ' + Math.ceil(turn.dist / 10) * 10 + ' m');
      this._toggle('hCurve','tight', !!turn.tight);
    }
    if (cue === 'hHint') this._text('hHint', air ?
      (document.body.classList.contains('tilt') ? '倾斜调整落点' : touch ? '左右调整落点' : 'A / D 调整落点') :
      game.run.dist > 30 ? (touch ? '暂停可收车' : 'Esc 收车') : 'W 加速 · A / D 转向');
    const showMap = settings.minimap && !touch && innerWidth >= 760 && innerHeight > 500;
    this._toggle('minimap', 'hidden', !showMap);
    if (showMap) { this.mapT -= dt; if (this.mapT <= 0) { this.mapT = 1 / 15; this.drawMap(game); } }
  }
  drawMap(game) {
    const c = this.ctx, W = 180; c.clearRect(0, 0, W, W); c.save();
    c.beginPath(); c.arc(W / 2, W / 2, W / 2 - 1, 0, Math.PI * 2); c.clip(); const v = game.vehicle;
    const sp = Math.sin(v.psi), cp = Math.cos(v.psi), cx = W / 2, cy = W * 0.64;
    const sc = 0.26, s = this._s;
    const tr = (x, z) => { const dx = x - v.x; const dz = z - v.z; const fwd = dx * sp + dz * cp; const left = dx * cp - dz * sp; return [cx - left * sc, cy - fwd * sc]; };
    const pz = game.routeProj ? game.routeProj.z : v.z;
    const drawRoute = (route, z0, z1, color, width) => {
      c.strokeStyle = color; c.lineWidth = width; c.lineCap = 'round'; c.lineJoin = 'round';
      c.beginPath(); let first = true;
      for (let z = z0; z <= z1; z += 8) { route.sample(z, s); const [x, y] = tr(s.x, s.z); if (first) c.moveTo(x, y); else c.lineTo(x, y); first = false; }
      c.stroke();
    };
    const net = this.net;
    for (const f of net.forksNear(pz - 200, pz + 560)) {
      const r = net.alt(f); drawRoute(r, Math.max(f.z0, pz - 200), Math.min(f.z1, pz + 560), game.route === r ? 'rgba(240,163,71,0.95)' : 'rgba(240,163,71,0.45)', 4);
    }
    drawRoute(net.main, pz - 200, pz + 560, game.route === net.main ? 'rgba(242,236,226,0.9)' : 'rgba(242,236,226,0.45)', 5);
    for (const lm of game.world.landmarks) {  // landmarks
      const [x, y] = tr(lm.pos.x, lm.pos.z); if (x < 0 || x > W || y < 0 || y > W) continue;
      const found = game.progress.data.discovered.includes(lm.id); c.fillStyle = found ? 'rgba(127,196,201,0.6)' : '#7fc4c9'; c.beginPath();
      c.arc(x, y, found ? 3 : 4.5, 0, Math.PI * 2); c.fill();
    }
    c.fillStyle = 'rgba(255,255,255,0.55)';  // traffic
    for (const t of game.traffic.cars) { const [x, y] = tr(t.x, t.z); if (x < 0 || x > W || y < 0 || y > W) continue; c.fillRect(x - 1.5, y - 1.5, 3, 3); }
    c.fillStyle = '#f0a347'; c.beginPath(); c.moveTo(cx, cy - 7); c.lineTo(cx + 5, cy + 5);  // car
    c.lineTo(cx, cy + 2.5); c.lineTo(cx - 5, cy + 5); c.closePath(); c.fill();
    c.restore();
  }
}
