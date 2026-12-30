import * as THREE from 'three';
import { CAR_DIMS } from '../car/dimensions.js';
import { clamp } from '../util.js';

const capacity = 4096, lifetime = 15;
const point = new THREE.Vector3(), edge = new THREE.Vector3();

// A fixed ring of independent quads. Adjacent segments share edge positions,
// but a new slide or a jump can never join two unrelated wheel paths.
export class SkidMarks {
  constructor(scene) {
    const geo = new THREE.BufferGeometry();
    const indices = new Uint16Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      const j = i * 4;
      indices.set([j,j+1,j+2, j+2,j+1,j+3], i * 6);
    }
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    for (const [key, size] of [['position', 3], ['rubber', 4]]) {
      geo.setAttribute(key, new THREE.BufferAttribute(new Float32Array(capacity * 4 * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    this.clock = { value: 0 };
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      uniforms: { clock: this.clock, lifetime: { value: lifetime } },
      vertexShader: `
        attribute vec4 rubber;
        uniform float clock, lifetime;
        varying vec3 tread;
        void main() {
          float fade = 1.-smoothstep(lifetime*.55,lifetime,clock-rubber.w);
          tread = vec3(rubber.xy,rubber.z*fade);
          gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec3 tread;
        void main() {
          float u = tread.x, d = tread.y;
          float grain = fract(52.982 * fract(dot(floor(vec2(u*35.,d*12.)),vec2(.06711,.00584))));
          float edge = 1.-smoothstep(.67,1.,abs(u)+.12*(grain-.5));
          float grooves = smoothstep(.78,.97,cos(u*13.4))*(1.-smoothstep(.04,.24,fwidth(u)));
          float streaks = sin(u*51.+sin(3.*d))*(1.-smoothstep(.015,.09,fwidth(u)));
          float a = tread.z*edge*(.91+.16*grain-.32*grooves+.07*streaks);
          if (a < .004) discard;
          gl_FragColor = vec4(.004,.0045,.006,a);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.wheels = [CAR_DIMS.zRear, CAR_DIMS.zFront].flatMap(z => [-1, 1].map(side => ({
      x: side * CAR_DIMS.track / 2, z, point: new THREE.Vector3(), edge: new THREE.Vector3(),
    })));
    this.clear();
  }
  disconnect() {
    for (const w of this.wheels) w.active = false;
  }
  clear() {
    this.disconnect();
    this.clock.value = this.cursor = this.last = 0;
    this.mesh.geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
  }
  update(dt) {
    if (this.mesh.visible && (this.clock.value += dt) - this.last >= lifetime) this.clear();
  }
  sample(g) {
    const v = g.vehicle, body = g.trackBody, f = body.frame;
    if ((!v.drifting && Math.abs(v.slipR) <= .25) || v.speed <= 8 || g.gravel || g.air.y > 0 ||
        body.flight || f.air || f.rampHeight || g.fall || g.crashSeq || g.crashRoll || g.wrecked) {
      this.disconnect();
      return;
    }
    const rear = clamp(.47 + .66 * Math.max(Math.abs(v.slipR), Math.abs(v.beta)), .52, .91);
    const front = clamp((Math.abs(v.slipF) - .15) * 1.5, 0, .56);
    for (const w of this.wheels) {
      const density = w.z < 0 ? rear : front;
      if (!density) { w.active = false; continue; }
      point.set(w.x, .021, w.z).applyQuaternion(f.q).add(f.position);
      const distance = point.distanceTo(w.point);
      if (w.active && distance < .34) continue;
      edge.set(.15 + .065*density, 0, 0).applyQuaternion(f.q);
      if (w.active && distance < 2) {
        this.segment(w, distance, density);
        w.distance += distance;
      } else w.distance = 0;
      w.active = true;
      w.point.copy(point); w.edge.copy(edge); w.density = density;
    }
  }
  segment(w, distance, density) {
    const geo = this.mesh.geometry, { position, rubber } = geo.attributes;
    const start = this.cursor * 4;
    this.last = this.clock.value;
    for (let i = 0; i < 4; i++) {
      const end = i >= 2, p = end ? point : w.point, e = end ? edge : w.edge, s = i % 2 ? 1 : -1;
      position.setXYZ(start+i, p.x + s*e.x, p.y + s*e.y, p.z + s*e.z);
      rubber.setXYZW(start+i, s, w.distance + (end ? distance : 0), end ? density : w.density, this.last);
    }
    for (const a of [position, rubber]) {
      a.addUpdateRange(start*a.itemSize, 4*a.itemSize);
      a.needsUpdate = true;
    }
    geo.drawRange.count = Math.max(geo.drawRange.count, (this.cursor + 1) * 6);
    this.cursor = (this.cursor + 1) % capacity;
    this.mesh.visible = true;
  }
}
