import { Group, Vector3 } from 'three';
import { Vehicle } from '../src/car/physics.js';
import { TrackBody } from '../src/car/trackBody.js';
import { Game } from '../src/game/game.js';
import { Rivals } from '../src/game/rivals.js';
import { RivalDriver } from '../src/game/rivalDriver.js';
import { Skills } from '../src/game/skills.js';
import { Traffic, TRAFFIC_TYPES } from '../src/game/traffic.js';
import { TrafficDriver, syncTraffic } from '../src/game/trafficDriver.js';
import { MainRoute } from '../src/world/roads.js';
import { KINDS } from '../src/world/stunts.js';

export const types = Object.keys(TRAFFIC_TYPES);
export function fixture(type, { slope = 0, loop = false, kind = loop ? 'loop' : null, phase = 0.5,
  idx = 0, offset = 0, x = 0, speed = 58, trafficSpeed = 24 } = {}) {
  const piece = kind && { kind, z0: 0, len: KINDS[kind].len, idx };
  const net = {
    mainAt(z, out) { out.x = out.k = out.tan = 0; out.s = z; },
    mainHeight: z => slope * z,
    gapAt: () => null, forkAt: () => null,
    stuntAt: z => piece && z >= 0 && z < piece.len ? piece : null,
  };
  const route = net.main = new MainRoute(net);
  const z = piece ? piece.len * phase : 0;
  const traffic = new Traffic(null, net), race = new Rivals(null, net, []);
  const c = {
    type, T: TRAFFIC_TYPES[type], active: true, route, root: new Group(), paintMat: {}, tail: {}, reflectionParts: [],
    zr: z, l: 0, lTarget: 0, dir: 1, cruise: trafficSpeed, v: trafficSpeed, vy: 0, yOff: 0, yawOff: 0, spin: 0,
    contactT: -10, taken: false, free: false,
  };
  traffic.cars.push(c);
  traffic._place(c);
  c.driver = new TrafficDriver(traffic, c);
  syncTraffic(c);
  const g = Object.assign(Object.create(Game.prototype), {
    net, route, race, traffic, vehicle: new Vehicle(), trackBody: new TrackBody(),
    time: 1, run: { nitro: 0, score: 0, nearMisses: 0 }, air: { y: 0, vy: 0, t: 0, t0: 1 },
    stats: { nitroCap: 100, nitroGain: 1 }, pos: new Vector3(x, slope * (z + offset), z + offset),
    skills: Object.assign(Object.create(Skills.prototype), { lv: {}, U: {} }),
    ramps: { live: new Map() }, feedback: {}, missions: { ev() {} }, audio: { blip() {} },
    debris: { burst() {} }, _damage() { this.damage++; }, _impactFx() {}, _sparks() {},
    rewards: 0, damage: 0, _takedownReward() { this.rewards++; }, _xp() {}, addToast() {}, say() {},
    _bank() {}, _routeMul: () => 1, _chainAdd() {}, _mult: () => 1, _onFrontier: () => true,
    _pickRoute(px, pz) { return route.project(px, pz, {}); },
  });
  g.vehicle.reset(x, z + offset, 0);
  g.vehicle.vz = speed;
  g.routeProj = g._pickRoute(x, z + offset);
  g.trackBody.syncContact(g);
  const r = { mode: 'race', active: true, s: z + offset, lat: -x, latV: 0, targetLat: -x, v: speed, hop: 0, hopVy: 0 };
  r.driver = new RivalDriver(net, r, g);
  return { g, c, r };
}

// Initialize both the collision shape and the integrator from a known
// clearance along the local deck normal, even upside down on a loop.
export function airborne(driver, height, vy) {
  const { trackBody: b, air, vehicle } = driver;
  air.y = b.clearance = height;
  air.vy = vy;
  b.lastX = vehicle.x; b.lastZ = vehicle.z;
  b.flight = b.point.copy(b.frame.position).addScaledVector(b.frame.N, height);
  b.attitude.copy(b.frame.q);
}
