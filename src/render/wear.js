// Wear for every lit surface: a small shader patch chained onto each standard / physical material
// in the scene, so props, buildings, rails, rocks, traffic and cars all read as used objects:
//   grime     soft dark blotches that pool low on a surface (world-space noise, stronger near the
//             ground) and raise roughness dust      a pale matte film on upward-facing faces
//   scuffs    fine streaks across the surface that are polished (lower roughness, brighter): catches the light like rubbed metal or scratched paint
//   chips     small spots where the top coat is gone (darker, rougher) Strength per material: material.userData.wear (0..1, default 1); material.userData.noWear skips it.
// Car paint gets its own uniform (paintWear) so damage visibly scuffs the body.
import * as THREE from 'three';

export const wearGlobal = { value: 1 };
// A single shared volume supplies filtered 3D noise to all finishes. A texel
// contains one lattice value, so the GPU can filter even the finest scuffs.
const size=64;
const volume=new Uint8Array(size**3);
let seed=371;
for(let i=0;i<volume.length;i++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  volume[i]=seed>>>24;
}
export const wearNoise=new THREE.Data3DTexture(volume,size,size,size);
wearNoise.format=THREE.RedFormat;
wearNoise.wrapS=wearNoise.wrapT=wearNoise.wrapR=THREE.RepeatWrapping;
wearNoise.minFilter=THREE.LinearMipmapLinearFilter;
wearNoise.magFilter=THREE.LinearFilter;
wearNoise.generateMipmaps=wearNoise.needsUpdate=true;
export const NOISE = /* glsl */ `
uniform highp sampler3D uWearNoise;
float wNoise(vec3 p) {
  vec3 f=fract(p);
  vec3 q=floor(p)+f*f*(3.-2.*f)+.5;
  return texture(uWearNoise,q/${size}.).r;
}
float wFbm(vec3 p){ return wNoise(p) * 0.55 + wNoise(p * 2.13 + 7.1) * 0.3 + wNoise(p * 4.7 + 3.3) * 0.15; }
`;

function patch(sh, mat) {
  sh.uniforms.uWearNoise={value:wearNoise};
  const ud = mat.userData; sh.uniforms.uWear = ud.wearU || (ud.wearU = { value: ud.wear ?? 1 }); sh.uniforms.uWearG = wearGlobal;
  sh.vertexShader = sh.vertexShader .replace('#include <common>', '#include <common>\nvarying vec3 vWearW;\nvarying vec3 vWearN;')
    .replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      {
        vec4 wp = vec4(transformed, 1.0);
        vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          wn = mat3(instanceMatrix) * wn;
        #endif
        vWearW = (modelMatrix * wp).xyz;
        vWearN = normalize(mat3(modelMatrix) * wn);
      }`,
    );
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWearW;\nvarying vec3 vWearN;\nuniform float uWear;\nuniform float uWearG;\n' + NOISE)
    .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      {
        float wa = uWear * uWearG;
        vec3 P = vWearW;
        vec3 Nw = normalize(vWearN);
        // grime: large soft blotches, stronger on faces that do not look up and low down
        float g = wFbm(P * 0.45);
        float low = 1.0;
        float grime = smoothstep(0.52, 0.85, g) * (0.65 + 0.35 * (1.0 - abs(Nw.y))) * low * wa;
        diffuseColor.rgb *= 1.0 - grime * 0.42;
        roughnessFactor = mix(roughnessFactor, min(1.0, roughnessFactor + 0.35), grime);
        // dust film on top faces
        float dust = smoothstep(0.55, 0.95, Nw.y) * smoothstep(0.35, 0.8, wFbm(P * 1.3 + 11.0)) * 0.55 * wa;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.58, 0.52), dust * 0.35);
        roughnessFactor = mix(roughnessFactor, 0.95, dust * 0.6);
        // scuffs: thin streaks along a direction that wanders, polished bright
        vec3 sd = normalize(vec3(0.8, 0.15, 0.55) + (wNoise(P * 0.2) - 0.5) * 0.8);
        float along = dot(P, sd);
        vec3 across = P - sd * along;
        float s = wNoise(vec3(across.x * 38.0, across.y * 38.0 + along * 0.6, across.z * 38.0));
        float scuff = smoothstep(0.82, 0.97, s) * smoothstep(0.45, 0.7, wNoise(P * 0.8 + 5.0)) * wa;
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.45, scuff);
        diffuseColor.rgb += scuff * 0.06;
        // chips: small spots where the coat is gone
        float c = wNoise(P * 9.0 + 2.0) * wNoise(P * 3.1);
        float chip = smoothstep(0.42, 0.5, c) * 0.8 * wa;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.45 + vec3(0.05), chip * 0.6);
        roughnessFactor = mix(roughnessFactor, 0.9, chip * 0.5);
      }`,
    );
}

export function addWear(mat, amount) {  // chain the wear patch onto a material (idempotent)
  if (!mat || mat.userData.wearPatched || mat.userData.noWear) return mat; if (!(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return mat;
  if (mat.transparent && mat.opacity < 0.95) return mat; if (amount != null) mat.userData.wear = amount;
  mat.userData.wearPatched = true; const prev = mat.onBeforeCompile; const prevKey = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (sh, r) { if (prev) prev.call(this, sh, r); patch(sh, this); };
  mat.customProgramCacheKey = () => prevKey + '|wear'; mat.needsUpdate = true;
  return mat;
}
// Register once at boot. Patch new chunks and vehicles before their first draw.
export function watchWear(scene) { wearScene(scene); scene.addEventListener('childadded', ({ child }) => wearScene(child)); }

export function wearScene(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh || o.userData.noWear) return;
    const m = o.material;
    if (Array.isArray(m)) {
      for (const x of m) if (x && !x.userData.wearPatched) n += addWear(x).userData.wearPatched ? 1 : 0;
    } else if (m && !m.userData.wearPatched && !m.userData.noWear) n += addWear(m).userData.wearPatched ? 1 : 0;
  });
  return n;
}
