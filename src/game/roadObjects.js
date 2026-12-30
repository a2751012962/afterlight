// Each layer owns its meshes. Reuse the working set and release objects before acquiring new ones.
export function roadObjects(layer, routes, from, to) {
  const slots = layer.slots ??= [], wanted = layer.wanted ??= new Map(); wanted.clear();
  for (const route of routes) {
    slots.length = 0; layer._slots(route, from, to, slots);
    for (const slot of slots) if (!layer.collected?.has(slot.id)) wanted.set(slot.id, slot);
  }
  for (const [id, obj] of layer.live) { if (!wanted.has(id)) { layer._free(obj); layer.live.delete(id); } }
  return wanted;
}
