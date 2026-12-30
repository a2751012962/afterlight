import { tunnelProfile } from './tunnel.js';
// Builds road surfaces, markings, rails, tunnels and bridges for one z-chunk.
import * as THREE from 'three';
import { surfaceCuts } from './stunts.js';
import { clamp, smoothstep } from '../util.js';
import { groundAt } from './terrain.js';
import { collectPosts, installPosts } from './railDetails.js';

class GeoBuilder {
  constructor(withColor = false) { this.pos = []; this.nor = []; this.uv = []; this.col = withColor ? [] : null; this.idx = []; this.n = 0; }
  v(x, y, z, nx, ny, nz, u, v, c) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, v); if (this.col) this.col.push(c ? c[0] : 1, c ? c[1] : 1, c ? c[2] : 1);
    return this.n++;
  }
  quad(a, b, c, d) {
    this.idx.push(a, b, c, b, d, c);  // a-b bottom edge, c-d top edge (a,b,d,c ccw)
  }
  build() {
    if (this.n === 0) return null;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx); g.computeBoundingSphere();
    return g;
  }
}

function sections(route, za, zb, step) {  // Collect cross sections of a route in [za, zb]
  const out = [], n = Math.max(1, Math.round((zb - za) / step));
  for (let i = 0; i <= n; i++) {
    const z = za + ((zb - za) * i) / n, s = {}; route.sample(z, s); s.arc = route.arcAt(z);
    const rails = route.railAt(z); s.railL = rails[0]; s.railR = rails[1]; out.push(s);
    const a={}, b={};
    route.sample(Math.max(route.z0,z-0.75),a); route.sample(Math.min(route.z1,z+0.75),b);
    const grade=(b.y-a.y)/Math.max(0.01,Math.hypot(b.x-a.x,b.z-a.z));
    s.upY=1/Math.hypot(1,grade);
    s.upX=-s.sin*grade*s.upY;
    s.upZ=-s.cos*grade*s.upY;
  }
  return out;
}

const WHITE = [0.92, 0.92, 0.9], YELLOW = [0.95, 0.72, 0.18];
// W-beam guard rail face: two corrugations, smooth normals across the profile. d = depth toward the road.
const WB = [[0.0, 0.48], [0.055, 0.52], [0.075, 0.575], [0.05, 0.625], [0.018, 0.65], [0.05, 0.675], [0.075, 0.725], [0.055, 0.78], [0.0, 0.82],];
const WBN = WB.map((p, i) => {
  let nd = 0, ny = 0;  // average of the neighbouring segment normals, in (d, y): n = (dy, -dd)
  for (const [a, b] of [[i - 1, i], [i, i + 1]]) {
    if (a < 0 || b >= WB.length) continue;
    const dd = WB[b][0] - WB[a][0], dy = WB[b][1] - WB[a][1], L = Math.hypot(dd, dy); nd += dy / L;
    ny += -dd / L;
  }
  const L = Math.hypot(nd, ny);
  return [nd / L, ny / L];
});
function wbeam(gb, secs, l, side, filter) {
  let prev = null;
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    if (filter && !filter(s, i)) { prev = null; continue; }
    const tx = -side * s.nx, tz = -side * s.nz, row = [];
    for (let k = 0; k < WB.length; k++) {
      const [d, y] = WB[k], [nd, ny] = WBN[k]; row.push(gb.v(s.x + s.nx * l + tx * d, s.y + y, s.z + s.nz * l + tz * d, tx * nd, ny, tz * nd, s.arc * 0.25, y * 0.6));
    }
    if (prev) {
      for (let k = 0; k < WB.length - 1; k++) {
        const a0 = prev[k], a1 = prev[k + 1], b0 = row[k], b1 = row[k + 1];
        if (-side < 0) gb.idx.push(a0, a1, b0, b0, a1, b1); else gb.idx.push(a0, b0, a1, a1, b0, b1);
      }
    }
    prev = row;
  }
}

