import index from './lines.json' with { type: 'json' };

const digits = '零一二三四五六七八九';
function integer(n, initial = true) {
  if (n < 10) return digits[n];
  for (const [place, unit] of [[1e8,'亿'],[1e4,'万'],[1000,'千'],[100,'百'],[10,'十']]) {
    if (n < place) continue;
    const rest = n % place;
    const prefix = initial && n < 20 ? '' : integer(Math.floor(n / place), initial);
    return prefix + unit + (rest ? (rest < place / 10 ? '零' : '') + integer(rest, false) : '');
  }
}

// Keep the displayed sentence intact. Only variable measurements and late race numbers need splicing.
export function speechParts(line) {
  if (Object.hasOwn(index, line)) return [line];
  const match = line.match(/^([^0-9]*?)(\d+)(?:\.(\d+))?([^0-9]*)$/);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return null;
  const [, before, whole, fraction, after] = match;
  const prefix = before.trim().replace('！','，').replace(/，$/, '');
  const suffix = after.trim().replace(/^，/, '').replace(/^场！$/, '场').replace(/^！$/, '');
  const number = integer(Number(whole)) + (fraction ? '点' + [...fraction].map(d => digits[d]).join('') : '');
  const parts = [prefix, ...number, suffix].filter(Boolean);
  return parts.every(s => Object.hasOwn(index, s)) ? parts : null;
}

export class Announcer {
  constructor(audio) {
    this.audio = audio;
    this.cache = new Map();
  }

  prepare() {
    if (performance.now() < this.retryAt) return null;
    // Keep cached audio paired with the byte offsets embedded in the current build.
    return this.ready ??= fetch((import.meta.env?.BASE_URL ?? '/') + 'assets/voice/mandarin.bin?v=46f4bb627d3d', { priority: 'low' })
      .then(response => response.ok ? response.arrayBuffer() : null)
      .catch(() => null)
      .then(bytes => {
        if (bytes?.byteLength) return bytes;
        this.ready = null;
        this.retryAt = performance.now() + 30000;
        return null;
      });
  }

  async decode(parts) {
    const bytes = await this.prepare();
    if (!bytes) throw new Error('Voice bank unavailable');
    const ctx = this.audio.ctx;
    return Promise.all(parts.map(key => {
      if (!this.cache.has(key)) {
        const [start, size] = index[key];
        if (this.cache.size >= 32) this.cache.delete(this.cache.keys().next().value);
        this.cache.set(key, ctx.decodeAudioData(bytes.slice(start, start + size)));
      }
      return this.cache.get(key);
    }));
  }

  play(buffers, volume, done) {
    const ctx = this.audio.ctx;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    gain.connect(this.audio.voiceInput);
    let at = ctx.currentTime + .012;
    const nodes = buffers.map(buffer => {
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(gain);
      node.start(at);
      at += buffer.duration - .025;
      return node;
    });
    nodes.at(-1).onended = () => { gain.disconnect(); done(); };
    return {
      duration: at - ctx.currentTime + .05,
      setVolume: value => gain.gain.setTargetAtTime(value, ctx.currentTime, .015),
      stop() {
        nodes.at(-1).onended = null;
        for (const node of nodes) node.stop();
        gain.disconnect();
      },
    };
  }
}
