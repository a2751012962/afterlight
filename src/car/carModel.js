import { projectorGlass, receiveHeadlights } from '../render/headlights.js';
// Procedural original mid-engine GT ("Aurora GT"): lofted body, glasshouse, wheels, lights.
import { canvas, canvasTex as drawTexture, canvasTexture } from '../render/canvas.js';
import * as THREE from 'three';
import { CAR_DIMS } from './dimensions.js';
import { carAsset } from './carAsset.js';
import finish from './finish.json' with { type: 'json' };
import { cockpit } from './cockpit.js';
import { fitGT } from './gtDetails.js';
import { useRoadEnv, releaseRoadEnv } from '../render/carEnv.js';
import { bindProbe } from '../render/paintProbe.js';
import * as BGU from 'three/addons/utils/BufferGeometryUtils.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { smoothstep, clamp } from '../util.js';

export { CAR_DIMS };
const bump = (z, c, r) => Math.exp(-(((z - c) / r) ** 2));
// ---- body shape functions (car local: +z forward, +x left, y up) ----
function W(z) {
  let w = 0.915 + 0.065 * bump(z, 1.36, 0.5) + 0.085 * bump(z, -1.28, 0.62); w *= 1 - 0.3 * Math.pow(smoothstep(1.78, 2.28, z), 1.6);
  // round the nose corners in plan view so the front reads as a curved bumper, not a flat slab
  w *= Math.sqrt(1 - 0.62 * Math.pow(smoothstep(2.02, 2.28, z), 2)); w *= 1 - 0.08 * smoothstep(-1.9, -2.28, z);
  return w;
}
function sill(z) { return 0.16 + 0.05 * smoothstep(1.9, 2.28, z) + 0.12 * smoothstep(-1.95, -2.28, z); }
const RA = 0.395;
function bottom(z) {
  let y = sill(z);
  for (const zw of [CAR_DIMS.zFront, CAR_DIMS.zRear]) { const dz = z - zw; if (Math.abs(dz) < RA) y = Math.max(y, CAR_DIMS.wheelR + Math.sqrt(RA * RA - dz * dz)); }
  return y;
}
const ramp = (a, b, z) => { const t = clamp((z - a) / (b - a), 0, 1); return 1 - (1 - t) * (1 - t); };  // ease-out ramp: steep at a, flat at b
function belt(z) {
  // fender peak / shoulder line: a straight wedge up from the nose blade, a dip over the door, then the rear haunch rising over the engine
  let y = 0.5 + 0.29 * ramp(2.28, 1.4, z); y -= 0.035 * bump(z, 0.35, 0.5); y += 0.14 * smoothstep(0.1, -1.1, z); y -= 0.07 * smoothstep(-1.7, -2.28, z);
  return y;
}
function crown(z) {
  // centre-line top: a flat hood sitting in a valley between the fender peaks, engine deck behind
  const hood = 0.47 + 0.24 * ramp(2.28, 0.75, z), deck = 0.9 - 0.05 * smoothstep(-1.7, -2.28, z); let y = z > 0.55 ? hood : hood + (deck - hood) * smoothstep(0.55, 0.0, z);
  const tub = smoothstep(0.7, 0.5, z) * smoothstep(-0.78, -0.6, z);  // open cockpit tub under the glasshouse (scuttle at the windscreen, bulkhead behind the seats)
  return y + (0.4 - y) * tub;
}
const ridge = (z) => 0.03 * smoothstep(2.26, 1.75, z) * smoothstep(0.55, 0.85, z);  // raised hood power lines (height above the hood floor)
const scallop = (z) => smoothstep(0.8, 0.25, z) * smoothstep(-1.08, -0.72, z);  // side scallop: the lower flank is pulled in from the door back to the rear arch
function roofY(z) {
  if (z > 0.62) return belt(z); if (z > -0.02) return belt(0.62) + (1.14 - belt(0.62)) * Math.pow(smoothstep(0.62, -0.02, z), 0.85);
  if (z > -0.62) return 1.14 - 0.015 * smoothstep(-0.02, -0.62, z);
  const t = smoothstep(-0.62, -1.78, z);
  return 1.125 + (belt(-1.78) + 0.01 - 1.125) * Math.pow(t, 1.15);
}

const charY = (z) => 0.44 + 0.17 * smoothstep(0.6, -1.05, z);  // waist character blade: low behind the front wheel, sweeping up into the rear haunch
function bodyProfile(z) {
  // right half from bottom centre to top centre: array of [x,y]. A point listed twice is a hard
  // crease: the zero-width strip between the copies splits the smoothed normals there.
  const w = W(z), y0 = bottom(z), y1 = Math.max(belt(z), y0 + 0.04), yt = Math.max(crown(z), Math.min(y0 + 0.02, 0.4));
  const h = y1 - y0, sb = Math.min(y0, sill(z)), sc = scallop(z), r = ridge(z);
  const yc = clamp(charY(z), y0 + h * 0.3, y1 - h * 0.25), ys = y0 + Math.min(0.06, h * 0.2), ym = y1 + (yt - y1) * 0.55;
  return [
    [0, sb + 0.005], [w * 0.6, sb], [w - 0.075, y0],
    // sill crease: the skirt below, the flank above
    [w - 0.04, ys], [w - 0.04, ys], [w - 0.014 - 0.1 * sc, ys + (yc - ys) * 0.45], [w - 0.004 - 0.035 * sc, ys + (yc - ys) * 0.86],
    [w, yc], [w, yc], [w - 0.03, yc + (y1 - yc) * 0.45],  // sharp waist blade
    [w - 0.036, y1 - 0.004], [w - 0.036, y1 - 0.004], [w - 0.11, y1 + 0.006],  // shoulder crease and fender peak
    [w * 0.66, ym], [w * 0.66, ym],  // fender / hood valley crease
    [w * 0.38, yt + r], [w * 0.38, yt + r], [w * 0.17, yt + r * 0.5], [0, yt],  // hood power line
  ];
}
// Refine a crease-marked profile into smooth curved panels: each run between hard creases is
// resampled with Catmull-Rom (straight two-point runs get a slight outward crown), so the clear
// coat shows continuous gradients instead of flat bands. Crease indices come from a reference station so the point count stays the same at every station.
const _creaseCuts = new Map();
function refineProfile(fn, n = 3, crown = 0.07) {
  if (!_creaseCuts.has(fn)) {
    const ref = fn(0), cuts = [];
    for (let i = 0; i < ref.length - 1; i++) if (ref[i][0] === ref[i + 1][0] && ref[i][1] === ref[i + 1][1]) cuts.push(i);
    _creaseCuts.set(fn, cuts);
  }
  const cuts = _creaseCuts.get(fn);
  return (z) => {
    const prof = fn(z), runs = []; let start = 0;
    for (const c of cuts) { runs.push(prof.slice(start, c + 1)); start = c + 1; }
    runs.push(prof.slice(start)); const out = []; const last = prof.length - 1;
    runs.forEach((run, ri) => {
      const gi = ri === 0 ? 0 : cuts[ri - 1] + 1;
      for (let k = 0; k < run.length - 1; k++) {
        const p1 = run[k], p2 = run[k + 1]; out.push(p1);
        if (run.length === 2) {
          const dx = p2[0] - p1[0], dy = p2[1] - p1[1], mx = (p1[0] + p2[0]) / 2 + dy * crown, my = (p1[1] + p2[1]) / 2 - dx * crown;
          for (let j = 1; j < n; j++) {
            const t = j / n, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
            out.push([a * p1[0] + b * mx + c * p2[0], a * p1[1] + b * my + c * p2[1]]);
          }
          continue;
        }
        // neighbours inside the run; at the centre line mirror across x = 0 for a level tangent
        let p0 = run[k - 1]; if (!p0) p0 = gi + k === 0 && p1[0] === 0 ? [-p2[0], p2[1]] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
        let p3 = run[k + 2]; if (!p3) p3 = gi + k + 1 === last && p2[0] === 0 ? [-p1[0], p1[1]] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
        for (let j = 1; j < n; j++) {
          const t = j / n, t2 = t * t, t3 = t2 * t, cr = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
          out.push([Math.max(0, cr(p0[0], p1[0], p2[0], p3[0])), cr(p0[1], p1[1], p2[1], p3[1])]);
        }
      }
      out.push(run[run.length - 1]);
    });
    return out;
  };
}
const bodyProfileSmooth = refineProfile(bodyProfile);

function glassProfile(z) {
  const y1 = belt(z), yr = Math.max(roofY(z), y1 + 0.001), wb = W(z) - 0.15, h = yr - y1;
  const wr = 0.56 + 0.08 * smoothstep(-0.7, -1.7, z);
  return [
    [0, y1 - 0.06], [wb, y1 - 0.01], [wb - 0.05, y1 + h * 0.3], [wr + (wb - wr) * 0.28, y1 + h * 0.75], [wr, yr - Math.min(0.06, h * 0.3)],
    [wr * 0.55, yr - Math.min(0.012, h * 0.1)], [0, yr],
  ];
}

function loft(stations, profileFn, opts = {}) {
  const rows = [], pos = [];
  for (const z of stations) {
    const prof = profileFn(z), row = [];
    const full = [];  // left side (mirror) reversed then right side
    for (let i = prof.length - 1; i >= 0; i--) full.push([-prof[i][0], prof[i][1]]);
    for (let i = 1; i < prof.length; i++) full.push([prof[i][0], prof[i][1]]);
    rows.push(full);  // note: full goes top-centre(left mirror reversed) ... wraps; we use right then left
  }
  const np = rows[0].length, verts = [];
  for (let s = 0; s < stations.length; s++) for (const p of rows[s]) verts.push(p[0], p[1], stations[s]);
  const idx = [], groups = opts.groupFn ? [[], []] : null;
  for (let s = 0; s < stations.length - 1; s++) {
    for (let i = 0; i < np - 1; i++) {
      const a = s * np + i, b = a + 1, c = a + np, d = c + 1;
      const tri = [a, b, c, b, d, c]; if (opts.flip) tri.reverse();
      if (groups) {
        const zc = (stations[s] + stations[s + 1]) / 2, p0 = rows[s][i], p1 = rows[s][i + 1], g = opts.groupFn(zc, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2);
        groups[g].push(...tri);
      } else idx.push(...tri);
    }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  if (groups) { geo.setIndex([...groups[0], ...groups[1]]); geo.addGroup(0, groups[0].length, 0); geo.addGroup(groups[0].length, groups[1].length, 1); } else geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, rows, np };
}

