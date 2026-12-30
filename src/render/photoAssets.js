import { canvas } from './canvas.js';
// Photo-scanned CC0 assets from Poly Haven (see public/assets/polyhaven/SOURCES.md).
// Loaded before the corresponding scene is built. Every consumer falls back to its procedural texture when a file is missing, so the game still runs without them.
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

const BASE = `${import.meta.env?.BASE_URL ?? '/'}assets/polyhaven/`;
const IMAGES = ['cliff_side_diff_1k.jpg', 'rock_face_diff_1k.jpg', 'rectangular_facade_tiles_02_diff_1k.jpg',];
const store = {};

function loadImage(name, base = BASE) {
  return new Promise((resolve) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => resolve(null); im.src = base + name; });
}

async function loadHDR(name) {
  try { const t = await new HDRLoader().loadAsync(BASE + name + '_1k.hdr'); t.mapping = THREE.EquirectangularReflectionMapping; store[name] = t; } catch {
    // The studio lights and procedural sky also work without an HDR file.
  }
}

export const loadGarageHDR = () => loadHDR('ferndale_studio_06');

export async function loadPhotoAssets() {
  const imgs = IMAGES.map((n) => loadImage(n).then((im) => (store[n.replace('_1k.jpg', '')] = im)));
  await Promise.all([...imgs, loadHDR('evening_road_01_puresky')]);
}

/** Loaded HTMLImageElement or HDR DataTexture, or null when unavailable. */
export function photo(name) { return store[name] || null; }

/** A copy of an HDR equirect with its colour pulled toward grey (sat 0 = monochrome) and scaled. */
export function gradedHDR(name, sat, gain) {
  const src = photo(name); if (!src) return null;
  const im = src.image, half = src.type === THREE.HalfFloatType, get = half ? (v) => THREE.DataUtils.fromHalfFloat(v) : (v) => v;
  const put = half ? (v) => THREE.DataUtils.toHalfFloat(v) : (v) => v, d = new im.data.constructor(im.data.length), ch = im.data.length / (im.width * im.height);
  for (let i = 0; i < im.width * im.height; i++) {
    const r = get(im.data[i * ch]), g = get(im.data[i * ch + 1]), b = get(im.data[i * ch + 2]), l = r * 0.2126 + g * 0.7152 + b * 0.0722;
    d[i * ch] = put((l + (r - l) * sat) * gain); d[i * ch + 1] = put((l + (g - l) * sat) * gain); d[i * ch + 2] = put((l + (b - l) * sat) * gain);
    if (ch === 4) d[i * ch + 3] = im.data[i * ch + 3];
  }
  const t = new THREE.DataTexture(d, im.width, im.height, src.format, src.type); t.colorSpace = src.colorSpace; t.magFilter = t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}

/** Pixels of an image resampled to size x size. */
export function photoPixels(name, size) {
  const im = photo(name); if (!im) return null;
  const c = canvas(size, size), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, size, size);
  return x.getImageData(0, 0, size, size).data;
}

/**
 * A tileable detail texture centred on 0.5 (sample * 2.0 multiplies to 1 on average), so the
 * photo adds grain, cracks and layering while the caller keeps its own colour per biome or building.
 * keepHue 0 removes the photo's average tint per channel; contrast scales the deviation from the mean.
 * Alpha holds a 0..1 height taken from the luminance.
 */
export function detailTexture(name, size, { keepHue = 0.25, contrast = 1 } = {}) {
  const px = photoPixels(name, size); if (!px) return null;
  const n = size * size, luminance = i => px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11; let mr = 0, mg = 0, mb = 0, lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { mr += px[i * 4]; mg += px[i * 4 + 1]; mb += px[i * 4 + 2]; const l = luminance(i * 4); if (l < lo) lo = l; if (l > hi) hi = l; }
  mr /= n; mg /= n; mb /= n; const ml = mr * 0.3 + mg * 0.59 + mb * 0.11;
  // per-channel divisor blended toward the luminance divisor: keepHue 1 keeps the photo's tint
  const dr = ml + (mr - ml) * (1 - keepHue), dg = ml + (mg - ml) * (1 - keepHue), db = ml + (mb - ml) * (1 - keepHue), range = Math.max(1, hi - lo);
  const d = new Uint8Array(n * 4), f = (v, m) => Math.max(0, Math.min(255, (1 + (v / m - 1) * contrast) * 127.5));
  for (let i = 0; i < n; i++) {
    d[i * 4] = f(px[i * 4], dr); d[i * 4 + 1] = f(px[i * 4 + 1], dg); d[i * 4 + 2] = f(px[i * 4 + 2], db); d[i * 4 + 3] = ((Math.fround(luminance(i * 4)) - lo) / range) * 255;
  }
  return tiledTexture(d, size);
}

export function tiledTexture(data, size) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
