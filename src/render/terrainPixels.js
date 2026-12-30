// High-resolution tileable ground textures for the terrain: grass, sand and rock.
// Each is RGBA8 (linear): RGB = colour multiplier / 2 (applied over the biome vertex colour), A = height for bump.
const N = 1024;

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
// periodic value-noise lattice
function lattice(p, seed) { const r = rng(seed * 7919 + 17); const L = new Float32Array(p * p); for (let i = 0; i < L.length; i++) L[i] = r() * 2 - 1; return L; }
function vn(L, p, x, y) {
  const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix; let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); const x0 = ((ix % p) + p) % p; const y0 = ((iy % p) + p) % p;
  const x1 = (x0 + 1) % p, y1 = (y0 + 1) % p, a = L[y0 * p + x0], b = L[y0 * p + x1];
  const c = L[y1 * p + x0], d = L[y1 * p + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
function makeFbm(p, oct, seed) {  // fbm over the whole texture: u,v in [0,1), base period p (cells across the tile)
  const Ls = [];
  for (let o = 0; o < oct; o++) Ls.push(lattice(p << o, seed + o * 31));
  return (u, v) => {
    let s = 0, a = 0.5, n = 0;
    for (let o = 0; o < oct; o++) { const q = p << o; s += a * vn(Ls[o], q, u * q, v * q); n += a; a *= 0.5; }
    return s / n;
  };
}

function makeVoronoi(g, seed) {  // tileable Voronoi: returns F1, F2 and the nearest cell id
  const r = rng(seed), px = new Float32Array(g * g), py = new Float32Array(g * g);
  for (let i = 0; i < g * g; i++) { px[i] = r(); py[i] = r(); }
  const out = { f1: 0, f2: 0, id: 0 };
  return (u, v) => {
    const x = u * g, y = v * g, cx = Math.floor(x), cy = Math.floor(y);
    let f1 = 9, f2 = 9, id = 0;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const gx = cx + i, gy = cy + j, wx = ((gx % g) + g) % g, wy = ((gy % g) + g) % g;
        const k = wy * g + wx, dx = gx + px[k] - x, dy = gy + py[k] - y, d = Math.sqrt(dx * dx + dy * dy);
        if (d < f1) { f2 = f1; f1 = d; id = k; } else if (d < f2) f2 = d;
      }
    }
    out.f1 = f1; out.f2 = f2; out.id = id;
    return out;
  };
}

function pack(R, G, B, H, size = N) {
  const d = new Uint8Array(size * size * 4); let hmin = 1e9; let hmax = -1e9;
  for (let i = 0; i < size * size; i++) { if (H[i] < hmin) hmin = H[i]; if (H[i] > hmax) hmax = H[i]; }
  const hs = 1 / Math.max(1e-6, hmax - hmin);
  let mr = 0, mg = 0, mb = 0;  // normalise so the mean colour multiplier is 1: textures add structure, not overall brightness
  for (let i = 0; i < size * size; i++) { mr += R[i]; mg += G[i]; mb += B[i]; }
  const ml = (mr * 0.3 + mg * 0.59 + mb * 0.11) / (size * size), ks = 1 / Math.max(1e-6, ml);
  for (let i = 0; i < size * size; i++) { R[i] *= ks; G[i] *= ks; B[i] *= ks; }
  for (let i = 0; i < size * size; i++) {
    d[i * 4] = Math.max(0, Math.min(255, R[i] * 127.5)); d[i * 4 + 1] = Math.max(0, Math.min(255, G[i] * 127.5)); d[i * 4 + 2] = Math.max(0, Math.min(255, B[i] * 127.5));
    d[i * 4 + 3] = (H[i] - hmin) * hs * 255;
  }
  return d;
}

