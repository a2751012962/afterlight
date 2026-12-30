// Visuals for the fantasy stretches of road (see THEMES in roads.js), built per chunk like the road itself:
//  - neon: swept banks of light along the shoulders
//  - skyway: the road hangs in the sky; a slab deck with glowing edges, rocks floating around it, a sea of
//    cloud below (the cloud layer itself lives in FantasySky, it follows the camera)
//  - rings: paired beacons frame the playable jump target streamed by Ramps
import { LightRibbons, ribbonMaterial, ribbonPulse } from './lightRibbons.js';
import * as THREE from 'three';
import { hashf } from '../util.js';
import { CAR_LAYER } from '../render/carReflect.js';
import { HOOP } from '../game/ramps.js';

const _s = {}, _c = new THREE.Color(), uTime = { value: 0 };

function pulseMat(speed, freq, sharp) {  // unlit vertex-coloured glow; brightness pulses run along world z (a wave racing forward)
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide, fog: true });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader .replace('#include <common>', '#include <common>\nvarying float vWz;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWz = (modelMatrix * vec4(transformed, 1.0)).z;');
    sh.fragmentShader = sh.fragmentShader .replace('#include <common>', '#include <common>\nvarying float vWz;\nuniform float uTime;')
      .replace(
        '#include <dithering_fragment>',
        `gl_FragColor.rgb *= 0.55 + 1.9 * pow(0.5 + 0.5 * sin(vWz * ${freq.toFixed(3)} - uTime * ${speed.toFixed(1)}), ${sharp.toFixed(1)});\n#include <dithering_fragment>`
      );
  };
  m.customProgramCacheKey=()=>`pulse-${speed}-${freq}-${sharp}`;
  return m;
}
let M = null;
export function fantasyMaterials() {
  if (M) return M;
  M = {
    ring: ribbonMaterial(uTime), strip: pulseMat(7, 0.075, 5), edge: pulseMat(10, 0.05, 3),
    deck: new THREE.MeshStandardMaterial({ color: 0x1a1d2a, roughness: 0.6, metalness: 0.4, emissive: 0x0a1630, emissiveIntensity: 0.6 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x5a5368, roughness: 0.9, flatShading: true }),
    crystal: new THREE.MeshBasicMaterial({ color: 0x7ff6ff, toneMapped: false, fog: true }),
    beacon: ribbonMaterial(uTime, true),
  };
  M.ring.userData.probeType='arc';
  M.strip.userData.probeType='arc';
  M.rockGeo = new THREE.IcosahedronGeometry(1, 0);
  M.crystalGeo = new THREE.OctahedronGeometry(1, 0);
  return M;
}
export function fantasyTick(time) { uTime.value = time; }

const mint = new THREE.Color(0x26ffe5), rose = new THREE.Color(0xff527d);
const finColour = z => z % 16 ? mint : rose;
const finPhase = z => z * .075;
const heights = [8.6, 3.2, 4.5, 6.2];
const finHeight = z => heights[(z / 8) & 3];
export const finPositions=Array.from({length:8},()=>new THREE.Vector3());
// The nearest four pairs provide diffuse light. The probe captures the
// actual strip shapes for specular reflections.
export const arcLights = {
  arcPower:{value:0},
  arcCentres:{value:Array.from({length:4},()=>new THREE.Vector3())},
  arcColours:{value:Array.from({length:4},()=>new THREE.Color())},
};
export function updateArcLights(net,z,enabled) {
  arcLights.arcPower.value=0;
  if(!enabled)return;
  const section=net.sectionAt(z);
  if(section.theme!=='neon')return;
  const route=net.main;
  for(let i=0;i<4;i++){
    const station=8*(Math.floor(z/8)+i-1);
    const colour=arcLights.arcColours.value[i];
    colour.setRGB(0,0,0);
    if(station<section.z0+40 || station>=section.z1-40)continue;
    route.sample(station,_s);
    const height=finHeight(station);
    arcLights.arcCentres.value[i].set(_s.x,_s.y+height*.5,station);
    // Midpoints of the actual swept ribbons, one on each shoulder.
    for(let side=0;side<2;side++){
      const x=(2*side-1)*(route.half+route.shoulder+1.6+height*.125);
      finPositions[2*i+side].set(_s.x+x*_s.nx+height*.32*_s.sin,
        _s.y+height*.5,station+x*_s.nz+height*.32*_s.cos);
    }
    const pulse=ribbonPulse(finPhase(station),uTime.value);
    const fade=1-THREE.MathUtils.smoothstep(Math.abs(z-station),10,16);
    colour.copy(finColour(station)).multiplyScalar(.085*height*pulse*fade);
    arcLights.arcPower.value=Math.max(arcLights.arcPower.value,fade);
  }
}

