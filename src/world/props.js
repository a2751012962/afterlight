// Scenery: vegetation, rocks, buildings, street lamps, signage. Deterministic per chunk.
import { canvas, canvasTexture } from '../render/canvas.js';
import * as THREE from 'three';
import * as BGU from 'three/addons/utils/BufferGeometryUtils.js';
import { hashf, clamp, smoothstep, noise2 } from '../util.js';
import { biomeWeights, ROUTE_SPECS } from './roads.js';
import { groundAt } from './terrain.js';
import { makeSignTexture } from '../render/materials.js';
import { detailTexture } from '../render/photoAssets.js';
import { NOISE, wearNoise } from '../render/wear.js';
import { SUN_DIRECTION } from './skyIsles.js';
import { propAsset } from './propAssets.js';
import { Groves, shadeGround } from './groves.js';
import { vergeSteps } from './verge.js';

function colorize(g, c, c2 = null, ao = 0) {
  // vertex colour with optional bottom->top gradient (fake canopy self-shadowing)
  const n = g.attributes.position.count, col = new Float32Array(n * 3), cc = new THREE.Color(c), ct = new THREE.Color(c2 ?? c);
  g.computeBoundingBox(); const bb = g.boundingBox; const hy = Math.max(1e-3, bb.max.y - bb.min.y); const p = g.attributes.position;
  const t = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const f = (p.getY(i) - bb.min.y) / hy; t.copy(cc).lerp(ct, f); if (ao) t.multiplyScalar(1 - ao * (1 - f));
    col[i * 3] = t.r; col[i * 3 + 1] = t.g; col[i * 3 + 2] = t.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); if (g.index) g = g.toNonIndexed();
  return g;
}
function jitter(g, amt, seed) {  // displace an indexed geometry (seams share displacement) and keep smooth normals
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = Math.round(x * 10) * 7 + Math.round(y * 10) * 13 + Math.round(z * 10) * 29;
    p.setXYZ(i, x + (hashf(k, seed) - 0.5) * amt, y + (hashf(k, seed + 1) - 0.5) * amt * 0.6, z + (hashf(k, seed + 2) - 0.5) * amt);
  }
  g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = BGU.mergeVertices(g, 1e-3); g.computeVertexNormals();
  return g;
}
function merge(parts) {
  const ps = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  for (const p of ps) { if (!p.attributes.uv) p.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.attributes.position.count * 2), 2)); }
  const g = BGU.mergeGeometries(ps); g.computeBoundingSphere();
  return g;
}
function lodGroup(g) { g.clearGroups(); g.addGroup(0, g.attributes.position.count, 0); return g; }
function rockGeo(seed, detail = 3) {  // faceted rock: an icosphere cut by random planes (crisp facets, flat base) plus light noise
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = BGU.mergeVertices(g, 1e-4);
  const planes = [];
  for (let k = 0; k < 9; k++) {
    const th = hashf(seed, k, 1) * 6.283, ph = Math.acos(1 - 2 * (0.15 + 0.85 * hashf(seed, k, 2)));
    planes.push([new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)), 0.48 + 0.3 * hashf(seed, k, 3)]);
  }
  planes.push([new THREE.Vector3(0, -1, 0), 0.32]); const p = g.attributes.position; const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const n = 1 + 0.07 * Math.sin(v.x * 7.1 + seed) * Math.sin(v.y * 6.3 - seed) + 0.04 * Math.sin(v.z * 13.7 + v.x * 4.0); v.multiplyScalar(n);
    for (const [pn, d] of planes) { const sd = v.dot(pn); if (sd > d) v.addScaledVector(pn, -(sd - d)); }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  return BGU.toCreasedNormals(g, Math.PI / 6);  // hard edges between cut faces, smooth shading within each face
}

let _geos = null;
export function propGeometries() {
  if (_geos) return _geos;
  const G = {};
  G.rock = [0, 1, 2].map((v) => merge([colorize(rockGeo(30 + v).scale(1.8, 1.05, 1.4), 0x585249, 0x8a8276, 0.3)]));  // Rocks: faceted, plane-cut stones in a few variants
  G.lod = {};
  G.boulder = [0, 1, 2].map((v) => merge([colorize(rockGeo(50 + v).scale(2.2, 1.5, 2.0), 0x6e4230, 0xa8714a, 0.3)]));  // Desert boulder / dry bush
  {  // columnar cactus: fluted trunks (deep vertical ribs catch the low sun) with curved, upturned arms; three variants
    const flute = (g, n, depth) => {
      const P = g.attributes.position;
      for (let k = 0; k < P.count; k++) {
        const x = P.getX(k), z = P.getZ(k), r = Math.hypot(x, z); if (r < 1e-4) continue;
        const f = 1 - depth * (0.5 - 0.5 * Math.cos(n * Math.atan2(z, x))); P.setX(k, x * f); P.setZ(k, z * f);
      }
      g.computeVertexNormals();
      return g;
    };
    const trunk = (r, h) => flute(new THREE.CylinderGeometry(r * 0.96, r * 1.04, h, 36, 8).translate(0, h / 2, 0), 12, 0.16);
    const dome = (r, y) => flute(new THREE.SphereGeometry(r * 0.98, 36, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, y, 0), 12, 0.16);
    const arm = (s, y, out, h, r, lean) => {
      const c = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, y, 0), new THREE.Vector3(s * out * 0.55, y - 0.05, lean * 0.3), new THREE.Vector3(s * out, y + 0.35, lean * 0.6),
        new THREE.Vector3(s * out * 1.05, y + h * 0.6, lean * 0.8), new THREE.Vector3(s * out * 1.02, y + h, lean),
      ]);
      const end = c.getPoint(1);
      return [new THREE.TubeGeometry(c, 20, r, 14, false), dome(r, 0).translate(end.x, end.y, end.z)];
    };
    const build = (H, R, arms) => {
      const parts = [trunk(R, H), dome(R, H)];
      for (const a of arms) parts.push(...arm(...a, R * 0.68, 0));
      return merge(parts.map((g) => colorize(g, 0x2f4a2c, 0x7d9a64, 0.35)));
    };
    G.cactus = [
      build(5.2, 0.4, [[1, 2.0, 1.05, 1.9], [-1, 2.8, 0.9, 1.4]]), build(6.4, 0.44, [[1, 2.4, 1.1, 2.4], [-1, 2.0, 1.0, 1.7], [1, 3.6, 0.8, 1.2]]),
      build(4.2, 0.38, [[-1, 1.7, 0.85, 1.2]]),
    ];
  }
  if (propAsset('cactus0')) {  // Blender-modelled desert set (ribbed saguaros with areoles, barrel, prickly pear, layered sandstone)
    G.cactus = [0, 1, 2].map((k) => propAsset('cactus' + k)); G.barrel = propAsset('barrel0'); G.prickly = propAsset('prickly0');
    for (let k = 0; k < 3; k++) G.lod['cactus' + k] = lodGroup(propAsset('cactus' + k + '_lo'));
  }
  G.drybush = merge([colorize(jitter(new THREE.IcosahedronGeometry(0.8, 1).scale(1.2, 0.6, 1.2).translate(0, 0.35, 0), 0.3, 32), 0x5a4a30, 0x8a7a50)]);
  {  // Recessed glazing, eaves and a low annex read from every approach.
    const parts=[];
    const box=(w,h,d,x,y,z,col,top=col)=>parts.push(colorize(
      new THREE.BoxGeometry(w,h,d).translate(x,y,z),col,top));
    box(7,7,6,0,1.41,0,0x827862,0xffebcb);
    box(7.45,.26,6.43,0,4.9,0,0x49362f,0x794533);
    parts.push(colorize(new THREE.ConeGeometry(5.47,2.1,4).rotateY(Math.PI/4)
      .scale(1,1,.86).translate(0,6.06,0),0xa24026,0xd97546));
    box(.81,2.2,.94,-1.85,5.96,1.17,0x97704d,0xffebd0);
    box(1,.25,1.1,-1.85,7.09,1.17,0x703627);
    for (let face=0;face<4;face++) {
      const wide=face%2===0, span=wide?3:3.5;
      for (const x of [-1.55,1.55]) {
        const pane=(w,h,y,z,lo,hi)=>parts.push(colorize(new THREE.PlaneGeometry(w,h)
          .translate(x,y,span+z).rotateY(face*Math.PI/2),lo,hi));
        pane(1.39,1.76,3.35,.038,0x4e4336,0x392b25);
        pane(.91,1.39,3.38,.087,face===0&&x<0?0xe79548:0x192737,0x6786a0);
        pane(1.55,.19,2.45,.089,0xbf996e,0xffedcc);
      }
    }
    box(1.48,2.3,.14,0,1.13,3.03,0x463327);
    box(3.42,4.91,3.87,3.28,.72,.34,0x9b805c,0xe1c79f);
    box(3.8,.31,4.28,3.35,3.23,.34,0x703323,0xcc663a);
    G.house=merge(parts);
  }
  {  // Street lamp: pole + arm + head (head emissive separately)
    const pole = colorize(new THREE.CylinderGeometry(0.09, 0.13, 8.5, 6).translate(0, 4.25, 0), 0x50555a);
    const arm = colorize(new THREE.BoxGeometry(0.1, 0.1, 2.2).translate(0, 8.4, 1.0), 0x50555a); G.lampPole = merge([pole, arm]);
    G.lampHead = new THREE.BoxGeometry(0.42, 0.14, 0.8).translate(0, 8.3, 2.0);
    // flat streak on the road, light foot at z = 0, tail running 16 m back (v = 1 at the foot)
    G.streak = new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2).translate(0, 0, -0.44);
  }
  G.building = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);  // City building (unit box, scaled per instance)
  G.trim = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);  // architectural trim (pilasters, parapets, ledges): plain unit boxes, tinted per instance
  G.roof = {};  // Blender rooftop kit (tools/blender/city.py)
  for (const k of ['roofTank', 'acUnit', 'acBank', 'antenna', 'stairHut', 'antennaBeacon']) {
    const g=propAsset(k),low=propAsset(k+'Skyline');
    if(g)G.roof[k]=g;
    if(low)G.lod[k]=low;
  }
  G.billboard = [0, 1, 2, 3].map((k) => {  // billboard panels facing local +x, one quadrant of the ad atlas each
    const g = new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2), uv = g.attributes.uv, qx = k % 2, qy = 1 - Math.floor(k / 2);
    for (let j = 0; j < uv.count; j++) uv.setXY(j, (uv.getX(j) + qx) / 2, (uv.getY(j) + qy) / 2);
    return g;
  });
  // Chevron sign
  G.signPost = colorize(new THREE.CylinderGeometry(0.05, 0.05, 1.4, 5).translate(0, 0.7, 0), 0x5a5e62); G.signPanel = new THREE.PlaneGeometry(0.9, 0.9).translate(0, 1.6, 0);
  _geos = G;
  return G;
}