function buildGrass() {  // grass seen from above: thousands of short blades over dark soil, mixing lush, mid and straw-dry tones
  const R = new Float32Array(N * N), G = new Float32Array(N * N), B = new Float32Array(N * N), H = new Float32Array(N * N);
  const soil = makeFbm(8, 4, 3), tone = makeFbm(4, 3, 5);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x, s = soil(x / N, y / N), k = 0.5 + 0.35 * s; R[i] = 0.5 * k + 0.1;
      G[i] = 0.46 * k + 0.08; B[i] = 0.36 * k + 0.06; H[i] = 0.1 * s;
    }
  }
  const r = rng(77);
  const tufts = 2600;  // tufts: clumps of blades fanning out from a centre, 8–30 cm across on a 4 m tile, so they still read from 10–20 m
  for (let n = 0; n < tufts; n++) {
    const cx = r() * N, cy = r() * N, t = tone(cx / N, cy / N), pick = r() * 0.8 + t * 0.7 + 0.1;
    let cr, cg, cb;
    if (pick < 0.4) {
      cr = 0.76; cg = 1.12; cb = 0.72; // lush
    } else if (pick < 0.85) {
      cr = 1.0; cg = 1.05; cb = 0.88; // mid
    } else {
      cr = 1.45; cg = 1.28; cb = 0.76; // dry straw
    }
    const rad = 10 + r() * r() * 52, nb = Math.floor(18 + rad * 1.1);
    for (let b = 0; b < nb; b++) {
      const ang = r() * Math.PI * 2, len = rad * (0.45 + 0.6 * r()), dx = Math.cos(ang), dy = Math.sin(ang);
      // sunlit on one side of the clump, shaded on the other
      const side = 0.82 + 0.3 * (-dy * 0.8 + dx * 0.2), jit = 0.9 + 0.2 * r(), x0 = cx + dx * r() * rad * 0.15, y0 = cy + dy * r() * rad * 0.15;
      const steps = Math.ceil(len);
      for (let s2 = 0; s2 <= steps; s2++) {
        const f = s2 / steps, lum = (0.5 + 0.7 * f) * side * jit, ix = ((Math.round(x0 + dx * s2) % N) + N) % N, iy = ((Math.round(y0 + dy * s2) % N) + N) % N;
        const i = iy * N + ix;
        const h = 0.35 + 0.65 * (1 - f * 0.6) * Math.min(1, rad / 40); if (h < H[i]) continue;  // clump centre stands highest
        H[i] = h; R[i] = cr * lum; G[i] = cg * lum; B[i] = cb * lum;
      }
    }
  }
  for (let n = 0; n < 60000; n++) {  // sparse short blades between tufts
    const x0 = r() * N, y0 = r() * N, ang = r() * Math.PI * 2, len = 3 + r() * 6;
    const lum0 = 0.7 + 0.3 * r();
    for (let s2 = 0; s2 <= len; s2++) {
      const ix = ((Math.round(x0 + Math.cos(ang) * s2) % N) + N) % N, iy = ((Math.round(y0 + Math.sin(ang) * s2) % N) + N) % N, i = iy * N + ix; if (H[i] > 0.3) continue;
      H[i] = 0.2 + 0.1 * (s2 / len); const lum = lum0 * (0.6 + 0.4 * (s2 / len)); R[i] = 0.92 * lum; G[i] = 1.02 * lum;
      B[i] = 0.82 * lum;
    }
  }
  return pack(R, G, B, H);
}

function buildSand() {  // wind-rippled sand with fine grains and scattered pebbles
  const R = new Float32Array(N * N), G = new Float32Array(N * N), B = new Float32Array(N * N), H = new Float32Array(N * N);
  const warp = makeFbm(3, 3, 11), warp2 = makeFbm(6, 2, 13), patch = makeFbm(4, 3, 17), r = rng(19);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x, u = x / N, v = y / N;
      // ripple crests across the tile (integer wave vector keeps it tileable), bent by low-frequency warp
      const ph = (u * 3 + v * 11) * Math.PI * 2 + warp(u, v) * 7 + warp2(u, v) * 1.6, s = Math.sin(ph), c = Math.cos(ph);
      // asymmetric profile: gentle windward slope, steep lee face
      const rip = 0.5 + 0.5 * (s + 0.25 * Math.sin(2 * ph)), lit = 0.5 + 0.5 * c; // sun side of each crest
      const p = patch(u, v), grain = (r() - 0.5) * 0.16, k = 0.86 + 0.2 * lit + 0.1 * p + grain; R[i] = 1.04 * k;
      G[i] = 0.98 * k; B[i] = 0.9 * k; H[i] = rip * 0.7 + grain * 0.4 + p * 0.2;
    }
  }
  for (let n = 0; n < 2600; n++) {  // pebbles and darker grit
    const cx = r() * N, cy = r() * N, rad = 1 + r() * r() * 5, dark = r() < 0.6;
    const tr = dark ? 0.62 : 1.18, tg = dark ? 0.55 : 1.1, tb = dark ? 0.5 : 1.0, rr = Math.ceil(rad);
    for (let j = -rr; j <= rr; j++) {
      for (let i2 = -rr; i2 <= rr; i2++) {
        const d = Math.sqrt(i2 * i2 + j * j) / rad; if (d > 1) continue;
        const ix = ((Math.round(cx + i2) % N) + N) % N, iy = ((Math.round(cy + j) % N) + N) % N, k = iy * N + ix;
        const sh = 0.8 + 0.4 * (-(j / rad) * 0.7 - (i2 / rad) * 0.3); R[k] = tr * sh; G[k] = tg * sh; B[k] = tb * sh;  // round stone, lit from the upper side
        H[k] += (1 - d * d) * 0.6;
      }
    }
  }
  return pack(R, G, B, H);
}

