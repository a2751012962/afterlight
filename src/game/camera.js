// One car-relative camera frame for normal roads, rolls, loops and free flight.
import * as THREE from 'three';
import { clamp, damp, wrapAngle } from '../util.js';

const _rc = new THREE.Raycaster(), _org = new THREE.Vector3(), _dir = new THREE.Vector3();
const _hits = [], _list = [];
const _basis = new THREE.Matrix4(), _target = new THREE.Quaternion(), _angles = new THREE.Euler();
const _forward = new THREE.Vector3(), _up = new THREE.Vector3(), _right = new THREE.Vector3(), _center = new THREE.Vector3();

export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.pos = new THREE.Vector3(); this.look = new THREE.Vector3(); this.frame = new THREE.Quaternion();
    this.fov = 62; this.punch = {};
    this.snap();
  }


  snap() {
    this.initialized = false; this.lossFov = null;
    this.shake = this.land = this.roll = this.driftW = this.peak = this.lastAirY = this.lastVy = 0;
    this.bigJumpHold = 0;
    this.boom = 1;
    Object.assign(this.punch, { x: 0, z: 0, vx: 0, vz: 0 });
  }

  // A single obstruction test after impact offsets, including on the first frame
  // off a piece. Retract at once, then extend gradually once clear.
  _clearDeck(dt, blockers) {
    let limit = 1;
    if (blockers?.size) {
      _org.copy(_center).addScaledVector(_up, 0.74);
      _dir.subVectors(this.pos, _org);
      const length = _dir.length();
      _rc.set(_org, _dir.normalize()); _rc.far = length + 0.4;
      _hits.length = _list.length = 0;
      for (const mesh of blockers) if (mesh.parent) _list.push(mesh);
      _rc.intersectObjects(_list, false, _hits);
      if (_hits.length) limit = clamp((_hits[0].distance - 0.4) / length, 0, 1);
    }
    this.boom = Math.min(limit, damp(this.boom, limit, 3, dt));
    if (this.boom < 0.999) {
      _org.copy(_center).addScaledVector(_up, 0.74);
      this.pos.lerp(_org, 1 - this.boom);
    }
  }

  update(dt, car, opts) {
    if (opts.cameraReset) this.snap();
    // Keep the exact final view, even on a bank or during a spin.
    if (opts.lossTime != null && this.initialized) {
      this.lossFov ??= this.fov;
      const u = clamp(opts.lossTime / 1.6, 0, 1);
      this.cam.fov = this.fov = this.lossFov - 8*u*u*(3-2*u);
      this.cam.updateProjectionMatrix();
      return;
    }
    this.lossFov = null;
    const { speed, nitro, burst, drifting, groundAt, ceilingAt, wrecked, air, stunt } = opts;
    const v = car.vehicle, heading = car.psi ?? v.psi;
    const ay = Math.max(0, air?.y || 0);
    // Bridge brief touchdowns between big ramps without delaying the car's actual motion.
    this.bigJumpHold = ay > 0 && air.bigRamp ? 0.65 : Math.max(0, this.bigJumpHold - dt);
    const lift = this.bigJumpHold > 0 ? 1 : clamp(ay / 4, 0, 1);
    this.airK = this.initialized ? damp(this.airK, lift, this.bigJumpHold > 0 ? 3 : 5, dt) : lift;
    if (ay > 0) this.peak = Math.max(this.peak, ay);
    else if (this.lastAirY > 0) {
      if (this.peak > 0.6 && !this.bigJumpHold) {
        this.land = clamp(-this.lastVy / 14, 0.25, 1);
        this.shake = Math.max(this.shake, 0.2 + this.land * 0.3);
      }
      this.peak = 0;
    }
    this.lastAirY = ay; this.lastVy = air?.vy || 0; this.land = Math.max(0, this.land - dt * 2.6);

    // Smooth the basis, not world positions. Reusing a previous piece's position
    // after the exit makes the car drive away from the camera during the blend.
    const slip = speed > 3 && v.u > 0 ? wrapAngle(Math.atan2(v.vx, v.vz) - heading) : 0;
    const yaw = heading + slip * clamp((Math.abs(slip) - 0.05) / 0.5, 0, 0.6);
    this.driftW = damp(this.driftW, drifting ? clamp(slip, -0.6, 0.6) : 0, 4, dt);
    if (stunt) {
      // The stunt center already includes physical flight displacement.
      _center.copy(stunt.pos);
      _right.crossVectors(stunt.N, stunt.T).normalize();
      _up.crossVectors(stunt.T, _right);
      _target.setFromRotationMatrix(_basis.makeBasis(_right, _up, stunt.T)).normalize();
    } else {
      _center.copy(car.pos); _center.y += ay + 0.6;
      _target.setFromEuler(_angles.set((car.pitch || 0) * (1 - this.airK), yaw, 0, 'YXZ'));
    }
    if (!this.initialized) this.frame.copy(_target);
    // Ignore the spin of a wreck, but keep following the surface if it curves
    // under the car. A frozen world orientation would look back into a loop.
    else if (!wrecked || stunt) {
      // Slerp through inverted and vertical frames without a world-up singularity.
      const response = stunt ? 18 : 6;
      const turn = this.frame.angleTo(_target) * (1 - Math.exp(-response * dt));
      this.frame.rotateTowards(_target, Math.min(turn, 4.5 * dt));
    }
    _forward.set(0, 0, 1).applyQuaternion(this.frame);
    _up.set(0, 1, 0).applyQuaternion(this.frame);

    const narrow = clamp(1 - this.cam.aspect, 0, 0.6);
    // Ignore sudden gains in the speed-based framing. A real pad adds
    // its own lens effect below, independent of the size of the impulse.
    const gain = opts.passiveBoost ? 0 : 14 * dt;
    this.viewSpeed = this.initialized ? Math.min(speed, this.viewSpeed + gain) : speed;
    const pace = clamp(this.viewSpeed / 70, 0, 1);
    this.pace = this.initialized ? damp(this.pace, pace, 6, dt) : pace;
    const surge = burst ? 1 : opts.boostPad || (nitro && opts.perfectN) ? .86 : nitro ? .68 : 0;
    const fovT = 58 + narrow * 26 + clamp((this.viewSpeed - 8) / 72, 0, 1) * 13 + (13 - narrow*6)*surge
      + (this.kick || 0) + this.airK * 6 - this.land * 3 + Math.abs(this.driftW) * 6;
    const dist = 5.5 + narrow * 2.6 + this.pace * 2.7 + this.airK * 1.5;
    const h = 1.25 + this.pace * 0.7 + this.airK * 1.2 - this.land * 0.25;
    this.pos.copy(_center).addScaledVector(_forward, -dist).addScaledVector(_up, h);
    this.look.copy(_center).addScaledVector(_forward, 6 + this.pace * 4).addScaledVector(_up, 0.4 - this.airK * 0.7);

    this.shake = Math.max(0, this.shake - dt * 2.2);
    this.vib = this.shake * this.shake * 0.22;
    // Resolve the punch spring in short steps so a slow frame cannot amplify a hit.
    const p = this.punch, steps = Math.max(1, Math.ceil(dt * 60)), step = dt / steps;
    for (let i = 0; i < steps; i++) {
      p.vx -= (p.x * 260 + p.vx * 15) * step; p.vz -= (p.z * 260 + p.vz * 15) * step;
      p.x = clamp(p.x + p.vx * step, -0.75, 0.75); p.z = clamp(p.z + p.vz * step, -0.75, 0.75);
    }
    this.pos.x += p.x; this.pos.z += p.z;
    if (this.vib > 0) {
      const t = this.shakeTime = (this.shakeTime || 0) + dt;
      this.pos.x += Math.sin(t * 32) * this.vib;
      this.pos.y += Math.sin(t * 45) * this.vib;
    }

    if (!stunt) {
      const floor = groundAt(this.pos.x, this.pos.z), ceil = ceilingAt(this.pos.x, this.pos.z);
      if (floor != null) this.pos.y = Math.max(this.pos.y, floor + 1.2);
      if (ceil != null) this.pos.y = Math.min(this.pos.y, ceil);
    }
    this._clearDeck(dt, opts.blockers);
    this.cam.position.copy(this.pos); this.cam.up.copy(_up); this.cam.lookAt(this.look);
    this.roll = damp(this.roll, -this.driftW * 0.12 - this.airK * clamp(opts.steer || 0, -1, 1) * 0.04, 4, dt);
    if (Math.abs(this.roll) > 1e-4) this.cam.rotateZ(this.roll);
    const response = surge > .5 && fovT > this.fov ? 10 : 4;
    this.fov = this.initialized ? damp(this.fov, fovT, response, dt) : fovT;
    this.cam.fov = this.fov; this.cam.updateProjectionMatrix();
    this.initialized = true;
  }
}
