// Lightweight pooled point-sprite particles (smoke, sparks, spray).
import * as THREE from 'three';

const vert = /* glsl */ `
attribute float size; attribute float alpha; attribute vec3 color;
varying float vA; varying vec3 vC;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  // fade sprites that pass right in front of the lens instead of smearing the screen
  vA = alpha * smoothstep(1.2, 4.0, -mv.z); vC = color;
  gl_PointSize = min(size * (300.0 / -mv.z), 260.0);
  gl_Position = projectionMatrix * mv;
}`;
const frag = /* glsl */ `
varying float vA; varying vec3 vC;
void main(){
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d);
  float a = smoothstep(0.5, 0.0, r) * vA;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vC, a);
}`;

export class Particles {
  constructor(scene, max, additive) {
    this.max = max; this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max); this.alpha = new Float32Array(max); this.life = new Float32Array(max); this.maxLife = new Float32Array(max);
    this.grow = new Float32Array(max); this.a0 = new Float32Array(max); this.drag = new Float32Array(max); this.grav = new Float32Array(max);
    this.cursor = 0; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage)); this.geo = g;
    const m = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, m); this.points.frustumCulled = false; this.points.renderOrder = 5; scene.add(this.points);
    this.points.visible = false;
  }
  emit(x, y, z, vx, vy, vz, life, size, grow, alpha, r, g, b, drag = 1, grav = 0) {
    this.points.visible = this.colorsChanged = true;
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.max; this.pos[i * 3] = x; this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z; this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b; this.life[i] = life;
    this.maxLife[i] = life; this.size[i] = size; this.grow[i] = grow; this.a0[i] = alpha;
    this.alpha[i] = alpha; this.drag[i] = drag; this.grav[i] = grav;
  }
  update(dt) {
    if (!this.points.visible) return;
    let alive = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (this.alpha[i] !== 0) this.alpha[i] = 0; continue; }
      this.life[i] -= dt; const t = Math.max(0, this.life[i] / this.maxLife[i]); const k = Math.exp(-this.drag[i] * dt); this.vel[i * 3] *= k;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.grav[i] * dt; this.vel[i * 3 + 2] *= k; this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt; this.size[i] += this.grow[i] * dt;
      this.alpha[i] = this.a0[i] * t * Math.min(1, (1 - t) * 8 + 0.2);
      if (t > 0) alive = true;
    }
    this.points.visible = alive;
    if (!alive) return;
    const a = this.geo.attributes; a.position.needsUpdate = true; a.size.needsUpdate = true; a.alpha.needsUpdate = true;
    if (this.colorsChanged) { a.color.needsUpdate = true; this.colorsChanged = false; }
  }
  clear() { this.life.fill(0); this.alpha.fill(0); this.points.visible = false; }
}

// Each hot shaving draws a short, tapered segment of its ballistic path.
// The pool only uploads on emission. Cooling and motion use the game clock.
export class MetalSparks {
  constructor(scene) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0,-1,0, 0,1,0, 1,-1,0, 1,1,0], 3));
    geo.setIndex([0,2,1, 2,3,1]);
    for (const key of ['origin', 'velocity', 'timing']) {
      geo.setAttribute(key, new THREE.InstancedBufferAttribute(new Float32Array(192 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    }
    this.clock = { value: 0 };
    const mat = new THREE.ShaderMaterial({
      uniforms: { clock: this.clock }, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
      vertexShader: `
        uniform float clock;
        attribute vec3 origin, velocity, timing;
        varying vec3 streak;
        void main() {
          float age = clock - timing.x;
          if (age >= timing.y) { gl_Position = vec4(2.,2.,2.,1.); return; }
          float t = max(0., age - (1.-position.x)*(.012+.038*timing.y));
          vec3 p = origin + velocity*t - vec3(0.,7.5*t*t,0.);
          vec4 eye = modelViewMatrix * vec4(p,1.);
          vec3 v = mat3(modelViewMatrix)*(velocity-vec3(0.,15.*t,0.));
          vec2 dir = v.xy*(-eye.z) + eye.xy*v.z;
          float radius = min(timing.z, max(.001,-eye.z*.0038));
          eye.xy += vec2(-dir.y,dir.x)/max(.001,length(dir))*position.y*radius*(.5+.5*position.x);
          streak = vec3(position.xy, (1.-age/timing.y)*smoothstep(1.6,3.8,-eye.z));
          gl_Position = projectionMatrix*eye;
        }`,
      fragmentShader: `
        varying vec3 streak;
        void main() {
          float heat = streak.x*streak.z;
          vec3 color = mix(vec3(2.,.19,.008),vec3(4.,2.6,1.1),heat*heat);
          float core = exp2(-4.*streak.y*streak.y)*(1.-smoothstep(.88,1.,streak.x));
          gl_FragColor = vec4(color, core*heat);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    scene.add(this.mesh);
    this.clear();
  }
  clear() {
    this.clock.value = this.cursor = this.until = this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }
  emit(x, y, z, vx, vy, vz, k) {
    const geo = this.mesh.geometry, { origin, velocity, timing } = geo.attributes;
    const i = this.cursor, life = .16 + Math.random() * (.12 + .2*k);
    origin.setXYZ(i, x, y, z);
    velocity.setXYZ(i, vx, vy, vz);
    timing.setXYZ(i, this.clock.value, life, .008 + Math.random()*.012 + .004*k);
    origin.needsUpdate = velocity.needsUpdate = timing.needsUpdate = true;
    geo.instanceCount = Math.max(i + 1, geo.instanceCount);
    this.cursor = (i + 1) % origin.count;
    this.until = Math.max(this.until, this.clock.value + life);
    this.mesh.visible = true;
  }
  update(dt) {
    if (this.mesh.visible && (this.clock.value += dt) >= this.until) this.clear();
  }
}