let _mats = null;
export function propMaterials() {
  if (_mats) return _mats;
  const M = {};
  M.veg = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
  M.grove = new THREE.MeshLambertMaterial({vertexColors:true,color:0xeee8d8,alphaTest:.005,alphaToCoverage:true});
  M.grove.userData.noWear = true;
  M.grove.onBeforeCompile = sh => {
    sh.uniforms.sunAxis = {value:SUN_DIRECTION};
    const branch = 'varying vec3 vBranch; varying vec2 vAccess;\n';
    sh.vertexShader = branch+'uniform vec3 sunAxis; attribute vec4 treeLight;\n'+
      sh.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        vBranch=position;
        // Reconstruct the first azimuthal harmonic in each tree's local frame.
        vec2 dir=normalize(vec2(dot(sunAxis,normalize(instanceMatrix[0].xyz)),
                                dot(sunAxis,normalize(instanceMatrix[2].xyz))));
        float lit=clamp(treeLight.y + dot(dir, treeLight.zw*2.-1.),0.,1.);
        vAccess=treeLight.z>0. ? vec2(treeLight.x,lit) : vec2(.63,.68);
      `);
    sh.uniforms.uWearNoise={value:wearNoise};
    sh.fragmentShader = branch+NOISE+sh.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      float dist=length(vViewPosition);
      float tree=step(vColor.r,vColor.g);
      float lightTip=.55;
      if(dist<245.){
        vec3 q=vBranch*mix(vec3(25.,1.4,25.),vec3(4.8,7.5,4.8),tree);
        float d=wFbm(q);
        float detail=1.-smoothstep(57.,245.,dist);
        float rim=1.-abs(dot(normalize(vNormal),normalize(vViewPosition)));
        lightTip=mix(.55,smoothstep(.24,.79,d),detail);
        diffuseColor.rgb*=mix(1.,.59+.87*lightTip,detail);
        // Use continuous coverage for micro-gaps in the crown. Mipmapped
        // noise already attenuates sub-pixel detail on distant trees.
        float coverage=smoothstep(.244,.524,d-.099*rim);
        diffuseColor.a*=mix(1.,coverage,tree*detail);
      }
      diffuseColor.rgb*=mix(.49,1.,smoothstep(-.16,1.22,vBranch.y));
    `).replace('#include <alphatest_fragment>',`
      if(diffuseColor.a < alphaTest) discard;
    `).replace('#include <lights_fragment_end>',`
      #include <lights_fragment_end>
      // Green skylight reaches the inner canopy while the warm key
      // falls mostly on the outer shoots. Keep bark neutral.
      reflectedLight.indirectDiffuse *= (.77+.57*vAccess.x)*mix(vec3(1.),vec3(.89,1.08,1.12),tree);
      reflectedLight.directDiffuse *= .45+.93*vAccess.y;
      #if NUM_DIR_LIGHTS > 0
        // Diffuse transmission through the outer leaves in backlight.
        vec3 sun=directionalLights[0].direction;
        vec3 eye=normalize(vViewPosition);
        float back=pow(max(0.,dot(sun,-eye)),3.);
        float transmission=tree*(.23+.77*lightTip)*vAccess.y*(.056+.29*back);
        reflectedLight.indirectDiffuse+=directionalLights[0].color*diffuseColor.rgb*
          transmission*vec3(1.19,1.21,.44);
        // Broad return from the waxy upper leaf surface. This is a
        // crown of leaves at different angles, so avoid point glints.
        float sheen=max(0.,dot(normal,normalize(sun+eye+vec3(.0001))));
        reflectedLight.directDiffuse+=directionalLights[0].color*vec3(.91,1.,.71)*
          (.009*tree*lightTip*vAccess.y*pow(sheen,12.));
      #endif
    `);
  };
  M.veg.onBeforeCompile = (sh) => {
    sh.uniforms.leafFill = leafLight.fill;
    sh.fragmentShader = sh.fragmentShader .replace('#include <common>', '#include <common>\nuniform vec3 leafFill;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n        totalEmissiveRadiance += diffuseColor.rgb * leafFill * 2.5;');
  };
  M.veg.customProgramCacheKey = () => 'vegFill1';
  // rock: triplanar grain/crack detail in world space with a screen-space bump, and a lighter dusty top
  M.rock = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  {
    const rc = document.createElement('canvas'); rc.width = rc.height = 256; const rx = rc.getContext('2d'); rx.fillStyle = '#808080';
    rx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 260; i++) {
      const g = Math.floor(90 + hashf(i, 1, 90) * 80); rx.fillStyle = `rgba(${g},${g},${g},0.35)`; rx.beginPath();
      rx.ellipse(hashf(i, 2, 90) * 256, hashf(i, 3, 90) * 256, 6 + hashf(i, 4, 90) * 26, 4 + hashf(i, 5, 90) * 14, hashf(i, 6, 90) * 3.14, 0, 6.283); rx.fill();
    }
    rx.strokeStyle = 'rgba(30,30,30,0.7)';
    for (let i = 0; i < 18; i++) {
      rx.lineWidth = 1 + hashf(i, 7, 90) * 1.5; rx.beginPath(); let px = hashf(i, 8, 90) * 256; let py = hashf(i, 9, 90) * 256;
      rx.moveTo(px, py);
      for (let k = 0; k < 6; k++) { px += (hashf(i, k + 10, 90) - 0.5) * 50; py += (hashf(i, k + 20, 90) - 0.3) * 40; rx.lineTo(px, py); }
      rx.stroke();
    }
    const rt = new THREE.CanvasTexture(rc); rt.wrapS = rt.wrapT = THREE.RepeatWrapping; rt.anisotropy = 4;
    // photo-scanned rock face (CC0, Poly Haven): real cracks and grain, tinted by each rock's vertex colour
    const rp = detailTexture('rock_face_diff', 1024, { keepHue: 0.2, contrast: 1.25 });
    M.rock.onBeforeCompile = (sh) => {
      sh.uniforms.rockTex = { value: rt }; sh.uniforms.rockPhoto = { value: rp || rt }; sh.defines = sh.defines || {}; if (rp) sh.defines.ROCK_PHOTO = '';
      sh.vertexShader = sh.vertexShader .replace('#include <common>', '#include <common>\nvarying vec3 rkW;\nvarying vec3 rkN;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 rkP = vec4(transformed, 1.0);
          vec3 rkn = objectNormal;
          #ifdef USE_INSTANCING
            rkP = instanceMatrix * rkP;
            rkn = mat3(instanceMatrix) * rkn;
          #endif
          rkW = (modelMatrix * rkP).xyz;
          rkN = normalize(mat3(modelMatrix) * rkn);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D rockTex;\nuniform sampler2D rockPhoto;\nvarying vec3 rkW;\nvarying vec3 rkN;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec3 rkB = pow(abs(normalize(rkN)), vec3(4.0));
          rkB /= (rkB.x + rkB.y + rkB.z);
          vec3 rkQ = rkW * 0.2;
          float rkH = texture2D(rockTex, rkQ.zy).r * rkB.x + texture2D(rockTex, rkQ.xz).r * rkB.y + texture2D(rockTex, rkQ.xy).r * rkB.z;
          float rkH2 = texture2D(rockTex, rkQ.zx * 0.21 + 0.3).r;
          #ifdef ROCK_PHOTO
            vec3 rkP3 = rkW * 0.28;
            vec4 rkPh = texture2D(rockPhoto, rkP3.zy) * rkB.x + texture2D(rockPhoto, rkP3.xz) * rkB.y + texture2D(rockPhoto, rkP3.xy) * rkB.z;
            diffuseColor.rgb *= rkPh.rgb * 2.0;
            rkH = mix(rkH, rkPh.a, 0.7);
          #else
          diffuseColor.rgb *= 0.7 + 0.6 * rkH;
          #endif
          diffuseColor.rgb *= 0.8 + 0.45 * rkH2;
          float rkTop = smoothstep(0.55, 0.9, normalize(rkN).y) * smoothstep(0.35, 0.6, rkH);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.35 + 0.025, rkTop * 0.7);`);
    };
    M.rock.customProgramCacheKey = () => (rp ? 'rocktri3p' : 'rocktri2');
  }
  M.house = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, emissive: 0x000000 });
  M.lampPole = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.5 });
  M.lampHead = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffb764, emissiveIntensity: 4 });
  {
    const sc = canvas(64, 256), sx = sc.getContext('2d'), img = sx.createImageData(64, 256);
    for (let j = 0; j < 256; j++) {
      for (let i = 0; i < 64; i++) {
        const u = (i + 0.5) / 64 - 0.5, v = (j + 0.5) / 256;
        const across = Math.exp(-Math.pow(u / (0.12 + 0.16 * (1 - v)), 2));  // bright pool at the light's foot (v ~ 0.88), long soft tail towards the viewer (v -> 0)
        const along = Math.pow(Math.sin(Math.PI * Math.min(1, v / 0.9)), 0.7) * (0.35 + 0.65 * v) * (1 - Math.max(0, (v - 0.9) / 0.1));
        const flick = 0.75 + 0.25 * Math.sin(j * 0.9 + i * 0.13) * Math.sin(j * 0.31), a = Math.max(0, across * along * flick), o = (j * 64 + i) * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = Math.min(255, a * 255); img.data[o + 3] = 255;
      }
    }
    sx.putImageData(img, 0, 0); const st = canvasTexture(sc);
    M.streak = new THREE.MeshBasicMaterial({ map: st, color: new THREE.Color(3.4, 3.4, 3.4), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  const TW = 256, TH = 512, c = canvas(TW, TH), ctx = c.getContext('2d');  // building facade with window texture
  ctx.fillStyle = '#5a5e64'; ctx.fillRect(0, 0, TW, TH);  // mid-grey cladding (each building tints it via instance colour), so facades read as material, not void
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = `rgba(${hashf(i, 1, 1) > 0.5 ? '255,255,255' : '0,0,0'},${0.03 + hashf(i, 2, 1) * 0.05})`;
    ctx.fillRect(hashf(i, 3, 1) * TW, hashf(i, 4, 1) * TH, 1 + hashf(i, 5, 1) * 3, 1 + hashf(i, 6, 1) * 6);
  }
  const ec = canvas(TW, TH), ex = ec.getContext('2d'); ex.fillStyle = '#000'; ex.fillRect(0, 0, TW, TH);
  // floor slabs floor slabs: lit top edge, shadowed underside
  for (let y = 0; y < 16; y++) { ctx.fillStyle = '#787d84'; ctx.fillRect(0, y * 32 + 27, TW, 2); ctx.fillStyle = '#3a3e44'; ctx.fillRect(0, y * 32 + 29, TW, 3); }
  for (let y = 0; y < 16; y++) {
    // some floors are mostly occupied, most are sparse: lights cluster like real offices/flats
    const floorBusy = hashf(3, y, 11), p = floorBusy > 0.7 ? 0.85 : floorBusy > 0.4 ? 0.4 : 0.14;
    for (let x = 0; x < 8; x++) {
      const wx = x * 32 + 5, wy = y * 32 + 5;
      // dark glass with a faint sky reflection gradient
      const gr = ctx.createLinearGradient(0, wy, 0, wy + 20); gr.addColorStop(0, '#41566c'); gr.addColorStop(0.5, '#25313d'); gr.addColorStop(1, '#161c23');
      ctx.fillStyle = '#2a2d31'; ctx.fillRect(wx - 1, wy - 1, 24, 22); ctx.fillStyle = gr; ctx.fillRect(wx, wy, 22, 20);
      ctx.fillStyle = '#30343a'; ctx.fillRect(wx + 10, wy, 2, 20); ctx.fillStyle = '#8a8f96'; ctx.fillRect(wx - 1, wy + 20, 24, 1);  // mullion + sill
      if (hashf(x, y, 5) < p) {
        const warm = hashf(x, y, 6) > 0.18, b = 0.22 + 0.55 * Math.pow(hashf(x, y, 7), 1.6), tv = hashf(x, y, 12) > 0.9;
        const base = tv ? [120, 170, 255] : warm ? (hashf(x, y, 8) > 0.5 ? [255, 196, 128] : [255, 218, 166]) : [200, 216, 240];
        const lg = ex.createLinearGradient(0, wy, 0, wy + 20); lg.addColorStop(0, `rgba(${base},${b})`); lg.addColorStop(0.35, `rgba(${base},${b * 0.85})`);
        lg.addColorStop(1, `rgba(${base},${b * 0.35})`); ex.globalAlpha = 1; ex.fillStyle = lg; ex.fillRect(wx, wy, 22, 20);
        ex.fillStyle = 'rgba(0,0,0,0.85)';
        ex.fillRect(wx + 10, wy, 2, 20);  // mullion between the two panes
        const k = hashf(x, y, 9);  // curtain on one side, blind from the top, or furniture against the glass
        if (k > 0.7) ex.fillRect(hashf(x, y, 13) > 0.5 ? wx : wx + 16, wy, 6, 20); else if (k > 0.45) ex.fillRect(wx, wy, 22, 4 + Math.floor(hashf(x, y, 10) * 8));
        if (hashf(x, y, 14) > 0.6) ex.fillRect(wx + 2 + Math.floor(hashf(x, y, 15) * 10), wy + 14, 7, 6);
      }
    }
  }
  ex.globalAlpha = 1; const map = canvasTexture(c); map.wrapS = map.wrapT = THREE.RepeatWrapping; const emap = canvasTexture(ec);
  emap.wrapS = emap.wrapT = THREE.RepeatWrapping; const bldgParams = { map, emissiveMap: emap, emissive: 0xffffff, emissiveIntensity: 1.6, roughness: 0.62, metalness: 0.12 };
  M.building = new THREE.MeshStandardMaterial(bldgParams);
  const nightFill = (key, k) => (m) => {  // trim and rooftop kit: matte, with the same night fill as the facades so they do not go black
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.30, 0.22, 0.20) * ${k.toFixed(2)};`);
    };
    m.customProgramCacheKey = () => key;
    return m;
  };
  M.trim = nightFill('trimFill', 0.35)(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 }));
  M.roofKit = nightFill('roofKitFill', 0.7)(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.1 }));
  M.beacon = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.35, 0.2) }); M.buildingTop = new THREE.MeshStandardMaterial(bldgParams);
  // windows keep a constant real size (one cell = 3.4 m) whatever the building's scale; each building
  // shifts the pattern by whole cells so lit windows differ; roofs sample plain cladding
  // photo-scanned facade panels (CC0, Poly Haven): real joints, staining and panel variation on the cladding
  const facadeT = detailTexture('rectangular_facade_tiles_02_diff', 1024, { keepHue: 0.15, contrast: 1.1 });
  // Three reads the material defines when computing the program key,
  // before onBeforeCompile. Keep that key stable after the warm-up draw.
  if (facadeT) {
    M.building.defines.FACADE_PHOTO = '';
    M.buildingTop.defines.FACADE_PHOTO = '';
  }
  const bldgCompile = (isTop) => (sh) => {
    sh.uniforms.tFacade = { value: facadeT };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float bdH;\nvarying float bdTop;\nvarying float bdRoof;\nvarying float bdSeed;\nvarying float bdX;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        {
          vec3 bs = vec3(1.0);
          vec2 bo = vec2(0.0);
          #ifdef USE_INSTANCING
            bs = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
            vec2 tq = modelMatrix[3].xz + instanceMatrix[3].xz;
            bo = floor(fract(sin(vec2(dot(tq, vec2(12.9898, 78.233)), dot(tq, vec2(39.35, 11.13)))) * 43758.5453) * vec2(8.0, 16.0)) / vec2(8.0, 16.0);
          #endif
          vec3 lp = position * bs;
          bdH = lp.y;
          bdTop = bs.y;
          bdRoof = abs(normal.y);
          bdSeed = bo.x * 0.37 + bo.y * 0.91;
          bdX = abs(normal.x) > 0.5 ? (lp.z + 0.5 * bs.z) * sign(normal.x) : (lp.x + 0.5 * bs.x) * -sign(normal.z);
          vec2 bu = abs(normal.x) > 0.5 ? vec2(lp.z, lp.y) : vec2(lp.x, lp.y);
          bu = bu / vec2(27.2, 54.4) + bo;
          if (abs(normal.y) > 0.5) bu = vec2(0.998, 0.996);
          vMapUv = bu;
          vEmissiveMapUv = bu;
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tFacade;\nvarying float bdH;\nvarying float bdTop;\nvarying float bdRoof;\nvarying float bdSeed;\nvarying float bdX;\nfloat windowBand(float p,float width,float pixel){\n  vec2 ends=p+vec2(-.5,.5)*max(.0001,pixel);\n  vec2 area=floor(ends)*width+min(fract(ends),vec2(width));\n  return clamp((area.y-area.x)/max(.0001,pixel),0.,1.);\n}\nfloat bh21(vec2 p) { p = floor(p * 64.0 + 0.5) / 64.0; vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }')
      .replace('#include <map_fragment>', `#include <map_fragment>
        // facade style per building: classic punched windows, glass curtain wall, or ribbon windows
        float isTop = ${isTop ? '1.0' : '0.0'};
        float bStyle = fract(bdSeed * 5.77 + 0.41);
        float bWall = 1.0 - step(0.5, bdRoof);
        float glassF = step(bStyle, 0.36) * bWall;
        float ribbonF = step(0.36, bStyle) * step(bStyle, 0.6) * bWall;
        // Integrate mullions over a pixel before wrapping each bay.
        // Narrow rails retain continuous coverage down to the skyline.
        vec2 bay=vec2(bdX,bdH)/vec2(3.2,3.4);
        vec2 footprint=max(fwidth(bay),vec2(.0001));
        float vertical=windowBand(bay.x,.04,footprint.x)+windowBand(bay.x-.488,.024,footprint.x);
        float sill=windowBand(bay.y,.08,footprint.y);
        float gMull=1.-(1.-vertical)*(1.-sill);
        float rWin=windowBand(bay.y-.30,.54,footprint.y)*(1.-windowBand(bdX/1.25,.05,footprint.x*2.56));
        float readable=1.-smoothstep(.22,.96,max(footprint.x,footprint.y));
        #ifdef FACADE_PHOTO
          // 6 m panel tile, offset per building so neighbours do not line up
          vec3 fcd = texture2D(tFacade, vec2(bdX, bdH) / 6.0 + bdSeed * 3.7).rgb * 2.0;
          diffuseColor.rgb *= mix(vec3(1.0), fcd, bWall * 0.8);
        #endif
        vec3 bClad = diffuseColor.rgb;
        vec3 glassCol = mix(vec3(0.03, 0.05, 0.08), vec3(0.09, 0.12, 0.2), smoothstep(0.0, bdTop, bdH));
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(glassCol, bClad * 0.75, gMull), glassF);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(bClad * 1.05, glassCol, rWin), ribbonF);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          // the window texture only belongs to the classic style; the others light their own cells
          totalEmissiveRadiance *= 1.0 - glassF - ribbonF;
          vec2 cell = floor(bay);
          float floorBusy = bh21(vec2(cell.y, bdSeed * 91.0));
          float pLit = floorBusy > 0.75 ? 0.55 : floorBusy > 0.45 ? 0.22 : 0.05;
          float lit = step(bh21(cell + bdSeed * 37.0), pLit);
          vec3 lc = bh21(cell.yx + 3.1) > 0.25 ? vec3(1.0, 0.78, 0.5) : vec3(0.65, 0.78, 1.0);
          float lb = 0.35 + 0.8 * bh21(cell + 7.7);
          // Glazing returns more sky on oblique streets. Keep the frame
          // dark and recess the lit interior behind the top transom.
          float grazing=1.-clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.);
          float rise=smoothstep(.03,1.,bdH/max(bdTop,1.));
          vec3 skyRef=mix(vec3(.027,.041,.084),vec3(.17,.21,.38),rise);
          skyRef*=.24+.53*grazing*grazing;
          float recess=1.-.43*windowBand(bay.y-.86,.14,footprint.y);
          vec3 litBay=mix(vec3(.044,.036,.029),lc*lit*lb*.40*recess,readable);
          totalEmissiveRadiance += glassF * (1.0 - gMull) * (litBay + skyRef);
          vec2 rc = vec2(floor(bdX / 5.0), floor(bdH / 3.4));
          float rLit = step(bh21(rc + bdSeed * 53.0), pLit + 0.1);
          totalEmissiveRadiance += ribbonF * rWin * (mix(vec3(.099,.082,.065),lc*rLit*(.3+.7*bh21(rc+2.3))*.53,readable)+skyRef);
        }
        totalEmissiveRadiance += (1.0 - isTop) * diffuseColor.rgb * vec3(1.0, 0.7, 0.42) * 0.22 * exp(-bdH / 7.0);
        {
          // neon: a glowing strip along the roof edge and a shop-sign band at street level, colour per building
          float sd = fract(bdSeed * 7.31 + 0.17);
          vec3 neon = sd < 0.25 ? vec3(0.1, 0.75, 1.0) : sd < 0.5 ? vec3(1.0, 0.15, 0.65) : sd < 0.75 ? vec3(0.6, 0.28, 1.0) : vec3(1.0, 0.55, 0.15);
          vec3 neon2 = sd < 0.5 ? vec3(1.0, 0.5, 0.2) : vec3(0.15, 0.9, 0.85);
          float wall = 1.0 - step(0.5, bdRoof);
          float rim = smoothstep(bdTop - 0.75, bdTop - 0.55, bdH) * (1.0 - smoothstep(bdTop - 0.3, bdTop - 0.1, bdH));
          float shop = smoothstep(3.4, 3.55, bdH) * (1.0 - smoothstep(4.1, 4.25, bdH));
          // vertical blade sign near one corner, segmented like stacked letters
          float bx = abs(bdX - 2.4);
          float signTop = min(bdTop - 2.0, 15.0);
          float blade = (1.0 - smoothstep(0.35, 0.45, bx)) * smoothstep(6.0, 6.2, bdH) * (1.0 - smoothstep(signTop - 0.2, signTop, bdH));
          float seg = 1.-windowBand(bdH/1.6,.22,footprint.y*2.125);
          float edge = (1.0 - smoothstep(0.3, 0.36, bx)) > 0.0 && bx > 0.27 ? 1.0 : 0.0;
          vec3 signCol = sd < 0.5 ? vec3(1.0, 0.2, 0.55) : vec3(0.2, 0.85, 1.0);
          totalEmissiveRadiance += (1.0 - isTop) * wall * step(0.45, fract(bdSeed * 2.9 + 0.11)) * step(10.0, bdTop) * blade * signCol * (0.25 + 1.1 * seg + 0.7 * edge);
          float rimOn = step(0.35, fract(bdSeed * 3.7));
          float shopOn = step(0.4, fract(bdSeed * 5.3 + 0.3)) * (1.0 - isTop);
          totalEmissiveRadiance += wall * (neon * rim * rimOn * 2.0 + neon2 * shop * shopOn * 2.2);
          // night fill: cool sky bounce from above, warm street glow from below
          totalEmissiveRadiance += wall * diffuseColor.rgb * mix(vec3(0.34, 0.22, 0.16), vec3(0.14, 0.15, 0.3), smoothstep(0.0, 30.0, bdH));
          // coloured spill: the neon washes the facade around it, so walls read as lit surfaces, not voids
          totalEmissiveRadiance += wall * diffuseColor.rgb * (neon2 * shopOn * 0.9 * exp(-abs(bdH - 3.8) / 2.2) + neon * rimOn * 0.6 * exp(-(bdTop - bdH) / 4.0));
        }`);
  };
  M.building.onBeforeCompile = bldgCompile(false); M.buildingTop.onBeforeCompile = bldgCompile(true);
  M.building.customProgramCacheKey = () => 'bldgworlduv9' + (facadeT ? 'p' : ''); M.buildingTop.customProgramCacheKey = () => 'bldgworlduv9top' + (facadeT ? 'p' : '');
  {  // roadside billboards: a 2x2 atlas of invented brands, drawn once
    const S = 512, bc = document.createElement('canvas'); bc.width = bc.height = S * 2; const b = bc.getContext('2d');
    const ads = [
      { g: ['#ff2a8a', '#5a14c8'], t: '夜光', s: 'NIGHT GLOW', a: '#ffe0f4' }, { g: ['#12d6ff', '#1530b8'], t: '余晖', s: 'AFTERLIGHT', a: '#e0fbff' },
      { g: ['#ff8a1a', '#c8141e'], t: '拉面', s: 'RAMEN · 24H', a: '#fff1d6' }, { g: ['#18f0b0', '#0a5a8a'], t: 'NEON', s: '霓虹 · 89', a: '#e6fff6' },
    ];
    ads.forEach((ad, k) => {
      const ox = (k % 2) * S, oy = Math.floor(k / 2) * S, gr = b.createLinearGradient(ox, oy, ox + S, oy + S); gr.addColorStop(0, ad.g[0]);
      gr.addColorStop(1, ad.g[1]); b.fillStyle = gr; b.fillRect(ox, oy, S, S);
      b.save(); b.beginPath(); b.rect(ox, oy, S, S); b.clip();  // diagonal light bands and a soft disc for depth
      b.globalAlpha = 0.18; b.fillStyle = '#ffffff';
      for (let j = -2; j < 5; j++) {
        b.beginPath(); b.moveTo(ox + j * 150, oy + S); b.lineTo(ox + j * 150 + 60, oy + S); b.lineTo(ox + j * 150 + 260, oy);
        b.lineTo(ox + j * 150 + 200, oy); b.fill();
      }
      b.globalAlpha = 0.25; b.beginPath(); b.arc(ox + S * 0.78, oy + S * 0.3, S * 0.22, 0, Math.PI * 2); b.fill();
      b.restore(); b.globalAlpha = 1; b.textAlign = 'center'; b.textBaseline = 'middle';
      b.shadowColor = ad.a; b.shadowBlur = 30; b.fillStyle = '#ffffff'; b.font = `900 ${ad.t.length > 2 ? 150 : 200}px "Microsoft YaHei", "PingFang SC", sans-serif`;
      b.fillText(ad.t, ox + S / 2, oy + S * 0.44); b.shadowBlur = 12; b.font = '700 54px "Microsoft YaHei", sans-serif'; b.fillStyle = ad.a;
      b.fillText(ad.s, ox + S / 2, oy + S * 0.78); b.shadowBlur = 0;
      b.strokeStyle = 'rgba(255,255,255,0.9)'; b.lineWidth = 14; b.strokeRect(ox + 7, oy + 7, S - 14, S - 14);  // bright frame
    });
    const bt = canvasTexture(bc, true, 4); M.billboard = new THREE.MeshBasicMaterial({ map: bt, color: new THREE.Color(1.1, 1.1, 1.1) });
  }
  const cc = document.createElement('canvas'); cc.width = cc.height = 128; const cx = cc.getContext('2d'); cx.fillStyle = '#e8e3d6';  // chevron
  cx.fillRect(0, 0, 128, 128); cx.fillStyle = '#b3261e'; cx.beginPath(); cx.moveTo(28, 14);
  cx.lineTo(70, 14); cx.lineTo(108, 64); cx.lineTo(70, 114); cx.lineTo(28, 114);
  cx.lineTo(66, 64); cx.closePath(); cx.fill(); const ct = canvasTexture(cc);
  M.chevron = new THREE.MeshStandardMaterial({ map: ct, roughness: 0.5, emissive: 0xffffff, emissiveMap: ct, emissiveIntensity: 0.25, side: THREE.DoubleSide });
  M.signPost = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.4 }); _mats = M;
  return M;
}

