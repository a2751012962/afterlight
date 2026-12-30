import { Matrix4, Quaternion, Vector3 } from 'three';
import { airWall } from '../world/roadside.js';
import { stuntPose } from '../world/stunts.js';
import { clamp, smoothstep } from '../util.js';

const G = 9.81;
// A one-second hold shifts the line about 1.5 m on a level jump.
const AIR_TRIM_SPEED = 1.74, AIR_TRIM_ACCEL = 5.76, AIR_TRIM_BRAKE = 9;
export const AIR_CONTROL_BONUS = [0, 6, 10];
const road = {}, before = {}, after = {}, basis = new Matrix4(), yaw = new Quaternion();
const up = new Vector3(0, 1, 0), offset = new Vector3(), velocity = new Vector3();
const frame = () => ({
  position: new Vector3(), T: new Vector3(), N: new Vector3(), right: new Vector3(), q: new Quaternion(),
});

// Route coordinates are the unwrapped tyre plane. T and right lift a velocity
// from that plane into world space, including the backwards half of a loop.
function sample(g, pr, f) {
  const { route, net, vehicle: v } = g;
  f.rampHeight = f.rampPitch = 0;
  const sp = route === net.main && stuntPose(net, pr.z, pr.lateral, f, v.psi);
  if (sp) {
    f.position.set(f.x, f.y, f.z).addScaledVector(f.N, 0.02);
    f.right.crossVectors(f.T, f.N).normalize();
    return;
  }
  route.sample(pr.z - 1, before);
  route.sample(pr.z + 1, after);
  const grade = (after.y - before.y) * 0.5 * pr.cos;
  f.piece = null;
  f.air = !!(route === net.main && net.gapAt(pr.z));
  if (g.ramps.live.size) g.ramps.surface(route, pr.z, pr.lateral, f);
  f.position.set(v.x, pr.y + f.rampHeight, v.z);
  f.T.set(pr.sin, grade, pr.cos).normalize();
  f.right.set(-pr.cos, 0, pr.sin);
  f.N.crossVectors(f.right, f.T);
  f.q.setFromRotationMatrix(basis.makeBasis(offset.copy(f.right).negate(), f.N, f.T));
  f.q.multiply(yaw.setFromAxisAngle(up, v.psi - Math.atan2(pr.sin, pr.cos)));
  f.stretch = Math.hypot(1, grade) / pr.cos;
  f.curvature = (after.y + before.y - 2 * pr.y) * pr.cos ** 2 / (1 + grade ** 2) ** 1.5;
}

// Corrections are in physical metres. A metre along a loop generally
// corresponds to less than a metre of progress on the unfolded route.
export function shiftOnTrack(driver, nx, nz, distance, point = driver.vehicle) {
  const frame = driver?.trackBody?.frame;
  if (frame) {
    const { sin, cos } = driver.routeProj;
    const along = (nx * sin + nz * cos) * (1 / (cos * frame.stretch) - 1);
    nx += along * sin;
    nz += along * cos;
  }
  point.x += nx * distance;
  point.z += nz * distance;
}

// On a loop the deck can meet the car again long before a flat-road
// ballistic estimate predicts. Probe only at trick selection, without
// changing the real car, AI, collision state or launch velocity.
export function canFinishTrick(g, duration) {
  if (!g.trackBody?.frame.piece) return true;
  // The high edge of a bank can meet the car earlier than the centre.
  // Reserve two prediction steps for changes of line and suspension travel.
  for (const steer of [0, -1, 1]) {
    if (!clearsDeck(g, duration + .05, steer)) return false;
  }
  return true;
}

function clearsDeck(g, duration, airSteer) {
  const probe = new TrackBody(), route = g.route;
  const sim = {
    net: g.net, route, routeProj: g.routeProj, ramps: g.ramps, skills: g.skills,
    vehicle: { ...g.vehicle }, air: { ...g.air },
    _pickRoute(x, z) { return route.project(x, z, {}); },
  };
  const steps = Math.ceil(duration * 40);
  const input = { airSteer, nitro: g.nitroOn ? 1 : 0, burst: g.burstT > 0 };
  for (let i = 0; i < steps; i++) {
    sim.routeProj = probe.step(sim, sim.routeProj, duration / steps, input, { edgeAssist: true });
    if (!probe.flight || probe.missed) return false;
  }
  return true;
}