function ribbon(gb, secs, la, lb, dy, uScale, vScale, filter, color) {  // Ribbon strip at lateral [la, lb] offset; y offset dy. uvScale along/arc
  let prev = null;
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i], ok = !filter || filter(s, i);
    if (!ok) { prev = null; continue; }
    const ax = s.x + s.nx * la, az = s.z + s.nz * la, bx = s.x + s.nx * lb, bz = s.z + s.nz * lb;
    const v = s.arc * (color ? 1/7 : vScale), u = color ? 1/7 : uScale;
    const a = gb.v(ax, s.y + dy, az, s.upX, s.upY, s.upZ, la * u, v, color);
    const b = gb.v(bx, s.y + dy, bz, s.upX, s.upY, s.upZ, lb * u, v, color);
    if (prev) {
      gb.idx.push(prev[0], prev[1], a, prev[1], b, a);  // right normal points to +l, so going from la(<lb)... winding: ensure up-facing
    }
    prev = [a, b];
  }
}
// vertical wall face along route at lateral l, from y0 to y1 (relative to road), normal facing dir (+1 => +l side)
function wall(gb, secs, l, y0, y1, facing, filter, vScale = 0.25, color) {
  let prev = null;
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    if (filter && !filter(s, i)) { prev = null; continue; }
    const x = s.x + s.nx * l, z = s.z + s.nz * l, nx = s.nx * facing, nz = s.nz * facing;
    const v = s.arc * vScale, a = gb.v(x, s.y + y0, z, nx, 0, nz, v, 0, color), b = gb.v(x, s.y + y1, z, nx, 0, nz, v, (y1 - y0) * 0.25, color);
    if (prev) { if (facing < 0) gb.idx.push(prev[0], prev[1], a, a, prev[1], b); else gb.idx.push(prev[0], a, prev[1], prev[1], a, b); }
    prev = [a, b];
  }
}

export function buildRouteChunk(...args) {
  for (const _ of routeSteps(...args)) { /* synchronous build */ }
}