class Strip {  // a growing triangle list with per-vertex colour
  constructor() { this.p = []; this.c = []; this.i = []; }
  quad(a, b, c, d, ca, cb = ca) {
    const n = this.p.length / 3; this.p.push(...a, ...b, ...c, ...d); this.c.push(ca.r, ca.g, ca.b, ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cb.r, cb.g, cb.b);
    this.i.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
  }
  build() {
    if (!this.i.length) return null;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setIndex(this.i); g.computeBoundingSphere();
    return g;
  }
}
function push(objects, geo, mat) {
  if (!geo) return;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.matrixAutoUpdate = false;
  objects.push({ mesh, geo, reflect: mat.userData.probeType === 'arc' });
  return mesh;
}

// Three-sided glass light pipe with a white-hot spine. The lower edge
// remains lit in the road reflection when the camera is below the pipe.
function guideRail(route, a, b, side, offset, upper, rails) {
  const tint = upper ? rose : mint;
  const edge = tint.clone().multiplyScalar(.4);
  const core = tint.clone().multiplyScalar(2.1).addScalar(.28);
  let last;
  for (let z = a; ; z = Math.min(z + 4, b)) {
    route.sample(z, _s);
    const y = _s.y + (upper ? 4.9 + 1.7 * Math.sin(.045 * z) : 1.48);
    const x = _s.x + _s.nx * offset, zz = z + _s.nz * offset;
    const w = upper ? .105 : .078;
    const row = [[x, y - w, zz], [x - side * w * _s.nx, y, zz - side * w * _s.nz], [x, y + w, zz]];
    if (last) {
      rails.quad(last[0], row[0], last[1], row[1], edge, core);
      rails.quad(last[1], row[1], last[2], row[2], core, edge);
      rails.quad(last[2], row[2], last[0], row[0], edge);
    }
    if (z === b) break;
    last = row;
  }
}
function buildNeon(route, a, b, objects) {
  if (a >= b) return;
  const radius = route.half + route.shoulder + 1.6;
  const fins = new LightRibbons(), rails = new Strip();
  // Stations belong to [a,b). Adjacent chunks share only the rail end vertices.
  for (let z = Math.ceil(a / 8) * 8; z < b; z += 8) {
    route.sample(z, _s);
    const height = finHeight(z);
    for (const side of [-1, 1]) {
      for (const t of [0, .12, .83, 1]) {
        const width = t === 1 ? .26 : .36;
        fins.row(_s, side, radius + height * t * .25, height * t, height * t * .64,
          width, width * 1.45, finColour(z), finPhase(z), t);
      }
    }
  }
  for (const side of [-1, 1]) {
    guideRail(route, a, b, side, side * (radius - .47), false, rails);
    guideRail(route, a, b, side, side * (radius + .63), true, rails);
  }
  const m = fantasyMaterials();
  push(objects, fins.build(), m.ring);
  push(objects, rails.build(), m.strip);
}

function buildSky(net, route, a, b, objects) {
  const m = fantasyMaterials(), half = route.half + route.shoulder, deck = new Strip(), edge = new Strip();
  const gaps = net.gapsNear(a, b), inGap = (z) => gaps.some((g) => z > g.z0 && z < g.z1), grey = new THREE.Color(0x2a2f40); let prev = null;
  for (let z = a; z <= b + 0.01; z += 3) {
    route.sample(z, _s); const L = [_s.x - _s.nx * half, _s.y - 0.05, z - _s.nz * half]; const Rr = [_s.x + _s.nx * half, _s.y - 0.05, z + _s.nz * half];
    // the slab hangs 1.4 m deep under the road, tapering to a keel
    const LB = [_s.x - _s.nx * (half - 1.2), _s.y - 1.4, z - _s.nz * (half - 1.2)], RB = [_s.x + _s.nx * (half - 1.2), _s.y - 1.4, z + _s.nz * (half - 1.2)];
    const cur = { L, Rr, LB, RB, gap: inGap(z) };
    if (prev && !prev.gap && !cur.gap) {
      deck.quad(prev.L, prev.LB, cur.L, cur.LB, grey); deck.quad(prev.RB, prev.Rr, cur.RB, cur.Rr, grey); deck.quad(prev.LB, prev.RB, cur.LB, cur.RB, grey);
      _c.setHSL(0.5 + 0.08 * Math.sin(z * 0.01), 1, 0.6);  // glowing lines along both outer edges of the deck
      for (const [p0, p1] of [[prev.L, cur.L], [prev.Rr, cur.Rr],]) { edge.quad(p0, [p0[0], p0[1] - 0.35, p0[2]], p1, [p1[0], p1[1] - 0.35, p1[2]], _c); }
    }
    prev = cur;
  }
  // (the stunt track hangs free: no slab under it, just the rocks)
  if (net.sectionAt(a).theme !== 'stunt') { push(objects, deck.build(), m.deck); push(objects, edge.build(), m.edge); }
  // floating rocks (and the odd glowing crystal) scattered around and below the road
  const n = Math.round((b - a) / 9), stuntSec = net.sectionAt(a).theme === 'stunt', rocks = new THREE.InstancedMesh(m.rockGeo, m.rock, n);
  const crystals = new THREE.InstancedMesh(m.crystalGeo, m.crystal, n), o = new THREE.Object3D(); let nr = 0; let nc = 0;
  for (let i = 0; i < n; i++) {
    const z = a + hashf(i, Math.floor(a), 901) * (b - a); route.sample(z, _s); const side = hashf(i, Math.floor(a), 902) < 0.5 ? -1 : 1;
    // (the stunt track swings out up to ~50 m to either side: its rocks keep well clear)
    const w = side * (half + (stuntSec ? 62 : 14) + hashf(i, Math.floor(a), 903) ** 1.6 * 220), y = _s.y - 50 + hashf(i, Math.floor(a), 904) * 75;
    const sz = 1.5 + hashf(i, Math.floor(a), 905) ** 2.2 * 16; o.position.set(_s.x + _s.nx * w, y, z + _s.nz * w);
    o.rotation.set(hashf(i, 1, 906) * 6, hashf(i, 2, 906) * 6, hashf(i, 3, 906) * 6);
    if (hashf(i, Math.floor(a), 907) < 0.18) { o.scale.set(sz * 0.35, sz * 1.1, sz * 0.35); o.updateMatrix(); crystals.setMatrixAt(nc++, o.matrix); } else {
      o.scale.set(sz, sz * 0.7, sz * 0.9); o.updateMatrix(); rocks.setMatrixAt(nr++, o.matrix);
    }
  }
  rocks.count = nr; crystals.count = nc; rocks.computeBoundingSphere(); crystals.computeBoundingSphere();
  objects.push({ mesh: rocks, geo: null }, { mesh: crystals, geo: null });
}

