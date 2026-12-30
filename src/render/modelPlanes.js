// Reversible prefilter for the packed GLBs. Leave the authoring GLBs and
// embedded JSON untouched. Separate byte planes keep similar exponents
// together for gzip. Consecutive triangle indices usually differ by ±1.
export function modelPlanes(buffer, pack) {
  const bytes = new Uint8Array(buffer);
  // A stale, unfiltered GLB can still parse after an accidental second
  // transform. Distinguish glTF and MP01 before touching the binary chunk.
  const header = new DataView(buffer), glb = 0x676c5446, planes = 0x4d503031;
  if (header.getUint32(0) !== (pack ? glb : planes) || header.getUint32(4,true) !== 2 ||
      header.getUint32(8,true) !== bytes.length) throw Error('Unexpected model format');
  const end = 20 + header.getUint32(12, true);
  if (header.getUint32(end+4,true) !== 0x004e4942 || end+8+header.getUint32(end,true) !== bytes.length)
    throw Error('Invalid model buffer');
  header.setUint32(0, pack ? planes : glb);
  const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, end)));
  const tmp = new Uint8Array(bytes.length);
  const done = new Set();
  for (const a of gltf.accessors) {
    const v = gltf.bufferViews[a.bufferView];
    if (!v || a.count < 32 || done.has(v)) continue;
    done.add(v);
    const n = a.count, stride = v.byteLength / n;
    if (!Number.isInteger(stride) || stride > 16) continue;
    const start = end + 8 + (v.byteOffset || 0);
    const view = bytes.subarray(start, start + v.byteLength);
    if (stride === 2 && a.componentType === 5123 && !(start & 1)) {
      const words = new Uint16Array(buffer, start, n);
      let last = 0;
      if (pack) {
        for (let i = 0; i < n; ++i) {
          const delta = (words[i] - last) << 16 >> 16;
          const code = (delta << 1) ^ (delta >> 31);
          tmp[i] = code;
          tmp[n+i] = code >>> 8;
          last = words[i];
        }
        view.set(tmp.subarray(0, 2*n));
      } else {
        tmp.set(view);
        for (let i = 0; i < n; ++i) {
          const code = tmp[i] | (tmp[n+i] << 8);
          words[i] = last += (code >> 1) ^ -(code & 1);
        }
      }
    } else {
      tmp.set(view);
      for (let j = 0; j < stride; ++j) {
        if (pack) for (let i = 0; i < n; ++i) view[j*n+i] = tmp[i*stride+j];
        else for (let i = 0; i < n; ++i) view[i*stride+j] = tmp[j*n+i];
      }
    }
  }
  return buffer;
}
