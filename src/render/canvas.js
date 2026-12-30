import * as THREE from 'three';

export function canvas(width, height) { const c = document.createElement('canvas'); c.width = width; c.height = height; return c; }

export function canvasTex(w, h, draw, srgb = true, anisotropy = 4) { const c = canvas(w, h); draw(c.getContext('2d'), w, h); return canvasTexture(c, srgb, anisotropy); }

export function canvasTexture(c, srgb = true, anisotropy = 1) {
  const texture = new THREE.CanvasTexture(c); if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}
