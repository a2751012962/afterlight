import { prepareAsset } from './prepareAsset.js';
import { detailTexture, tiledTexture } from './photoAssets.js';
import { buildRock, buildTerrainPixels } from './terrainPixels.js';

let pendingPixels, textures;

export async function prepareTerrainTextures() {  // Run the deterministic noise generators alongside the asset downloads.
  if (textures) return;
  const pixels = await prepareAsset(() =>
    new Worker(new URL('./terrainWorker.js', import.meta.url), { type: 'module' }));
  if (!textures) pendingPixels = pixels;
}

export function getTerrainTextures() {
  if (!textures) {
    const pixels = pendingPixels ?? buildTerrainPixels(); pendingPixels = null;
    textures = {
      grass: tiledTexture(pixels.grass, 1024), sand: tiledTexture(pixels.sand, 1024),
      rock: detailTexture('cliff_side_diff', 1024, { keepHue: 0.3, contrast: 1.15 }) || tiledTexture(buildRock(), 512), macro: tiledTexture(pixels.macro, 512),
    };
  }
  return textures;
}
