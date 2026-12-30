// Shared math / random helpers. Deterministic: everything derived from integer hashes.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const sign = (v) => (v < 0 ? -1 : 1);
export const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
export const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));
// 32-bit integer hash (lowbias32)
export function hash32(x) { x |= 0; x ^= x >>> 16; x = Math.imul(x, 0x7feb352d); x ^= x >>> 15; x = Math.imul(x, 0x846ca68b); x ^= x >>> 16; return x >>> 0; }
export function hash2(a, b) { return hash32(Math.imul(a | 0, 0x27d4eb2d) ^ hash32(b | 0)); }
// per-run salt: every placement hash (ramps, pads, pickups, traffic...) changes with the run's road seed. 0 keeps the original layout (tests and old saves).
let HSALT = 0;
export function setHashSalt(s) { HSALT = s | 0; }
export function hash3(a, b, c) { return hash32(hash2(a, b) ^ Math.imul(c | 0, 0x165667b1) ^ HSALT); }
export const hashf = (a, b = 0, c = 0) => hash3(a, b, c) / 4294967296;

export class RNG {  // Small seeded PRNG (mulberry32)
  constructor(seed) { this.s = seed >>> 0 || 1; }
  next() {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return Math.floor(this.range(a, b + 1)); }
  pick(arr) { return arr[Math.floor(this.next() * arr.length) % arr.length]; }
  chance(p) { return this.next() < p; }
}
// Value noise 1D / 2D (smooth, deterministic)
function grad1(i, seed) { return hashf(i, seed) * 2 - 1; }
export function noise1(x, seed = 0) { const i = Math.floor(x); const f = x - i; const u = f * f * (3 - 2 * f); return lerp(grad1(i, seed), grad1(i + 1, seed), u); }
function v2(ix, iy, seed) { return hashf(ix, iy, seed) * 2 - 1; }
export function noise2(x, y, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), a = v2(ix, iy, seed), b = v2(ix + 1, iy, seed);
  const c = v2(ix, iy + 1, seed), d = v2(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}
export function fbm2(x, y, oct = 4, seed = 0) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise2(x * f, y * f, seed + i * 17); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}

export function formatDist(m) { if (m < 1000) return `${Math.round(m)} m`; return `${(m / 1000).toFixed(2)} km`; }
export function formatInt(n) { return Math.floor(n).toLocaleString('en-US'); }
// ---------- 2D OBB SAT ----------
export function obbOverlap(ax, az, ayaw, ahl, ahw, bx, bz, byaw, bhl, bhw, out) {
  const axes = [[Math.sin(ayaw), Math.cos(ayaw)], [Math.cos(ayaw), -Math.sin(ayaw)], [Math.sin(byaw), Math.cos(byaw)], [Math.cos(byaw), -Math.sin(byaw)],], dx = bx - ax;
  const dz = bz - az; let minO = Infinity; let nx = 0; let nz = 0;
  for (const [x, z] of axes) {
    const pa = ahl * Math.abs(x * Math.sin(ayaw) + z * Math.cos(ayaw)) + ahw * Math.abs(x * Math.cos(ayaw) - z * Math.sin(ayaw));
    const pb = bhl * Math.abs(x * Math.sin(byaw) + z * Math.cos(byaw)) + bhw * Math.abs(x * Math.cos(byaw) - z * Math.sin(byaw)), d = dx * x + dz * z;
    const o = pa + pb - Math.abs(d); if (o <= 0) return false;
    if (o < minO) {
      minO = o;
      const sgn = d > 0 ? -1 : 1; nx = x * sgn; nz = z * sgn;  // normal pointing from b to a
    }
  }
  out.depth = minO; out.nx = nx; out.nz = nz;
  return true;
}
