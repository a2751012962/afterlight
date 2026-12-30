// Race tactics choose a lane and pace. Only tyres, gravity, jet thrust and
// contact impulses change the car's motion.
import { Vector3 } from 'three';
import { airWall, railLimit } from '../world/roadside.js';
import { Vehicle } from '../car/physics.js';
import { TrackBody, shiftOnTrack } from '../car/trackBody.js';
import { clamp, wrapAngle } from '../util.js';
import { launchFromRamp } from './ramps.js';
import { ceilingPenetration } from './vehicleContact.js';

const emptyRamps = { live: new Map() };
const sample = {}, ahead = {};
const gradeFor = slope => slope;

export class RivalDriver {
  constructor(net, r, g) {
    this.net = net;
    this.route = net.main;
    this.game = g;
    this.ramps = g.ramps?.forDriver?.(r.s, this) || g.ramps || emptyRamps;
    this.skills = { lv: {} };
    this.run = {};
    this.trackBody = new TrackBody();
    this.position = new Vector3();
    this.vehicle = new Vehicle();
    this.air = { y:r.hop || 0, vy:r.hopVy || 0, t:0 };
    this.env = { grip:0.97, gradeFor };
    this.input = {};
    this.projections = [{}, {}];
    this.slot = 0;
    this.route.sample(r.s, sample);
    const v = this.vehicle;
    v.reset(sample.x + sample.nx * r.lat, r.s + sample.nz * r.lat, Math.atan2(sample.sin, sample.cos));
    v.vx = sample.sin * r.v + sample.nx * r.latV;
    v.vz = sample.cos * r.v + sample.nz * r.latV;
    v.u = r.v;
    this.routeProj = this._pickRoute(v.x, v.z);
    this.trackBody.syncContact(this);
    this.publish(r);
  }

  _pickRoute(x, z) {
    // Racers stay on the main route. Never project onto a crossing branch.
    const p = this.projections[this.slot ^= 1];
    this.route.project(x, z, p);
    return p;
  }

  publish(r) {
    const { vehicle:v, routeProj:p, trackBody:b, air } = this;
    r.s = p.z; r.lat = p.lateral;
    r.x = v.x; r.zw = v.z;
    r.psi = v.psi; r.fx = Math.sin(v.psi); r.fz = Math.cos(v.psi);
    r.v = this.forward = v.vx * p.sin + v.vz * p.cos;
    r.latV = this.lateral = v.vz * p.sin - v.vx * p.cos;
    r.stretch = b.frame.stretch;
    r.rampHeight = b.frame.rampHeight; r.rampPitch = b.frame.rampPitch;
    r.hop = air.y; r.hopVy = air.vy;
    if (b.flight) this.position.copy(b.flight);
    else this.position.copy(b.frame.position).addScaledVector(b.frame.N, air.y);
    r.y = this.position.y;
  }

  sync(r) {
    const v = this.vehicle;
    this.routeProj = this._pickRoute(v.x, v.z);
    this.trackBody.syncContact(this);
    this.publish(r);
  }

  // Convert an unwrapped impulse back into route coordinates only once.
  shift(r, nx, nz, distance, dv) {
    const v = this.vehicle;
    shiftOnTrack(this, nx, nz, distance);
    v.vx += nx * dv; v.vz += nz * dv;
    this.sync(r);
  }

