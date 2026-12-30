import * as THREE from 'three';

// A faceted diffuser. Keep the narrow core bright from the side as well.
const profile = [
  // Across, depth, relative luminance
  [ .50,  .32, .45], [ .50, -.32, 1.8], [ .42, -.50, .76],
  [-.42, -.50, .76], [-.50, -.32, 2.2], [-.50, .32, .52],
  [-.42,  .50, .4], [ .42, .50, .4],
];
const cap = THREE.ShapeUtils.triangulateShape(profile.map(([x,y])=>new THREE.Vector2(x,y)), []);

// Build all the sections in a chunk in one indexed mesh. The cross section
// follows the curve in the road's local plane, with depth along the tangent.
export class LightRibbons {
  positions = [];
  colours = [];
  uv = [];
  phases = [];
  indices = [];

  row(road, side, x, y, z, width, depth, tint, phase, t) {
    const start = this.positions.length / 3;
    for (const [across, along, shade] of profile) {
      const lateral = side * (x + width * across), distance = z + depth * along;
      this.positions.push(road.x + lateral * road.nx + distance * road.sin,
        road.y + y, road.z + lateral * road.nz + distance * road.cos);
      this.colours.push(tint.r * shade, tint.g * shade, tint.b * shade);
      this.uv.push(across, t);
      this.phases.push(phase);
    }
    if (t === 0 || t === 1) {
      for (const [a,b,c] of cap) {
        if (t === 0) this.indices.push(start+a, start+c, start+b);
        else this.indices.push(start+a, start+b, start+c);
      }
    }
    if (t === 0) return;
    for (let i = 0; i < profile.length; i++) {
      const a = start + i, b = start + (i + 1) % profile.length;
      this.indices.push(a, b, a - profile.length, b, b - profile.length, a - profile.length);
    }
  }

  build() {
    if (!this.indices.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('phase', new THREE.Float32BufferAttribute(this.phases, 1));
    g.setIndex(this.indices);
    g.computeBoundingSphere();
    return g;
  }
}

// Use the station, not individual world-space vertices, for a coherent
// wave even on curving sections.
const speed = 5.2;
export function ribbonPulse(phase, time) {
  return .78 + 1.55 * (.5 + .5 * Math.cos(phase - time * speed)) ** 4;
}

export function ribbonMaterial(time, banner = false) {
  const m = new THREE.MeshBasicMaterial({vertexColors:true, toneMapped:false, side:THREE.DoubleSide});
  if (banner) m.defines = { JUMP_BANNER: 1 };
  m.onBeforeCompile = sh => {
    sh.uniforms.uRibbonTime = time;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `
      #include <common>
      uniform float uRibbonTime;
      attribute float phase;
      varying vec2 vRibbon;
    `).replace('#include <color_vertex>', `
      #include <color_vertex>
      vRibbon = uv;
      float pulse = .5 + .5 * cos(phase - uRibbonTime * ${speed});
      float gain = .78 + 1.55 * pow(pulse, 4.);
      vColor.rgb *= gain;
    `);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec2 vRibbon;
    `).replace('#include <color_fragment>', `
      #include <color_fragment>
      float u = abs(vRibbon.x), v = vRibbon.y;
      #ifdef JUMP_BANNER
        // Climbing chevrons stay legible in silhouette against the sunset.
        float band = (v + u * .21) * 7.;
        float d = abs(fract(band) - .5);
        float aa = max(.005, fwidth(band) * .5);
        float ink = 1. - smoothstep(.16 - aa, .16 + aa, d);
        ink *= (1. - smoothstep(.31,.36,u)) * smoothstep(2.,2.2,band) * (1. - smoothstep(4.8,5.,band));
        ink = max(ink, 1. - smoothstep(.012,.022,abs(v - .91)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(2.8,2.4,1.7), ink);
      #else
        diffuseColor.rgb *= .55 + .65 * smoothstep(.1,.95,v);
        diffuseColor.rgb += vec3(1.25) * smoothstep(.92,.97,v);
      #endif
    `);
  };
  return m;
}
