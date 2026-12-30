// Collision detection runs in world space. Only the resulting steering-plane
// impulse is converted back to the bicycle model's x,z coordinates.
import { Vector3, Quaternion } from 'three';
import { clamp } from '../util.js';
import { shiftOnTrack } from '../car/trackBody.js';
import { CAR_DIMS } from '../car/dimensions.js';
import { tunnelHeight } from '../world/tunnel.js';
import { stuntPose } from '../world/stunts.js';
import { containWreck } from '../world/roadside.js';

const UP = new Vector3(0, 1, 0);
const delta = new Vector3(), axis = new Vector3(), normal = new Vector3(), side = new Vector3();
const pose = {}, yaw = new Quaternion();
const hull = () => ({ center: new Vector3(), axes: [new Vector3(), new Vector3(), new Vector3()], h: new Vector3() });
const player = [hull(), hull()], target = [hull(), hull()];

function box(b, base, q, width, length, bottom, top, offset = 0) {
  b.h.set(width / 2, (top - bottom) / 2, length / 2);
  b.center.set(0, bottom + b.h.y, offset).applyQuaternion(q).add(base);
  for (let i = 0; i < 3; i++) b.axes[i].set(0, 0, 0).setComponent(i, 1).applyQuaternion(q);
}

// Bumpers and glasshouse have different footprints. A jump can clear the hood
// without clearing the middle of the car.
function gt(pair, base, q) {
  box(pair[0], base, q, CAR_DIMS.width, CAR_DIMS.length, 0, 0.86);
  box(pair[1], base, q, 1.58, 1.83, 0.86, 1.14, -0.38);
}

function radius(b, n) {
  return b.h.x * Math.abs(b.axes[0].dot(n)) + b.h.y * Math.abs(b.axes[1].dot(n)) + b.h.z * Math.abs(b.axes[2].dot(n));
}

// SAT on three face normals per box and all nine edge cross products.
// Retain both the shortest in-plane correction and the upward clearance
// needed by a descending car. A deep overlap at road level is never a jump.
function intersect(a, b, up, out) {
  delta.subVectors(a.center, b.center);
  let depth = Infinity, rise = Infinity;
  for (let i = 0; i < 15; i++) {
    if (i < 3) axis.copy(a.axes[i]);
    else if (i < 6) axis.copy(b.axes[i - 3]);
    else {
      axis.crossVectors(a.axes[Math.floor((i - 6) / 3)], b.axes[i % 3]);
      if (axis.lengthSq() < 1e-10) continue;
      axis.normalize();
    }
    const d = delta.dot(axis), r = radius(a, axis) + radius(b, axis), overlap = r - Math.abs(d);
    if (overlap <= 1e-6) return;
    const vertical = axis.dot(up), horizontal = Math.sqrt(Math.max(0, 1 - vertical * vertical));
    if (Math.abs(vertical) > 0.9) rise = Math.min(rise, (r - d * Math.sign(vertical)) / Math.abs(vertical));
    if (horizontal > 0.5 && overlap < depth * horizontal) {
      depth = overlap / horizontal;
      normal.copy(axis).addScaledVector(up, -vertical).multiplyScalar((d > 0 ? 1 : -1) / horizontal);
    }
  }
  // The second body can be above the first (AI landing on the player).
  out.rise = Math.max(out.rise, rise);
  if (out.drop !== undefined) {
    const vertical = delta.dot(up);
    out.drop = Math.max(out.drop, radius(a, up) + radius(b, up) + vertical);
  }
  if (depth > out.depth) {
    out.depth = depth;
    out.nx = normal.x; out.nz = normal.z; out.ny = normal.y;
  }
}

// Rotate about the chassis centre for both the visible model and its hulls.
// Keep the chase camera on the unrotated flight frame.
const rollAxis = new Vector3(0, 0, 1), rotation = new Quaternion(), pivot = new Vector3();
export function applyTrick(tr, position, q, time = tr.t) {
  const t = Math.max(0, Math.min(1, time / tr.T));
  const angle = t * t * (3 - 2 * t) * Math.PI * 2 * tr.dir;
  position.add(pivot.set(0, 0.6, 0).applyQuaternion(q));
  q.multiply(rotation.setFromAxisAngle(tr.kind === 'spin' ? UP : rollAxis, angle));
  position.sub(pivot.set(0, 0.6, 0).applyQuaternion(q));
}