// Road mirrors and shadows need the outline, not every panel and wheel spoke.
let silhouette;
export function rivalSilhouette() {
  if (silhouette) return silhouette;
  const end = CAR_DIMS.length / 2;
  const stations = Array.from({ length: 33 }, (_, i) => -end * Math.cos(i * Math.PI / 32));
  const { geo, rows } = loft(stations, z => {
    const w = W(z), y = belt(z), base = sill(z);
    const top = z > -1.8 && z < 0.66 ? Math.max(y, roofY(z)) : y;
    return [[0, base], [w * 0.94, base], [w, y * 0.74], [w * 0.93, y], [w * 0.78, y],
      [w * 0.59, top], [0, top]];
  });
  silhouette = BGU.mergeGeometries([geo, capFan(rows.at(-1), end, 1), capFan(rows[0], -end, -1)]);
  return silhouette;
}

function capFan(row, z, facing) {
  const verts = []; let cx = 0; let cy = 0;  // triangle fan cap for an end station; facing +1 = normal +z
  for (const p of row) { cx += p[0]; cy += p[1]; }
  cx /= row.length; cy /= row.length; verts.push(cx, cy, z);
  for (const p of row) verts.push(p[0], p[1], z);
  const idx = [];
  for (let i = 1; i < row.length; i++) { if (facing > 0) idx.push(0, i, i + 1); else idx.push(0, i + 1, i); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// Project a decal onto `mesh` where a ray from target+offset towards target meets it, oriented to the surface there (decal u = up x normal, v = up along the surface).
const _rc = new THREE.Raycaster();
function decalOn(mesh, target, offset, size, up = new THREE.Vector3(0, 1, 0)) {
  const from = target.clone().add(offset); _rc.set(from, target.clone().sub(from).normalize()); _rc.far = offset.length() * 2; const hit = _rc.intersectObject(mesh, false)[0];
  if (!hit) return null;
  const n = hit.face.normal.clone().transformDirection(mesh.matrixWorld), m = new THREE.Matrix4().lookAt(hit.point.clone().add(n), hit.point, up);
  return new DecalGeometry(mesh, hit.point, new THREE.Euler().setFromRotationMatrix(m), size);
}
function mirrorX(g) {  // mirror a non-indexed geometry across x = 0, keeping uvs (the texture mirrors with it) and winding
  const m = g.clone(), p = m.attributes.position, n = m.attributes.normal;
  for (let i = 0; i < p.count; i++) { p.setX(i, -p.getX(i)); if (n) n.setX(i, -n.getX(i)); }
  for (const a of Object.values(m.attributes)) {
    const k = a.itemSize;
    for (let i = 0; i < a.count; i += 3) {
      for (let c = 0; c < k; c++) { const t = a.array[(i + 1) * k + c]; a.array[(i + 1) * k + c] = a.array[(i + 2) * k + c]; a.array[(i + 2) * k + c] = t; }
    }
  }
  return m;
}
function caliperGeometry(ca) {  // brake caliper: a bevelled annular segment hugging the disc edge, centred at angle `ca` (shape space)
  const ri = 0.135, ro = 0.214, sh = new THREE.Shape(); sh.absarc(0, 0, ro, ca - 0.42, ca + 0.42, false);
  sh.absarc(0, 0, ri, ca + 0.42, ca - 0.42, true); sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.046, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 3, curveSegments: 12 });
  g.translate(0, 0, -0.023); g.rotateY(Math.PI / 2);
  return g;
}
// One spoke along +Y from the hub to the rim: a faceted, diamond-cut bar (a central ridge with two
// angled face facets, small bevels and dark flanks), tapered and dished toward the hub.
// Non-indexed so every facet keeps its own flat normal: crisp machined edges catch the light.
function spokeGeometry(rimR) {
  const r0 = 0.075, r1 = rimR * 0.97;
  const ring = [[-1, 0], [-0.78, 0.55], [0, 1], [0.78, 0.55], [1, 0], [0.88, -1], [-0.88, -1]];  // cross-section ring: [across (x halfwidth units), out (+ toward the face)]
  // two-tone, per facet: gunmetal crowned face, bright diamond-cut bevels along both edges, dark flanks (a uniform bright face read as a flat white slab)
  const toneF = [1.0, 0.3, 0.3, 1.0, 0.1, 0.06, 0.1];
  // smooth analytic normals across the crowned face (no flat-shaded facets), [across, out]
  const rn = [[-0.92, 0.38], [0, 1], [0, 1], [0, 1], [0.92, 0.38], [0.92, -0.38], [-0.92, -0.38]], L = 6, pos = [], col = [];
  const nor = [];
  const at = (t, k) => {
    const hwid = 0.011 + 0.008 * t, [u, o] = ring[k], out = o >= 0 ? o * 0.013 : o * 0.02, y = r0 + (r1 - r0) * t;
    return [out - (1 - t) * 0.05, y, u * hwid];
  };
  for (let i = 0; i < L; i++) {
    const t0 = i / L, t1 = (i + 1) / L;
    for (let k = 0; k < ring.length; k++) {
      const k1 = (k + 1) % ring.length, A = at(t0, k), B = at(t0, k1), C = at(t1, k), D = at(t1, k1), ks = [k, k, k1, k1, k, k1];
      [A, C, B, B, C, D].forEach((v, j) => { pos.push(...v); col.push(toneF[k], toneF[k], toneF[k] * 1.05); const [na, no] = rn[ks[j]]; nor.push(no, 0, na); });
    }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  // winding: the ridge facet must face +x for front-face culling
  const p = geo.attributes.position, e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3();
  const i0 = 2 * 6; // first triangle of the ridge facet (k = 1)
  e1.fromBufferAttribute(p, i0 + 1).sub(new THREE.Vector3().fromBufferAttribute(p, i0)); e2.fromBufferAttribute(p, i0 + 2).sub(new THREE.Vector3().fromBufferAttribute(p, i0));
  fn.crossVectors(e1, e2);
  if (fn.x < 0) {
    for (let i = 0; i < p.count; i += 3) {
      for (const a of [p, geo.attributes.color, geo.attributes.normal]) {
        const k = a.itemSize;
        for (let c = 0; c < k; c++) { const t = a.array[(i + 1) * k + c]; a.array[(i + 1) * k + c] = a.array[(i + 2) * k + c]; a.array[(i + 2) * k + c] = t; }
      }
    }
  }
  return geo;
}

// At a silhouette the pixel centre may lie outside the narrow facet that
// covered an MSAA sample. Interpolate its normal inside the actual triangle.
export function sampleCoveredNormals(shader) {
  for (const stage of ['vertex', 'fragment']) {
    const name = 'normal_pars_' + stage;
    const source = THREE.ShaderChunk[name].replace('varying vec3 vNormal;', 'centroid varying vec3 vNormal;');
    shader[stage+'Shader'] = shader[stage+'Shader'].replace('#include <'+name+'>', source);
  }
}

// All cars use the same two axle widths and share both levels of moulding.
const wheelCasings = new Map();
function makeTyre(width, material) {
  if (!wheelCasings.has(width)) {
    wheelCasings.set(width, [tyreCasing(width),tyreCasing(width,true)].map(g=>g.rotateZ(Math.PI/2)));
  }
  const levels = new THREE.LOD();
  wheelCasings.get(width).forEach((geometry,i)=>{
    const mesh = new THREE.Mesh(geometry,material);
    mesh.castShadow = true;
    mesh.userData.shared = true;
    mesh.visible = i === 0;
    levels.addLevel(mesh, i === 0 ? 0 : 5.6, .12);
  });
  return levels;
}

const rims = new Map();
export function forgedRim(width) {
  if (rims.has(width)) return rims.get(width);
  // The lathe's +Y axis becomes +X. Starting at the bead and walking
  // inwards keeps the machined face visible from outside the car.
  const radius=CAR_DIMS.wheelR*.68;
  const profile=[
    [.002,.67,.30],[.004,.88,.54],[.002,.922,.91],[-.001,.934,.85],
    [-.005,.930,.76],[-.008,.898,.58],[-.014,.881,.51],
    [-.018,.842,.75],[-.020,.794,.65],[-.021,.65,.26],
  ];
  const lathe=new THREE.LatheGeometry(profile.map(([dr,x])=>
    new THREE.Vector2(radius+dr,width*.5*x)),128).rotateZ(-Math.PI/2);
  const colors=[];
  for(let i=0;i<lathe.attributes.position.count;i++){
    const tone=profile[i%profile.length][2];
    colors.push(tone,tone,tone);
  }
  lathe.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  lathe.deleteAttribute('uv');
  rims.set(width,lathe);
  return lathe;
}

// The front and rear wheel dimensions are common to the entire field.
const hardware = new Map();
function wheelHardware(width) {
  if (hardware.has(width)) return hardware.get(width);
  const hw=width/2, rimR=CAR_DIMS.wheelR*.68;
  const nutGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.03, 6).rotateZ(Math.PI / 2);
  const brightwork = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 5;
    brightwork.push(nutGeo.clone().translate(hw * 0.44, Math.cos(a) * 0.056, Math.sin(a) * 0.056));
  }
  brightwork.push(new THREE.CylinderGeometry(0.03, 0.036, 0.03, 24).rotateZ(Math.PI / 2).translate(hw*.44,0,0));
  const parts = {
    barrel: new THREE.CylinderGeometry(rimR-.004, rimR-.004, hw*1.5, 32, 1, true).rotateZ(Math.PI/2),
    back: new THREE.CircleGeometry(rimR, 28).rotateY(Math.PI/2),
    spoke: spokeGeometry(rimR),
    hub: new THREE.CylinderGeometry(.08, .092, .04, 32).rotateZ(Math.PI/2),
    badge: new THREE.CircleGeometry(.021, 20).rotateY(Math.PI/2),
    cap: BGU.mergeGeometries(brightwork),
  };
  hardware.set(width,parts);
  return parts;
}