const gold = new THREE.Color(0xffac18), coral = new THREE.Color(0xff3816);
function buildRings(ramps, objects) {
  const beacons = new LightRibbons();
  for (const d of ramps) {
    d.route.sample(d.z + HOOP.d, _s);
    for (const side of [-1, 1]) {
      // A pair of tapered light banners behind the target. Their lower
      // edges sit above passing traffic and leave the landing lane open.
      for (const t of [0, .08, .28, .53, .72, .92, 1]) {
        const width = 1.72 + .33 * t;
        const x = HOOP.r + 1.92 + 1.35 * t * t;
        const y = HOOP.hBig - 3.02 + 8.7 * t;
        _c.copy(coral).lerp(gold, t * t);
        beacons.row(_s, side, x, y, .76 + t * 1.3, width, .24, _c, 4 * t, t);
      }
    }
  }
  const mesh = push(objects, beacons.build(), fantasyMaterials().beacon);
  if (mesh) mesh.layers.enable(CAR_LAYER);
}

export function buildFantasy(ctxAll, z0, z1, objects, rampsApi) {  // everything fantasy inside [z0, z1] of the main road
  const net = ctxAll.net, route = net.main; net.plan.ensure(z1);
  for (const sec of net.plan.list) {
    if (sec.z1 < z0 || sec.z0 > z1) continue;
    const a = Math.max(z0, sec.z0), b = Math.min(z1, sec.z1); if (b - a < 1) continue;
    if (sec.theme === 'neon') buildNeon(route, Math.max(a, sec.z0 + 40), Math.min(b, sec.z1 - 40), objects);
    else if (sec.theme === 'skyway' || sec.theme === 'stunt') buildSky(net, route, a, b, objects);
    else if (sec.theme === 'rings' && rampsApi) {
      const out = [];
      rampsApi._slots.call({ net }, route, a, b, out);
      buildRings(out.filter(d => d.ring && d.z < b), objects);
    }
  }
}

export class FantasySky {  // the sea of cloud under the sky road: one big soft plane that follows the camera
  constructor(scene) {
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); x.fillStyle = 'rgba(0,0,0,0)';
    x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 160; i++) {
      const px = hashf(i, 1, 950) * 256, py = hashf(i, 2, 950) * 256, r = 14 + hashf(i, 3, 950) * 40, g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g;
      for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) { x.save(); x.translate(ox, oy); x.beginPath(); x.arc(px, py, r, 0, 6.283); x.fill(); x.restore(); }
    }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 10); t.colorSpace = THREE.SRGBColorSpace;
    this.mat = new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0, depthWrite: false, color: 0xffffff, fog: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), this.mat); this.mesh.rotation.x = -Math.PI / 2; this.mesh.visible = false; this.tex = t;
    scene.add(this.mesh);
  }
  update(net, z, camera, time, glow) {
    const w = net.skyW(z); this.mesh.visible = w > 0.01; if (!this.mesh.visible) return;
    net.main.sample(z, _s); this.mesh.position.set(camera.position.x, _s.y - 24, camera.position.z); this.mat.opacity = 0.8 * w;
    this.mat.color.setHex(0x8d9bd4); if (glow) this.mat.color.lerp(glow, 0.25);  // cloud tops: lavender-blue shade warmed a little by the low sun, never flat white
    this.tex.offset.set((camera.position.x / 2400) * 10 + time * 0.004, (-camera.position.z / 2400) * 10);
  }
}