// Keep the driver's line through open forks and intentional ground drifts.
function assistEdge({ vehicle: v, route }, pr, forward, dt) {
  if (forward < 8 || v.driftMode) return;
  const side = Math.sign(pr.lateral);
  const lateral = v.vz * pr.sin - v.vx * pr.cos;
  const outward = side * lateral;
  if (outward <= 0) return;
  const predicted = Math.abs(pr.lateral) + Math.min(outward * .3, route.half * .4);
  const weight = smoothstep(route.half * .6, route.half, predicted);
  if (!weight || !route.railAt(pr.z)[side > 0 ? 1 : 0]) return;
  // Turn the nose with the velocity to preserve slip.
  const change = side * weight * Math.min(22, outward * 6) * dt;
  v.vx += pr.cos * change;
  v.vz -= pr.sin * change;
  v.psi += Math.atan2(lateral, forward) - Math.atan2(lateral - change, forward);
}

// In flight the handbrake cannot slow a slide. Dampen launch momentum in
// the deck's local frame and fade only the outward steering request.
function assistLanding(route, pr, frame, trim, steer, dt) {
  const side = Math.sign(pr.lateral);
  if (!side || airWall(route, pr.z, frame) || !route.railAt(pr.z)[side > 0 ? 1 : 0]) return steer;
  const distance = Math.abs(pr.lateral);
  const edge = smoothstep(route.half * .75, route.half, distance);
  const outward = side * (velocity.dot(frame.right) - trim);
  if (outward > 0) {
    const predicted = distance + Math.min(outward * .45, route.half * .65);
    const weight = smoothstep(route.half * .65, route.half, predicted);
    // Leave room for the chassis on landing. A steep bank can also add
    // lateral speed as the deck rotates beneath the airborne car.
    const gain = 1 + Math.max(edge, Math.abs(frame.right.y));
    const correction = weight * gain * Math.min(36, outward * 10) * dt;
    velocity.addScaledVector(frame.right, -side * correction);
  }
  return side * steer < 0 ? steer * (1 - edge) : steer;
}

export class TrackBody {
  constructor() {
    this.frame = frame();
    this.point = new Vector3();
    this.previous = new Vector3();
    this.previousAttitude = new Quaternion();
    this.flight = null;
    this.airTrim = 0;
    this.attitude = new Quaternion();
    this.load = 1;
    this.compression = this.springSpeed = 0;
    this.clearance = 0;
  }

  step(g, pr, dt, input, env) {
    const { vehicle: v, air } = g, f = this.frame;
    sample(g, pr, f);
    const forward = v.vx * pr.sin + v.vz * pr.cos;
    // Tyres can push away from a surface, never pull towards it.
    const reaction = G * f.N.y + forward * forward * f.curvature;
    this.load = f.air || air.y > 0 ? 0 : Math.max(0, reaction / G);
    if (this.flight && air.y === 0) this.flight = null; // restart / recovery
    this.springSpeed += (300 * (clamp((this.load - 1) * 0.012, -0.025, 0.055) - this.compression) - 24 * this.springSpeed) * dt;
    this.compression = clamp(this.compression + this.springSpeed * dt, -0.04, 0.095);

    if (this.flight || air.y > 0 || air.vy > 0 || f.air || reaction <= 0) {
      return this.freeStep(g, pr, dt, input, forward, env.edgeAssist);
    }

    if (env.edgeAssist && !input.handbrake) assistEdge(g, pr, forward, dt);
    const oldX = v.x, oldZ = v.z, oldRoute = g.route;
    const along = Math.sin(v.psi) * pr.sin + Math.cos(v.psi) * pr.cos;
    env.grade = env.gradeFor((f.T.y + Math.sin(f.rampPitch)) * along);
    env.grip *= clamp(Math.sqrt(this.load), 0.18, 1.65);
    // Bank gravity acts across the road even when the driver is coasting.
    const downhill = -G * f.right.y;
    const staticGrip = reaction * env.grip * v.p.muF;
    const side = (downhill - clamp(downhill, -staticGrip, staticGrip)) * dt;
    v.vx -= pr.cos * side;
    v.vz += pr.sin * side;
    v.step(dt, input, env);
    const ds = (v.x - oldX) * pr.sin + (v.z - oldZ) * pr.cos;
    const correction = ds * (1 / (f.stretch * pr.cos) - 1);
    v.x += pr.sin * correction;
    v.z += pr.cos * correction;
    const next = g._pickRoute(v.x, v.z);
    sample(g, next, f);
    // The first sample beyond the edge already has no support. Integrate
    // from the last solid pose instead of riding an invisible chord.
    if (f.air && !g.ramps.hit?.(oldRoute, pr.z, next.z, next.lateral)) {
      g.route = oldRoute;
      v.x = oldX; v.z = oldZ;
      sample(g, pr, f);
      this.load = 0;
      return this.freeStep(g, pr, dt, input, v.vx * pr.sin + v.vz * pr.cos, env.edgeAssist);
    }
    if (f.rampHeight) f.q.multiply(yaw.setFromAxisAngle(offset.set(1, 0, 0), -f.rampPitch));
    return next;
  }

