import { buildTerrainPixels } from './terrainPixels.js';

const pixels = buildTerrainPixels(); self.postMessage(pixels, Object.values(pixels).map(data => data.buffer));
