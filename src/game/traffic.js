import { receiveHeadlights, trafficLamps } from '../render/headlights.js';
import { paintProbe } from '../render/paintProbe.js';
import { CAR_LAYER } from '../render/carReflect.js';
// Traffic: procedural low-poly vehicles following route lanes, spawned beyond view distance.
import * as THREE from 'three';
import * as BGU from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, RNG } from '../util.js';
import { airWall, railLimit } from '../world/roadside.js';
import { TrafficDriver, syncTraffic } from './trafficDriver.js';
import { wreckDeck } from './wreckDeck.js';
import { RigidBox, tumbleSpin } from './crash.js';
import { solveTrafficPairs } from './trafficPairs.js';
const _gp = {}, _bq = new THREE.Quaternion(), _bp = new THREE.Vector3(), _bv = new THREE.Vector3();
const _bw = new THREE.Vector3();

const TYPES = {
  sedan: { len: 4.6, wid: 1.82, h: 1.45, mass: 1450, speed: [19, 26] }, hatch: { len: 4.0, wid: 1.75, h: 1.5, mass: 1200, speed: [18, 24] },
  van: { len: 5.2, wid: 2.0, h: 2.2, mass: 2400, speed: [17, 22] }, truck: { len: 9.5, wid: 2.45, h: 3.4, mass: 9000, speed: [14, 19] },
};
// whites are kept a little below pure white so they do not bloom out under the player's headlights
const PAINTS = [0xc4c3be, 0x2c3038, 0x7d8a96, 0x5a1e22, 0x24384f, 0xa89c82, 0x3a4a3a, 0xb4b3ae, 0x8a6a3a];

function box(w, h, l, x, y, z, color) {
  const g = new THREE.BoxGeometry(w, h, l).translate(x, y, z), c = new THREE.Color(color), n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return noUV(g.toNonIndexed());
}
function wheelGeo(r, w, x, z) {
  const g = new THREE.CylinderGeometry(r, r, w, 14).rotateZ(Math.PI / 2).translate(x, r, z), n = g.attributes.position.count, col = new Float32Array(n * 3).fill(0.06);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return noUV(g.toNonIndexed());
}

function profile(pts, width, x, color, bevel = 0.05) {  // Side-profile extrusion: pts are (z, y) pairs along the car, extruded across its width, edges softly bevelled.
  const sh = new THREE.Shape(); sh.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
  sh.closePath(); const depth = Math.max(0.01, width - bevel * 2);
  let g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.6, bevelSegments: 2, curveSegments: 1 });
  // shape x -> world z, shape y -> world y, extrusion -> world x (centred)
  g.rotateY(-Math.PI / 2).translate(depth / 2 + x, 0, 0); g.deleteAttribute('uv'); g = g.index ? g.toNonIndexed() : g; const c = new THREE.Color(color);
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const noUV = (g) => { g.deleteAttribute('uv'); return g; };

