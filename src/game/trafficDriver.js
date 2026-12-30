// Lane choice supplies control targets only. The tyre solver owns the actual
// heading, speed and path, including reverse traffic and post-impact skids.
import { Vector3 } from 'three';
import { airWall, railLimit } from '../world/roadside.js';
import { Vehicle } from '../car/physics.js';
import { TrackBody } from '../car/trackBody.js';
import { clamp, wrapAngle } from '../util.js';
import { ceilingPenetration } from './vehicleContact.js';
import { launchFromRamp, rampHeight } from './ramps.js';

const emptyRamps = { live: new Map() }, ahead = {};
const gradeFor = slope => slope;

export class TrafficDriver {
  constructor(traffic, c) {
    this.game = traffic.game;
    this.trafficCar = c;
    this.net = traffic.net;
    this.route = c.route;
    this.trackBody = new TrackBody();
    const v = this.vehicle = new Vehicle();
    const p = v.p, t = c.T;
    const wheelbase = t.len * (c.type === 'truck' ? 0.56 : 0.62);
    Object.assign(p, {
      mass:t.mass, inertia:t.mass * (t.len ** 2 + t.wid ** 2) / 12,
      a:wheelbase * 0.48, b:wheelbase * 0.52, cgH:t.h * 0.36,
      maxDrive:t.mass * (c.type === 'truck' ? 2 : 3.3), power:t.mass * 70,
      brake:t.mass * 7, dragC:t.wid * t.h * 0.29, roll:t.mass * 0.11,
      cornerGrip:1.12, latTarget:9,
    });
    v.reset(c.x, c.z, c.psi);
    this.air = { y:c.yOff || 0, vy:c.vy || 0, t:0 };
    this.skills = {lv:{}};
    this.env = {gradeFor};
    this.input = {nitro:0};
    this.position = new Vector3();
    this.slot = 0;
    this.projections = [{},{}];
    this.routeProj = this._pickRoute(v.x, v.z);
    this.ramps = this.rampView(traffic);
    this.trackBody.syncContact(this);
  }

  _pickRoute(x, z) {
    const p = this.projections[this.slot ^= 1];
    this.route.project(x, z, p);
    return p;
  }

  rampView(traffic) {
    const ramps = traffic.ramps;
    if (ramps?.forDriver && this.route === this.net.main) return ramps.forDriver(this.routeProj.z, this);
    return ramps || emptyRamps;
  }

  controls(c, target) {
    const {vehicle:v, routeProj:p, input:i} = this, dir = c.dir;
    const speed = (v.vx * p.sin + v.vz * p.cos) * dir;
    const look = clamp(speed * 0.52, 6, 28);
    this.route.sample(clamp(p.z + dir * look * p.cos, this.route.z0, this.route.z1), ahead);
    const heading = Math.atan2(ahead.sin * dir, ahead.cos * dir);
    const desired = heading - Math.atan2((c.lTarget - p.lateral) * dir, look);
    const length = v.p.a + v.p.b;
    const lock = Math.min(v.p.steerLow, length * v.p.latTarget / Math.max(1, speed * speed) + 0.05);
    const steer = (4 * wrapAngle(desired - v.psi) - 0.45 * v.w) * length / Math.max(6, speed);
    i.steer = c.free ? 0 : clamp(steer / lock, -1, 1);
    const drag = v.p.roll + v.p.dragC * speed ** 2;
    const force = drag + v.p.mass * clamp((target - speed) * 1.7, -6.5, 2.2);
    const drive = Math.min(v.p.maxDrive, v.p.power / Math.max(4, speed));
    i.throttle = c.free || target <= 0 ? 0 : clamp(force / drive, 0, 1);
    i.brake = c.free ? (v.u > 1 ? 0.95 : 0) : speed > 1 ? clamp(-force / v.p.brake, 0, 1) : 0;
    return i;
  }

  step(traffic, c, dt, target) {
    const { vehicle:v, routeProj:p, trackBody:b } = this;
    this.time = traffic.time;
    this.ramps = this.rampView(traffic);
    v.vx = c.vx; v.vz = c.vz; v.w = c.spin || 0;
    v.u = v.vx * Math.sin(v.psi) + v.vz * Math.cos(v.psi);
    const gravel = Math.abs(p.lateral) > this.route.half + 0.15;
    this.env.grip = gravel ? 0.72 : 0.97;
    this.env.drag = gravel ? 4.5 : 1;
    const from = p.z;
    const next = this.routeProj = b.step(this, p, dt, this.controls(c, target), this.env);
    if (!b.flight && this.ramps.live.size) {
      const lip = this.ramps.hit(this.route, from, next.z, next.lateral);
      if (lip) launchFromRamp(this, lip);
    }
    this.publish(c);
    if (!b.missed) {
      if (next.z < from && this.ramps.live.size) this.reverseLip(traffic, c, from);
      this.rail(c);
      if (this.game) this.overhead(c, p);

    }
  }

  overhead(c, previous) {
    const {game, trackBody:b, air, routeProj:p} = this;
    if (b.flight && air.y + c.T.h > 3.5 && !b.frame.piece && this.net.structureAt?.(this.route.id,p.z)?.kind === 'tunnel') {
      const depth = ceilingPenetration(this);
      if (depth > 0) {
        air.y = Math.max(0.001, air.y - (depth + 0.005) / b.frame.N.y);
        if (air.vy > 0) air.vy *= -0.22;
        b.syncContact(this);
        this.publish(c);
      }
    }
    this.ramps.checkHoops?.(this, previous, p, false);
    game.traps?.checkFrame(this);
    if (game.race?.on && game.race.gate.visible) game.race._gateContact(this);
  }

