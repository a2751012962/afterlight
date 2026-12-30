// Speed traps: an overhead camera gantry every kilometre and a half of main road, and one near the end
// of each speedway. Crossing it reads your speed and rates it in stars; the best reading is kept.
import { propContact } from './vehicleContact.js';
import { roadObjects } from './roadObjects.js';
import { canvas, canvasTexture } from '../render/canvas.js';
import * as THREE from 'three';
import { hashf } from '../util.js';

const SEG = 1500, RAMP_SEG = 620; // keep clear of the main-road ramp slots (see ramps.js)
export const TRAP_STARS = [200, 235, 270]; // km/h for one, two, three stars

function signTexture() {
  const c = canvas(256, 64), x = c.getContext('2d'); x.fillStyle = '#0d1420'; x.fillRect(0, 0, 256, 64);
  x.strokeStyle = '#ff3b3b'; x.lineWidth = 4; x.strokeRect(3, 3, 250, 58); x.fillStyle = '#ffffff';
  x.font = 'bold 34px "Microsoft YaHei", "PingFang SC", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('测速  ◉', 128, 34);
  const t = canvasTexture(c);
  return t;
}

const _s = {}, point = new THREE.Vector3(), hit = {};

export class SpeedTraps {
  constructor(scene, net) {
    this.scene = scene; this.net = net; this.live = new Map(); this.used = new Set();
    this.time = 0; this.postGeo = new THREE.BoxGeometry(0.45, 7, 0.45); this.beamGeo = new THREE.BoxGeometry(1, 0.55, 0.6); this.camGeo = new THREE.BoxGeometry(0.9, 0.6, 1.1);
    this.lensGeo = new THREE.CircleGeometry(0.22, 16); this.signGeo = new THREE.PlaneGeometry(4, 1);
    this.steel = new THREE.MeshStandardMaterial({ color: 0x3b4048, metalness: 0.6, roughness: 0.45 }); this.lens = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
    this.signMat = new THREE.MeshBasicMaterial({ map: signTexture(), side: THREE.DoubleSide, toneMapped: false });
  }
  _free(t) { this.scene.remove(t.group); }
  reset() { for (const t of this.live.values()) this._free(t); this.live.clear(); this.used.clear(); }
  _slots(route, z0, z1, out) {
    if (route.type === 'speedway') { const z = route.z1 - route.fork.ramp - 140; if (z >= z0 && z <= z1) out.push({ id: `${route.id}:t`, route, z }); return; }
    if (route !== this.net.main) return;
    for (let k = Math.floor(z0 / SEG); k <= Math.floor(z1 / SEG); k++) {
      let z = k * SEG + 700 + (hashf(k, 811) - 0.5) * 300; if (z < 1300 || z < z0 || z > z1) continue;
      const f = this.net.forkAt(z) || this.net.forkAt(z + 250) || this.net.forkAt(z - 250); if (f && (Math.abs(z - f.z0) < 250 || Math.abs(z - f.z1) < 250)) continue;
      const rz = Math.floor(z / RAMP_SEG) * RAMP_SEG + RAMP_SEG * 0.55; if (Math.abs(z - rz) < 130) z = rz + 160; if (this.net.surfaceAt(z)) continue;
      out.push({ id: `m:t${k}`, route, z });
    }
  }
  _build(d) {
    const g = new THREE.Group(); d.route.sample(d.z, _s); g.position.set(_s.x, _s.y, d.z); g.rotation.y = Math.atan2(_s.sin, _s.cos);
    const half = d.route.half + 1.1;
    for (const sx of [-1, 1]) { const p = new THREE.Mesh(this.postGeo, this.steel); p.position.set(sx * half, 3.5, 0); g.add(p); }
    const beam = new THREE.Mesh(this.beamGeo, this.steel); beam.scale.x = half * 2 + 0.5; beam.position.set(0, 6.8, 0); g.add(beam);
    for (const sx of [-0.45, 0.45]) {  // camera boxes look back down the road at the oncoming car, with the sign between them
      const cam = new THREE.Mesh(this.camGeo, this.steel); cam.position.set(sx * half, 6.2, -0.3); g.add(cam); const l = new THREE.Mesh(this.lensGeo, this.lens);
      l.position.set(sx * half, 6.2, -0.86); l.rotation.y = Math.PI; g.add(l);
    }
    const sign = new THREE.Mesh(this.signGeo, this.signMat); sign.position.set(0, 7.6, -0.35); sign.rotation.y = Math.PI; g.add(sign);
    this.scene.add(g);
    return g;
  }
  update(dt, pz, routes) {
    this.time += dt; const want = roadObjects(this, routes, pz - 60, pz + 900);
    for (const [id, d] of want) if (!this.live.has(id)) this.live.set(id, { ...d, group: this._build(d) });
    this.lens.color.setRGB(0.6 + Math.max(0, Math.sin(this.time * 7)) * 0.4, 0.08, 0.08);  // the lens blinks
  }
  checkFrame(g) {
    for (const [id, t] of this.live) {
      if (t.route !== g.route || !t.group.visible || Math.abs(g.routeProj.z - t.z) > 5) continue;
      const half = t.route.half + 1.1, group = t.group;
      // Each solid part has its own box. The opening below the cameras is empty.
      const overlaps = (x, y, z, w, h, d) => {
        point.set(x, y, z).applyQuaternion(group.quaternion).add(group.position);
        return propContact(g, point, group.quaternion, w, h, d, hit, true);
      };
      if (overlaps(0, 6.8, 0, half * 2 + 0.5, 0.55, 0.6) ||
          overlaps(0, 7.6, -0.35, 4, 1, 0.05) ||
          [-1, 1].some(side => overlaps(side * half, 3.5, 0, 0.45, 7, 0.45) ||
            overlaps(side * half * 0.45, 6.2, -0.3, 0.9, 0.6, 1.1))) {
        group.visible = false;
        this.used.add(id);
        const car = g.trackBody.flight || g.trackBody.frame.position;
        point.x = car.x;
        point.y = Math.min(car.y + 1, point.y + 3.5);
        g._breakFrame(point, true);
      }
    }
  }
  cross(pz0, pz1, route) {  // the trap the car just passed under (between pz0 and pz1 on this route), once
    for (const [id, t] of this.live) { if (t.route !== route || this.used.has(id)) continue; if (pz0 < t.z && pz1 >= t.z) { this.used.add(id); return t; } }
    return null;
  }
}