function makeWheel(mats, width) {
  const parts=wheelHardware(width);
  const R = CAR_DIMS.wheelR, g = new THREE.Group();
  const hw = width / 2, rimR = R * 0.68;  // tyre: lathe profile around Y, then rotate so axis = X
  g.add(makeTyre(width,mats.tyre));
  // rim barrel + face open rim barrel (inside wall) so the brake disc shows between the spokes
  const barrel = new THREE.Mesh(parts.barrel, mats.rimBarrel || mats.rimDark);
  barrel.position.x = -hw * 0.1; g.add(barrel);
  const back = new THREE.Mesh(parts.back, mats.trim); back.position.x = -hw * 0.8; g.add(back);
  const spokes = new THREE.Group(), spokeGeo = parts.spoke;  // five twin spokes: tapered, bevelled (so edges catch highlights) and dished toward the hub
  if (!mats.spoke) {
    // machined face: slightly less than pure metal with a broader lobe, so it reads bright even where the reflected environment is dark
    mats.spoke = new THREE.MeshStandardMaterial({ color: 0xeef0f4, metalness: 0.82, roughness: 0.26, envMapIntensity: 2.4, vertexColors: true });
    mats.spoke.onBeforeCompile = sampleCoveredNormals;
  }
  const spokeMesh = new THREE.InstancedMesh(spokeGeo, mats.spoke, 10), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < 10; i++) {
    const a = (Math.floor(i / 2) / 5) * Math.PI * 2 + (i % 2 ? 0.16 : -0.16); e.set(a, 0, 0); q.setFromEuler(e);
    m4.compose(new THREE.Vector3(hw * 0.66, 0, 0), q, new THREE.Vector3(1, 1, 1)); spokeMesh.setMatrixAt(i, m4);
  }
  spokeMesh.castShadow = true; spokes.add(spokeMesh);
  // hub: recessed centre with five lug nuts and a centre cap
  if (!mats.hub) mats.hub = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.7, roughness: 0.3, envMapIntensity: 1.6 });
  const hub = new THREE.Mesh(parts.hub, mats.hub); hub.position.x = hw * 0.36; spokes.add(hub);
  const emb = new THREE.Mesh(parts.badge, mats.caliper); emb.position.x = hw * 0.44 + 0.0155; spokes.add(emb);
  const lip = new THREE.Mesh(forgedRim(width),mats.rim);
  spokes.add(new THREE.Mesh(parts.cap,mats.chrome));
  g.add(spokes, lip);
  g.userData.spokes = spokes;
  // brake disc + caliper (caliper does not spin -> added to hub by caller)
  const disc = new THREE.Mesh(brakeRotor(rimR*.82), mats.disc);
  disc.position.x = hw * 0.2;
  disc.userData.noRefl = true;
  g.add(disc);
  g.traverse(o => { if (o.isMesh) o.userData.shared=true; });
  return g;
}
// Metallic paint: perturb only the base-layer normal with a fine object-space cell noise (the flakes),
// so the clear coat (which three.js shades with the unperturbed normal) stays glassy on top. The sparkle fades out with view distance so it never shimmers on far cars.
// shared rim-light colour for every car body (set each frame from the sky), so cars stand out from dark scenery
export const carRim = { value: new THREE.Color(0.35, 0.4, 0.55) };
// Reduce the broad sky reflection on the road. The garage uses its own studio lighting.
export const carFx = { value: 1 };
export function addPaintFlakes(mat, scale = 260, amount = 0.015) {
  mat.onBeforeCompile = (sh) => {
    sampleCoveredNormals(sh);
    bindProbe(sh);
    sh.fragmentShader=sh.fragmentShader.replace('#include <shadowmap_pars_fragment>',
      '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>');
    sh.uniforms.flakeScale = { value: scale }; sh.uniforms.flakeAmount = { value: amount }; sh.uniforms.rimCol = carRim; sh.uniforms.carFx = carFx;
    sh.vertexShader = sh.vertexShader .replace('#include <common>', '#include <common>\nvarying vec3 vFlakeP, panelAxis;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlakeP = transformed; panelAxis = normalMatrix * vec3(.46,.63,.62);');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <opaque_fragment>',
        `{
          // inside of the open cockpit tub: painted interior walls mirrored the studio strips as a
          // white zebra; render them as a dark, matte interior instead
          vec3 q = vFlakeP;
          float tubM = (1.0 - smoothstep(0.62, 0.74, abs(q.x))) * smoothstep(0.3, 0.38, q.y) * (1.0 - smoothstep(0.76, 0.86, q.y))
            * smoothstep(-0.78, -0.66, q.z) * (1.0 - smoothstep(0.52, 0.66, q.z));
          outgoingLight *= mix(1.0, 0.1, tubM);
          // Roll off all channels together to keep the hue of the reflected light.
          float peak=max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b));
          float excess=max(peak-.81,0.0);
          outgoingLight*= (.81+excess/(1.+.84*excess))/max(.81,peak);
        }
        #include <opaque_fragment>`,
      )
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFlakeP, panelAxis;
        uniform float flakeScale;
        uniform float flakeAmount;
        uniform vec3 rimCol;
        uniform float carFx;
        vec3 flakeHash(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.xxy + p.yxx) * p.zyx);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 fp = vFlakeP * flakeScale;
          vec3 h = flakeHash(floor(fp)) * 2.0 - 1.0;
          // Keep the grain fixed to the panel and fade sub-pixel flakes.
          float fw = max(length(dFdx(fp)),length(dFdy(fp)));
          float fade = 1. - smoothstep(.32,1.02,fw);
          vec3 tangentGrain = cross(panelAxis,normal);
          vec3 grainDir = h.x*tangentGrain + h.y*cross(normal,tangentGrain);
          normal = normalize(normal + grainDir * flakeAmount * fade);
          // Dry road film on the sill and behind both wheel wells.
          float side = smoothstep(.58,.87,abs(vFlakeP.x));
          float behind = min(abs(vFlakeP.z+1.79),abs(vFlakeP.z-.90));
          float splash = 1.-smoothstep(.04,.68,behind);
          float film = side*(1.-smoothstep(.09,.34+.19*splash,vFlakeP.y))*carFx;
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.105,.091,.077),.15*film);
          roughnessFactor += .11*film;
          metalnessFactor *= 1.-.17*film;
        }`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        {
          // Light returned from the metallic base travels farther through
          // the pigment at a glancing angle. Keep the clear layer neutral.
          float edge = 1.0 - saturate(dot(nonPerturbedNormal,geometryViewDir));
          vec3 pigment = diffuseColor.rgb + .035;
          pigment /= max(pigment.r,max(pigment.g,pigment.b));
          vec3 filterRGB = mix(vec3(1.),sqrt(pigment),(.58+.38*edge)*carFx);
          reflectedLight.indirectSpecular *= filterRGB;
          float envPeak=max(reflectedLight.indirectSpecular.r,max(reflectedLight.indirectSpecular.g,reflectedLight.indirectSpecular.b));
          reflectedLight.indirectSpecular/=1.+carFx*max(0.,envPeak-.34)*.9;
          reflectedLight.directSpecular *= filterRGB;
          float basePeak=max(reflectedLight.directSpecular.r,max(reflectedLight.directSpecular.g,reflectedLight.directSpecular.b));
          reflectedLight.directSpecular/=1.+carFx*max(0.,basePeak-.24)*1.28;
          // The ambient fill follows the sky colour and is occluded near the sill.
          float openSky = smoothstep(.17,.86,vFlakeP.y);
          reflectedLight.indirectDiffuse *= .89+.22*openSky;
          float shoulder=smoothstep(.20,.82,vFlakeP.y);
          reflectedLight.indirectDiffuse+=carFx*diffuseColor.rgb*vec3(.19,.19,.21)*(.46+.89*shoulder);
          reflectedLight.indirectDiffuse += rimCol*diffuseColor.rgb*openSky*edge*edge*.36;
          #ifdef USE_CLEARCOAT
            // Compress only bright specular peaks, retaining detail in the
            // moving PMREM reflection as the camera swings around the car.
            float hot = max(clearcoatSpecularDirect.r,max(clearcoatSpecularDirect.g,clearcoatSpecularDirect.b));
            // At high angles only the clear film is neutral. Preserve the
            // coloured base on either side of the solar highlight.
            clearcoatSpecularDirect /= 1. + 3.25*carFx*hot;
            vec3 ray=reflect(-geometryViewDir,clearcoatNormal);
            vec4 nearby=scenery(transformDirectionByInverseViewMatrix(ray,viewMatrix),geometryViewDir);
            clearcoatSpecularIndirect *= (1.-.13*carFx*openSky)*(1.-.97*nearby.a);
            float ceiling=max(clearcoatSpecularIndirect.r,max(clearcoatSpecularIndirect.g,clearcoatSpecularIndirect.b));
            clearcoatSpecularIndirect/=1.+carFx*max(0.,ceiling-.20)*2.1;
            // A reflected tree or barrier occludes the sky. Darken the
            // base underneath it so the silhouette remains legible in red.
            reflectedLight.indirectSpecular *= 1.-.78*nearby.a;
            // On elevated track the upper fenders see the sky and truss
            // alternately. Preserve the two distinct clearcoat returns.
            float spanFinish=deckFinish*carFx;
            float grazing=edge*edge;
            clearcoatSpecularIndirect *= 1.+spanFinish*(.48+grazing*.34);
            // Scenery replaces the occluded part of the sky lobe.
            // The coat is dielectric, with a small face-on return.
            float coatFresnel=.046+.32*grazing*grazing*edge;
            vec3 localCoat=nearby.rgb*mix(.064+.74*grazing*edge,coatFresnel,spanFinish);
            // Preserve a trace of the flake colour under broad grazing reflections.
            localCoat *= mix(vec3(1.),sqrt(pigment),.19*(1.-grazing)*(1.-spanFinish));
            float localPeak=max(localCoat.r,max(localCoat.g,localCoat.b));
            clearcoatSpecularIndirect+=localCoat/(1.+mix(.48,3.1,spanFinish)*localPeak);
            reflectedLight.indirectDiffuse *= 1.-carFx*mix(.21*nearby.a,.19+.21*nearby.a,spanFinish)*(1.-grazing);
            // Raise the pigment return without tinting the clearcoat. Keep the
            // existing changes of irradiance from branches and bridge members.
            vec3 dye=diffuseColor.rgb;
            float key=max(dye.r,max(dye.g,dye.b));
            vec3 hue=dye/max(.001,key);
            float chroma=1.-min(hue.r,min(hue.g,hue.b));
            float vivid=smoothstep(.21,.61,chroma);
            vec3 base=reflectedLight.indirectDiffuse+reflectedLight.directDiffuse+
                      reflectedLight.indirectSpecular+reflectedLight.directSpecular;
            float level=max(base.r,max(base.g,base.b));
            float shade=1.-smoothstep(.10,.68,level);
            vec3 axis=transformDirectionByInverseViewMatrix(nonPerturbedNormal,viewMatrix);
            float skyFacing=saturate(.54+.46*axis.y);
            float skyReturn=(.41+.59*skyFacing)*(.28+.72*openSky);
            float strength=carFx*(.13+.87*vivid);
            // Additional absorption is strongest in the middle of the palette.
            // Near-white paint and already deep primary colours need less.
            float density=.84-.32*smoothstep(.68,.98,chroma);
            vec3 transmission=mix(vec3(1.),hue,density*vivid*carFx);
            reflectedLight.indirectSpecular*=transmission;
            reflectedLight.indirectDiffuse*=transmission;
            // The base coat is visible through the varnish between specular peaks.
            vec3 delivered=mix(dye,base,.56);
            reflectedLight.indirectDiffuse+=delivered*transmission*strength*
              skyReturn*(.37+shade*(.65+.39*spanFinish))*(1.-.27*nearby.a);
            clearcoatSpecularIndirect*=1.+strength*shade*(.12+.72*nearby.a);
            if(arcPower>0. && carFx>0.){
              vec3 at=cameraPosition-transformDirectionByInverseViewMatrix(geometryViewDir,viewMatrix)*length(vViewPosition);
              vec3 reflected=transformDirectionByInverseViewMatrix(ray,viewMatrix);
              vec3 fill=vec3(0.);
              for(int i=0;i<4;i++){
                vec3 delta=arcCentres[i]-at;
                float d2=max(1.,dot(delta,delta));
                vec3 direction=delta*inversesqrt(d2);
                vec3 incident=arcColours[i]*(58./(d2+18.));
                fill+=incident*(.21+.79*saturate(.25+.75*dot(axis,direction)));
                float lobe=pow(saturate(dot(reflected,direction)),32.);
                clearcoatSpecularDirect+=incident*lobe*.24;
              }
              reflectedLight.indirectDiffuse+=fill*dye*(.55+.39*openSky);
              clearcoatSpecularIndirect+=arcPower*nearby.rgb*(.34+.4*grazing);
            }
            // The studio softboxes are broad. Hold their brightest returns
            // below the point where they wash out the metallic colour.
            float studio=(1.-carFx)*vivid;
            clearcoatSpecularIndirect*=1.-studio*.29;
            reflectedLight.indirectSpecular*=mix(vec3(1.),hue,.39*studio);
            reflectedLight.indirectDiffuse+=studio*dye*.19*skyReturn;
            #if NUM_DIR_LIGHTS > 0
              // Integrate the sun over a small cone on the varnish. A broader
              // tinted lobe comes back through the metallic base coat.
              vec3 toSun=directionalLights[0].direction;
              // In direct daylight the broad sky fill competes with the sun.
              // Keep it on upward faces and grazing edges, taper it on vertical
              // panels. The local scenery reflection and solar core stay distinct.
              float daylight=smoothstep(1.5,4.,directionalLights[0].color.r);
              float sideFill=daylight*carFx*vivid*(1.-spanFinish)*
                (1.-smoothstep(.24,.88,axis.y))*(1.-grazing);
              clearcoatSpecularIndirect*=1.-.54*sideFill*(1.-nearby.a);
              reflectedLight.indirectSpecular*=mix(vec3(1.),hue,.64*sideFill);
              reflectedLight.indirectDiffuse*=mix(vec3(1.),hue,.46*sideFill);
              // A grazing reflection of the sunlit sky band follows the
              // curves of the flanks, including the side away from the sun.
              float altitude=transformDirectionByInverseViewMatrix(ray,viewMatrix).y;
              float width=.076+min(.17,fwidth(altitude));
              float band=exp(-abs(altitude-.115)/width);
              float azimuth=saturate(.59+.41*dot(ray,toSun));
              float returnK=carFx*(1.-spanFinish)*(1.-nearby.a)*azimuth;
              // Split the warm horizon return between the clear surface
              // and the pigmented layer. Keep the solar glint neutral.
              vec3 horizonLight=directionalLights[0].color*returnK*
                (.032+.086*edge)*band;
              clearcoatSpecularIndirect+=horizonLight*.29;
              reflectedLight.indirectSpecular+=horizonLight*.71*mix(vec3(1.),hue,vivid);
              float error2=dot(ray-toSun,ray-toSun);
              // Integrate a circular highlight over the elliptical pixel
              // footprint of the reflected ray. A curved fender stretches
              // the return along one axis without widening the other.
              vec3 dx = dFdx(ray), dy = dFdy(ray);
              vec3 delta = ray-toSun;
              float radius2 = .000155;
              vec3 e0 = dx * .408248;
              vec3 e1 = dy * .408248;
              float ax = radius2 + dot(e0,e0);
              float ay = radius2 + dot(e1,e1);
              float xy = dot(e0,e1);
              vec3 crossAxis = cross(e0,e1);
              float det = radius2*(ax+ay-radius2) + dot(crossAxis,crossAxis);
              vec2 r = vec2(dot(e0,delta),dot(e1,delta));
              float spread = (dot(r*r,vec2(ay,ax))-2.*xy*r.x*r.y)/det;
              float core = radius2*inversesqrt(det)*exp(-max(0.,error2-spread)/radius2);
              float incident = smoothstep(.0,.19,dot(clearcoatNormal,toSun));
              vec3 sun = directionalLights[0].color*carFx*incident*getShadowMask();
              float halo = exp(-error2*218.);
              // Reduce the broad reflected solar wash where the resolved
              // sun replaces it. Keep the rest of the sky and local probes.
              float facing = carFx * exp(-error2*5.6) * incident;
              clearcoatSpecularIndirect *= 1.-.44*facing*(1.-nearby.a);
              reflectedLight.directSpecular *= mix(vec3(1.),sqrt(pigment),.73*facing);
              reflectedLight.indirectSpecular *= mix(vec3(1.),pigment,.39*facing);
              clearcoatSpecularDirect += sun*(core*.64+halo*.039);
              reflectedLight.directSpecular += sun*sqrt(pigment)*(.022*exp(-error2*31.));
            #endif
          #endif
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'flakes16-road' + scale + amount;
}


function honeycomb() {  // dark hexagon mesh for intakes (object UVs are rough, so the cell size is tuned by repeat)
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); x.fillStyle = '#050506';
  x.fillRect(0, 0, 128, 128); x.strokeStyle = '#3a3d42'; x.lineWidth = 2.5; const r = 8;
  const hx = r * Math.sqrt(3);
  for (let row = -1; row < 12; row++)
    for (let col = -1; col < 10; col++) {
      const cx = col * hx + (row % 2 ? hx / 2 : 0), cy = row * r * 1.5; x.beginPath();
      for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + (k * Math.PI) / 3; x[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
      x.closePath(); x.stroke();
    }
  const t = canvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 2); t.anisotropy = 8;
  return t;
}
// ---- decal textures (canvas). Decal UVs: u along the projector's x axis, v up along the surface;
// canvas top row is v = 1 (flipY). ----
const canvasTex = (w, h, draw, srgb) => drawTexture(w, h, draw, srgb, 8);
function poly(x, pts) { x.beginPath(); x.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]); x.closePath(); }
let _lampTex = null;
function lampTextures() {
  if (_lampTex) return _lampTex;
  // u = 0 inner (towards the grille) ... u = 1 outer (wrapping round the fender corner)
  const shape = [[24, 132], [120, 104], [300, 66], [470, 26], [500, 34], [506, 104], [470, 132], [300, 150], [90, 166], [30, 160]];
  const inner = [[60, 134], [140, 112], [300, 78], [462, 42], [488, 50], [492, 100], [462, 122], [300, 138], [96, 154]], proj = [[318, 106, 25], [412, 86, 22]];
  const drl = [[48, 140], [140, 116], [300, 82], [470, 44], [486, 64], [480, 112], [452, 128]];
  const map = canvasTex(512, 192, (x) => {
    poly(x, shape); const g = x.createLinearGradient(0, 20, 0, 170); g.addColorStop(0, '#2c323a'); g.addColorStop(1, '#07090b');
    x.fillStyle = g; x.fill(); x.lineWidth = 5; x.strokeStyle = '#9aa2ad';
    x.stroke();
    poly(x, inner); const r = x.createLinearGradient(0, 40, 0, 150); r.addColorStop(0, '#c9ced6'); r.addColorStop(0.45, '#5d636c');  // chrome reflector bowl
    r.addColorStop(1, '#1a1d22'); x.fillStyle = r; x.fill();
    for (const [cx, cy, rr] of proj) {
      x.beginPath(); x.arc(cx, cy, rr + 6, 0, Math.PI * 2); x.fillStyle = '#0c0e11'; x.fill();
      const lg = x.createRadialGradient(cx - 5, cy - 6, 2, cx, cy, rr); lg.addColorStop(0, '#ffffff'); lg.addColorStop(0.5, '#aeb6c2'); lg.addColorStop(1, '#2a3038');
      x.beginPath(); x.arc(cx, cy, rr, 0, Math.PI * 2); x.fillStyle = lg; x.fill();
    }
    x.lineCap = 'round'; x.lineJoin = 'round'; x.lineWidth = 9; x.strokeStyle = '#f2f4f7';
    x.beginPath(); x.moveTo(drl[0][0], drl[0][1]);
    for (const p of drl) x.lineTo(p[0], p[1]);
    x.stroke();
  });
  const emit = canvasTex(512, 192, (x) => {
    x.fillStyle = '#000'; x.fillRect(0, 0, 512, 192); x.lineCap = 'round'; x.lineJoin = 'round';
    x.lineWidth = 7; x.strokeStyle = '#fff'; x.beginPath(); x.moveTo(drl[0][0], drl[0][1]);
    for (const p of drl) x.lineTo(p[0], p[1]);
    x.stroke();
    for (const [cx, cy] of proj) {
      const lg = x.createRadialGradient(cx, cy, 0, cx, cy, 14); lg.addColorStop(0, 'rgba(255,255,255,0.9)'); lg.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = lg;
      x.fillRect(cx - 16, cy - 16, 32, 32);
    }
  });
  _lampTex = { map, emit };
  return _lampTex;
}
function hexPattern(x, x0, y0, w, h, r, edge, fill) {
  const dx = r * 1.732;
  for (let row = 0, y = y0; y < y0 + h + r; row++, y += r * 1.5) {
    for (let xx = x0 + (row % 2 ? dx / 2 : 0); xx < x0 + w + dx; xx += dx) {
      x.beginPath();
      for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + (k * Math.PI) / 3; x.lineTo(xx + Math.cos(a) * r * 0.86, y + Math.sin(a) * r * 0.86); }
      x.closePath(); x.fillStyle = fill; x.fill(); x.strokeStyle = edge;
      x.lineWidth = 2; x.stroke();
    }
  }
}
let _grilleTex = null;
function grilleTexture() {
  if (_grilleTex) return _grilleTex;
  _grilleTex = canvasTex(1024, 160, (x) => {
    // wide trapezoid mouth with chamfered corners and a body-coloured-free dark surround
    const m = [[70, 16], [954, 16], [1000, 70], [1010, 146], [14, 146], [24, 70]]; x.save(); poly(x, m); x.fillStyle = '#050607';
    x.fill(); x.clip(); hexPattern(x, 0, 10, 1024, 150, 11, '#3a3e45', '#08090b'); const sh = x.createLinearGradient(0, 16, 0, 60);
    sh.addColorStop(0, 'rgba(0,0,0,0.75)'); sh.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = sh; x.fillRect(0, 0, 1024, 160);
    x.restore(); poly(x, m); x.lineWidth = 6; x.strokeStyle = '#1b1d21';
    x.stroke();
  });
  return _grilleTex;
}
let _intakeTex = null;
function intakeTexture() {
  if (_intakeTex) return _intakeTex;
  _intakeTex = canvasTex(256, 256, (x) => {  // corner intake: a tall blade-shaped vent, u = 0 inner, u = 1 outer
    const m = [[20, 230], [70, 60], [200, 24], [240, 40], [236, 236]]; x.save(); poly(x, m); x.fillStyle = '#060708';
    x.fill(); x.clip(); hexPattern(x, 0, 0, 256, 256, 9, '#353940', '#09090b'); x.restore();
    poly(x, m); x.lineWidth = 5; x.strokeStyle = '#17191d'; x.stroke();
  });
  return _intakeTex;
}
let _scoopTex = null;
function scoopTexture() {
  if (_scoopTex) return _scoopTex;
  _scoopTex = canvasTex(512, 256, (x) => {  // side air scoop behind the door: u runs front -> rear; a forward-pointing wedge that deepens
    const m = [[12, 190], [300, 120], [470, 40], [500, 52], [498, 236], [300, 220]]; poly(x, m); const g = x.createLinearGradient(12, 0, 500, 0);
    g.addColorStop(0, 'rgba(8,8,10,0)'); g.addColorStop(0.35, 'rgba(8,8,10,0.85)'); g.addColorStop(1, 'rgba(3,3,4,1)'); x.fillStyle = g;
    x.fill(); x.save(); x.clip(); x.strokeStyle = 'rgba(70,74,82,0.9)';
    x.lineWidth = 5;
    for (let i = 0; i < 6; i++) { const yy = 70 + i * 30; x.beginPath(); x.moveTo(330, yy + 10); x.lineTo(500, yy); x.stroke(); }
    x.restore(); x.beginPath(); x.moveTo(12, 190); x.lineTo(300, 120);
    x.lineTo(470, 40); x.lineWidth = 4; x.strokeStyle = 'rgba(255,255,255,0.35)'; x.stroke();
  });
  return _scoopTex;
}
let _doorTex = null;
function doorTexture() {
  if (_doorTex) return _doorTex;
  _doorTex = canvasTex(1024, 512, (x, w, h) => {  // door shut lines + handle slot. u: z 1.0 -> -0.6 (front -> rear), v: y 0.16 -> 0.88
    const U = (z) => ((1.0 - z) / 1.6) * w, V = (y) => (1 - (y - 0.16) / 0.72) * h; x.strokeStyle = 'rgba(6,6,8,0.85)'; x.lineWidth = 4;
    x.lineJoin = 'round'; x.beginPath(); x.moveTo(U(0.84), V(0.9)); x.quadraticCurveTo(U(0.9), V(0.55), U(0.83), V(0.29));
    x.quadraticCurveTo(U(0.8), V(0.255), U(0.7), V(0.255)); x.lineTo(U(-0.34), V(0.255)); x.quadraticCurveTo(U(-0.42), V(0.26), U(-0.43), V(0.33)); x.lineTo(U(-0.4), V(0.9));
    x.stroke();
    const hx = U(-0.2), hy = V(0.73), g = x.createLinearGradient(0, hy - 8, 0, hy + 8); g.addColorStop(0, 'rgba(0,0,0,0.9)');  // flush handle slot
    g.addColorStop(1, 'rgba(0,0,0,0.3)'); x.fillStyle = g; x.beginPath(); x.ellipse(hx, hy, 42, 7, -0.02, 0, Math.PI * 2);
    x.fill();
  });
  return _doorTex;
}
// Recessed rotor hat, swept friction surface and bevelled outer edge.
let rotorGeometry;
function brakeRotor(radius) {
  if (rotorGeometry) return rotorGeometry;
  const section = [
    [.06,-.015,.09],[radius-.002,-.015,.23],[radius,-.013,.16],
    [radius,.013,.16],[radius-.002,.015,.29],[radius-.006,.015,.49],
    [.109,.015,.45],[.106,.015,.14],[.102,.019,.09],[.06,.019,.09],[.06,-.015,.09],
  ];
  const geo = new THREE.LatheGeometry(section.map(([r,y])=>new THREE.Vector2(r,y)),40);
  const colors = [];
  for(let i=0;i<geo.attributes.position.count;i++) {
    const shade = section[i%section.length][2];
    colors.push(shade,shade,shade);
  }
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.deleteAttribute('uv');
  rotorGeometry = geo.rotateZ(-Math.PI/2);
  return rotorGeometry;
}

// Revolve the bead guard, moulding ribs and radiused shoulders together.
// The four circumferential grooves are recessed 6 mm from the contact patch.
export function tyreCasing(width, distant=false) {
  const r=CAR_DIMS.wheelR, hw=width/2;
  const shoulder=distant ? [[.9,.68*r],[1,.252],[1.012,.29],[.975,.315],[.907,.33],[.765,.343],[.695,r]]
    : [[.9,.68*r],[.937,.244],[.98,.25],[1,.252],
    [.985,.255],[.974,.258],[.992,.27],[1,.285],[1.012,.288],
    [1.012,.29],[1,.292],[.998,.298],[1.006,.30],[.996,.303],
    [.975,.315],[.952,.322],[.907,.33],[.84,.338],[.765,.343],[.695,r]];
  const profile=shoulder.map(([x,y])=>new THREE.Vector2(y,-hw*x));
  for(const u of [-.54,-.18,.18,.54]){
    for(const [dx,depth] of [[-.006,0],[-.003,.006],[.003,.006],[.006,0]])
      profile.push(new THREE.Vector2(r-depth,u*hw+dx));
  }
  profile.push(...shoulder.reverse().map(([x,y])=>new THREE.Vector2(y,hw*x)));
  // Stagger the notches on the two shoulders. Sharing the lathe ring
  // avoids z-fighting between the tread, bead and the sidewall detail.
  const segments=distant ? 48 : 160,g=new THREE.LatheGeometry(profile,segments);
  const p=g.attributes.position, colors=[];
  for(let i=0;i<p.count;i++) {
    const j=i%profile.length, k=Math.min(j,profile.length-j-1);
    const sector=Math.floor(i/profile.length);
    const notch=!distant && k>=16 && k<=20 && (sector+(j>27?2:0))%4===1;
    const groove=k>=shoulder.length && profile[j].x<r-.004;
    if(notch){
      const factor=1-(k===16 ? .002 : .004)/r;
      p.setXYZ(i,p.getX(i)*factor,p.getY(i),p.getZ(i)*factor);
    }
    const shade=notch || groove ? .29 : !distant && (k===7 || k===12) ? 1.38 : k<(distant ? 2 : 5) ? .56 : 1;
    colors.push(shade,shade,shade);
  }
  g.deleteAttribute('uv');
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.computeVertexNormals();
  return g;
}

export function createCarMaterials(paintHex = 0x9a2f2a) {
  const M = {};
  M.paint = new THREE.MeshPhysicalMaterial({
    color: paintHex,
    // candy: a metallic base tints the reflections with the paint colour under a glassy clear coat
    // low base specular: highlights come from the clear coat, so grazing lights don't wash the panels milky
    ...finish.paint, specularIntensity: 0.38, envMapIntensity: 1.26,
  });
  addPaintFlakes(M.paint);
  M.glass = new THREE.MeshPhysicalMaterial({ color: 0x182a35, ...finish.glass, envMapIntensity: 1.72, clearcoat: 0.46, clearcoatRoughness: 0.04, specularIntensity: 1, transparent: true, opacity: 0.76, side: THREE.DoubleSide });
  M.glass.onBeforeCompile=sh=>{
    bindProbe(sh);
    sh.vertexShader='varying vec4 pane; varying float paneDensity;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      // Bow follows the window frame as the car turns.
      // Privacy tint behind the seats, lighter transmission at the side.
      float windshield=smoothstep(.13,.34,position.z);
      float rearScreen=1.-smoothstep(-.82,-.67,position.z);
      paneDensity=.58+.60*rearScreen+.37*windshield;
      pane=vec4(normalMatrix * vec3(position.x*.12,(position.y-1.)*.16,position.z*.024),position.y);
    `);
    sh.fragmentShader='varying vec4 pane; varying float paneDensity;\n'+sh.fragmentShader;
    sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 eye=normalize(vViewPosition);
      vec3 curved=normalize(normal+pane.xyz*faceDirection);
      float cosine=clamp(dot(curved,eye),0.,1.);
      float edge=pow(1.-cosine,5.);
      float pathLength=inversesqrt(1.-(1.-cosine*cosine)/(ior*ior));
      vec3 ray=transformDirectionByInverseViewMatrix(reflect(-eye,curved),viewMatrix);
      float sky=smoothstep(-.15,.45,ray.y);
      float line=1.-smoothstep(.003,.052,abs(ray.y-.081));
      float tint=.69+.31*smoothstep(.71,1.16,pane.w);
      float skyBand=smoothstep(.12,.19,ray.y+ray.x*.26)*(1.-smoothstep(.22,.35,ray.y+ray.x*.26));
      outgoingLight*=mix(vec3(.31,.47,.56),vec3(.69,.76,.82),sky)*tint;
      outgoingLight+=vec3(.063,.065,.075)*skyBand*(.37+edge);
      outgoingLight+=(mix(vec3(.009,.017,.032),vec3(.046,.082,.105),sky)
                      +line*vec3(.24,.19,.125))*(.42+edge);
      vec4 nearby=scenery(ray,eye);
      outgoingLight=outgoingLight*(1.-.63*nearby.a)+nearby.rgb*(.32+.45*edge+.04*deckFinish);
      diffuseColor.a=1.-exp(-paneDensity*pathLength)*(1.-edge);
      #include <opaque_fragment>
    `);
  };
  M.leather = new THREE.MeshStandardMaterial({ vertexColors:true, roughness:.72, metalness:0, envMapIntensity:.68 });
  M.trim = new THREE.MeshStandardMaterial({ color: 0x111214, metalness: 0.3, roughness: 0.55 });
  M.carbon = new THREE.MeshPhysicalMaterial({ color: 0x202329, metalness: 0.13, roughness: 0.47,clearcoat:0.5,clearcoatRoughness:0.27 });
  M.carbon.userData.wear = .14;
  // Twill bands in object space. Fade the weave at its pixel footprint to avoid moiré.
  M.carbon.onBeforeCompile=sh=>{
    sh.vertexShader='varying vec3 weavePos;\n'+sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nweavePos=position;');
    sh.fragmentShader='varying vec3 weavePos;\n'+sh.fragmentShader.replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      vec2 thread=vec2(weavePos.x+weavePos.y,weavePos.z-weavePos.y)*276.;
      float visibility=1.-smoothstep(1.3,3.4,length(fwidth(thread)));
      float twill=sin(thread.x+thread.y)*cos(thread.x-thread.y)*visibility;
      // The satin diffuser uses a lighter graphite tow than the wing.
      float diffuser=(1.-smoothstep(.33,.43,weavePos.y))*(1.-smoothstep(-2.15,-1.87,weavePos.z));
      diffuseColor.rgb*=(1.+.38*twill)*(1.+1.65*diffuser);
      // Narrow trailing faces of the four fins have exposed cut fibres.
      float cut=diffuser*(1.-smoothstep(-2.338,-2.333,weavePos.z));
      diffuseColor.rgb+=vec3(.024,.029,.037)*cut*(1.+.15*twill);
      roughnessFactor+=.09*cut-.085*diffuser;
      roughnessFactor+=.12*twill;
    `);
  };
  M.tyre = new THREE.MeshStandardMaterial({ color: 0x1f2227, vertexColors:true, ...finish.tyre, envMapIntensity: 0.73 });
  M.rim = new THREE.MeshStandardMaterial({ color: 0xd8dce2, ...finish.rim, vertexColors:true, envMapIntensity: 1.26 });
  M.rimDark = new THREE.MeshStandardMaterial({ color: 0x222428, metalness: 0.8, roughness: 0.4 });
  M.rimBarrel = new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.7, roughness: 0.45, side: THREE.DoubleSide });
  M.disc = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, vertexColors:true, metalness: 0.88, roughness: 0.3, envMapIntensity: 1.7 });
  M.caliper = new THREE.MeshPhysicalMaterial({ color: 0xd8a514, metalness: 0.15, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
  {
    const t = lampTextures();
    // headlight decal: smoked glass, chrome reflector, projectors and an LED blade (emissive)
    M.head = new THREE.MeshPhysicalMaterial({ map: t.map, emissiveMap: t.emit, emissive: 0xfff2dc, emissiveIntensity: 5, roughness: 0.06, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.6, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  }
  if (!carAsset()) {
    const decalMat = (tex, rough = 0.5, metal = 0.3) => new THREE.MeshStandardMaterial({ map: tex, roughness: rough, metalness: metal, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    M.grilleDecal = decalMat(grilleTexture(), 0.55, 0.4); M.intakeDecal = decalMat(intakeTexture(), 0.5, 0.3); M.scoopDecal = decalMat(scoopTexture(), 0.55, 0.2);
    M.doorDecal = decalMat(doorTexture(), 0.6, 0);
  }
  M.drl = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xccf0ff, emissiveIntensity: 5.2 });
  M.tail = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff0a05, emissiveIntensity: 3.5 });
  M.tailLens = new THREE.MeshPhysicalMaterial({ color: 0x5a0608, emissive: 0x7a0a06, emissiveIntensity: 0.6, roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.4 });
  M.exhaust = new THREE.MeshStandardMaterial({ color: 0x696771, metalness: 0.88, roughness: 0.37, emissive: 0x100d0a });
  M.lens = new THREE.MeshPhysicalMaterial({ color: 0xdfe6ee, metalness: 0, roughness: 0.03, clearcoat: 1, envMapIntensity: 1.6, transparent: true, opacity: 0.22, depthWrite: false });
  projectorGlass(M.lens,M.head);
  M.lampBody = new THREE.MeshStandardMaterial({ color: 0x1a1d22, metalness: 0.85, roughness: 0.28 });
  M.chrome = new THREE.MeshStandardMaterial({ color: 0xc6cad4, metalness: 1, roughness: 0.21, envMapIntensity: 1.2 });
  for (const m of [M.tyre,M.trim,M.rim,M.rimDark,M.chrome,M.rimBarrel,M.disc,M.exhaust]) m.onBeforeCompile = sampleCoveredNormals;
  for(const m of [M.chrome,M.exhaust,M.rimDark,M.rim,M.carbon]){
    const original=m.onBeforeCompile;
    const id=m===M.carbon?'twill-cut':m===M.rim?'satin-rim':'alloy-covered';
    m.onBeforeCompile=(sh,r)=>{
      original.call(m,sh,r);
      sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>',`
        float metalPeak=max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b));
        // The broad turned lip scatters sky returns over a wider lobe.
        float knee=${m===M.rim?'.31':'.72'};
        float hot=max(0.,metalPeak-knee);
        outgoingLight*=(knee+hot/(1.+${m===M.rim?'3.8':'1.18'}*hot))/max(knee,metalPeak);
        #include <opaque_fragment>
      `);
    };
    m.customProgramCacheKey=()=>id+'-highlight';
  }
  for(const mat of [M.paint,M.glass,M.carbon,M.rim,M.trim]) receiveHeadlights(mat);
  M.grille = new THREE.MeshStandardMaterial({ color: 0xffffff, map: honeycomb(), metalness: 0.4, roughness: 0.55 });
  return M;
}
// nitro flame: additive cones fading from a hot core at the nozzle to black at the tip (black is invisible under additive blending, so the flame has no hard outline)
let _flameGeo = null;
export function flameGeometry() {
  if (_flameGeo) return _flameGeo;
  // three nested open cones: a long faint outer plume, a cyan mid layer and a short white-hot core.
  // vertex colour carries (brightness, core weight, distance along the flame) for flameMaterial
  const layers = [[0.12, 1.05, 0.75, 0.0], [0.075, 0.75, 1.05, 0.45], [0.038, 0.48, 1.7, 1.0],], parts = [];
  for (const [r, len, hot, core] of layers) {
    const g = new THREE.ConeGeometry(r, len, 14, 19, true).rotateX(-Math.PI / 2).translate(0, 0, -len / 2); g.deleteAttribute('uv'); g.deleteAttribute('normal');
    const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { const t = Math.min(1, -pos.getZ(i) / len); col[i * 3] = hot * Math.pow(1 - t, 1.4); col[i * 3 + 1] = core; col[i * 3 + 2] = t; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); parts.push(g.index ? g.toNonIndexed() : g);
  }
  _flameGeo = BGU.mergeGeometries(parts);
  return _flameGeo;
}
// additive flame shader for flameGeometry: the material colour tints the plume, the core stays
// white-hot, bright shock diamonds sit along the core and a travelling ripple keeps it alive
export function flameMaterial(color) {
  const m = new THREE.MeshBasicMaterial({ color, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  m.userData.t = { value: 0 };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFlT = m.userData.t;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uFlT;')
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float t = color.b;
        float phase = uFlT * 32.0 - t * 13.0 + color.g + length(modelMatrix[2].xyz)*1.8;
        float flutter = sin(phase) * 0.16 + sin(phase * 1.7 + position.y*19.0) * 0.12;
        transformed.xy *= .47 + smoothstep(0.,.19,t)*.38 + flutter*.87;
        transformed.xy += t*t * vec2(sin(phase*0.7)*0.056,0.061+0.033*cos(phase));
        transformed.z *= (1.47 + 0.62*color.g) * (1.0 + t*flutter*0.33);
      `);
    sh.fragmentShader = sh.fragmentShader .replace('#include <common>', '#include <common>\nuniform float uFlT;')
      .replace(
        '#include <color_fragment>',
        `float flK = vColor.r; float flCore = vColor.g; float flT = vColor.b;
        float flDia = 1.0 + 1.3 * flCore * pow(max(0.0, cos(flT * 34.0)), 10.0) * (1.0 - flT);
        float flN = 0.72 + 0.28 * sin(flT * 26.0 - uFlT * 70.0 + flCore * 2.0);
        vec3 flC = mix(diffuseColor.rgb, vec3(1.0), clamp(flCore * 0.6 + (1.0 - flT) * 0.15, 0.0, 1.0) * (1.0 - flT));
        flC=mix(flC,flC.bgr*vec3(.58,.44,1.65),smoothstep(.14,.85,flT)*.29);
        diffuseColor.a *= (1.0-smoothstep(0.29,0.91,flT))*mix(0.51,0.89,flCore);
        float hot=smoothstep(.43,.81,diffuseColor.r-diffuseColor.b);
        float jet=clamp(flCore*(1.-flT)+.13*flN,0.,1.);
        vec3 fire=mix(vec3(1.65,.145,.008),vec3(2.8,1.96,.61),jet*jet);
        flC=mix(flC,fire,hot);
        diffuseColor.a*=1.+hot*(.21+.23*flN);
        diffuseColor.rgb = flC * flK * flDia * flN * mix(0.57, 1.25, flCore);`
      );
  };
  m.customProgramCacheKey = () => 'flame3';
  return m;
}