  _breakFrame(point, steel) {
    this.game._breakFrame(point, steel, this);
    this.publish(this.trafficCar);
  }

  // Against traffic the high end of a kicker is a vertical face. Stop
  // the bumper there, before the wheel sample can jump to the upper deck.
  reverseLip(traffic, c, from) {
    const {routeProj:p, trackBody:b} = this;
    const yaw = c.psi - Math.atan2(p.sin,p.cos);
    const cs = Math.abs(Math.cos(yaw)), sn = Math.abs(Math.sin(yaw));
    const half = (c.T.len + 0.15) * 0.5;
    const nose = (half * cs + c.T.wid * 0.5 * sn) / b.frame.stretch;
    for (const r of this.ramps.live.values()) {
      if (r.route !== this.route || from < r.z || p.z - nose >= r.z ||
          Math.abs(p.lateral-r.l) > r.w/2 + sn*half + cs*c.T.wid/2 ||
          this.air.y >= rampHeight(r.big)) continue;
      const speed = Math.max(0, -c.vx*p.sin - c.vz*p.cos);
      const distance = (r.z + nose - p.z + 0.002) * b.frame.stretch;
      const {T} = b.frame;
      shiftTraffic(c, distance*T.x, distance*T.y, distance*T.z);
      traffic.knock(c, speed * p.sin * 1.12, speed * p.cos * 1.12, 0);
      if (speed > 3) traffic.fx?.('wall', c.x, this.position.y, c.z, speed);
      break;
    }
  }

  rail(c) {
    const {route, routeProj:p, trackBody:b} = this;
    if (b.frame.air || (this.air.y >= (b.frame.piece ? 3.4 : 0.85) && !airWall(route,p.z,b.frame))) return;
    const dir = Math.sign(p.lateral);
    const limit = railLimit(route,b.frame);
    const yaw = c.psi - Math.atan2(p.sin,p.cos);
    const edge = (c.T.len + 0.15) / 2 * Math.abs(Math.sin(yaw)) + c.T.wid / 2 * Math.abs(Math.cos(yaw));
    const depth = Math.abs(p.lateral) + edge - limit;
    if (!(depth > 0) || (route.railAt && !route.railAt(p.z)[dir > 0 ? 1 : 0])) return;
    const speed = Math.max(0, dir * (c.vz * p.sin - c.vx * p.cos));
    c.vx += dir * p.cos * speed * 1.18;
    c.vz -= dir * p.sin * speed * 1.18;
    // A rail correction is purely lateral in the unwrapped tyre plane.
    // Publish it before the next pair can push the car back into this one.
    const v = this.vehicle;
    v.x += dir*p.cos*depth;
    v.z -= dir*p.sin*depth;
    v.vx = c.vx; v.vz = c.vz;
    this.routeProj = this._pickRoute(v.x, v.z);
    b.syncContact(this);
    this.publish(c);
  }

  publish(c) {
    const {vehicle:v, trackBody:b, routeProj:p, air} = this;
    // Hysteresis prevents light chatter while following a speed target.
    c.braking = !c.free && !b.flight && this.input.brake > (c.braking ? .035 : .09);
    c.x = v.x; c.z = v.z; c.zr = p.z; c.l = p.lateral;
    c.y = p.y; c.psi = v.psi; c.yawOff = 0;
    c.vx = v.vx; c.vz = v.vz; c.spin = v.w; c.vy = air.vy;
    c.v = c.dir * (v.vx * p.sin + v.vz * p.cos);
    c.air = !!b.flight || air.y > 0;
    if (b.flight) this.position.copy(b.flight);
    else this.position.copy(b.frame.position).addScaledVector(b.frame.N, air.y);
    c.yOff = this.position.y - c.y;
    c.root.position.copy(this.position);
    c.root.quaternion.copy(b.flight ? b.attitude : b.frame.q);
  }
}

// Synchronize before testing the next contact in the same physics step.
export function syncTraffic(c) {
  const d = c.driver;
  if (!d) return;
  const v = d.vehicle;
  v.vx = c.vx; v.vz = c.vz; v.w = c.spin || 0;
  v.x = c.x; v.z = c.z;
  d.air.vy = c.vy || 0;
  d.routeProj = d._pickRoute(c.x,c.z);
  d.trackBody.syncContact(d);
  d.publish(c);
  d.rail(c);
}

// Express a world-space correction in the local tyre plane. Do not snap
// airborne vehicles back to the road when solving a horizontal collision.
export function shiftTraffic(c, dx, dy, dz) {
  const d = c.driver;
  if (!d) { c.x += dx; c.z += dz; c.yOff = (c.yOff || 0) + dy; return; }
  const {routeProj:p, trackBody:b} = d;
  const {T, right, N, stretch} = b.frame;
  const forward = (dx*T.x + dy*T.y + dz*T.z) / (stretch*p.cos);
  const across = dx*right.x + dy*right.y + dz*right.z;
  const rise = dx*N.x + dy*N.y + dz*N.z;
  c.x += forward*p.sin - across*p.cos;
  c.z += forward*p.cos + across*p.sin;
  if (d.air.y > 0 || rise > 1e-6) d.air.y = Math.max(0.001, d.air.y + rise);
  syncTraffic(c);
}
