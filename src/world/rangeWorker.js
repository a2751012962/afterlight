import { buildRanges } from './rangeData.js';
const ranges=buildRanges();
self.postMessage(ranges,ranges.flatMap(({pos,indices,grain})=>[pos.buffer,indices.buffer,grain.buffer]));