const origin = new Vector3(), other = new Vector3();
function playerHull(g) {
  if (g.trafficCar) {
    trafficHull(g.trafficCar, player);
    return;
  }
  const v = g.vehicle, frame = g.trackBody?.frame;
  if (frame) {
    origin.copy(g.trackBody.flight || frame.position);
    if (!g.trackBody.flight) origin.addScaledVector(frame.N, g.air.y);
    yaw.copy(g.trackBody.flight ? g.trackBody.attitude : frame.q);
  } else {
    origin.set(v.x, g.routeProj.y + g.air.y, v.z);
    yaw.setFromAxisAngle(UP, v.psi);
  }
  if (g.trick && g.air.y > 0) applyTrick(g.trick, origin, yaw);
  gt(player, origin, yaw);
}

// The airborne chassis keeps its launch attitude, even when the tyre
// heading changes. Include the trick pivot and the separate cabin box.
export function flightRailExtent(g, dir) {
  playerHull(g);
  side.copy(g.trackBody.frame.right).multiplyScalar(dir);
  let span = 0;
  for (const b of player) {
    span = Math.max(span, delta.subVectors(b.center,g.trackBody.flight).dot(side) + radius(b,side));
  }
  return span;
}

function contact(g, out, count = 2) {
  const frame = g.trackBody?.frame;
  playerHull(g);
  out.depth = 0; out.rise = 0; out.drop = 0;
  for (const a of player) for (let i = 0; i < count; i++) intersect(a, target[i], frame?.N || UP, out);
  if (!out.depth) return false;
  if (frame) {
    normal.set(out.nx, out.ny, out.nz);
    const along = normal.dot(frame.T), across = normal.dot(side.crossVectors(frame.N, frame.T));
    const { sin, cos } = g.routeProj;
    out.nx = along * sin + across * cos;
    out.nz = along * cos - across * sin;
  }
  out.depth += 0.002;
  return true;
}

// Static barriers, tumbling cargo and race hazards use the same body and
// cabin as vehicle contacts. Base is the bottom unless centred is true.
export function propContact(g, base, q, width, height, length, out, centred = false) {
  if (typeof q === 'number') q = yaw.setFromAxisAngle(UP, q);
  const bottom = centred ? -height / 2 : 0;
  box(target[0], base, q, width, length, bottom, bottom + height);
  return contact(g, out, 1);
}

// A detached chassis rotates about its centre rather than its tyre plane.
export function wreckPropContact(body, item, dimensions) {
  const h = body.h;
  box(player[0], body.pos, body.q, 2 * h.x, 2 * h.z, -h.y, h.y);
  box(target[0], item, yaw.setFromAxisAngle(UP, item.yaw),
    2 * dimensions.hw, 2 * dimensions.hl, 0, dimensions.h);
  strike.depth = strike.rise = 0;
  intersect(player[0], target[0], UP, strike);
  return strike.depth > 0;
}

// The four jump markers indicate a circular opening. The segmented
// collision boundary continues through the spaces between markers.
const arcCenter = new Vector3(), arcQ = new Quaternion();
const segments = 48, halfArc = Math.PI / segments;
export function rimContact(g, hoop, radius, out) {
  const scale = hoop.scale.x;
  const mid = (radius + 0.205) * scale;
  const span = 2 * (radius + 0.58) * scale * Math.sin(halfArc);
  playerHull(g);
  for (let i = 0; i < segments; i++) {
    arcQ.copy(hoop.quaternion).multiply(rotation.setFromAxisAngle(rollAxis, i * 2 * halfArc));
    arcCenter.set(0, mid, 0).applyQuaternion(arcQ).add(hoop.position);
    box(target[0], arcCenter, arcQ, span, 0.48 * scale, -0.375 * scale, 0.375 * scale);
    out.depth = out.rise = 0;
    for (const a of player) intersect(a, target[0], UP, out);
    if (out.depth) { out.point = arcCenter; return true; }
  }
  return false;
}

