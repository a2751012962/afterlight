// Scenic overlook landmarks (discoverable). One per scenic spur.
import * as THREE from 'three';
import { groundAt } from './terrain.js';
import { biomeAt } from './roads.js';

const NAMES = { coast: ['灯塔岬', '白崖观景台', '渔火海角'], forest: ['松岭石塔', '雾谷钟楼', '林间瞭望台'], desert: ['赤岩拱门', '风蚀石柱', '落日台地'], city: ['旧港水塔', '天桥观景台', '霓虹之外'] };

function lighthouse() {
  const g = new THREE.Group(), white = new THREE.MeshStandardMaterial({ color: 0xece6da, roughness: 0.6 });
  const red = new THREE.MeshStandardMaterial({ color: 0xa83a2c, roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.5, metalness: 0.5 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffd28a, emissiveIntensity: 6 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.8, 3, 16), white); base.position.y = 1.5;
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.6, 18, 16), white); tower.position.y = 12;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.25, 3, 16), red); band.position.y = 13;
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 0.4, 16), dark); gallery.position.y = 21.2;
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 2.2, 12), lamp); lantern.position.y = 22.5;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(1.6, 1.8, 12), red); cap.position.y = 24.5; g.add(base, tower, band, gallery, lantern, cap);
  // beam
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const beam = new THREE.Mesh(new THREE.ConeGeometry(9, 140, 20, 1, true), beamMat); beam.rotation.z = Math.PI / 2; beam.position.set(70, 22.5, 0);
  const pivot = new THREE.Group(); pivot.position.y = 0; pivot.add(beam); g.add(pivot);
  g.userData.spin = pivot;
  return g;
}
function tower(colorA, colorB) {
  const g = new THREE.Group(), a = new THREE.MeshStandardMaterial({ color: colorA, roughness: 0.85 });
  const b = new THREE.MeshStandardMaterial({ color: colorB, roughness: 0.7 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffc070, emissiveIntensity: 4 }), body = new THREE.Mesh(new THREE.BoxGeometry(5, 16, 5), a);
  body.position.y = 8; const top = new THREE.Mesh(new THREE.ConeGeometry(4.2, 5, 4), b); top.rotation.y = Math.PI / 4; top.position.y = 18.5;
  const win = new THREE.Mesh(new THREE.BoxGeometry(5.1, 1.6, 1.2), lamp); win.position.y = 13; const win2 = win.clone(); win2.rotation.y = Math.PI / 2;
  g.add(body, top, win, win2);
  return g;
}
function arch() {
  const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: 0xa0583a, roughness: 0.95 }), l = new THREE.Mesh(new THREE.BoxGeometry(5, 18, 6), m);
  l.position.set(-9, 9, 0); const r = l.clone(); r.position.x = 9; const top = new THREE.Mesh(new THREE.BoxGeometry(24, 5, 6.5), m);
  top.position.y = 19; g.add(l, r, top);
  return g;
}

const _s = {};
export function buildLandmark(ctxAll, fork, z) {
  const { net, terrain, ctx } = ctxAll, alt = net.alt(fork); alt.sample(z, _s); const outward = fork.side;
  const w = _s.w + outward * (alt.half + alt.shoulder + 16), h = groundAt(terrain, net, w, z, ctx); net.main.sample(z, _s); const x = _s.x - w / _s.cos;
  const biome = biomeAt(z); let obj;
  if (biome === 'coast') obj = lighthouse();
  else if (biome === 'desert') obj = arch(); else if (biome === 'forest') obj = tower(0x8a8478, 0x3a3a3e); else obj = tower(0x5a6068, 0x2a2e33);
  obj.position.set(x, h - 0.5, z); obj.rotation.y = Math.atan2(_s.sin, _s.cos);
  obj.traverse((o) => { if (o.isMesh && !o.material.transparent) { o.castShadow = true; o.receiveShadow = true; } });
  const names = NAMES[biome], name = names[fork.id % names.length];
  return { object: obj, pos: new THREE.Vector3(x, h, z), fork, id: `lm${fork.id}`, name, routeZ: z };
}
