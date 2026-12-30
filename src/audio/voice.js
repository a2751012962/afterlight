import { Announcer, speechParts } from './announcer.js';

// Local neural Mandarin call-outs, with browser speech as a fallback.
// - every line family has a cooldown so nothing repeats
// - a line can be a list of variants: one is picked at random, never the same one twice running
// - higher priority cuts lower in; an important line (prio >= 2) that arrives while another is being
//   spoken waits in a short queue instead of being dropped, and goes stale after a couple of seconds
// - chatter (prio 1) keeps a little air between lines so the announcer never babbles
const COOL = {
  start: 4, lock: 5, pass: 6, lead: 10, ko: 2.5, multi: 2, out: 3, danger: 12, win: 5, air: 7, drift: 9, burst: 8, boss: 20, bossdown: 8, skill: 7, gate: 10, eliminated: 5,
  shield: 10, near: 10, hoop: 3, fork: 15, route: 15, theme: 8, fall: 6, stunt: 5, nitrofull: 30, hurt: 25, mission: 4, trap: 8, trick: 4, crash: 6, launch: 5, perfect: 6,
  place: 6, behind: 8,
};
const CHATTER_GAP = 2.2; // seconds of quiet before another prio-1 line
const QUEUE_TTL = 2.6; // a queued line older than this is no longer news

export class Voice {
  constructor(audio) {
    this.announcer = audio ? new Announcer(audio) : null;
    this.ok = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window; this.enabled = true; this.volume = 1; this.last = {};
    this.lastText = {}; this.busyUntil = 0; this.quietAt = 0; this.curPrio = 0;
    this.queue = []; this.voice = null; if (!this.ok) return;
    const pick = () => {
      const vs = speechSynthesis.getVoices();
      // prefer a mainland Mandarin voice; any Chinese voice beats a foreign default
      this.voice = vs.find((v) => /zh[-_]CN/i.test(v.lang) && /xiaoxiao|yunxi|yunjian|xiaoyi|kangkang|huihui/i.test(v.name)) || vs.find((v) => /zh[-_]CN/i.test(v.lang)) || vs.find((v) => /^zh/i.test(v.lang)) || null;
    };
    pick(); speechSynthesis.addEventListener?.('voiceschanged', pick);
  }
  // true while a line is being spoken: the mix ducks under it
  get talking() { return !!this._u; }
  set(enabled, volume) {
    this.enabled = enabled; this.volume = volume;
    if (!enabled || volume <= .01) this.stop();
    else {
      this.announcer?.prepare();
      this._u?.setVolume?.(volume);
    }
  }
  _pick(key, text) {
    if (!Array.isArray(text)) return text;
    const opts = text.length > 1 ? text.filter((t) => t !== this.lastText[key]) : text;
    return opts[Math.floor(Math.random() * opts.length)];
  }
  // key: line family for cooldowns; text: a line or a list of variants; prio 1 (chatter) .. 3 (must hear)
  // returns the line it will speak (now or after the current one), or false
  say(key, text, prio = 1) {
    if ((!this.ok && !this.announcer) || !this.enabled || this.volume <= 0.01 || !text || (Array.isArray(text) && !text.length)) return false;
    const now = performance.now() / 1000; if (now - (this.last[key] ?? -99) < (COOL[key] ?? 4)) return false;
    // Grid signals must track the lights, even on a slow first decode.
    const immediate = /^cnt[123]$/.test(key) || ['go','win','eliminated'].includes(key);
    if (immediate) this.queue.length = 0;
    const talking = !immediate && this.talking && now < this.busyUntil;
    if (talking && prio <= this.curPrio) {
      if (prio < 2) return false;
      // keep it for when the current line ends (one per family, newest wins)
      const line = this._pick(key, text); this.lastText[key] = line; this.queue = this.queue.filter((q) => q.key !== key); this.queue.push({ key, line, prio, t: now });
      this.queue.sort((a, b) => b.prio - a.prio || a.t - b.t); if (this.queue.length > 2) this.queue.length = 2;
      this.last[key] = now;
      return line;
    }
    if (!talking && prio < 2 && now - this.quietAt < CHATTER_GAP) return false;
    const line = this._pick(key, text); this._speak(key, line, prio, now);
    return line;
  }
  _cancel() {
    const current = this._u;
    this._u = null;
    if (current?.stop) current.stop();
    else if (this.ok && current?.browser) speechSynthesis.cancel();
  }
  async _speak(key, line, prio, now) {
    this._cancel();
    this.last[key] = now; this.lastText[key] = line; this.curPrio = prio;
    const token = {};
    this._u = token;
    this.busyUntil = now + .35 + line.length * .2;
    const done = () => { if (this._u !== token) return; this._u = null; this.busyUntil = 0; this.curPrio = 0; this.quietAt = performance.now() / 1000; this._next(); };
    const parts = this.announcer?.audio.ctx && speechParts(line);
    if (parts) {
      try {
        const buffers = await this.announcer.decode(parts);
        if (this._u !== token) return;
        if (performance.now() / 1000 > now + (key.startsWith('cnt') ? .45 : QUEUE_TTL)) return done();
        Object.assign(token, this.announcer.play(buffers, this.volume, done));
        this.busyUntil = performance.now() / 1000 + token.duration;
        return;
      } catch {
        if (this._u !== token) return;
      }
    }
    if (!this.ok) return done();
    token.browser = true;
    const u = new SpeechSynthesisUtterance(line); u.lang = 'zh-CN';
    if (this.voice) u.voice = this.voice;
    // big moments are called a touch faster and brighter, chatter a touch lower
    u.rate = prio >= 3 ? 1.15 : prio === 2 ? 1.1 : 1.05; u.pitch = prio >= 3 ? 1.1 : prio === 2 ? 1.02 : 0.97; u.volume = Math.min(1, this.volume); this.curPrio = prio;
    u.onend = done; u.onerror = done; speechSynthesis.speak(u);
  }
  _next() {
    const now = performance.now() / 1000; this.queue = this.queue.filter((q) => now - q.t < QUEUE_TTL); const q = this.queue.shift();
    if (q) this._speak(q.key, q.line, q.prio, now);
  }
  // called every frame: the length estimate runs out when a voice never fires onend
  update() { if (!this.queue.length) return; const now = performance.now() / 1000; if (now >= this.busyUntil) { this.busyUntil = 0; this.curPrio = 0; this._next(); } }
  stop() { this.queue.length = 0; this._cancel(); this.busyUntil = 0; this.curPrio = 0; }
}