  controls(r) {
    const {vehicle:v, routeProj:p, input:i} = this;
    const speed = Math.max(0, r.v);
    const look = clamp(speed * 0.38, 5, 32);
    this.route.sample(p.z + look * p.cos, ahead);
    const heading = Math.atan2(ahead.sin, ahead.cos);
    // Approach steep banks nearer the centre. The outside edge twists
    // down sharply and can leave the tyres unsupported at racing speed.
    const piece = this.net.stuntAt(p.z + look) || this.net.stuntAt(p.z);
    const wall = piece?.kind === 'wallride' || piece?.kind === 'wallofdeath';
    const line = r.targetLat ?? r.lat;
    const lane = clamp((wall ? clamp(line, -1.75, 1.75) : line) - p.lateral, -5, 5);
    const desired = heading - Math.atan2(lane, look);
    const error = wrapAngle(desired - v.psi);
    const lock = Math.min(v.p.steerLow, 2.7 * v.p.latTarget / Math.max(1, speed * speed) + 0.05);
    const steer = (error * 5 - v.w * 0.42) * 2.7 / Math.max(6, speed);
    i.steer = clamp(steer / lock, -1, 1);
    const target = Math.max(0, r.targetSpeed ?? r.v);
    const delta = target - r.v;
    i.nitro = r.nitro && delta > 3 ? 1 : 0;
    i.burst = r.boostT > 0 && delta > 0;
    const drive = Math.min(v.p.maxDrive, v.p.power * (this.env.powerMul ?? 1) / Math.max(speed, 4));
    const force = v.p.roll + v.p.dragC * speed * speed + delta * v.p.mass * 1.8;
    i.throttle = target > 0 ? clamp(force / drive, 0, 1) : 0;
    i.brake = r.v > 1 ? clamp(-force / v.p.brake, 0, 1) : 0;
    return i;
  }

  step(r, g, dt) {
    const { vehicle:v, routeProj:p, trackBody:b, air } = this;
    this.time = g.time;
    // Account for skill impulses between physics steps without overriding
    // airborne heading, wheel slip or the vertical component.
    v.vx += (r.v - this.forward) * p.sin - (r.latV - this.lateral) * p.cos;
    v.vz += (r.v - this.forward) * p.cos + (r.latV - this.lateral) * p.sin;
    const gravel = !this.net.stuntAt(p.z) && Math.abs(p.lateral) > this.route.half + 0.15;
    this.env.grip = gravel ? 0.72 : 0.97;
    this.env.drag = gravel ? 4.5 : 1;
    // Match the upgraded power-to-drag ratio. Overtakes still require thrust
    // from the tyres or boost, and a slower target still limits throttle.
    const tune = g.stats?.params;
    this.env.powerMul = g.race?.late && tune
      ? clamp((tune.power / v.p.power) * (v.p.dragC / tune.dragC), 1, 3)
      : 1;
    const from = p.z;
    if (g.ramps?.forDriver) this.ramps = g.ramps.forDriver(from, this);
    const next = this.routeProj = b.step(this, p, dt, this.controls(r), this.env);
    if (b.missed) return false;
    if (!b.flight && this.ramps.live.size) {
      const ramp = this.ramps.hit(this.route, from, next.z, next.lateral);
      if (ramp) launchFromRamp(this, ramp);
    }
    if (b.flight && air.y > 2.4 && !b.frame.piece && this.net.structureAt?.(this.route.id, next.z)?.kind === 'tunnel') {
      const depth = ceilingPenetration(this);
      if (depth > 0) {
        air.y = Math.max(0.001, air.y - (depth + 0.005) / b.frame.N.y);
        air.vy = Math.min(air.vy, -air.vy * 0.22);
        b.syncContact(this);
      }
    }
    // Only the player can score a clean hoop. Solid rims and gantries
    // can still be knocked down by another car in flight.
    if (r.model.root.visible) {
      this.ramps.checkHoops?.(this, p, next, false);
      g.traps?.checkFrame(this);
    }
    this.publish(r);
    this.rail(r);
    return true;
  }

  _breakFrame(point, steel) {
    this.game._breakFrame(point, steel, this);
  }

  rail(r) {
    const {route, routeProj:p, vehicle:v, trackBody:b} = this;
    if (b.frame.air || (this.air.y >= (b.frame.piece ? 3.4 : 0.85) && !airWall(route,p.z,b.frame))) return;
    const limit = railLimit(route,b.frame);
    if (!(Math.abs(p.lateral) > limit - 2.6)) return;
    const dir = Math.sign(p.lateral);
    if (!route.railAt(p.z)[dir > 0 ? 1 : 0]) return;
    const yaw = v.psi - Math.atan2(p.sin, p.cos);
    const edge = 2.28 * Math.abs(Math.sin(yaw)) + 0.99 * Math.abs(Math.cos(yaw));
    const depth = Math.abs(p.lateral) + edge - limit;
    if (depth <= 0) return;
    this.shift(r, dir * p.cos, -dir * p.sin, depth, 1.18 * Math.max(0, dir * r.latV));
  }
}
