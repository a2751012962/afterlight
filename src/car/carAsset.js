// The car body modelled in Blender (tools/blender/car.py -> public/assets/car/afterlight_gt.glb).
// Loaded once at boot; CarModel falls back to its procedural body when the file is missing.
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three';
import { model } from '../render/binary.js';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';

// One shared set of indices for medium-distance rivals. Use the same
// surface samples, split normals and materials as the full-detail body.
const midBody=new WeakMap();
export function mediumBody(geometry) { return midBody.get(geometry); }
export function prepareMediumBody(geometry) {
  const {position}=geometry.attributes;
  if(!geometry.index || geometry.index.count<3000 || position.isInterleavedBufferAttribute)return;
  const indices=geometry.index.array;
  const [out]=MeshoptSimplifier.simplify(indices,position.array,3,
    3*Math.floor(indices.length/12),.0025,['Prune']);
  if(!out.length || out.length>indices.length*.86)return;
  const lod=new THREE.BufferGeometry();
  for(const [key,attr] of Object.entries(geometry.attributes)) lod.setAttribute(key,attr);
  lod.setIndex(new THREE.BufferAttribute(out,1));
  if(!geometry.boundingSphere)geometry.computeBoundingSphere();
  lod.boundingSphere=geometry.boundingSphere;
  midBody.set(geometry,lod);
}

// The upper 55 mm of the GT tail turns in by 2.5 mm. The boolean
// cut for the lamp leaves irregular triangles along this rolled edge.
// Fit a cubic section to the rear-facing paint, keeping the split
// normals on the horizontal deck and tapering into the outer corners.
export function finishTailRoll(geometry) {
  const {position:p,normal:n}=geometry.attributes;
  const axis=new THREE.Vector3(), target=new THREE.Vector3();
  const height=.055, inset=.0025;
  for(let i=0;i<p.count;i++) {
    if(p.getZ(i)>-2.277 || n.getZ(i)>-.78)continue;
    const x=Math.abs(p.getX(i)), h=p.getY(i)-.815;
    if(h<0 || h>.065 || x>=.778)continue;
    const w=(1-THREE.MathUtils.smoothstep(x,.70,.778))*THREE.MathUtils.smoothstep(h,0,.009);
    const t=h/height;
    const slope=t*t*(3*inset/height);
    target.set(n.getX(i)*.28,slope,-Math.sqrt(1-slope*slope)).normalize();
    axis.fromBufferAttribute(n,i).lerp(target,w).normalize();
    n.setXYZ(i,axis.x,axis.y,axis.z);
  }
}

let asset = null;

export async function loadCarAsset() {
  try {
    const gltf = await model('car/afterlight_gt.glb'), meshes = [], points = {}; gltf.scene.updateMatrixWorld(true);
    const batches = new Map();
    gltf.scene.traverse((o) => {
      if (o.isMesh) {
        // bake the node transform so every part can be added straight under the car body group
        const g = o.geometry.clone().applyMatrix4(o.matrixWorld), mats = Array.isArray(o.material) ? o.material.map((m) => m.name) : [o.material.name];
        if (mats.includes('paint')) finishTailRoll(g);
        const [finish] = mats;
        // Opaque, rigid parts already share body space. Keep the adjustable
        // wing, lenses and independently sorted glass as separate meshes.
        if (!/^(wing$|headDRL|tailC|tailBar$)/.test(o.name) && mats.length === 1 && ['carbon','grille','exhaust','paint','trim'].includes(finish)) {
          const key = finish + ':' + !!g.index + ':' + Object.keys(g.attributes).join(',');
          if (!batches.has(key)) batches.set(key, []);
          batches.get(key).push(g);
        } else meshes.push({ name: o.name, geometry: g, materials: mats });
      } else if (!o.isScene && o.children.length === 0) { points[o.name] = o.getWorldPosition(o.position.clone()); }
    });
    for (const [key, parts] of batches) {
      const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts);
      meshes.push({ name: key, geometry, materials: [key.split(':')[0]] });
    }
    asset = { meshes, points };
    if(MeshoptSimplifier.supported) {
      try {
        await MeshoptSimplifier.ready;
        for(const part of meshes) {
          if(['paint','glass','carbon','trim'].includes(part.materials[0]))prepareMediumBody(part.geometry);
        }
      } catch(error) { console.warn('Using original rival meshes',error); }
    }
  } catch (e) { console.warn('car asset unavailable, using the procedural body', e); asset = null; }
}

export function carAsset() { return asset; }