function buildTypeGeo(type) {  // Body geometry uses white vertex colour on paint parts (tinted by instance material colour)
  const T = TYPES[type], parts = [], paint = [], L = T.len;
  const W = T.wid, wr = type === 'truck' ? 0.52 : 0.34, glass = 0x10151b;
  if (type === 'truck') {
    paint.push(box(W, 2.2, 2.2, 0, 1.55, L / 2 - 1.1, 0xffffff)); // cab
    parts.push(box(W - 0.1, 0.9, 0.1, 0, 2.05, L / 2 + 0.01, glass)); parts.push(box(W + 0.05, 2.9, L - 2.6, 0, 1.95, -1.2, 0xbfc3c6)); // box trailer
    parts.push(box(W, 0.35, L, 0, 0.6, 0, 0x2a2a2a));
    for (const z of [L / 2 - 1.3, -L / 2 + 1.6, -L / 2 + 2.9]) for (const s of [-1, 1]) parts.push(wheelGeo(wr, 0.4, s * (W / 2 - 0.25), z));
    const bz0 = -1.2 - (L - 2.6) / 2, bz1 = -1.2 + (L - 2.6) / 2;  // box body detail: side ribs, top/bottom rails, red-white conspicuity tape, rear doors
    for (let z = bz0 + 0.45; z < bz1 - 0.2; z += 0.9) for (const s of [-1, 1]) parts.push(box(0.04, 2.8, 0.07, s * (W / 2 + 0.045), 1.95, z, 0xa9adb1));
    for (const s of [-1, 1]) {
      parts.push(box(0.06, 0.12, L - 2.6, s * (W / 2 + 0.05), 3.38, -1.2, 0x8e9296)); parts.push(box(0.06, 0.16, L - 2.6, s * (W / 2 + 0.05), 0.56 + 0.04, -1.2, 0x55595e));
      for (let z = bz0 + 0.2; z < bz1; z += 0.6) parts.push(box(0.065, 0.07, 0.3, s * (W / 2 + 0.055), 0.72, z, (Math.round((z - bz0) / 0.6) & 1) ? 0xf2f2f2 : 0xc81e14));
      // side skirt and fuel tank
      parts.push(box(0.05, 0.3, 2.4, s * (W / 2 - 0.05), 0.62, -1.2, 0x30343a)); parts.push(box(0.5, 0.5, 0.9, s * (W / 2 - 0.35), 0.75, L / 2 - 2.6, 0xb8bcc0));
    }
    for (const s of [-1, 1]) {  // rear doors: two leaves proud of the box, centre seam, lock rods, hinge straps, tape frame
      parts.push(box(W / 2 - 0.06, 2.6, 0.04, s * (W / 4 + 0.0), 1.95, bz0 - 0.03, 0xc6cacd));
      for (const k of [-0.25, 0.25]) parts.push(box(0.035, 2.5, 0.05, s * (W / 4 + k), 1.95, bz0 - 0.07, 0x6a6e72));
      for (const y of [0.85, 1.55, 2.35, 3.05]) parts.push(box(0.22, 0.06, 0.05, s * (W / 2 - 0.12), y, bz0 - 0.07, 0x4a4e52));
      parts.push(box(0.08, 2.7, 0.03, s * (W / 2 - 0.02), 1.95, bz0 - 0.06, 0xc81e14));
    }
    parts.push(box(0.03, 2.6, 0.05, 0, 1.95, bz0 - 0.06, 0x2a2c30)); parts.push(box(W - 0.1, 0.08, 0.03, 0, 3.26, bz0 - 0.06, 0xf2f2f2));
    parts.push(box(W - 0.3, 0.14, 0.12, 0, 0.55, bz0 - 0.2, 0x2a2c30));  // rear underrun bar, mudflaps, plate
    for (const s of [-1, 1]) parts.push(box(0.5, 0.5, 0.03, s * (W / 2 - 0.35), 0.5, bz0 + 0.25, 0x111111));
    parts.push(box(0.52, 0.12, 0.02, 0, 0.78, bz0 - 0.09, 0xe9d23a));
    parts.push(box(W - 0.6, 0.8, 0.05, 0, 1.05, L / 2 + 0.01, 0x22252a));  // cab: grille, bumper, side windows, roof deflector, mirrors
    for (let i = 0; i < 4; i++) parts.push(box(W - 0.7, 0.04, 0.06, 0, 0.75 + i * 0.2, L / 2 + 0.02, 0x8a8e92));
    parts.push(box(W + 0.02, 0.3, 0.2, 0, 0.55, L / 2 + 0.02, 0x2d3035));
    for (const s of [-1, 1]) {
      parts.push(box(0.04, 0.7, 0.9, s * (W / 2 + 0.01), 2.1, L / 2 - 0.8, glass)); parts.push(box(0.08, 0.38, 0.06, s * (W / 2 + 0.25), 2.05, L / 2 - 0.15, 0x1a1a1a));
    }
    paint.push(profile([[L / 2 - 2.15, 2.65], [L / 2 - 0.3, 2.65], [L / 2 - 2.1, 3.3]], W - 0.1, 0, 0xffffff, 0.03));
  } else if (type === 'van') {
    const h = L / 2;
    paint.push(profile([[-h, 0.32], [h, 0.32], [h + 0.02, 0.72], [h - 0.15, 1.02], [h - 0.85, 1.22], [h - 1.5, 2.12], [-h + 0.05, 2.2], [-h - 0.02, 0.72]], W, 0, 0xffffff));
    // windscreen and side glass sit a hair proud of the paint
    parts.push(profile([[h - 0.8, 1.28], [h - 1.42, 2.08], [h - 2.0, 2.08], [h - 2.0, 1.32]], W + 0.03, 0, glass, 0));
    for (const s of [-1, 1]) parts.push(box(0.04, 0.55, 1.7, s * (W / 2 + 0.02), 1.72, 0.2, glass));
    for (const z of [h - 1.0, -h + 0.9]) for (const s of [-1, 1]) parts.push(wheelGeo(wr, 0.25, s * (W / 2 - 0.1), z));
    parts.push(box(W + 0.04, 0.16, 0.14, 0, 0.42, h + 0.02, 0x1a1a1a)); parts.push(box(W + 0.04, 0.16, 0.14, 0, 0.42, -h - 0.02, 0x1a1a1a));
    // rear doors seam + handle, side sliding-door seam and rail, grille, plates, mirrors
    parts.push(box(0.02, 1.4, 0.02, 0, 1.4, -h - 0.025, 0x1c1e22)); parts.push(box(0.16, 0.04, 0.03, -0.14, 1.3, -h - 0.03, 0x2a2c30));
    parts.push(box(0.5, 0.11, 0.02, 0, 0.62, -h - 0.03, 0xe9e6dc)); parts.push(box(W - 0.5, 0.26, 0.03, 0, 0.82, h + 0.01, 0x1c1e22));
    parts.push(box(0.5, 0.11, 0.02, 0, 0.5, h + 0.09, 0xe9e6dc));
    for (const s of [-1, 1]) {
      parts.push(box(0.025, 1.2, 0.02, s * (W / 2 + 0.005), 1.3, -0.75, 0x1c1e22)); parts.push(box(0.025, 0.02, 1.4, s * (W / 2 + 0.01), 1.95, -0.1, 0x3a3d42));
      parts.push(box(0.12, 0.2, 0.05, s * (W / 2 + 0.08), 1.6, h - 1.05, 0x1a1a1a));
    }
  } else {
    const h = L / 2, hatch = type === 'hatch', roof = T.h;
    const hoodZ = hatch ? h - 1.05 : h - 1.3, tailZ = hatch ? -h + 0.12 : -h + 0.72;  // lower body to the belt line, then the glasshouse, then a painted roof skin over it
    paint.push(profile([[-h, 0.3], [h, 0.3], [h + 0.02, 0.62], [h - 0.12, 0.8], [hoodZ, 0.94], [tailZ, 0.97], [-h + 0.06, 0.95], [-h - 0.02, 0.6]], W, 0, 0xffffff));
    const aTop = hoodZ - 0.78, cTop = hatch ? -h + 0.42 : tailZ + 0.62;
    parts.push(profile([[hoodZ, 0.93], [aTop, roof - 0.03], [cTop, roof - 0.03], [tailZ + (hatch ? 0.02 : 0), 0.96]], W - 0.14, 0, glass, 0.03));
    paint.push(profile([[aTop + 0.06, roof - 0.07], [aTop - 0.04, roof], [cTop + 0.08, roof], [cTop + 0.02, roof - 0.07]], W - 0.1, 0, 0xffffff, 0.02));
    for (const s of [-1, 1]) paint.push(box(0.03, roof - 0.98, 0.12, s * (W / 2 - 0.06), (roof + 0.95) / 2, (aTop + cTop) / 2 - 0.05, 0xffffff));  // B-pillar
    for (const z of [h - 0.85, -h + 0.8]) for (const s of [-1, 1]) parts.push(wheelGeo(wr, 0.22, s * (W / 2 - 0.08), z));
    parts.push(box(W + 0.04, 0.14, 0.12, 0, 0.38, h + 0.02, 0x1a1a1a)); parts.push(box(W + 0.04, 0.14, 0.12, 0, 0.38, -h - 0.02, 0x1a1a1a));
    const dz = (aTop + cTop) / 2 - 0.05;  // door seams, handles, mirrors, grille, plates, a dark trim strip on the boot lid
    for (const s of [-1, 1]) {
      for (const z of [aTop + 0.1, dz, cTop - (hatch ? 0 : 0.15)]) parts.push(box(0.012, 0.56, 0.015, s * (W / 2 + 0.003), 0.64, z, 0x1a1c20));
      for (const z of [dz + 0.42, dz - 0.5]) parts.push(box(0.02, 0.035, 0.14, s * (W / 2 + 0.01), 0.82, z, 0x2a2c30));
      parts.push(box(0.12, 0.08, 0.13, s * (W / 2 + 0.06), 0.98, aTop + 0.05, 0x1a1a1a));
    }
    parts.push(box(W - 0.7, 0.16, 0.03, 0, 0.58, h + 0.025, 0x15171a)); parts.push(box(0.46, 0.1, 0.02, 0, 0.42, h + 0.09, 0xe9e6dc));
    parts.push(box(0.46, 0.1, 0.02, 0, 0.62, -h - 0.025, 0xe9e6dc)); parts.push(box(W - 0.6, 0.05, 0.02, 0, 0.84, -h - 0.005, 0x1a1c20));
  }
  const body = BGU.mergeGeometries(paint), rest = BGU.mergeGeometries(parts);
  // Identify the existing window vertices once, without another glass draw.
  const tint=new THREE.Color(glass),colors=rest.attributes.color;
  const windows=new Uint8Array(colors.count);
  const edges=new Float32Array(colors.count*2),pos=rest.attributes.position;
  for(let i=0;i<colors.count;i++){
    if(Math.abs(colors.getX(i)-tint.r)+Math.abs(colors.getY(i)-tint.g)+Math.abs(colors.getZ(i)-tint.b)<1e-6)windows[i]=1;
  }
  // Height above the belt line and distance to the side seals. These are
  // in metres so the heating element spacing is independent of car size.
  for(let i=0;i<colors.count;i++) {
    if(!windows[i])continue;
    edges[2*i]=type==='hatch'||type==='sedan'?W/2-.07:W/2;
    edges[2*i+1]=T.h;
  }
  rest.setAttribute('paneSize',new THREE.BufferAttribute(edges,2));
  rest.setAttribute('glazing',new THREE.BufferAttribute(windows,1));
  const front = [], rear = [], lamps = trafficLamps(type,T), ly = lamps.height;  // lights (emissive meshes separate so they can glow)
  for (const s of [-1, 1]) {
    front.push(new THREE.BoxGeometry(0.32, 0.12, 0.08).translate(s * lamps.offset, ly, lamps.nose));
    rear.push(new THREE.BoxGeometry(0.3, 0.14, 0.05).translate(s * (W / 2 - 0.22), ly + 0.05, -L / 2 - 0.02));
  }
  return { body, rest, lamps, front: BGU.mergeGeometries(front), rear: BGU.mergeGeometries(rear), T };
}

