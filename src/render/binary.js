import { modelPlanes } from './modelPlanes.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export async function binary(name, decode = data => data) {
  const base = import.meta.env.BASE_URL+'assets/';
  if (import.meta.env.PROD && typeof DecompressionStream === 'function') {
    try {
      const glb = name.endsWith('.glb');
      const response = await fetch(base+'packed/'+name+(glb ? '.v1' : '')+'.gz.bin');
      if (response.ok) {
        const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
        const data = await new Response(stream).arrayBuffer();
        return await decode(glb ? modelPlanes(data, false) : data);
      }
    } catch { /* Fall through to the original on an incomplete cache entry. */ }
  }
  const response = await fetch(base+name);
  if (!response.ok) throw Error('Missing asset '+name);
  return decode(await response.arrayBuffer());
}

// All current models are self-contained GLBs.
export function model(name) {
  return binary(name, data => new GLTFLoader().parseAsync(data, ''));
}
