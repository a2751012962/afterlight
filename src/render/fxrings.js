// Shaped light effects for pickups and skills, on top of the particle sparks:
//   ring    a glowing ring that bursts outward from a point and fades (flat on the road, or standing up)
//   pillar  a column of light that shoots up from a pickup and thins out aura    rings that spin around the player's car while a timed power (magnet, ghost, overdrive,
//           double score, shield) is running, one colour per power All additive and unlit, drawn from small pools so nothing is allocated during play.
import * as THREE from 'three';

const RING_N = 24, PILLAR_N = 10;
const ringNormal = new THREE.Vector3(0, 0, 1);

function additive(color) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
}
// a ring of light with a real glow profile instead of a flat band: a thin white-hot core line at
// radius 0.93 (of the mesh's unit size), a soft coloured halo either side and a faint haze inside.
// geometry from glowRingGeometry(); colour and opacity work like a MeshBasicMaterial's
export function glowRingGeometry(seg = 72) { return new THREE.RingGeometry(0.62, 1.1, seg, 1); }
export function glowRingMaterial(color, extra = {}) {
  const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, fog: false, ...extra });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader .replace('#include <common>', '#include <common>\nvarying float vGrR;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrR = length(position);');
    sh.fragmentShader = sh.fragmentShader .replace('#include <common>', '#include <common>\nvarying float vGrR;')
      .replace(
        '#include <color_fragment>',
        `float grD = vGrR - 0.93;
        float grCore = exp(-grD * grD / 0.00018);
        float grHalo = exp(-grD * grD / 0.0036);
        float grIn = smoothstep(0.62, 0.9, vGrR) * step(vGrR, 0.93) * 0.18;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), grCore * 0.75) * (grCore * 2.6 + grHalo * 0.9 + grIn);`
      );
  };
  m.customProgramCacheKey = () => 'glowRing';
  return m;
}

export class FxRings {
  constructor(scene) {
    const ringGeo = glowRingGeometry(64), pillarGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0); this.rings = []; this.pillars = [];
    for (let i = 0; i < RING_N; i++) {
      const m = new THREE.Mesh(ringGeo, glowRingMaterial(0xffffff)); m.visible = false; m.frustumCulled = false; m.renderOrder = 5;
      scene.add(m); this.rings.push({ m, t: 0, T: 1, r0: 1, r1: 5, vx: 0, vz: 0, a: 1 });
    }
    for (let i = 0; i < PILLAR_N; i++) {
      const m = new THREE.Mesh(pillarGeo, additive(0xffffff)); m.visible = false; m.frustumCulled = false; m.renderOrder = 5;
      scene.add(m); this.pillars.push({ m, t: 0, T: 1, w: 1, h: 10, vx: 0, vz: 0 });
    }
    this.ri = 0; this.pi = 0;
    this.aura = new THREE.Group();  // the aura: three rings around the car, tilted differently, each showing one active power
    this.auraRings = [0, 1, 2].map((k) => {
      const m = new THREE.Mesh(new THREE.TorusGeometry(2.05 + k * 0.2, 0.04, 6, 64), additive(0xffffff)); m.visible = false; this.aura.add(m);
      return m;
    });
    this.aura.renderOrder = 5; scene.add(this.aura);
  }
  // a ring bursting out from (x, y, z); flat on the ground unless upright (then it faces along yaw)
  ring(x, y, z, color, { r0 = 0.6, r1 = 6, T = 0.55, upright = false, yaw = 0, vx = 0, vz = 0, a = 1, normal } = {}) {
    const R = this.rings[this.ri]; this.ri = (this.ri + 1) % RING_N; R.t = 0; R.T = T;
    R.r0 = r0; R.r1 = r1; R.vx = vx; R.vz = vz;
    R.a = a; const m = R.m; m.material.color.set(color); m.position.set(x, y, z);
    if (normal) m.quaternion.setFromUnitVectors(ringNormal, normal);
    else if (upright) m.rotation.set(0, yaw, 0);
    else m.rotation.set(-Math.PI / 2, 0, 0);
    m.visible = true;
  }
  pillar(x, y, z, color, { w = 1.1, h = 14, T = 0.6, vx = 0, vz = 0 } = {}) {  // a column of light shooting up from (x, y, z)
    const P = this.pillars[this.pi]; this.pi = (this.pi + 1) % PILLAR_N; P.t = 0; P.T = T;
    P.w = w; P.h = h; P.vx = vx; P.vz = vz;
    P.m.material.color.set(color); P.m.position.set(x, y, z); P.m.visible = true;
  }
  update(dt, time, car, colors) {  // colours: up to three active powers, drawn round the car at (x, y, z) heading yaw
    for (const R of this.rings) {
      if (!R.m.visible) continue;
      R.t += dt; const f = R.t / R.T;
      if (f >= 1) { R.m.visible = false; continue; }
      // fast out, slowing: the ring snaps open then drifts
      const e = 1 - (1 - f) * (1 - f) * (1 - f), s = R.r0 + (R.r1 - R.r0) * e; R.m.scale.set(s, s, s); R.m.position.x += R.vx * dt;
      R.m.position.z += R.vz * dt; R.m.material.opacity = R.a * (1 - f) * (1 - f);
    }
    for (const P of this.pillars) {
      if (!P.m.visible) continue;
      P.t += dt; const f = P.t / P.T;
      if (f >= 1) { P.m.visible = false; continue; }
      const w = P.w * (1 - f * 0.8); P.m.scale.set(w, P.h * Math.min(1, f * 5), w); P.m.position.x += P.vx * dt; P.m.position.z += P.vz * dt;
      P.m.material.opacity = 0.55 * (1 - f);
    }
    const n = car ? colors.length : 0; this.aura.visible = n > 0; if (!n) return;
    this.aura.position.set(car.x, car.y + 0.55, car.z); this.aura.rotation.set(0, car.yaw, 0);
    this.auraRings.forEach((m, k) => {
      m.visible = k < n; if (!m.visible) return;
      m.material.color.set(colors[k]);
      // Keep the overdrive cue on the road below the rocker panels.
      // Other power colours still use their individual orbit heights.
      const overdrive=colors[k]===0xff8a3a;
      m.position.y=overdrive ? -.47 : 0;
      if(overdrive){
        const pulse=.5+.5*Math.sin(time*6.);
        m.rotation.set(Math.PI/2,0,0);
        m.scale.set(.73+.035*pulse,1.24+.04*pulse,.32);
        m.material.opacity=.075+.06*pulse;
        return;
      }
      // each ring wobbles about its own tilt and spins at its own rate; a slow breathing pulse on top
      m.rotation.set(Math.PI / 2 + Math.sin(time * 1.3 + k * 2.1) * (0.25 + k * 0.12), Math.cos(time * 1.1 + k) * 0.2, time * (1.5 + k * 0.7) * (k % 2 ? -1 : 1));
      m.material.opacity = 0.4 + 0.2 * Math.sin(time * 6 + k * 1.7); const s = 1 + 0.04 * Math.sin(time * 4 + k); m.scale.set(s * 0.9, s * 1.15, s);
    });
  }
}