// A linear roof panel reaches its minimum clearance at a hull corner.
// Use the same piecewise-linear arch as the rendered road.
const corner = new Vector3(), projected = {};
export function ceilingPenetration(g) {
  playerHull(g);
  let depth = 0;
  for (const b of player) for (let i = 0; i < 8; i++) {
    corner.copy(b.center).addScaledVector(b.axes[0], i & 1 ? b.h.x : -b.h.x)
      .addScaledVector(b.axes[1], i & 2 ? b.h.y : -b.h.y)
      .addScaledVector(b.axes[2], i & 4 ? b.h.z : -b.h.z);
    g.route.project(corner.x, corner.z, projected);
    depth = Math.max(depth, corner.y - projected.y - tunnelHeight(g.route, projected.lateral));
  }
  return depth;
}

// The unwrapped route coordinate can be tens of metres from the actual
// chassis on a loop. Detached wrecks are already in world coordinates.
export function trafficNearby(g, c) {
  const a = g.trackBody?.flight || g.trackBody?.frame.position || g.vehicle;
  const b = c._bodyLive ? c.body.pos : c.driver?.position || c;
  return Math.abs(a.x - b.x) < 12 && Math.abs(a.z - b.z) < 12;
}

export function trafficContact(g, c, out) {
  out.wreck = false;
  if (c.taken) {
    if (c._bodyLive && !g.run.ghostT) {
      out.wreck = wreckContact(g, c.body, out);
      if (out.wreck) {
        const b = c.body;
        if (!c.fallen && !c.wreckDeck) containWreck(c.route,b);
        b.pose(c.root);
        c.x = b.pos.x; c.z = b.pos.z; c.yOff = c.root.position.y - c.y;
        c.vx = b.vel.x; c.vz = b.vel.z; c.vy = b.vel.y;
      }
    }
    return false;
  }
  trafficHull(c);
  return contact(g, out);
}

function trafficPose(c) {
  if (c.driver) {
    const b = c.driver.trackBody;
    other.copy(c.driver.position);
    yaw.copy(b.flight ? b.attitude : b.frame.q);
  } else {
    other.set(c.x, c.y + (c.yOff || 0), c.z);
    yaw.setFromAxisAngle(UP, c.psi + (c.yawOff || 0));
  }
}

// Measure passes in the traffic vehicle's physical frame, including bridges,
// banked roads and the inverted part of a loop.
export function trafficOffset(g, c, out) {
  trafficPose(c);
  const b = g.trackBody;
  if (b) out.copy(b.flight || b.frame.position);
  else out.set(g.vehicle.x, g.routeProj.y + g.air.y, g.vehicle.z);
  return out.sub(other).applyQuaternion(yaw.invert());
}

export const trafficLength = c => c.T.len + 0.15;

export function trafficHull(c, pair = target) {
  trafficPose(c);
  const { wid, h } = c.T;
  const truck = c.type === 'truck', van = c.type === 'van', hatch = c.type === 'hatch';
  const belt = truck ? 2.65 : van ? 1.2 : 0.95;
  box(pair[0], other, yaw, wid, trafficLength(c), 0, belt);
  box(pair[1], other, yaw, wid - (truck || van ? 0 : 0.12),
    truck ? 7.4 : van ? 4.1 : hatch ? 2.5 : 2.1, belt, h,
    truck ? -1 : van ? -0.55 : hatch ? -0.56 : -0.32);
}

// The ground can carry a load. A moving car in mid-air cannot: share
// normal momentum between the two masses before testing the next pair.
function roofImpulse(upper, lower, closing) {
  const support = lower?.driver || lower;
  const invUpper = 1 / upper.vehicle.p.mass;
  const invLower = support?.air?.y > 0 && support.vehicle ? 1 / support.vehicle.p.mass : 0;
  const j = closing * (closing > 2 ? 1.2 : 1) / (invUpper + invLower);
  upper.air.vy += j * invUpper;
  if (invLower) {
    support.air.vy -= j * invLower;
    lower.driver?.publish(lower);
  }
}