let _typeGeos = null; const restMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 });
restMat.userData.noWear = true;
restMat.onBeforeCompile=sh=>{
  const {localScenery,probeOrigin,probeStrength}=paintProbe;
  Object.assign(sh.uniforms,{localScenery,probeOrigin,probeStrength});
  sh.vertexShader='attribute float glazing; attribute vec2 paneSize; varying vec4 pane; varying vec3 paneCurve; varying float backPane;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
    #include <begin_vertex>
    pane=vec4(position.x,position.y,paneSize.x,paneSize.y)*glazing;
    backPane=step(.25,-normal.z);
    paneCurve=normalMatrix*vec3(position.x*.255,(position.y-1.24)*.42,position.z*.021);
  `);
  sh.fragmentShader=`
    varying vec4 pane;
    varying vec3 paneCurve;
    varying float backPane;
    uniform samplerCube localScenery;
    uniform vec3 probeOrigin;
    uniform float probeStrength;
  `+sh.fragmentShader.replace('#include <roughnessmap_fragment>',`
    #include <roughnessmap_fragment>
    if(pane.z>0.)roughnessFactor=.086;
  `).replace('#include <normal_fragment_maps>',`
    #include <normal_fragment_maps>
    if(pane.z>0.)normal=normalize(normal+paneCurve);
  `).replace('#include <opaque_fragment>',`
    if(pane.z>0.){
      vec3 V=normalize(vViewPosition);
      // Bent laminated glass sweeps through a wider part of the scene
      // than the planar door panels. Leave the silhouette unchanged.
      vec3 ray=reflect(-V,normal)*mat3(viewMatrix);
      vec3 offset=cameraPosition-vViewPosition*mat3(viewMatrix)-probeOrigin;
      float edge=pow(1.-clamp(dot(V,normal),0.,1.),4.);
      float weight=probeStrength*(1.-smoothstep(5.,19.,length(offset)));
      vec4 env=textureLod(localScenery,normalize(ray*21.+offset),1.35)*weight;
      vec3 sky=vec3(.012,.025,.046)*smoothstep(-.08,.83,ray.y);
      #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_CUBE_UV)
        sky+=textureCubeUV(envMap,envMapRotation*ray,.09).rgb*(.14+.28*edge);
      #endif
      outgoingLight+=sky*(1.-env.a)+env.rgb*(.39+.53*edge);
      if(pane.w<1.6){
        float border=min(pane.z-abs(pane.x),min(pane.y-.95,pane.w-.024-pane.y));
        float aa=max(.0005,.54*fwidth(border));
        float clearPane=smoothstep(.035-aa,.042+aa,border);
        float seal=1.-smoothstep(.01-aa,.014+aa,abs(border-.022));
        outgoingLight*=.38+.62*clearPane;
        outgoingLight+=vec3(.013,.015,.018)*seal;
        // Defroster elements recede when their pitch is subpixel.
        if(backPane>.5){
          float pitch=pane.y*23.5;
          float span=max(fwidth(pitch),.001);
          float wire=1.-smoothstep(.0,.018+span*.55,abs(fract(pitch)-.5));
          outgoingLight+=vec3(.038,.021,.012)*wire*min(1.,.04/span)*(1.-smoothstep(.22,.83,span))*clearPane;
        }
      }
    }
    #include <opaque_fragment>
  `);
};
restMat.customProgramCacheKey=()=>'trafficWindows2';
receiveHeadlights(restMat);
const headMat = new THREE.MeshStandardMaterial({ color: 0x171d26, emissive: 0xfff0d8, emissiveIntensity: 4, roughness:.16 });
// The front face of each 320 x 120 mm housing carries two projector cups
// and a continuous running light. Preserve the stock traffic geometry.
headMat.userData.noWear=true;
headMat.onBeforeCompile=sh=>{
  sh.vertexShader='varying vec3 lampFace;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
    #include <begin_vertex>
    lampFace=vec3((uv-.5)*vec2(.32,.12),normal.z);
  `);
  sh.fragmentShader='varying vec3 lampFace;\n'+sh.fragmentShader.replace('#include <emissivemap_fragment>',`
    #include <emissivemap_fragment>
    float radial=length(vec2(abs(lampFace.x)-.071,lampFace.y-.006));
    float aa=clamp(.55*fwidth(radial),.001,.06);
    float cup=1.-smoothstep(.043-aa,.043+aa,radial);
    float diode=1.-smoothstep(.023-aa,.023+aa,radial);
    float strip=1.-smoothstep(.008-aa,.008+aa,abs(lampFace.y+.042));
    float face=max(0.,lampFace.z);
    totalEmissiveRadiance*=.018+face*(.15*cup+1.32*diode+.41*strip);
  `);
};
headMat.customProgramCacheKey=()=>'trafficLens1';
// Separate lamp power per car. The outer position light stays on while
// the inner brake bank follows that driver's brake input.
function trafficTail() {
  const mat=new THREE.MeshStandardMaterial({color:0x490409,emissive:0xff0905,roughness:.22});
  mat.userData.noWear=true;
  mat.onBeforeCompile=sh=>{
    sh.vertexShader='varying vec3 rearFace;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      rearFace=vec3(uv-.5,-normal.z);
    `);
    sh.fragmentShader='varying vec3 rearFace;\n'+sh.fragmentShader.replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      vec2 p=abs(rearFace.xy),a=clamp(fwidth(rearFace.xy)*.6,.003,.22);
      vec2 outer=1.-smoothstep(vec2(.455,.406)-a,vec2(.455,.406)+a,p);
      vec2 inner=1.-smoothstep(vec2(.387,.24)-a,vec2(.387,.24)+a,p);
      float guide=outer.x*outer.y-inner.x*inner.y;
      float pitch=rearFace.x*7.;
      float ridges=1.-.38*cos(pitch*6.283185)*(1.-smoothstep(.28,.95,fwidth(pitch)));
      float stop=clamp((emissive.r-1.)/3.,0.,1.);
      vec3 hot=vec3(.85,.003,.001)*stop*inner.x*inner.y*ridges;
      totalEmissiveRadiance=vec3(.064,.0007,.001)+max(rearFace.z,0.)*
        (vec3(1.,.002,.001)*guide*(.91+.28*stop)+hot*1.17);
    `).replace('#include <opaque_fragment>',`
      // The tinted plastic filters the white light of a following car.
      vec3 reflection=max(vec3(0.),outgoingLight-totalEmissiveRadiance);
      outgoingLight=totalEmissiveRadiance+reflection*vec3(.63,.07,.04);
      #include <opaque_fragment>
    `);
  };
  mat.customProgramCacheKey=()=>'trafficTail2';
  return mat;
}
const hazardMat = new THREE.MeshStandardMaterial({ color: 0x221100, emissive: 0xff9a1a, emissiveIntensity: 0 });