let shadowFootprint;
export function contactGeometry() {
  if(shadowFootprint) return shadowFootprint;
  const p=[],c=[],ix=[],n=32;
  // Occlude incoming light over the floor pan. Each tyre adds a much
  // smaller longitudinal contact area and a wider ambient penumbra.
  const pan=[[0,1],[.38,.98],[.56,.91],[.70,.72],[.79,.46],[.9,.15],[1,0]];
  const tyre=[[0,1],[.24,.81],[.34,.75],[.49,.50],[.64,.27],[.81,.08],[1,0]];
  function region(x,z,w,h,amount) {
    const base=p.length/3;
    for(const [r,a] of (x===0?pan:tyre)) {
      const first=p.length/3;
      for(let i=0;i<(r?n:1);i++) {
        const phi=i*2*Math.PI/n;
        const shape=u=>Math.sign(u)*Math.pow(Math.abs(u),x===0 ? .54 : .84);
        p.push(x+w*r*shape(Math.cos(phi)),.024,z+h*r*shape(Math.sin(phi)));
        c.push(0,0,0,amount*a);
        if(!r)continue;
        const j=first+i,k=first+(i+1)%n;
        if(first===base+1)ix.push(base,k,j);
        else ix.push(j-n,k-n,j,j,k-n,k);
      }
    }
  }
  region(0,-.08,1.48,3.27,.80);
  for(const side of [-1,1]) {
    region(.86*side,CAR_DIMS.zRear,.46,.57,.998);
    region(.84*side,CAR_DIMS.zFront,.42,.54,.998);
  }
  shadowFootprint=new THREE.BufferGeometry();
  shadowFootprint.setIndex(ix);
  shadowFootprint.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  shadowFootprint.setAttribute('color',new THREE.Float32BufferAttribute(c,4));
  return shadowFootprint;
}

