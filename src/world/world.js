import { refineStaticBatch } from './sceneryBounds.js';
// Chunk manager: builds terrain/road/props around the player incrementally and recycles far chunks.
import * as THREE from 'three';
import { RoadNetwork } from './roads.js';
import { Terrain, terrainSteps } from './terrain.js';
import { routeSteps } from './roadmesh.js';
import { buildProps, buildSigns, lodGeometry, propGeometries, propMaterials } from './props.js';
import { getMaterials } from '../render/materials.js';
import { buildLandmark } from './landmarks.js';
import { buildFantasy, fantasyMaterials } from './fantasy.js';
import { trackSteps, trackMaterials, CAM_BLOCKERS } from './stunts.js';
import { Ramps } from '../game/ramps.js';
import { CAR_LAYER } from '../render/carReflect.js';
import { SHADOW_LAYER } from '../render/layers.js';
import { canopyDepth, batchDistantTrees } from './groves.js';

const rooftop = new Set(['roofTank','acUnit','acBank','antenna','stairHut']);
const reflectiveProps = new Set(['lampPole', 'lampHead', 'chevron', 'building', 'house']);

export const CHUNK = 96;
const LOD_DIST = 180;

export class World {
  constructor(scene) {
    this.scene = scene; this.net = new RoadNetwork(); this.terrain = new Terrain(this.net); this.mats = getMaterials();
    this.chunks = new Map(); // index -> {group, objects, lamps, landmarks, tunnelLights}
    this.queue = null; // current build generator
    this.queueIdx = null; this.ahead = 1250; this.behind = 260; this.lamps = [];
    this.landmarks = [];
    this.distantTrees = batchDistantTrees(scene);
  }
  setViewDistance(ahead, compact = false) { this.ahead = ahead; this.compact = compact; }
  // Warm shared material variants for later chunks without building any of
  // their terrain or advancing traffic, race state, or pickup RNGs.
  async prewarmRoad(compile) {
    const shapes=propGeometries(), signs=propMaterials();
    const group=new THREE.Group(), surface=new THREE.BoxGeometry();
    const panel=new THREE.InstancedMesh(shapes.signPanel,signs.chevron,1);
    const pole=new THREE.InstancedMesh(shapes.signPost,signs.signPost,1);
    const lamps=new THREE.InstancedMesh(surface,this.mats.tunnelLight,1);
    // First skyline entering the draw distance used to link all facade
    // programs during the same race frame. Match the real batch attributes:
    // facade/trim use instanceColor, rooftop kit uses vertex colours only.
    const city=[], skyway=fantasyMaterials();
    for(const [geo,mat,tint] of [
      [shapes.building,signs.building,true], [shapes.building,signs.buildingTop,true],
      [shapes.trim,signs.trim,true], [shapes.roof.acBank ?? shapes.roof.acUnit,signs.roofKit,false],
      [shapes.billboard[0],signs.billboard,false],
      [shapes.roof.antennaBeacon,signs.beacon,false],
      [skyway.rockGeo,skyway.rock,false],
    ]) {
      if(!geo)continue;
      const instance=new THREE.InstancedMesh(geo,mat,1);
      if(tint)instance.setColorAt(0,new THREE.Color(1,1,1));
      city.push(instance);
    }
    // Generate the deck textures and compile the shared materials before
    // the first bridge enters the streaming window.
    for (const mat of Object.values(trackMaterials())) group.add(new THREE.Mesh(surface,mat));
    group.add(...city);
    group.add(panel,pole,lamps,new THREE.Mesh(surface,this.mats.tunnel),new THREE.Mesh(surface,this.mats.concrete));
    this.scene.add(group);
    try {
      await compile();
    } finally {
      this.scene.remove(group);
      for(const instance of city)instance.dispose();
      panel.dispose(); pole.dispose(); lamps.dispose(); surface.dispose();
    }
  }
  *_buildChunk(ci) {
    const z0 = ci * CHUNK, z1 = z0 + CHUNK, objects = [];
    const { geo, ctx } = yield* terrainSteps(this.terrain, this.net, z0, z1);
    const ctxAll = { net: this.net, terrain: this.terrain, ctx };
    const tm = new THREE.Mesh(geo, this.mats.terrain); tm.receiveShadow = true;
    ctxAll.groundMesh=geo;
    tm.matrixAutoUpdate = false; objects.push({ mesh: tm, geo }); yield;
    yield* routeSteps(ctxAll, this.net.main, z0, z1, this.mats, objects);
    for (const a of ctx.alts) yield* routeSteps(ctxAll, a, z0, z1, this.mats, objects);
    yield; const lamps = []; const lms = []; yield* buildProps(ctxAll, z0, z1, objects, lamps);
    yield; buildFantasy(ctxAll, z0, z1, objects, Ramps.prototype);
    yield; yield* trackSteps(this.net, z0, z1, objects);
    yield; buildSigns(ctxAll, z0, z1, objects, lms);
    const landmarks = [];
    for (const l of lms) {
      const lm = buildLandmark(ctxAll, l.fork, l.z);
      if (lm) { objects.push({ mesh: lm.object, geo: null, group: true, disposeMats: false }); landmarks.push(lm); }
    }
    const group = new THREE.Group(), tunnelLights = [];
    group.matrixAutoUpdate = false;
    for (const o of objects.slice()) {
      if (!o.silhouette) continue;
      // The cheap caster also supplies the rough reflection. Share transforms
      // and colours, never duplicate visible foliage on the main layer.
      const proxy=new THREE.InstancedMesh(o.silhouette,o.mesh.material,o.mesh.count);
      proxy.layers.set(SHADOW_LAYER);
      proxy.instanceMatrix=o.mesh.instanceMatrix;
      proxy.instanceColor=o.mesh.instanceColor;
      proxy.boundingSphere=o.mesh.boundingSphere;
      proxy.castShadow=true;
      proxy.customDepthMaterial=canopyDepth;
      o.cast=o.reflect=o.mesh.castShadow=false;
      objects.push({mesh:proxy,key:'canopyProxy',reflect:true});
    }
    for (const o of objects) {
      // Instance transforms and city batch origins are final at installation.
      // A changing LOD swaps geometry, never the transform of the batch.
      if (o.mesh.isInstancedMesh && o.mesh.matrixAutoUpdate) {
        o.mesh.updateMatrix();
        o.mesh.matrixAutoUpdate = false;
      }
      if(o.key==='canopyProxy') refineStaticBatch(o.mesh);
      // These patches only receive shadows. Allow for wind and per-blade
      // offsets in the vertex shaders when culling individual instances.
      else if(o.key==='verge' || o.key==='meadow') refineStaticBatch(o.mesh,true,2);
      else if(o.key==='grove' || rooftop.has(o.key)) refineStaticBatch(o.mesh,!o.cast && !o.reflect);
      group.add(o.mesh); if (reflectiveProps.has(o.key) || o.mesh.material === this.mats.rail || o.mesh.material === this.mats.post) o.reflect = true;
      if (o.tunnelLights) tunnelLights.push(...o.tunnelLights);
    }
    return { group, objects, lamps, landmarks, tunnelLights, z0, z1 };
  }
  _dispose(ch) {
    this.scene.remove(ch.group);
    for (const o of ch.objects) {
      o.probeMesh?.dispose?.();
      if (o.camBlocker) CAM_BLOCKERS.delete(o.mesh); if (o.geo) o.geo.dispose(); if (o.mesh.isInstancedMesh) o.mesh.dispose();
      if (o.group && o.disposeMats) {
        o.mesh.traverse((c) => { if (c.isMesh) { c.geometry.dispose(); const ms = Array.isArray(c.material) ? c.material : [c.material]; for (const m of ms) m.dispose(); } });
      }
    }
  }
  _firstChunk(z) {
    // Each continuous stunt mesh belongs to its entry chunk, even across a
    // teleport or a restart halfway through a long piece.
    return Math.floor((this.net?.stuntAt(z)?.z0 ?? z) / CHUNK);
  }
  _wanted(z) { return [this._firstChunk(z - this.behind), Math.floor((z + this.ahead) / CHUNK)]; }
  prime(z) {  // synchronous fill (loading screen)
    const [a, b] = this._wanted(z);
    for (let ci = a; ci <= b; ci++) {
      if (this.chunks.has(ci)) continue;
      const gen = this._buildChunk(ci); let r;
      do r = gen.next();
      while (!r.done);
      this._install(ci, r.value);
    }
    this._recycle(z); this._lod(z);
  }
  _install(ci, ch) { for (const o of ch.objects) if (o.camBlocker) { o.mesh.updateMatrixWorld(); CAM_BLOCKERS.add(o.mesh); } this.chunks.set(ci, ch); this.scene.add(ch.group); this._refreshLists(); }
  _refreshLists() {
    this.lamps = []; this.landmarks = []; this.tunnelLights = [];
    for (const ch of this.chunks.values()) {
      for (const l of ch.lamps) this.lamps.push(l);
      for (const l of ch.landmarks) this.landmarks.push(l);
      for (const l of ch.tunnelLights) this.tunnelLights.push(l);
    }
  }
  _recycle(z) {
    const [a, b] = this._wanted(z); let changed = false;
    for (const [ci, ch] of this.chunks) { if (ci < a - 1 || ci > b + 2) { this._dispose(ch); this.chunks.delete(ci); changed = true; } }
    if (changed) this._refreshLists();
  }
  // incremental update with a time budget (ms) trees in chunks beyond LOD_DIST swap to low-poly stand-ins and stop casting shadows
  _lod(z) {
    if (this.distantTrees) this.distantTrees.length = 0;
    const treeDetail = this.compact ? 88 : 158, treeBatch = this.compact ? 190 : 310;
    const grassDetail = this.compact ? 56 : 104;
    for (const ch of this.chunks.values()) {
      const d = Math.max(0, ch.z0 - z, z - ch.z1), far = d > LOD_DIST;
      const near = d < 68;  // Reuse the vehicle's planar reflection pass. Keep the road itself off that layer.
      if (ch.reflect !== near) {
        ch.reflect = near;
        for (const o of ch.objects) if (o.reflect) { if (near) o.mesh.layers.enable(CAR_LAYER); else o.mesh.layers.disable(CAR_LAYER); }
      }
      // Switch each crown batch at its own position. Swapping an entire
      // 96 m chunk at once makes unrelated trees pop in the same frame.
      const groves = ch.groves ??= ch.objects.filter(o=>o.key==='grove');
      for (const o of groves) {
        const distance=Math.abs(z-o.mesh.boundingSphere.center.z);
        const mid=o.silhouette || (o.hiGeo.name.startsWith('coastTree') ? o.hiGeo : o.loGeo);
        o.mesh.geometry=distance<treeDetail ? o.hiGeo : distance<treeBatch ? mid : distance>520 && o.skyline ? o.skyline : o.loGeo;
        o.mesh.castShadow=!!o.cast && distance<treeDetail;
        // Main-camera-only trees can share a draw at every detail level.
        // Keep multi-pass trees separate until their shadow and mirror retire.
        o.mesh.visible = distance < treeBatch && !!(o.cast || o.reflect);
        if (!o.mesh.visible) this.distantTrees.push(o.mesh);
      }
      const foliageNear = d<108, grass=d<(this.compact ? 72 : 126), meadow=d<96 ? Math.round(z/12)*12 : null;
      if (ch.far === far && ch.foliageNear===foliageNear && ch.grass===grass && ch.meadow===meadow && ch.grassDetail===grassDetail) continue;
      ch.grassDetail=grassDetail;
      ch.grass=grass; ch.meadow=meadow;
      ch.foliageNear=foliageNear;
      ch.far = far;
      for (const o of ch.objects) {
        if (o.key==='verge') o.mesh.visible=grass;
        if (o.key==='meadow') o.mesh.visible=meadow!==null && Math.abs(o.z-meadow)<=grassDetail;
        if (o.key==='sprigs') o.mesh.visible=meadow!==null;
        if (o.key==='canopyProxy') o.mesh.visible=foliageNear;
        if (!o.hiGeo || o.key==='grove') continue;
        const lo = o.loGeo || lodGeometry(o.key); if (!lo) continue;
        o.mesh.geometry = far ? lo : o.hiGeo;
        o.mesh.castShadow = !far && o.cast;
      }
    }
  }
  update(z, budgetMs = 5, dirSign = 1) {
    const t0 = performance.now(); this._recycle(z);
    // Reserve the normal driving budget if streaming falls one chunk behind.
    if (budgetMs < 2 && !this.isReady(z, this.ahead - CHUNK)) budgetMs = 2;
    while (performance.now() - t0 < budgetMs) {
      if (!this.queue) {
        const [a, b] = this._wanted(z);
        let best = null, bestD = Infinity;  // nearest missing chunk first, prefer direction of travel
        for (let ci = a; ci <= b; ci++) {
          if (this.chunks.has(ci)) continue;
          const cz = ci * CHUNK + CHUNK / 2; let d = Math.abs(cz - z); if ((cz - z) * dirSign < 0) d *= 1.5;
          if (d < bestD) { bestD = d; best = ci; }
        }
        if (best === null) break;
        this.queue = this._buildChunk(best); this.queueIdx = best;
      }
      const r = this.queue.next();
      if (r.done) { this._install(this.queueIdx, r.value); this.queue = null; }
    }
    this._lod(z);
  }
  isReady(z, ahead = 300) {
    const a = this._firstChunk(z - 100), b = Math.floor((z + ahead) / CHUNK);
    for (let ci = a; ci <= b; ci++) if (!this.chunks.has(ci)) return false;
    return true;
  }
  clear() { if (this.distantTrees) this.distantTrees.length = 0; for (const ch of this.chunks.values()) this._dispose(ch); this.chunks.clear(); this.queue = null; this._refreshLists(); }
}