class TrafficCar {
  constructor(type) {
    if (!_typeGeos) { _typeGeos = {}; for (const k of Object.keys(TYPES)) _typeGeos[k] = buildTypeGeo(k); }
    const G = _typeGeos[type]; this.type = type; this.T = G.T; this.lamps = G.lamps;
    this.paintMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.45, roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.1 });
    this.paintMat.userData.noWear = true;
    receiveHeadlights(this.paintMat);
    this.hazard = hazardMat.clone(); this.root = new THREE.Group(); const b = new THREE.Mesh(G.body, this.paintMat); const r = new THREE.Mesh(G.rest, restMat);
    this.tail=trafficTail();
    const f = new THREE.Mesh(G.front, headMat), t = new THREE.Mesh(G.rear, this.tail), hz = new THREE.Mesh(G.rear, this.hazard); hz.position.y = 0.18;
    // A reflected headlamp must be occluded by the vehicle in front of it.
    this.reflectionParts=[b,r,f,t];
    b.castShadow = r.castShadow = true; b.receiveShadow = true; this.root.add(b, r, f, t, hz); this.active = false;
  }
}

const _s = {};
export class Traffic {
  constructor(scene, net) {
    this.scene = scene; this.net = net; this.pool = { sedan: [], hatch: [], van: [], truck: [] }; this.cars = [];
    this.time = 0;
    this.rng = new RNG(Date.now() & 0xffffff); this.density = 1; this.spawnTimer = 0; this.nextId = 1;
  }
  // All types use the same paint shader. Keep the window and lamp variants warm too.
  async prewarm(compile) {
    const car = this.pool.sedan.pop() ?? new TrafficCar('sedan');
    this.scene.add(car.root);
    try { await compile(); } finally { this._release(car); }
  }
  _take(type) { let c = this.pool[type].pop(); if (!c) c = new TrafficCar(type); c.id = this.nextId++; this.scene.add(c.root); c.active = true; return c; }
  _release(c) { this.scene.remove(c.root); c.active = false;
    c.braking=false; c.tail.emissiveIntensity=1;
    for(const part of c.reflectionParts) part.layers.disable(CAR_LAYER);
    c.driver = c.wreckDeck = c.nm = c.nmPrev = null;
    c.fallen = c._bodyLive = false; this.pool[c.type].push(c); }
  clear() { for (const c of this.cars) this._release(c); this.cars.length = 0; }
  laneInfo(route, lane) {  // lane offset (lateral, right positive) & direction for lane index on route
    const spec = route.spec, lw = spec.laneW, half = route.half, l = -half + lw * (lane + 0.5);
    const dir = spec.twoWay ? (l > 0 ? 1 : -1) : 1;  // right half lanes travel +z, left half travel -z (two-way); one-way: all +z
    return { l, dir };
  }
  sectionDensity(z) {  // intensity 0..1 from section rhythm
    const sec = this.net.sectionAt(z);
    // each track theme sets its own traffic (the traffic-weave theme is the busy one)
    const base = sec.traffic ?? { cruise: 0.75, build: 1.0, climax: 0.55, recovery: 0.25 }[sec.kind] ?? 0.7;
    return base;  // ramp in over the first kilometre of a run so the opening is calm
  }
  spawnAround(player, dt, runDist) {
    const pz = player.z, speed = Math.max(0, player.vz);
    // budget
    const maxCars = Math.round(14 * this.density), ahead = clamp(520 + speed * 7, 520, 900); // spawn distance grows with speed
    this.spawnTimer -= dt; if (this.spawnTimer > 0 || this.cars.length >= maxCars) return;
    this.spawnTimer = 0.25; const r = this.rng;
    // choose spawn z: ahead mostly; sometimes behind (faster traffic catching up is rare -> skip)
    const z = pz + ahead + r.range(0, 120), dens = this.sectionDensity(z) * this.density * clamp(runDist / 600, 0.35, 1); if (r.next() > dens * 0.9) return;
    const routes = this.net.routesAt(z); let route = routes[0]; if (routes.length > 1 && r.next() < 0.55) route = routes[1];
    if (route.type === 'scenic' && r.next() > 0.2) return; if (route !== this.net.main && r.next() > route.spec.traffic) return;
    if (this.net.structureAt(route.id, z) && route.type !== 'tunnel') {
      // fine: allowed in tunnels / bridges as well
    }
    const lanes = route.spec.lanes, lane = r.int(0, lanes - 1), { l, dir } = this.laneInfo(route, lane);
    // keep one forward lane free near spawn on main (never a wall of cars)
    const typeRoll = r.next(); let type = typeRoll < 0.5 ? 'sedan' : typeRoll < 0.72 ? 'hatch' : typeRoll < 0.9 ? 'van' : 'truck';
    if (route.type !== 'main' && type === 'truck') type = 'van';
    const T = TYPES[type];
    for (const c of this.cars) {  // spacing check
      if (c.route === route && c.lane === lane && Math.abs(c.zr - z) < 45) return;
      // avoid side-by-side forward lane blocks: if other forward lane has a car within 25 m, skip
      if (c.route === route && c.dir === dir && c.lane !== lane && Math.abs(c.zr - z) < 22) return;
    }
    const c = this._take(type); c.route = route; c.lane = lane; c.dir = dir;
    c.l = l; c.lTarget = l; c.zr = z; const bias = route.type === 'main' ? 1 : 0.85;
    c.cruise = r.range(T.speed[0], T.speed[1]) * bias; c.v = c.cruise; c.crashed = false; c.crashT = 0;
    c.nearMiss = null; c.awarded = false; c.contactT = -10; c.vx = 0;
    c.vz = 0; c.spin = 0; c.free = false; // driver controls relinquished after impact
    c._bodyLive = false; c.air = false; // launched by a takedown: ballistic with tumble
    c.lastImpact = c._bursts = c._land = c._grind = 0;
    c.roofT = c.flownT = null; c.ghosted = c.nmContact = false;
    c.taken = false; c.yOff = 0; c.vy = 0; c.roll = 0;
    c.rollV = 0; c.pitchA = 0; c.pitchV = 0; c.root.rotation.order = 'YXZ';
    c.paintMat.color.set(PAINTS[r.int(0, PAINTS.length - 1)]); c.hazard.emissiveIntensity = 0; c.yawOff = 0; this.cars.push(c);
    this._place(c);
  }
  _place(c) {
    if (!c.free) {
      const zc = clamp(c.zr, c.route.z0, c.route.z1); c.route.sample(zc, _s); c.x = _s.x + _s.nx * c.l; c.z = zc + _s.nz * c.l;
      c.y = _s.y; c.psi = Math.atan2(_s.sin, _s.cos) + (c.dir < 0 ? Math.PI : 0); c.vx = Math.sin(c.psi) * c.v; c.vz = Math.cos(c.psi) * c.v;
    }
    c.root.position.set(c.x, c.y + (c.yOff || 0), c.z); c.root.rotation.set(0, c.psi + c.yawOff, 0);
  }
  update(dt, player, playerY) {
    this.time += dt;
    const pz = player.z;
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      const rel = c.z - pz;  // despawn far behind / far ahead / off route
      if (rel < -260 || rel > 1300 || (!c.free && (c.zr < c.route.z0 - 1 || c.zr > c.route.z1 + 1))
          || (c._bodyLive && c.body.pos.y < c.y - 60)) {
        this._release(c); this.cars.splice(i, 1);
        continue;
      }
      if (c.free && c._bodyLive) {
        c.crashT += dt; const bd = c.body; const route = c.route;  // launched: the rigid body does it all
        if (!c._ground) c._ground = (x, z) => {
          if (!Number.isFinite(x + z) || c.fallen) return null;
          c.route.project(x, z, _gp);
          if (Math.abs(_gp.lateral) > c.route.half + c.route.shoulder) return null;
          if (c.route === this.net.main && (this.net.gapAt(_gp.z) || this.net.stuntAt(_gp.z))) return null;
          return _gp.y;
        };
        bd.step(dt, c._ground, c.wreckDeck);
        this.game?.destr?.ambientHits?.(this.game, null, bd);
        route.project(bd.pos.x, bd.pos.z, _proj);
        const onDeck = route !== this.net.main || (!this.net.gapAt(_proj.z) && !this.net.stuntAt(_proj.z));
        // Use the actual rotated chassis span and ignore rails below it.
        if (onDeck && !c.fallen && !c.wreckDeck && !bd.sleep) {
          const dir = Math.sign(_proj.lateral), side = dir > 0 ? 1 : 0;
          route.sample(_proj.z, _s);
          _bq.copy(bd.q).invert();
          const extent = (x,y,z) => {
            _bp.set(x,y,z).applyQuaternion(_bq);
            return Math.abs(_bp.x)*bd.h.x + Math.abs(_bp.y)*bd.h.y + Math.abs(_bp.z)*bd.h.z;
          };
          const lim = railLimit(route) - extent(_s.nx,0,_s.nz);
          const push = Math.abs(_proj.lateral) - lim;
          if (push > 0 && (airWall(route,_proj.z) || bd.pos.y - extent(0,1,0) < _proj.y + 0.85) && (!route.railAt || route.railAt(_proj.z)[side])) {
            bd.pos.x -= _s.nx * dir * push; bd.pos.z -= _s.nz * dir * push;
            const vn = bd.vel.x * _s.nx + bd.vel.z * _s.nz;
            if (vn * dir > 0) {
              bd.vel.x -= _s.nx * vn * 1.25; bd.vel.z -= _s.nz * vn * 1.25;
              this.fx?.('wall', bd.pos.x, bd.pos.y, bd.pos.z, Math.abs(vn));
            }
            route.project(bd.pos.x, bd.pos.z, _proj);
          }
        }
        if (this.fx && c._land > 3) this.fx('land', bd.pos.x, bd.pos.y - c.T.h * 0.4, bd.pos.z, c._land, c);
        if (this.fx && c._grind > 4) this.fx('grind', c._gx, c._gy, c._gz, c._grind, c);
        c.zr = _proj.z; c.l = _proj.lateral;
        c._land = c._grind = 0; c.x = bd.pos.x; c.z = bd.pos.z; c.vx = bd.vel.x;
        c.vz = bd.vel.z; c.y = _proj.y; c.air = !bd.sleep; c.hazard.emissiveIntensity = Math.sin(c.crashT * 9) > 0 ? 3 : 0;
        bd.pose(c.root); c.vy = bd.vel.y; c.yOff = c.root.position.y - c.y;
        continue;
      }
      const driver = c.driver ??= new TrafficDriver(this, c);
      if (c.free) {
        c.crashT += dt;
        c.hazard.emissiveIntensity = Math.sin(c.crashT * 9) > 0 ? 3 : 0;
      }
      let target = c.cruise, blocked = null;  // car following
      for (const o of this.cars) {
        if (o === c || o.route !== c.route || (!o.free && o.dir !== c.dir)) continue;
        const ahead = (o.zr - c.zr) * c.dir; if (ahead <= 0 || ahead > 60) continue; if (Math.abs(o.l - c.l) > 2.2) continue;
        if (o._bodyLive) {
          const bottom = o.body.pos.y - o.body.h.length();
          if (bottom > o.y + c.T.h || o.fallen) continue;
        } else if ((o.driver?.air.y ?? o.yOff) >= c.T.h) continue;
        const gap = ahead - (o.T.len + c.T.len) / 2;
        const ov = o.free ? Math.max(0, o.vx * Math.sin(c.psi) + o.vz * Math.cos(c.psi)) : o.v;
        if (gap < 30) target = Math.min(target, ov + (gap - 9) * 0.5);
        if (o.free && gap < 45) blocked = o;
      }
      // Only a slower leader on this deck can cause following behaviour.
      // Check distance before doing a route projection on each physics step.
      if (Math.abs(c.z - player.z) < 45 && Math.abs(c.x - player.x) < 45) {
        const pr = _proj; c.route.project(player.x, player.z, pr); const ahead = (pr.z - c.zr) * c.dir;
        const y = playerY ?? pr.y;
        if (Math.abs(pr.lateral - c.l) < 0.99 + c.T.wid / 2 && ahead > 0 && ahead < 40 && y < pr.y + c.T.h && y + 1.14 > pr.y) {
          const pv = (player.vx * Math.sin(c.psi) + player.vz * Math.cos(c.psi)), gap = ahead - (c.T.len + 4.6) / 2;
          if (pv >= -0.1) target = Math.min(target, Math.max(0, pv) + (gap - 8) * 0.5);
        }
      }
      if (!c.free && blocked && Math.abs(c.l - c.lTarget) < 0.3) {  // lane change around a crashed car (same-direction lane)
        const lanes = c.route.spec.lanes;
        for (const nl of [c.lane - 1, c.lane + 1]) {
          if (nl < 0 || nl >= lanes) continue;
          const info = this.laneInfo(c.route, nl); if (info.dir !== c.dir) continue;
          c.lane = nl; c.lTarget = info.l;
          break;
        }
      }
      driver.step(this, c, dt, Math.max(0, target));
      const hit = this.game?.destr?.ambientHits?.(this.game, driver);
      if (hit?.explosive) {
        this.launch(c, c.vx * .75, c.vz * .75, c.vy + 6, c.spin, 0, -3 * c.dir);
        continue;
      }
      if (hit) driver.publish(c);
      if (driver.trackBody.missed) {
        // Below a broken span there is no road to reattach to.
        c.fallen = true;
        this.launch(c, c.vx, c.vz, c.vy, c.spin, 0);
      }
    }
  }
  launch(c, vx, vz, vy, spin, rollV, pitchV = 0) {  // takedown: send the car flying, tumbling end over end or barrel-rolling
    if (!c.free) { c.free = true; c.crashed = true; c.crashT = 0; }
    c.taken = true; c.air = true; c.vx = vx; c.vz = vz;
    c.vy = vy; c.spin = spin; c.rollV = rollV; c.pitchV = pitchV;
    // from here on it is a real rigid body (a van rolls slower than a hatch, a truck barely leaves
    // the ground); one already tumbling keeps its tumble and takes the new blow on top
    const T = c.T;
    if (!c.body || c.body.h.z !== T.len / 2) {
      c.body = new RigidBox(T.wid / 2, T.h / 2, T.len / 2, T.mass);
      c.body.onContact = (x, y, z, vn, vt) => { if (vn > (c._land || 0)) c._land = vn; if (vt > (c._grind || 0)) { c._grind = vt; c._gx = x; c._gy = y; c._gz = z; } };
    }
    const b = c.body;
    if (c._bodyLive) {
      b.sleep = false; b.calm = 0;
      b.vel.x += vx * 0.5; b.vel.z += vz * 0.5; b.vel.y = Math.max(b.vel.y, vy * 0.7);
      b.w.add(tumbleSpin(b.q, rollV * 0.5, pitchV * 0.5, spin * 0.5, _bw));
    } else {
      const d = c.driver;
      if (d) {
        const f = d.trackBody.frame, p = d.routeProj;
        _bq.copy(d.trackBody.flight ? d.trackBody.attitude : f.q);
        _bp.copy(d.position);
        _bv.copy(f.T).multiplyScalar(vx*p.sin + vz*p.cos)
          .addScaledVector(f.right, vz*p.sin - vx*p.cos).addScaledVector(f.N, vy);
        if (f.piece && !c.fallen) c.wreckDeck = wreckDeck(this.net, c.zr, c.l);
      } else {
        RigidBox.yawQuat(c.psi + (c.yawOff || 0), _bq);
        _bp.set(c.x, c.y + (c.yOff || 0), c.z);
        _bv.set(vx, vy, vz);
      }
      _bp.add(_bw.set(0, b.h.y, 0).applyQuaternion(_bq));
      tumbleSpin(_bq, rollV, pitchV, d ? 0 : spin, _bw);
      if (d) _bw.addScaledVector(d.trackBody.frame.N, spin);
      b.reset(_bp, _bq, _bv, _bw);
    }
    c._bodyLive = true; c.driver = null;
    c.x = b.pos.x; c.z = b.pos.z; c.vx = b.vel.x; c.vz = b.vel.z; c.vy = b.vel.y;
    b.pose(c.root);
  }
  solvePairs(rivals) { return solveTrafficPairs(this, rivals); }
  // turn a traffic car into a free physics body after a hit
  knock(c, jx, jz, spin) { if (!c.free) { c.free = true; c.crashed = true; c.crashT = 0; } c.vx += jx; c.vz += jz; c.spin += spin; syncTraffic(c); }
}
const _proj = {};
export { TYPES as TRAFFIC_TYPES };