export function supportRoof(driver, lowerVy, rise, depth, lower) {
  const { air } = driver;
  const closing = lowerVy - air.vy;
  if (air.y < 0.2 || rise > Math.min(depth, 0.15 + Math.max(0, closing) / 120)) return false;
  air.y += rise + 0.002;
  if (closing > 0) roofImpulse(driver, lower, closing);
  driver.trackBody.syncContact(driver);
  return true;
}

export function rivalContact(g, r, out) {
  rivalHull(g, r);
  return contact(g, out);
}

function rivalHull(g, r) {
  if (r.driver) {
    const b = r.driver.trackBody;
    gt(target, r.driver.position, b.flight ? b.attitude : b.frame.q);
    return;
  }
  const sp = stuntPose(g.net, r.s, r.lat, pose, r.psi);
  if (sp) gt(target, other.set(sp.x, sp.y, sp.z).addScaledVector(sp.N, 0.02 + (r.hop || 0)), sp.q);
  else {
    yaw.setFromAxisAngle(UP, r.psi);
    if (r.rampPitch) yaw.multiply(rotation.setFromAxisAngle(side.set(1, 0, 0), -r.rampPitch));
    gt(target, other.set(r.x, r.y, r.zw), yaw);
  }
}

// Player weapons collide with the same two-part target as the player's car.
const projectile = hull(), strike = {};
export function rivalPropContact(g, r, base, q, width, height, length) {
  rivalHull(g, r);
  return targetBoxContact(base, q, width, height, length);
}

export function trafficPropContact(c, base, q, width, height, length) {
  trafficHull(c);
  return targetBoxContact(base, q, width, height, length);
}

function targetBoxContact(base, q, width, height, length) {
  box(projectile, base, q, width, length, -height / 2, height / 2);
  strike.depth = strike.rise = 0;
  for (const b of target) intersect(projectile, b, UP, strike);
  return strike.depth > 0;
}

export function weaponContact(g, mesh, missile, rival, traffic = null) {
  if (rival) rivalHull(g, rival);
  else trafficHull(traffic);
  if (missile) box(projectile, mesh.position, mesh.quaternion, 0.32, 1.2, -0.16, 0.16);
  else box(projectile, mesh.position, mesh.quaternion, 1.25, 1.25, -0.11, 0.11);
  strike.depth = strike.rise = 0;
  for (const b of target) intersect(projectile, b, UP, strike);
  return strike.depth > 0;
}

// A wreck still exchanges momentum, including at a rotating corner. The
// contact never goes through the takedown or skill reward path again.
const arm = new Vector3(), twist = new Vector3(), impulse = new Vector3();
export function wreckContact(g, body, out) {
  const h = body.h;
  box(target[0], body.pos, body.q, 2 * h.x, 2 * h.z, -h.y, h.y);
  if (!contact(g, out, 1)) return false;
  const { vehicle:v, air, trackBody } = g;
  const up = trackBody?.frame.N || UP;
  const rising = air.vy - body.vel.dot(up);
  const above = out.drop < out.rise && out.drop <= out.depth;
  const below = air.y > 0 && out.rise < out.drop && out.rise <= out.depth;
  body.sleep = false; body.calm = 0;
  if (above || below) {
    // Never push the lower car through its supporting deck.
    const invCar = above && !air.y ? 0 : 1 / v.p.mass;
    const invWreck = below && body.grounded ? 0 : body.invM;
    const inv = invCar + invWreck;
    const separation = (above ? -out.drop - 0.002 : out.rise + 0.002) / inv;
    const dy = Math.max(-air.y, separation * invCar);
    air.y += dy;
    body.pos.addScaledVector(up, dy - separation * inv);
    if (above ? rising > 0 : rising < 0) {
      const j = -rising * 1.1 / inv;
      air.vy += j * invCar;
      body.vel.addScaledVector(up, -j * invWreck);
    }
    return true;
  }

  if (!trackBody) normal.set(out.nx, 0, out.nz);
  // Estimate the lever at the contact patch, clamped to the chassis.
  arm.subVectors(origin, body.pos).addScaledVector(up, 0.57).multiplyScalar(0.5);
  arm.addScaledVector(normal, radius(target[0],normal) - arm.dot(normal));
  twist.crossVectors(arm, normal);
  const closing = body.vel.dot(normal) + body.w.dot(twist) - v.vx * out.nx - v.vz * out.nz;
  const inv = 1 / v.p.mass + body.invM;
  const correction = out.depth / inv;
  body.pos.addScaledVector(normal, -correction * body.invM);
  shiftOnTrack(g, out.nx, out.nz, correction / v.p.mass);
  if (closing > 0) {
    const j = 1.12 * closing / (inv + twist.dot(body._invI(impulse.copy(twist))));
    body._impulse(arm, impulse.copy(normal).multiplyScalar(-j));
    v.applyImpulse(0, 0, out.nx * j, out.nz * j);
  }
  return true;
}