const _bw = [0, 0, 0, 0], _s = {}, _flags = { hole: false };

function corridorClear(net, ctx, w, z, margin) {
  net.main.sample(z, _s); if (Math.abs(w) < net.main.half + net.main.shoulder + margin) return false;  // true if (w,z) is clear of all route corridors by margin
  for (const a of ctx.alts) {
    if (z < a.z0 - 10 || z > a.z1 + 10) continue;
    const wr = a.wAt(clamp(z, a.z0, a.z1)); if (Math.abs(w - wr) < a.half + a.shoulder + margin) return false;
  }
  return true;
}
// one building block (shader-painted box) plus real trim geometry and rooftop kit. local offset (lx across the road, lz along it) is rotated by the lot's yaw
const _trimCol = new THREE.Color();
function addBlock(batch, G, M, ci, i, x0, y0, z0, yaw, lx, lz, bw, bh, bd, tint, key, slot, noKit = false) {
  const c = Math.cos(yaw), s = Math.sin(yaw), at = (ax, az) => [x0 + c * (lx + ax) + s * (lz + az), z0 - s * (lx + ax) + c * (lz + az)], [x, z] = at(0, 0);
  batch.add(key, G.building, M[key], x, y0, z, yaw, bw, bh, bd, tint); const trim = _trimCol.set(tint).multiplyScalar(0.42).getHex();
  const cap = _trimCol.set(tint).multiplyScalar(0.6).getHex();
  const pw = 0.9;  // corner pilasters: break the box edge, catch light on two faces
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) { const [px, pz] = at(sx * bw / 2, sz * bd / 2); batch.add('trim', G.trim, M.trim, px, y0, pz, yaw, pw, bh, pw, trim); }
  }
  const ph = 1.1, t = 0.45;  // parapet with a projecting cornice
  for (const [ax, az, w, d] of [[0, bd / 2, bw + t, t], [0, -bd / 2, bw + t, t], [bw / 2, 0, t, bd + t], [-bw / 2, 0, t, bd + t]]) {
    const [px, pz] = at(ax, az); batch.add('trim', G.trim, M.trim, px, y0 + bh, pz, yaw, w, ph, d, cap);
    batch.add('trim', G.trim, M.trim, px, y0 + bh - 0.35, pz, yaw, w + (w > d ? 0.5 : 0.25), 0.35, d + (d > w ? 0.5 : 0.25), trim);
  }
  if (bh > 24 && hashf(ci, i, 150 + slot) < 0.65) {  // floor-band ledges every four storeys on taller blocks
    for (let y = 13.6; y < bh - 6; y += 13.6) {
      for (const [ax, az, w, d] of [[0, bd / 2, bw + 0.5, 0.5], [0, -bd / 2, bw + 0.5, 0.5], [bw / 2, 0, 0.5, bd + 0.5], [-bw / 2, 0, 0.5, bd + 0.5]]) {
        const [px, pz] = at(ax, az); batch.add('trim', G.trim, M.trim, px, y0 + y - 0.25, pz, yaw, w, 0.3, d, trim);
      }
    }
  }
  if (noKit || !G.roof.acUnit || bw < 10 || bd < 10) return;  // rooftop kit: stair hut, AC plant, a water tank on older blocks, a mast with a beacon on the tallest
  const roofY = y0 + bh, spot = (k) => at((hashf(ci, i, 160 + slot * 10 + k) - 0.5) * (bw - 7), (hashf(ci, i, 170 + slot * 10 + k) - 0.5) * (bd - 7));
  const r = hashf(ci, i, 180 + slot); let [px, pz] = spot(0); batch.add('stairHut', G.roof.stairHut, M.roofKit, px, roofY, pz, yaw, 1, 1, 1); [px, pz] = spot(1);
  batch.add(r < 0.5 ? 'acBank' : 'acUnit', r < 0.5 ? G.roof.acBank : G.roof.acUnit, M.roofKit, px, roofY, pz, yaw + (r < 0.25 ? Math.PI / 2 : 0), 1, 1, 1);
  if (bh < 40 && hashf(ci, i, 190 + slot) < 0.55) { [px, pz] = spot(2); batch.add('roofTank', G.roof.roofTank, M.roofKit, px, roofY, pz, yaw, 1, 1, 1); }
  if (bh > 34 && hashf(ci, i, 195 + slot) < 0.6) {
    [px, pz] = spot(3); const k = 0.8 + bh / 120; batch.add('antenna', G.roof.antenna, M.roofKit, px, roofY, pz, yaw, k, k, k);
    batch.add('beacon', G.roof.antennaBeacon, M.beacon, px, roofY, pz, yaw, k, k, k);
  } else if (hashf(ci, i, 197 + slot) < 0.6) { [px, pz] = spot(4); batch.add('acUnit', G.roof.acUnit, M.roofKit, px, roofY, pz, yaw + 0.3, 1, 1, 1); }
}
class InstanceBatch {
  constructor() { this.items = new Map(); }
  add(key, geo, mat, x, y, z, ry, sx, sy, sz, color) {
    let it = this.items.get(key);
    if (!it) { it = { geo, mat, list: [] }; this.items.set(key, it); }
    it.list.push([x, y, z, ry, sx, sy, sz, color]);
  }
  flush(objects, opts = {}) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3();
    const s = new THREE.Vector3(), col = new THREE.Color();
    for (const [key, it] of this.items) {
      const im = new THREE.InstancedMesh(it.geo, it.mat, it.list.length);
      // Keep window edges and roof trim aligned at the far end of the city.
      if (/^(building|trim|roof|acUnit|acBank|antenna|stairHut|beacon|billboard)/.test(key)) {
        im.position.set(Math.round(it.list[0][0]),0,Math.round(it.list[0][2]));
      }
      it.list.forEach((a, i) => {
        e.set(0, a[3], 0); q.setFromEuler(e); p.set(a[0], a[1], a[2]).sub(im.position); s.set(a[4], a[5], a[6]);
        m.compose(p, q, s); im.setMatrixAt(i, m); if (a[7] != null) im.setColorAt(i, col.set(a[7]));
      });
      im.computeBoundingSphere(); im.castShadow = !!(opts.shadow && opts.shadow[key]); im.receiveShadow = key !== 'lampHead';
      objects.push({ mesh: im, geo: null, key, hiGeo: it.geo, cast: im.castShadow });
    }
  }
}
// Scatter scenery for a chunk shared foliage light: sun direction in view space, sun colour and sky fill, set each frame by main
export const leafLight = { sunDir: { value: new THREE.Vector3(0, 0, -1) }, sunCol: { value: new THREE.Color(0, 0, 0) }, fill: { value: new THREE.Color(0, 0, 0) } };
export function* buildProps(ctxAll, z0, z1, objects, lampsOut) {
  const { net, terrain, ctx } = ctxAll, G = propGeometries(), M = propMaterials(), batch = new InstanceBatch();
  const ci = Math.round(z0 / 96), N = 340;
  const groves = new Groves(ci);
  // Windbreaks on the seaward bank. Vary the gaps to leave sightlines to the
  // harbour, and keep every trunk outside shoulders and junctions.
  for(const [z,w,size,kind] of [
    [58,-14,1.32,0],[72,-16,1.04,5],[182,-13,1.12,4],[202,-15,1.38,0],
    [305,-14,1.16,3],[398,-13,1.27,0],[415,-16,1.08,1],[508,-14,1.26,4],
    [555,-13,1.04,5],[564,-16,1.13,3],[712,-13,1.32,0],[731,-17,1.08,4],
    [869,-14,1.23,3],[883,-16,1.12,5],[1006,-14,1.31,0],[1139,-14,1.23,4],
  ]){
    if(z<z0||z>=z1||!corridorClear(net,ctx,w,z,3.5)||net.structureAt(0,z)||net.surfaceAt(z)) continue;
    const h=groundAt(terrain,net,w,z,ctx,_flags);
    net.main.sample(z,_s);
    if(!_flags.hole && Math.abs(h-_s.y)<2) groves.add(N+z,_s.x-w/_s.cos,h-.25,z,size,false,false,-w,kind);
  }
  for (let i = 0; i < N; i++) {
    if (i && i % 64 === 0) yield;
    const r1 = hashf(ci, i, 101), r2 = hashf(ci, i, 102), r3 = hashf(ci, i, 103), z = z0 + r1 * (z1 - z0);
    biomeWeights(z, _bw);
    let b = 0, acc = _bw[0]; const rb = hashf(ci, i, 104);  // pick biome by weighted random
    while (b < 3 && rb > acc) acc += _bw[++b];
    // lateral distribution: dense near road, sparse far
    const sideSign = r2 < 0.5 ? -1 : 1, dist = 19 + Math.pow(r3, 1.7) * 420, w = sideSign * dist; if (!corridorClear(net, ctx, w, z, 6.5)) continue;
    const h = groundAt(terrain, net, w, z, ctx, _flags); if (_flags.hole) continue;
    net.main.sample(z, _s); const x = _s.x - w / _s.cos; const ry = hashf(ci, i, 105) * 6.28; const sc = 0.75 + hashf(ci, i, 106) * 0.6;
    const dens = noise2(x / 140, z / 140, 7) * 0.5 + 0.5;
    if (b === 0) {
      if (h < 2.2) continue; // sea
      // Keep the bell tower visible from the start grid and clear the orbit camera.
      if (w<0 && z>3 && z<52 && dist<65 && hashf(ci,i,177)<0.68) continue;
      if (w>0 && dist<25 && z<44 && z>0) continue;
      // Open irregular windows onto the bay instead of lining both verges with trees.
      if (w < 0 && dist < 80 && noise2(x / 160, z / 90, 63) < 0.32 && hashf(ci, i, 193) < 0.83) continue; if (Math.abs(h - _s.y) > 60 && dist < 60) continue;
      const roll = hashf(ci, i, 107);
      if (w > 120 && dens > 0.62 && roll < 0.35) batch.add('house', G.house, M.house, x, h - 0.4, z, ry, sc, sc * (0.8 + roll), sc);
      else if (roll < 0.87) {
        const shrub = roll > 0.26 + 0.42 * dens;
        groves.add(i,x,h-(shrub ? 0.21 : 0.34),z,sc,shrub,false,dist);
      }
      else { const rv = Math.floor(hashf(ci, i, 130) * 3); batch.add('rock' + rv, G.rock[rv], M.rock, x, h - 0.3, z, ry, sc, sc, sc); }
    } else if (b === 1) {
      if (dist < 26 || (dist < 42 && hashf(ci, i, 119) < 0.6)) continue;  // keep a wider sunlit verge: a wall of trees right at the road edge swallows the frame
      const roll = hashf(ci, i, 107);
      if (roll < 0.90) groves.add(i,x,h-0.3,z,sc*1.2,roll>=0.78,true,dist);
      else { const rv = Math.floor(hashf(ci,i,130)*3); batch.add('rock'+rv,G.rock[rv],M.rock,x,h-0.3,z,ry,sc*1.15,sc,sc*1.1); }
    } else if (b === 2) {
      const roll = hashf(ci, i, 107);
      if (roll < 0.07 && dist > 26) {  // fewer, larger boulders: scattered small ones read as noise on the slopes
        // rock ledges: big flattened slabs half-buried in the slope, so the hillsides show real rock form
        const rv = Math.floor(hashf(ci, i, 134) * 3), k = 2.6 + hashf(ci, i, 135) * 2.4;
        batch.add('boulder' + rv, G.boulder[rv], M.rock, x, h - 0.9 * k, z, ry, sc * k * 1.4, sc * k * 0.8, sc * k);
        continue;
      }
      if (roll < 0.42) continue;
      if (roll < 0.62) batch.add('drybush', G.drybush, M.veg, x, h - 0.1, z, ry, sc, sc, sc);
      else if (roll < 0.74) {
        const kind = hashf(ci, i, 136);
        if (G.barrel && kind > 0.72) {
          const key = kind > 0.86 ? 'prickly' : 'barrel';  // low cacti in small clumps
          for (let c = 0; c < 3; c++) {
            const ox = (hashf(ci, i, 137 + c) - 0.5) * 3, oz = (hashf(ci, i, 140 + c) - 0.5) * 3, s2 = sc * (0.8 + hashf(ci, i, 143 + c) * 0.6);
            batch.add(key, G[key], M.veg, x + ox, h - 0.05, z + oz, ry + c * 2.1, s2, s2, s2);
          }
        } else {
          const cv = Math.floor(hashf(ci, i, 133) * 3);
          batch.add('cactus' + cv, G.cactus[cv], M.veg, x, h - 0.2, z, ry, sc * 0.9, sc * (0.8 + hashf(ci, i, 132) * 0.5), sc * 0.9);
        }
      }
      else { const rv = Math.floor(hashf(ci, i, 130) * 3); batch.add('boulder' + rv, G.boulder[rv], M.rock, x, h - 0.4, z, ry, sc, sc * (0.8 + hashf(ci, i, 131) * 0.5), sc); }
    } else {
      if (dist < 30 || dist > 340) continue;
      const roll = hashf(ci, i, 107);
      if (roll < 0.55) {
        const bw = 14 + hashf(ci, i, 108) * 22, bd = 14 + hashf(ci, i, 109) * 22, bh = 10 + Math.pow(hashf(ci, i, 110), 2) * (dist > 120 ? 80 : 35);
        const yaw = Math.atan2(_s.sin, _s.cos), tints = [0xc5cfda, 0x9aa4b0, 0xb8bec6, 0x7e8896, 0xdde2e8, 0xa8a49e];
        const tint = tints[Math.floor(hashf(ci, i, 111) * tints.length)];
        const tower = bh > 26 && hashf(ci, i, 141) < 0.7;  // massing: some lots are two joined blocks of different heights along the road
        if (hashf(ci, i, 147) < 0.35 && bd > 20) {
          const bh2 = bh * (0.4 + hashf(ci, i, 148) * 0.35); addBlock(batch, G, M, ci, i, x, h - 1, z, yaw, 0, -bd * 0.2, bw, bh, bd * 0.6, tint, 'building', 0, tower);
          addBlock(batch, G, M, ci, i, x, h - 1, z, yaw, -bw * 0.06, bd * 0.3, bw * 0.88, bh2, bd * 0.4, tint, 'building', 1);
        } else addBlock(batch, G, M, ci, i, x, h - 1, z, yaw, 0, 0, bw, bh, bd, tint, 'building', 0, tower);
        if (tower) {  // tall blocks step back into a narrower tower: breaks the flat-slab skyline
          const f = 0.55 + hashf(ci, i, 142) * 0.25;
          addBlock(batch, G, M, ci, i, x, h - 1 + bh + 1.1, z, yaw, 0, 0, bw * f, bh * (0.25 + hashf(ci, i, 143) * 0.35), bd * f, tint, 'buildingTop', 2);
        }
        if (bh > 16 && dist < 200 && hashf(ci, i, 144) < 0.55) {  // a lit billboard on the wall that faces the road
          const face = w > 0 ? 1 : -1, off = bw / 2 + 0.25, wid = Math.min(bd * 0.7, 15), hgt = wid * 0.62;
          const yc = h - 1 + Math.min(bh - hgt / 2 - 2.5, 8 + hgt / 2 + hashf(ci, i, 145) * 10), k = Math.floor(hashf(ci, i, 146) * 4);
          batch.add('billboard' + k, G.billboard[k], M.billboard, x + Math.cos(yaw) * face * off, yc, z - Math.sin(yaw) * face * off, yaw + (face < 0 ? Math.PI : 0), 1, hgt, wid);
        }
      } else if (roll < 0.7) groves.add(i,x,h-0.1,z,sc,true,false,dist);
    }
  }
  const step = 4;  // Street lamps: coast (sparse, right side) & city (both sides)
  for (let z = Math.ceil(z0 / step) * step; z < z1; z += step) {
    biomeWeights(z, _bw); const arc = net.main.arcAt(z); const cityW = _bw[3]; const coastW = _bw[0];
    const spacing = cityW > 0.5 ? 26 : coastW > 0.5 ? 64 : 0; if (!spacing) continue;
    const k = Math.floor(arc / spacing), kPrev = Math.floor(net.main.arcAt(z - step) / spacing); if (k === kPrev) continue;
    const sides = cityW > 0.5 ? (k % 2 ? [1] : [-1]) : [1];
    for (const side of sides) {
      const st = net.structureAt(0, z); if (st || net.surfaceAt(z)) continue;
      const rails = net.main.railAt(z); if (side > 0 && !rails[1]) continue; if (side < 0 && !rails[0]) continue;
      net.main.sample(z, _s); const l = side * (net.main.half + net.main.shoulder + 0.9); const x = _s.x + _s.nx * l; const zz = z + _s.nz * l;
      // arm points toward road: local +z of lamp geometry => direction -side*normal
      const yaw = Math.atan2(-side * _s.nx, -side * _s.nz); batch.add('lampPole', G.lampPole, M.lampPole, x, _s.y - 0.1, zz, yaw, 1, 1, 1);
      batch.add('lampHead', G.lampHead, M.lampHead, x, _s.y - 0.1, zz, yaw, 1, 1, 1);
      if (lampsOut) lampsOut.push(new THREE.Vector3(x - side * _s.nx * 2.0, _s.y + 8.1, zz - side * _s.nz * 2.0));
      if (cityW > 0.5) {
        const hd = Math.atan2(_s.sin, _s.cos); batch.add('streak', G.streak, M.streak, x - side * _s.nx * 2.2, _s.y + 0.03, zz - side * _s.nz * 2.2, hd, 2.2, 1, 26, 0xffa24a);
      }
    }
  }
  for (let z = Math.ceil(z0 / 9) * 9; z < z1; z += 9) {  // shop-neon reflections along the city kerbs
    biomeWeights(z, _bw); if (_bw[3] < 0.6 || hashf(z, 3, 71) > 0.5) continue; if (net.structureAt(0, z) || net.surfaceAt(z)) continue;
    net.main.sample(z, _s); const side = hashf(z, 4, 71) > 0.5 ? 1 : -1; const l = side * (net.main.half - 0.6 - hashf(z, 5, 71) * 1.6); const hd = Math.atan2(_s.sin, _s.cos);
    const pal = [0xff3aa0, 0x2ad8ff, 0x9a4dff, 0xff7a2a, 0x2affc8], c = pal[Math.floor(hashf(z, 6, 71) * pal.length)];
    batch.add('streak', G.streak, M.streak, _s.x + _s.nx * l, _s.y + 0.03, z + _s.nz * l, hd, 0.55 + hashf(z, 7, 71) * 0.5, 1, 22 + hashf(z, 8, 71) * 14, c);
  }
  yield;
  if(ctxAll.groundMesh)shadeGround(ctxAll.groundMesh,groves.trees,z0,z1);
  groves.flush(objects,M.grove);
  yield;
  if(ctxAll.groundMesh) yield* vergeSteps(ctxAll.groundMesh,ctxAll,z0,objects,corridorClear);
  batch.flush(objects, { shadow: { cactus0: true, cactus1: true, cactus2: true, house: true, lampPole: true, building: false } });
}