  // Commit collision corrections before another object tests this car, and
  // before interpolation. Do not apply the same separation again next tick.
  syncContact(g) {
    const { vehicle: v, air, routeProj: pr } = g, f = this.frame;
    if (!this.flight) {
      sample(g, pr, f);
      if (f.rampHeight) f.q.multiply(yaw.setFromAxisAngle(offset.set(1, 0, 0), -f.rampPitch));
      return;
    }
    const dx = v.x - this.lastX, dz = v.z - this.lastZ;
    const dy = air.y - Math.max(0.001, this.clearance);
    this.point.addScaledVector(f.T, (dx * pr.sin + dz * pr.cos) * f.stretch * pr.cos)
      .addScaledVector(f.right, dz * pr.sin - dx * pr.cos).addScaledVector(f.N, dy);
    this.clearance += dy;
    this.lastX = v.x; this.lastZ = v.z;
  }

  freeStep(g, pr, dt, input, forward, edgeAssist) {
    const { vehicle: v, air, skills, route } = g, f = this.frame;
    if (!this.flight) {
      this.flight = this.point.copy(f.position).addScaledVector(f.N, air.y);
      this.airTrim = 0;
      this.attitude.copy(f.q);
      this.clearance = air.y;
      if (!air.y) { air.t = 0; air.t0 = g.time; }
    } else this.syncContact(g);
    this.previous.copy(this.point);
    this.previousAttitude.copy(this.attitude);
    const lateral = -v.vx * pr.cos + v.vz * pr.sin;
    velocity.copy(f.T).multiplyScalar(forward).addScaledVector(f.right, lateral).addScaledVector(f.N, air.vy);
    const gravity = G * (skills.gMul || 1) / (velocity.y < 0 ? 1 + (skills.lv.glide || 0) * 0.9 : 1);
    // With no tyre drive, the engine can't counter drag. The jet is still
    // power-limited and follows the car's nose, not the missing road below.
    const speed = velocity.length();
    const power = input.burst ? v.p.burstPower : v.p.nitroPower;
    const force = input.burst ? v.p.burstForce : v.p.nitroForce;
    const jet = Math.min(force, power / Math.max(4, speed)) * (input.burst ? 1 : input.nitro || 0);
    const drag = 1 / (1 + dt * speed * v.p.dragC / v.p.mass);
    velocity.multiplyScalar(drag);
    velocity.addScaledVector(offset.set(0, 0, 1).applyQuaternion(this.attitude), dt * jet / v.p.mass);
    // Keep the player's lateral correction separate from launch and crash
    // momentum. A barrel roll must not reverse the controls halfway through.
    this.airTrim *= drag;
    let steer = input.airSteer || 0;
    if (edgeAssist) steer = assistLanding(route, pr, f, this.airTrim, steer, dt);
    if (steer || this.airTrim) {
      // Apply skill steering before contact queries, on the same clock as
      // the base input. Scale braking too so release takes the same time.
      const gain = 1 + AIR_CONTROL_BONUS[skills.lv.aircontrol || 0] / AIR_TRIM_ACCEL;
      const scale = air.y > .3 ? gain : 1;
      const target = -AIR_TRIM_SPEED * scale * clamp(steer, -1, 1);
      const step = dt * (target && target * this.airTrim >= 0 ? AIR_TRIM_ACCEL * scale : AIR_TRIM_BRAKE * gain);
      const change = clamp(target - this.airTrim, -step, step);
      velocity.addScaledVector(f.right, change);
      this.airTrim += change;
    }
    this.point.addScaledVector(velocity, dt);
    this.point.y -= gravity * dt * dt / 2;
    velocity.y -= gravity * dt;
    air.t += dt;
    v.drifting = v.driftMode = v.braking = false;
    v.slipF = v.slipR = v.ax = v.ay = 0;
    v.w *= Math.exp(-3 * dt);
    v.psi += v.w * dt;
    v.wheelAngle += v.u * dt / 0.345;

    // Project only onto the neighbouring ribbon. A global nearest-road
    // query could switch to the other level at a crossing.
    let next = pr;
    if (!f.piece) {
      v.x = this.point.x; v.z = this.point.z;
      next = g._pickRoute(v.x, v.z);
      sample(g, next, f);
    }
    if (f.piece) {
      for (let i = 0; i < 3; i++) {
        offset.subVectors(this.point, f.position);
        const dz = clamp(offset.dot(f.T) / f.stretch, -1.5, 1.5);
        const dl = clamp(offset.dot(f.right), -1.5, 1.5);
        if (Math.abs(dz) + Math.abs(dl) < 0.0001) break;
        const z = next.z + dz, lat = next.lateral + dl;
        route.sample(z, road);
        v.x = road.x + road.nx * lat; v.z = z + road.nz * lat;
        next = g._pickRoute(v.x, v.z);
        sample(g, next, f);
        if (!f.piece) break;
      }
    }
    this.lastX = v.x; this.lastZ = v.z;
    const u = velocity.dot(f.T), l = velocity.dot(f.right);
    v.vx = u * next.sin - l * next.cos; v.vz = u * next.cos + l * next.sin;
    v.u = v.vx * Math.sin(v.psi) + v.vz * Math.cos(v.psi);
    v.vy = v.vx * Math.cos(v.psi) - v.vz * Math.sin(v.psi);
    const d = offset.subVectors(this.point, f.position).dot(f.N);
    const inward = -velocity.dot(f.N);
    const outside = Math.abs(next.lateral) > g.route.half + g.route.shoulder && !airWall(g.route,next.z,f);
    if (!f.air && !outside && d <= 0.001 && inward > 0 && this.clearance > -0.15) {
      this.flight = null;
      this.airTrim = 0;
      this.springSpeed += Math.min(3.5, inward * 0.29);
      if (air.t > 0.075) air.landing = { duration: air.t, impact: inward };
      air.y = air.vy = air.t = 0;
      this.clearance = 0;
    } else {
      this.clearance = d;
      air.y = Math.max(0.001, d);
      air.vy = -inward;
      // In a tight loop the deck can turn back into the nose before the
      // apex. Carry the bank through takeoff, then level on descent. Only
      // rotate the chassis: position and momentum stay ballistic.
      if (f.piece && !f.air && d >= 0 && ((!outside && d < 1.2) || inward > 0))
        this.attitude.rotateTowards(f.q, dt * 5.25);
      else if (inward > 0 && d < 2) this.attitude.rotateTowards(f.q, dt * 4);
      if ((outside && Math.abs(next.lateral) > g.route.half + g.route.shoulder + 1.2) || d < -1.5 || (!f.air && d < -0.15) || (outside && d < 0) ||
          (f.piece && f.N.y < -0.2 && d > 8) || air.t > 9) {
        this.missed = f.piece || g.net.gapAt(next.z) || { z1: next.z };
      }
    }
    return next;
  }
}