export function buildRock() {  // fractured rock: Voronoi plates with dark cracks, layered banding and grit
  const N = 512, R = new Float32Array(N * N), G = new Float32Array(N * N), B = new Float32Array(N * N);
  const H = new Float32Array(N * N), vor = makeVoronoi(7, 23), vor2 = makeVoronoi(19, 29), grit = makeFbm(32, 3, 31);
  const big = makeFbm(4, 4, 37), bandW = makeFbm(3, 3, 41), r = rng(43);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x, u = x / N, v = y / N, wu = u + big(u, v) * 0.04;
      const wv = v + big(v, u) * 0.04, a = vor(wu, wv), e1 = a.f2 - a.f1, cid = a.id;
      const b = vor2(wu, wv), e2 = b.f2 - b.f1, crack = Math.min(1, e1 / 0.07) * (0.55 + 0.45 * Math.min(1, e2 / 0.05));
      const plate = (((cid * 2654435761) >>> 0) / 4294967296 - 0.5) * 0.3, g = grit(u, v);
      const lay = Math.sin((v * 9 + bandW(u, v) * 1.2) * Math.PI * 2);  // horizontal layers (v runs up the face when side-projected)
      // (no fine horizontal layering here: side-projected at a grazing view it filters into streaks)
      const k = (0.9 + plate + 0.22 * g + 0.0 * lay) * (0.45 + 0.55 * crack) + (r() - 0.5) * 0.06;
      const warm = plate * 0.6; R[i] = k * (1.0 + warm); G[i] = k * 1.0; B[i] = k * (1.0 - warm);  // faint warm/cool variation per plate
      H[i] = crack * 0.7 + g * 0.25 + plate * 0.3 + Math.min(1, a.f1 * 2) * -0.15;
    }
  }
  return pack(R, G, B, H, N);
}
// large-scale breakup (sampled every ~45 m and ~160 m): R bare-dirt patches, G clump darkness, B dry patches, A rock outcrops.
// Raw masks in 0..1 (not normalised), no height channel use.
function buildMacro() {
  const S = 512, d = new Uint8Array(S * S * 4), fa = makeFbm(3, 5, 51), fb = makeFbm(6, 4, 53);
  const fc = makeFbm(2, 4, 57), fw = makeFbm(3, 3, 59), vo = makeVoronoi(9, 61);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S, i = (y * S + x) * 4, wu = u + fw(u, v) * 0.08;
      const wv = v + fw(v, u) * 0.08, dirt = fa(wu, wv) * 0.8 + fb(u, v) * 0.35, clump = fb(wu * 1.0, wv * 1.0) * 0.7 + fa(v, u) * 0.3, dry = fc(wu, wv);
      const c = vo(wu, wv), cell = ((c.id * 2654435761) >>> 0) / 4294967296;
      // a third of the cells hold an outcrop, strongest at the cell centre
      const out = cell < 0.33 ? Math.max(0, 1 - c.f1 / 0.42) : 0; d[i] = Math.max(0, Math.min(255, (0.5 + dirt) * 255));
      d[i + 1] = Math.max(0, Math.min(255, (0.5 + clump) * 255)); d[i + 2] = Math.max(0, Math.min(255, (0.5 + dry) * 255)); d[i + 3] = out * 255;
    }
  }
  return d;
}

export function buildTerrainPixels() { return { grass: buildGrass(), sand: buildSand(), macro: buildMacro() }; }