export class CarModel {
  constructor(paintHex, rimHex) {
    this.mats = createCarMaterials(paintHex); useRoadEnv(this.mats); this.root = new THREE.Group(); // positioned at ground contact point, yaw
    this.body = new THREE.Group(); // pitch/roll
    this.root.add(this.body); this._build(); if (rimHex != null) this.setRim(rimHex);
  }
  setPaint(hex) { this.mats.paint.color.set(hex); }
  setRim(hex, dark) {
    this.mats.rim.color.set(hex); this.mats.spoke.color.set(hex); this.mats.rimBarrel.color.set(dark ?? 0x222428); this.mats.rimDark.color.set(dark ?? 0x222428);
  }
  _build() {
    const M = this.mats, B = this.body, asset = carAsset(); this.exhausts = [-1, 1].map(side => new THREE.Vector3(side * 0.36, 0.4, -2.35));
    if (!asset) this._buildShell(B, M);
    B.add(cockpit(M.leather));
    {  // number plate with its own small lamp, so the rear reads at night
      const pc = canvas(256, 64), px = pc.getContext('2d'); px.fillStyle = '#e9e6dc'; px.fillRect(0, 0, 256, 64);
      px.strokeStyle = '#2a2a2a'; px.lineWidth = 4; px.strokeRect(4, 4, 248, 56); px.fillStyle = '#1d1d1f';
      px.font = 'bold 40px "Segoe UI", Arial, sans-serif'; px.textAlign = 'center'; px.textBaseline = 'middle'; px.fillText('AL · 0727', 128, 34);
      for (const x of [16,240]) { px.beginPath(); px.arc(x,32,4,0,Math.PI*2); px.fill(); px.fillStyle = '#a0a6ad'; px.fillRect(x-2,30,4,3); px.fillStyle = '#1d1d1f'; }
      const pt = canvasTexture(pc, true, 4);
      const plate = new THREE.Mesh(
        new THREE.PlaneGeometry(0.52, 0.13),
        new THREE.MeshStandardMaterial({ map: pt, emissiveMap: pt, emissive: 0xffffff, emissiveIntensity: 0.22, roughness: 0.5 }),
      );
      plate.position.set(0, 0.52, -2.312); plate.rotation.y = Math.PI; B.add(plate); this._plate = plate;
    }
    this.wheels = []; const tw = CAR_DIMS.track / 2;  // wheels
    const defs = [
      { z: CAR_DIMS.zFront, x: tw, front: true, w: 0.255 }, { z: CAR_DIMS.zFront, x: -tw, front: true, w: 0.255 }, { z: CAR_DIMS.zRear, x: tw + 0.02, front: false, w: 0.3 },
      { z: CAR_DIMS.zRear, x: -tw - 0.02, front: false, w: 0.3 },
    ];
    for (const d of defs) {
      const hub = new THREE.Group(); // steering
      hub.position.set(d.x, CAR_DIMS.wheelR, d.z); const spin = makeWheel(M, d.w); if (d.x < 0) spin.scale.x = -1; // mirror so face points outward
      hub.add(spin);
      // caliper sits behind the axle on the fronts, ahead of it on the rears (shape +x maps to car -z)
      const cal = new THREE.Mesh(caliperGeometry(d.z > 0 ? 0.55 : Math.PI - 0.55), M.caliper); cal.position.set(Math.sign(d.x) * d.w * 0.1, 0, 0); hub.add(cal);
      this.root.add(hub); this.wheels.push({ hub, spin, front: d.front, baseY: CAR_DIMS.wheelR });
    }
    // Five soft contact regions share one vertex-coloured mesh. The four
    // smaller fans darken the tyre patches independently of the belly.
    const contact = new THREE.Mesh(contactGeometry(),new THREE.MeshBasicMaterial({
      vertexColors:true,transparent:true,depthWrite:false,polygonOffset:true,
      polygonOffsetFactor:-1,polygonOffsetUnits:-2,side:THREE.FrontSide,
    }));
    contact.name='Chassis occlusion';
    this.contact = contact;
    contact.renderOrder=-1;
    contact.userData.noRefl=true;
    contact.userData.shared=true;
    this.root.add(contact);
    if (asset) this._useAsset(asset, B, M);
    this.root.traverse((o) => { if (o.isMesh) { o.castShadow = o.castShadow || o.material === M.paint; } });
  }
  _buildShell(B, M) {  // Only generate the fallback when the Blender asset is unavailable.
    const stations = [];
    for (let i = 0; i <= 64; i++) {
      const t = i / 64;
      const u = 0.5 - 0.5 * Math.cos(t * Math.PI); stations.push(-2.28 + u * 4.56);  // denser near ends
    }
    const lower = loft(stations, bodyProfileSmooth);
    // one shell (loft + end caps) so decals can be projected across the whole surface
    const shell = BGU.mergeGeometries([lower.geo, capFan(lower.rows[lower.rows.length - 1], 2.28, 1), capFan(lower.rows[0], -2.28, -1)]);
    const body = new THREE.Mesh(shell, M.paint); body.castShadow = true; body.receiveShadow = true; B.add(body);
    const gst = [];  // glasshouse with painted roof (group 1)
    for (let i = 0; i <= 40; i++) gst.push(-1.8 + (i / 40) * 2.46);
    const glass = loft(gst, glassProfile, { groupFn: (z, x, y) => (y > roofY(z) - 0.075 && z < 0.02 && z > -0.95 ? 1 : Math.abs(x) < 0.1 && z < -1.45 ? 1 : 0) });
    const gm = new THREE.Mesh(glass.geo, [M.glass, M.paint]); gm.castShadow = true; B.add(gm);
    const gcap = new THREE.Mesh(capFan(glass.rows[0], gst[0], -1), M.trim); B.add(gcap);  // rear glass end cap (engine cover vent)
    // wheelhouse liners one liner per arch (a full-width tube would poke up through the low hood between the fenders)
    const linerMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 1, side: THREE.DoubleSide });
    for (const zw of [CAR_DIMS.zFront, CAR_DIMS.zRear]) {
      for (const sx of [-1, 1]) {
        const liner = new THREE.Mesh(new THREE.CylinderGeometry(RA + 0.008, RA + 0.008, 0.34, 20, 1, true, 0, Math.PI).rotateZ(Math.PI / 2), linerMat);
        liner.position.set(sx * 0.86, CAR_DIMS.wheelR, zw); B.add(liner);
      }
    }
    // underbody kept inside the tapered nose and tail so no dark tray pokes out at the corners
    const under = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.05, 3.6), M.trim); under.position.y = 0.17; B.add(under);
    {  // front splitter: a thin carbon blade that follows the nose outline, tucked under the bumper
      const sh = new THREE.Shape(), zs = [];
      for (let i = 0; i <= 14; i++) zs.push(1.72 + (i / 14) * 0.6);
      sh.moveTo(0, -1.72);
      for (const z of zs) sh.lineTo(Math.min(W(Math.min(z, 2.27)) * 0.93, 0.92), -Math.min(z, 2.3));
      for (let i = zs.length - 1; i >= 0; i--) sh.lineTo(-Math.min(W(Math.min(zs[i], 2.27)) * 0.93, 0.92), -Math.min(zs[i], 2.3));
      sh.closePath();
      const sg = new THREE.ExtrudeGeometry(sh, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.008, bevelSegments: 2, curveSegments: 1 });
      sg.rotateX(-Math.PI / 2); const split = new THREE.Mesh(sg, M.carbon); split.position.y = sill(2.2) - 0.03; split.castShadow = true;
      B.add(split);
    }
    for (const s of [-1, 1]) {
      // mirror mirror: a stalk rooted on the door top, pod with a dark glass face looking back
      const mz = 0.36, by = belt(mz), bx = W(mz) * 0.97;
      // slim stalk from the door top to a wedge-shaped pod, dark glass facing back
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.018, 0.045), M.carbon); arm.position.set(s * (bx + 0.04), by + 0.035, mz); arm.rotation.z = s * 0.3; B.add(arm);
      const mir = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.075, 0.11, 3, 0.03), M.paint); mir.position.set(s * (bx + 0.12), by + 0.07, mz - 0.01);
      mir.rotation.set(0.05, s * 0.1, s * -0.08); B.add(mir); const mg = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.058), M.glass);
      mg.position.set(s * (bx + 0.12), by + 0.07, mz - 0.067); mg.rotation.y = Math.PI + s * 0.1; B.add(mg);
    }
    this.root.updateMatrixWorld(true); const V = (x, y, z) => new THREE.Vector3(x, y, z);  // surface decals: headlights, grille, corner intakes, side scoops, door shut lines
    const addDecal = (geo, mat, mirror = true) => {
      if (!geo) return;
      for (const g of mirror ? [geo, mirrorX(geo)] : [geo]) { const d = new THREE.Mesh(g, mat); d.renderOrder = 1; B.add(d); }
    };
    addDecal(decalOn(body, V(0.56, 0.5, 2.1), V(0.25, 0.55, 0.8), V(0.46, 0.17, 0.3)), M.head);
    addDecal(decalOn(body, V(0, sill(2.28) + 0.1, 2.15), V(0, 0, 1), V(1.12, 0.17, 0.5)), M.grilleDecal, false);
    addDecal(decalOn(body, V(0.6, 0.33, 2.02), V(0.55, 0, 0.6), V(0.3, 0.2, 0.3)), M.intakeDecal);
    addDecal(decalOn(body, V(0, 0.47, -2.2), V(0, 0, -1), V(1.5, 0.24, 0.4)), M.grilleDecal, false);  // rear: a full-width dark vent panel under the light bar
    addDecal(decalOn(body, V(0.6, 0.63, -0.7), V(1, 0, 0), V(0.52, 0.26, 0.14)), M.scoopDecal);
    addDecal(decalOn(body, V(0.6, 0.52, 0.2), V(1, 0, 0), V(1.6, 0.72, 0.14)), M.doorDecal);
    // tail light: a red glossy lens strip with a bright emissive core inside, wrapping into short vertical returns at each corner; a dark plate recess below it
    const tailW = W(-2.27) - 0.06, ty = belt(-2.27) - 0.06;
    const lensBar = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, tailW * 2 - 0.07, 4, 12).rotateZ(Math.PI / 2).scale(1, 1, 0.5), M.tailLens);
    lensBar.position.set(0, ty, -2.285); B.add(lensBar); const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, tailW * 2 - 0.12, 3, 8).rotateZ(Math.PI / 2), M.tail);
    tail.position.set(0, ty, -2.3); B.add(tail);
    for (const s of [-1, 1]) {
      const r1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.12, 4, 10).scale(1, 1, 0.5), M.tailLens); r1.position.set(s * (tailW - 0.03), ty - 0.07, -2.285);
      const t2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.01, 0.1, 3, 8), M.tail); t2.position.set(s * (tailW - 0.03), ty - 0.07, -2.3); B.add(r1, t2);
    }
    const plateRecess = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.2, 0.04), M.trim); plateRecess.position.set(0, 0.52, -2.27); B.add(plateRecess);
    {  // diffuser: a ramp rising to the tail with vertical strakes under it
      const dg = new THREE.Group(); dg.position.set(0, 0.2, -1.98); dg.rotation.x = -0.22; dg.add(new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.02, 0.62), M.carbon));
      for (let i = 0; i < 6; i++) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.05, 0.5), M.carbon); fin.position.set(-0.55 + i * 0.22, -0.03, -0.02); dg.add(fin);
      }
      B.add(dg);
    }
    {  // rear wing: an airfoil on two swan-neck struts with end plates
      const foil = new THREE.Shape(); foil.moveTo(0, 0); foil.bezierCurveTo(0.06, 0.03, 0.2, 0.035, 0.32, 0.012); foil.lineTo(0.32, 0.0);
      foil.bezierCurveTo(0.2, 0.008, 0.06, -0.012, 0, 0); const span = 1.74; const wg = new THREE.ExtrudeGeometry(foil, { depth: span, bevelEnabled: false, curveSegments: 8 });
      wg.translate(0, 0, -span / 2).rotateY(Math.PI / 2); const wy = crown(-2.0) + 0.2; const wing = new THREE.Mesh(wg, M.carbon); wing.position.set(0, wy, -1.9);
      wing.rotation.x = -0.12; wing.castShadow = true; B.add(wing);
      for (const sx of [-1, 1]) {
        const st = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.22, 0.11), M.carbon); st.position.set(sx * 0.42, wy - 0.09, -2.0); st.rotation.x = 0.25;
        const ep = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.11, 0.38), M.carbon); ep.position.set(sx * (span / 2 + 0.006), wy - 0.01, -2.06); B.add(st, ep);
      }
    }
    for (const s of [-1, 1]) {  // exhausts set into the rear vent
      const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.1, 18, 1, true).rotateX(Math.PI / 2), M.exhaust); ex.position.set(s * 0.36, 0.4, -2.29); B.add(ex);
      const inner = new THREE.Mesh(new THREE.CircleGeometry(0.05, 18), new THREE.MeshBasicMaterial({ color: 0x050505 })); inner.position.set(s * 0.36, 0.4, -2.31);
      inner.rotation.y = Math.PI; B.add(inner);
    }
  }
  _useAsset(A, B, M) {
    for (const m of A.meshes) {
      if (m.name.startsWith('tailC') || m.name === 'tailBar') continue; // Replaced together by fitGT.
      const mat = M[m.materials[0]] || M.trim, mesh = new THREE.Mesh(m.geometry, mat);
      if (m.name === 'wing') mesh.position.z = -0.33;  // Centre the airfoil on its two pylons and between the endplates.
      mesh.userData.shared = true; // geometry shared by every car instance
      mesh.castShadow = mat !== M.glass && mat !== M.lens; mesh.receiveShadow = mat === M.paint || mat === M.glass || mat === M.carbon; B.add(mesh);
    }
    // Bound pinpoint sky reflections on the thin moulded edges of the lens.
    M.tailLens.onBeforeCompile = shader => {
      sampleCoveredNormals(shader);
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',`
        vec3 spec = max(outgoingLight - totalEmissiveRadiance, vec3(0.));
        outgoingLight = totalEmissiveRadiance + spec / (1. + 4. * max(spec.r, max(spec.g, spec.b)));
        #include <opaque_fragment>
      `);
    };
    const p = A.points; fitGT(B, M); if (p.plate) this._plate.position.set(p.plate.x, p.plate.y, p.plate.z - 0.036);
    if (p.exhaust_L && p.exhaust_R) { this.exhausts.length = 0; this.exhausts.push(p.exhaust_R.clone(), p.exhaust_L.clone()); }
  }
  update(state) {  // visual update: steer angle, wheel spin angle, pitch, roll, lights
    for (const w of this.wheels) { if (w.front) w.hub.rotation.y = state.steer; w.spin.rotation.x = state.wheelAngle; }
    this.body.rotation.x = state.pitch; this.body.rotation.z = state.roll; this.body.position.y = state.heave || 0; this.mats.tail.emissiveIntensity = state.brake ? 7 : 3.5;
    this.mats.tailLens.emissiveIntensity = state.brake ? 3.8 : .6;
  }
  dispose() {
    this.contact.material.dispose();
    releaseRoadEnv(this.mats); this.root.traverse(o => {
      if (o.isInstancedMesh) o.dispose();
      if (o.isMesh && !o.userData.shared) o.geometry.dispose();
    });
    for (const m of Object.values(this.mats)) m.dispose();
  }
}