export function buildSigns(ctxAll, z0, z1, objects, landmarksOut) {  // Curve chevrons on outside of tight curves + fork gantries + scenic landmark
  const { net, ctx } = ctxAll, G = propGeometries(), M = propMaterials(), batch = new InstanceBatch();
  let lastK = 0;
  for (let z = Math.ceil(z0 / 3) * 3; z < z1; z += 3) {
    net.main.sample(z, _s); const k = _s.k;
    if (Math.abs(k) > 1 / 170 && !net.structureAt(0, z) && !net.surfaceAt(z)) {
      const arc = net.main.arcAt(z);
      if (Math.floor(arc / 18) !== Math.floor(net.main.arcAt(z - 3) / 18)) {
        // outside of curve: positive k means heading increases (turning toward +x = left of travel) -> outside is right side
        const side = k > 0 ? 1 : -1, rails = net.main.railAt(z);
        if ((side > 0 && rails[1]) || (side < 0 && rails[0])) {
          const l = side * (net.main.half + net.main.shoulder + 0.75), x = _s.x + _s.nx * l, zz = _s.z + _s.nz * l;
          const yaw = Math.atan2(-_s.sin, -_s.cos);  // panel faces oncoming driver: plane normal +z local -> rotate to face -tangent
          // arrow should point toward curve direction: texture points right(+x local). flip when turning left
          const sx = k > 0 ? -1 : 1; batch.add('signPost', G.signPost, M.signPost, x, _s.y + 0.6, zz, yaw, 1, 1, 1);
          batch.add('chevron', G.signPanel, M.chevron, x, _s.y + 0.6, zz, yaw, sx, 1, 1);
        }
      }
    }
    lastK = k;
  }
  batch.flush(objects, {});
  for (const f of ctx.alts.map((a) => a.fork)) {  // fork gantries
    for (const dz of [-360, -150]) { const zg = f.z0 + dz; if (zg < z0 || zg >= z1) continue; buildGantry(net, f, zg, objects); }
    if (f.type === 'scenic' && landmarksOut) { const zc = (f.z0 + f.z1) / 2; if (zc >= z0 && zc < z1) landmarksOut.push({ fork: f, z: zc }); }
  }
}