export function* routeSteps(ctxAll, route, z0, z1, mats, objects, noCut = false) {
  const { net, terrain, ctx } = ctxAll, za = Math.max(z0, route.z0), zb = Math.min(z1, route.z1);
  // A track cut can leave a short but visible strip at the edge of a chunk.
  if (zb - za < (noCut ? 1e-5 : 0.5)) return;
  // stretches where the track itself is something else (stunt track, neon glass, sky bridge, the gap of
  // a broken bridge): no asphalt, shoulders, markings or rails there - stunts.js builds the track instead
  if (route === net.main && !noCut) {
    const cuts = surfaceCuts(net, za, zb).filter((g) => g.z1 > za && g.z0 < zb).sort((a, b) => a.z0 - b.z0);
    if (cuts.length) {
      let z = za;
      for (const g of cuts) { if (g.z0 > z) yield* routeSteps(ctxAll, route, z, g.z0, mats, objects, true); z = Math.max(z, g.z1); }
      if (z < zb) yield* routeSteps(ctxAll, route, z, zb, mats, objects, true);
      return;
    }
  }
  const secs = sections(route, za, zb, 1), half = route.half, sh = route.shoulder, isMain = route === net.main;
  const structs = ctx.structs.filter((s) => s.route === route.id), structAt = (z) => { for (const s of structs) if (z >= s.z0 && z <= s.z1) return s; return null; };
  for (const s of secs) s.st = structAt(s.z);
  // ---- asphalt ----
  const asphalt = new GeoBuilder(); ribbon(asphalt, secs, -half, half, 0, 1 / 7, 1 / 7);
  pushMesh(objects, asphalt.build(), isMain ? mats.asphalt : mats.asphaltAlt, { receiveShadow: true });
  // ---- shoulders ---- (left & right). Skip where the shoulder would overlap the other carriageway.
  const shoulder = new GeoBuilder(); ribbon(shoulder, secs, -half - sh, -half, -0.02, 1 / 4, 1 / 4, (s) => s.railL || !isMain);
  ribbon(shoulder, secs, half, half + sh, -0.02, 1 / 4, 1 / 4, (s) => s.railR || !isMain); pushMesh(objects, shoulder.build(), mats.shoulder, { receiveShadow: true });
  yield;
  // ---- markings ----
  const mk = new GeoBuilder(true), lw = 0.14, spec = route.spec, markColor = route.type === 'construction' ? YELLOW : WHITE;
  const dashed = (period, on) => (s) => (s.arc % period) / period < on;
  ribbon(mk, secs, -half + 0.25, -half + 0.25 + lw, 0.012, 0, 0, (s) => s.railL || !isMain, markColor);  // edge lines
  ribbon(mk, secs, half - 0.25 - lw, half - 0.25, 0.012, 0, 0, (s) => s.railR || !isMain || route.side, markColor);
  if (route.type !== 'main') {
    // alt route: hide its inner edge line while overlapping the main road (handled by railAt filter above for main; for alt we approximate with gap)
  }
  const lanes = spec.lanes;
  for (let li = 1; li < lanes; li++) {
    const l = -half + li * spec.laneW, centre = spec.twoWay && li === lanes / 2;
    if (centre) {
      if (isMain) {
        ribbon(mk, secs, l - 0.2, l - 0.2 + lw, 0.012, 0, 0, null, markColor); ribbon(mk, secs, l + 0.2 - lw, l + 0.2, 0.012, 0, 0, null, markColor);
      } else if (route.type === 'tunnel') { ribbon(mk, secs, l - lw / 2, l + lw / 2, 0.012, 0, 0, null, YELLOW); } else {
        ribbon(mk, secs, l - lw / 2, l + lw / 2, 0.012, 0, 0, dashed(12, 0.45), markColor);
      }
    } else { ribbon(mk, secs, l - lw / 2, l + lw / 2, 0.012, 0, 0, dashed(12, 0.3), markColor); }
  }
  // Chamfered amber centre studs fit in the 120 mm gap between the double
  // stripes and use the existing marking batch, including its shadow pass.
  if (isMain && spec.twoWay) {
    const amber = [1,0.38,0.025], cap = [0.97,0.69,0.18];
    for (let i=1;i<secs.length-1;i++) {
      const s = secs[i];
      if (Math.floor((s.arc+3)/12)===Math.floor((secs[i-1].arc+3)/12)) continue;
      let prev;
      for (const [d,h,w,shade] of [[-0.074,-0.006,0.053,amber],[-0.032,0.028,0.045,cap],[0.032,0.028,0.045,cap],[0.074,-0.006,0.053,amber]]) {
        const row = [];
        for (const x of [-w,w]) row.push(mk.v(s.x+d*s.sin+x*s.nx,s.y+h,s.z+d*s.cos+x*s.nz,0,1,0,x+0.5,d+0.5,shade));
        if (prev) mk.quad(prev[0],prev[1],row[0],row[1]);
        prev = row;
      }
    }
  }
  pushMesh(objects, mk.build(), mats.marking, { receiveShadow: true });
  yield;
  // ---- rails / walls ----
  const rail = new GeoBuilder(), conc = new GeoBuilder(), posts = [], lr = half + sh + 0.25;
  for (const side of [-1, 1]) {
    const has = (s) => (side < 0 ? s.railL : s.railR) && (!s.st || s.st.kind !== 'tunnel'), onBridge = (s) => s.st && s.st.kind === 'bridge', l = side * lr;
    // guard rail beam (front + top + back)
    const beam = (s) => has(s) && !onBridge(s); wbeam(rail, secs, l, side, beam); wall(rail, secs, l + side * 0.08, 0.48, 0.82, side, beam, 0.25);
    ribbon(rail, secs, Math.min(l, l + side * 0.08), Math.max(l, l + side * 0.08), 0.82, 0, 0, beam);
    // bridge parapet
    const bp = (s) => has(s) && onBridge(s); wall(conc, secs, l, -0.05, 0.95, -side, bp, 0.25); wall(conc, secs, l + side * 0.35, -1.5, 0.95, side, bp, 0.25);
    ribbon(conc, secs, Math.min(l, l + side * 0.35), Math.max(l, l + side * 0.35), 0.95, 0.5, 0.25, bp); wall(rail, secs, l + side * 0.17, 0.95, 1.25, -side, bp, 0.25);
    // Reinforced footing extends below the carved terrain and overlaps the
    // gravel edge. Its inside face is always beyond the asphalt boundary.
    const inner = l - side*0.280, outer = l + side*0.184;
    ribbon(conc,secs,Math.min(inner,outer),Math.max(inner,outer),0.048,0.5,0.25,beam);
    wall(conc,secs,inner,-0.46,0.048,-side,beam);
    wall(conc,secs,outer,-0.46,0.048,side,beam);
    collectPosts(posts,secs,l,side,beam);
    yield;
  }
  pushMesh(objects, rail.build(), mats.rail, { castShadow: true, receiveShadow: true });
  pushMesh(objects, conc.build(), mats.concrete, { castShadow: false, receiveShadow: true });
  installPosts(posts,WB,mats,objects);
  yield;
  // ---- tunnels ----
  const tunnelSecs = secs.filter((s) => s.st && s.st.kind === 'tunnel'); if (tunnelSecs.length > 1) buildTunnel(tunnelSecs, route, mats, objects);
  for (const st of structs) {
    if (st.kind === 'tunnel') { for (const zp of [st.z0, st.z1]) if (zp >= za && zp < zb) buildPortal(route, zp, zp === st.z0 ? -1 : 1, mats, objects); }
  }
  // ---- bridges ----
  const bridgeSecs = secs.filter((s) => s.st && s.st.kind === 'bridge'); if (bridgeSecs.length > 1) buildBridge(bridgeSecs, route, ctxAll, mats, objects);
}

