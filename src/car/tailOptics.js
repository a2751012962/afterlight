import { Float32BufferAttribute } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// One solid injection-moulded guide per optic. Store millimetres from its
// centre and the emitting half-extents on the batched mesh, in body space.
export function lightGuide(w, h, d, coreWidth, coreHeight, rake = 0, stopOnly = false) {
  const g = new RoundedBoxGeometry(w, h, d, 1, Math.min(d / 3, h / 4));
  const { position, normal, uv } = g.attributes;
  const extent = new Float32BufferAttribute(position.count * 3, 3);
  for (let i = 0; i < position.count; ++i) {
    const x = position.getX(i), y = position.getY(i);
    uv.setXY(i, x * 1000, y * 1000);
    extent.setXYZ(i, coreWidth * 500, coreHeight * 500, Number(stopOnly));
    position.setX(i, x + rake * y);
    normal.setY(i, normal.getY(i) - normal.getX(i) * rake);
  }
  g.normalizeNormals();
  g.setAttribute('coreSize', extent);
  return g;
}

export function bindGuide(shader) {
  shader.vertexShader = 'attribute vec3 coreSize; varying vec2 vLens; varying vec3 vOptic;\n' +
    shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vLens = uv; vOptic = coreSize;
    `);
  shader.fragmentShader = `
    varying vec2 vLens;
    varying vec3 vOptic;
    // Integrate the core over the projected pixel. A narrow strip can cover
    // only a fraction of a pixel even when its centre goes straight through it.
    float coverage(vec2 p, vec2 halfSize, vec2 footprint) {
      vec2 lo = max(p - .5 * footprint, -halfSize);
      vec2 hi = min(p + .5 * footprint,  halfSize);
      vec2 weight = clamp((hi - lo) / footprint, 0., 1.);
      return weight.x * weight.y;
    }
  ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
    vec2 p = vLens, halfSize = vOptic.xy;
    vec2 footprint = max(fwidth(p) * 1.12, vec2(.68));
    // A milled radius at each end of the slanted side modules. Account for
    // the anisotropic footprint before projecting onto the local corner.
    vec2 corner = max(abs(p) - (halfSize - 2.4), vec2(0.));
    float radius = length(corner);
    float dd = dot(corner / max(.001, radius), footprint);
    float arc = clamp(.5 + (2.4 - radius) / max(.68, dd), 0., 1.);
    float straight = coverage(p, halfSize, footprint);
    float resolved = (1. - smoothstep(1.8, 4., max(footprint.x,footprint.y)));
    float core = mix(straight, min(straight, arc), resolved);
    float ridge = coverage(p, halfSize * vec2(1.,.36), footprint) * core;
    float rim = coverage(p, halfSize + vec2(1.3, 2.2), footprint);
    float braking = clamp(emissive.r / 3.5 - 1., 0., 1.);
    float power = mix(1., braking, vOptic.z);
    // The outer reflector picks up a fraction of the flux. Keep the hot
    // longitudinal ridge inside the guide even under maximum brake power.
    vec3 glaze = max(outgoingLight - totalEmissiveRadiance, vec3(0.));
    float flute = 1. + .09 * cos(p.x * .74) * (1. - smoothstep(1.4,4.,footprint.x));
    // Maintain contrast as the core approaches the chase camera's pixel size.
    float distant = smoothstep(.60, 1.06, footprint.y / halfSize.y);
    float guideRadiance = .89 + (.91 * braking + .52 * distant * (1. - .7 * braking)) * core * core;
    outgoingLight = vec3(.105,.0009,.0023) + .36 * glaze / (1. + glaze)
      + power * (vec3(.062,.0002,.0008) * rim
      + vec3(.94,.003,.006) * guideRadiance * pow(core, 1.65)
      + vec3(.73,.055,.021) * flute * ridge * (1. + 1.45 * braking));
    #include <opaque_fragment>
  `);
}