const ROUTE_COLORS = { main: '#1d5a3a', mountain: '#21508a', tunnel: '#8a5a12', construction: '#b4561a', scenic: '#6a4a2e', stunt: '#9a1f6a', speedway: '#1b5f9e' };
const _gantryTex = new Map();
function gantryTexture(f) {
  const key = f.type + f.side; if (_gantryTex.has(key)) return _gantryTex.get(key);
  const spec = ROUTE_SPECS[f.type], arrow = f.side > 0 ? '↗' : '↖';
  const tex = makeSignTexture(
    [{ text: `${f.side < 0 ? arrow + ' ' : ''}${spec.label}${f.side > 0 ? ' ' + arrow : ''}`, size: 78 }, { text: spec.risk, size: 38, bold: false },],
    { bg: ROUTE_COLORS[f.type], w: 512, h: 220 },
  );
  _gantryTex.set(key, tex);
  return tex;
}
let _mainTex = null;
function mainTexture() {
  if (!_mainTex) _mainTex = makeSignTexture([{ text: '↑ 主路', size: 78 }, { text: ROUTE_SPECS.main.risk, size: 38, bold: false }], { bg: ROUTE_COLORS.main, w: 512, h: 220 });
  return _mainTex;
}
const _gantryGeo = {};
function buildGantry(net, f, z, objects) {
  net.main.sample(z, _s); const W = net.main.half + net.main.shoulder + 0.8; const grp = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x6a6f74, metalness: 0.6, roughness: 0.45 });
  const legG = new THREE.CylinderGeometry(0.16, 0.2, 7.2, 8).translate(0, 3.6, 0), beamG = new THREE.BoxGeometry(W * 2, 0.35, 0.35).translate(0, 6.8, 0);
  const l1 = new THREE.Mesh(legG, mat); l1.position.x = -W; const l2 = new THREE.Mesh(legG, mat); l2.position.x = W;
  const beam = new THREE.Mesh(beamG, mat); grp.add(l1, l2, beam); const pg = new THREE.PlaneGeometry(5.6, 2.4);
  const mkPanel = (tex, x) => {
    const m = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.45, roughness: 0.5 }), p = new THREE.Mesh(pg, m);
    p.position.set(x, 6.2, -0.25); p.rotation.y = Math.PI; // face oncoming (-z local)
    return p;
  };
  // local x = right normal => world: we set basis so +x local = right side of travel local +x = left of travel (basis below), so a right-side fork sits at negative x
  grp.add(mkPanel(gantryTexture(f), -f.side * (W * 0.5))); grp.add(mkPanel(mainTexture(), f.side * (W * 0.35))); const m = new THREE.Matrix4();
  m.makeBasis(new THREE.Vector3(-_s.nx, 0, -_s.nz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(_s.sin, 0, _s.cos)); m.setPosition(_s.x, _s.y, _s.z); grp.applyMatrix4(m);
  grp.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  objects.push({ mesh: grp, geo: null, group: true, disposeMats: true });
}
// Low-detail geometry for an instanced prop key, or null when that prop has no LOD.
export function lodGeometry(key) { return propGeometries().lod[key] || null; }