function pushMesh(objects, geo, mat, opt = {}) {
  if (!geo) return;
  const m = new THREE.Mesh(geo, mat); m.castShadow = !!opt.castShadow; m.receiveShadow = !!opt.receiveShadow; m.matrixAutoUpdate = false;
  objects.push({ mesh: m, geo });
  return m;
}

function buildTunnel(secs, route, mats, objects) {
  const prof = tunnelProfile(route), gb = new GeoBuilder(true), outer = new GeoBuilder(), np = prof.length;
  const per = [0];  // texture v follows the real distance around the arch (same scale as u along the road)
  for (let k = 1; k < np; k++) per.push(per[k - 1] + Math.hypot(prof[k][0] - prof[k - 1][0], prof[k][1] - prof[k - 1][1]));
  const rows = [];
  for (const s of secs) {
    const row = [];
    for (let k = 0; k < np; k++) {
      const [l, y] = prof[k];
      let nl = -l, ny = 3 - y; const len = Math.hypot(nl, ny) || 1; nl /= len;  // inward normal: from point toward axis (0, 3)
      ny /= len; const shade = y < 1.0 ? [0.82, 0.8, 0.76] : y < 4.4 ? [0.62, 0.6, 0.58] : [0.38, 0.38, 0.4];
      row.push(gb.v(s.x + s.nx * l, s.y + y, s.z + s.nz * l, s.nx * nl, ny, s.nz * nl, s.arc / 4, per[k] / 4, shade));
    }
    rows.push(row); const orow = [];
    for (let k = 0; k < np; k++) {
      const [l, y] = prof[k], sc = 1.08; let nl = l; let ny = y - 3;
      const len = Math.hypot(nl, ny) || 1;
      orow.push(outer.v(s.x + s.nx * l * sc, s.y + (y - 3) * sc + 3.3, s.z + s.nz * l * sc, (s.nx * nl) / len, ny / len, (s.nz * nl) / len, 0, 0));
    }
    rows.push(orow);
  }
  for (let i = 0; i + 2 < rows.length; i += 2) {
    const a = rows[i], b = rows[i + 2], oa = rows[i + 1], ob = rows[i + 3];
    for (let k = 0; k < np - 1; k++) {
      // inner surface (seen from inside)
      gb.idx.push(a[k], b[k], a[k + 1], a[k + 1], b[k], b[k + 1]); outer.idx.push(oa[k], oa[k + 1], ob[k], oa[k + 1], ob[k + 1], ob[k]);
    }
  }
  const g = gb.build();  // gb vertices interleaved with outer? (outer uses own builder) -> fine
  if (g) { const m = pushMesh(objects, g, mats.tunnel, { receiveShadow: false }); m.userData.tunnel = true; }
  pushMesh(objects, outer.build(), mats.concrete, {});
  const lights = []; let last = -1e9;  // ceiling light strips every 9 m of arc
  for (const s of secs) {
    if (Math.floor(s.arc / 9) === Math.floor(last / 9)) continue;
    last = s.arc;
    for (const l of [-route.half * 0.55, route.half * 0.55]) { lights.push([s.x + s.nx * l, s.y + 6.05, s.z + s.nz * l, Math.atan2(s.sin, s.cos)]); }
  }
  if (lights.length) {
    const lg = new THREE.BoxGeometry(0.35, 0.12, 2.2), im = new THREE.InstancedMesh(lg, mats.tunnelLight, lights.length), mm = new THREE.Matrix4();
    const q = new THREE.Quaternion(), e = new THREE.Euler();
    lights.forEach((p, i) => { e.set(0, p[3], 0); q.setFromEuler(e); mm.compose(new THREE.Vector3(p[0], p[1], p[2]), q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(i, mm); });
    im.computeBoundingSphere(); objects.push({ mesh: im, geo: lg, tunnelLights: lights });
  }
}

function buildPortal(route, z, dir, mats, objects) {
  const s = {}; route.sample(z, s); const W = route.half + route.shoulder + 0.4; const shape = new THREE.Shape();
  const Wf = W + 14; shape.moveTo(-Wf, -3); shape.lineTo(Wf, -3); shape.lineTo(Wf, 13);
  shape.lineTo(-Wf, 13); shape.lineTo(-Wf, -3); const hole = new THREE.Path(); hole.moveTo(-W, -0.2);
  hole.lineTo(W, -0.2); hole.lineTo(W, 4.3); hole.absarc(0, 4.3, W, 0, Math.PI, false); hole.lineTo(-W, -0.2);
  shape.holes.push(hole); const g = new THREE.ExtrudeGeometry(shape, { depth: 2.2, bevelEnabled: false, curveSegments: 16 });
  const m = new THREE.Matrix4();  // local: x across (l), y up, z along route. Our right normal = (nx, nz); tangent = (sin, cos)
  // basis: X axis -> right normal (so +x = +l), Y up, Z -> tangent
  m.makeBasis(new THREE.Vector3(-s.nx, 0, -s.nz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(s.sin, 0, s.cos)); m.setPosition(s.x, s.y, s.z);
  const off = new THREE.Matrix4().makeTranslation(0, 0, dir < 0 ? -2.2 : 0); g.applyMatrix4(off); g.applyMatrix4(m); g.computeVertexNormals();
  pushMesh(objects, g, mats.concrete, { castShadow: true, receiveShadow: true });
}

function buildBridge(secs, route, ctxAll, mats, objects) {
  const { net, terrain, ctx } = ctxAll, W = route.half + route.shoulder + 0.6, deck = new GeoBuilder();
  ribbon(deck, secs, W, -W, -1.6, 0.25, 0.25);  // underside
  // flip winding of underside: ribbon builds up-facing; build down-facing by swapping la/lb (done above) and fix normals
  for (let i = 1; i < deck.nor.length; i += 3) deck.nor[i] = -1;
  wall(deck, secs, -W, -1.6, 0, -1, null, 0.25); wall(deck, secs, W, -1.6, 0, 1, null, 0.25);
  pushMesh(objects, deck.build(), mats.concrete, { castShadow: true, receiveShadow: true });
  const piers = new GeoBuilder(); let last = -1e9;  // piers every 34 m of arc
  for (const s of secs) {
    if (Math.floor(s.arc / 34) === Math.floor(last / 34)) continue;
    last = s.arc; const st = s.st; if (s.z < st.z0 + 12 || s.z > st.z1 - 12) continue;
    const w = s.w || 0, gy = groundAt(terrain, net, w, s.z, ctx), top = s.y - 1.6, bot = Math.min(gy, -2) - 1;
    if (top - bot < 2) continue;
    for (const l of [-W * 0.45, W * 0.45]) {
      const cx = s.x + s.nx * l, cz = s.z + s.nz * l, r = 0.9, seg = 10;
      const base = piers.n;
      for (let k = 0; k <= seg; k++) {
        const a = (k / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a); piers.v(cx + ca * r, bot, cz + sa * r, ca, 0, sa, k / seg, 0);
        piers.v(cx + ca * r * 0.85, top, cz + sa * r * 0.85, ca, 0, sa, k / seg, (top - bot) / 4);
      }
      for (let k = 0; k < seg; k++) { const a = base + k * 2; piers.idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    }
  }
  pushMesh(objects, piers.build(), mats.concrete, { castShadow: true, receiveShadow: true });
}