// Resolving the first roof lifts the entire car. Remember the other actual
// contacts at this pose before they disappear from the next collision pass.
const simultaneous = {};
function markRoofContacts(g, first) {
  first.flownT = g.air.t0;
  for (const c of g.traffic?.cars || []) {
    if (c === first || c.taken || !trafficNearby(g, c)) continue;
    if (trafficContact(g, c, simultaneous)) {
      c.flownT = g.air.t0;
      c.nmContact = true;
    }
  }
  if (g.race?.on) for (const r of g.race.list) {
    if (r === first || !r.active || r.out || r.mode === 'down' || !r.model.root.visible) continue;
    if (r.driver && !trafficNearby(g, r)) continue;
    if (rivalContact(g, r, simultaneous)) r.flownT = g.air.t0;
  }
}

// A roof can support the wheels without flipping either car. Send a rival
// tumbling only on a hard landing, or when the meteor synergy actually hits.
export function resolveRoof(g, car, hit) {
  const air = g.air, skills = g.skills;
  const supportSpeed = car.T ? car.vy || 0 : car.hopVy || 0;
  const speed = supportSpeed - air.vy;
  if (air.y <= 0.2 || hit.rise > Math.min(hit.depth, 0.15 + Math.max(0, speed) / 120)) return false;
  markRoofContacts(g, car);
  air.y += hit.rise + 0.002;
  if (speed <= 0) return true;
  const falling = air.vy < -1;
  roofImpulse(g, car, speed);
  if (!falling || car.out || car.ghostT > 0 || car.roofT === air.t0 || g.wrecked) return true;
  const meteor = skills.syn('meteor');
  if (skills.lv.roofbounce && !car.crashed) {
    const k = skills.syn('stunt') ? 2 : 1;
    g.run.nitro = Math.min(g.stats.nitroCap, g.run.nitro + [8, 14][skills.lv.roofbounce - 1] * k);
    g._xp(4 * k, '踩车顶'); g.addToast('踩车顶', 'near', '+氮气');
    air.vy = 8;
  } else if (speed >= 3 && (meteor || speed >= 9)) {
    if (car.T) {
      // A crushed roof recoils downwards. Launching the target straight up
      // would send it back through the car that just landed on it.
      g.traffic.launch(car, car.vx, car.vz, -speed * 0.35, 1.5, 0, 0);
      g.debris.burst(car.body.pos, car.body.vel, car.paintMat.color, 0.7, car.body.q);
    } else {
      g.race.takedown(car, g, '', car.fx * car.v * 0.6, car.fz * car.v * 0.6);
      const up = g.trackBody?.frame.N || UP;
      car.body.vel.addScaledVector(up, -speed * 0.35 - car.body.vel.dot(up));
      car.body.w.set(0, 1.5, 0);
    }
    const at = car.T ? car.root.position : car.model.root.position;
    g.audio.blip('wreck', clamp(speed / 18, .5, 1));
    g._takedownReward(at.x, at.y, at.z, meteor ? '陨石坠击' : '车顶重击', car.T ? 1 : 2, false, car.T ? car : null);
    air.vy = Math.max(air.vy, 4);
  }
  car.roofT = air.t0;
  return true;
}
