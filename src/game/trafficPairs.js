import { Vector3 } from 'three';
import { trafficHull } from './vehicleContact.js';
import { shiftTraffic } from './trafficDriver.js';
import { containWreck } from '../world/roadside.js';

const box = () => ({ center: new Vector3(), axes: [new Vector3(), new Vector3(), new Vector3()], h: new Vector3() });
const A = [box(), box()], B = [box(), box()];
const delta = new Vector3(), axis = new Vector3(), shortest = new Vector3();
const n = new Vector3(), point = new Vector3(), ground = new Vector3();
const torque = new Vector3(), tmp = new Vector3(), up = new Vector3(0, 1, 0), proj = {}, sounded = new Set();
const state = () => ({ r: new Vector3(), move: new Vector3(), local: new Vector3() });
const left = state(), right = state();

function hull(c, pair) {
  if (!c._bodyLive) { trafficHull(c, pair); return 2; }
  const b = c.body, h = pair[0];
  h.center.copy(b.pos); h.h.copy(b.h);
  for (let i = 0; i < 3; i++) h.axes[i].set(0, 0, 0).setComponent(i, 1).applyQuaternion(b.q);
  return 1;
}

function radius(h, dir) {
  return Math.abs(dir.dot(h.axes[0])) * h.h.x + Math.abs(dir.dot(h.axes[1])) * h.h.y + Math.abs(dir.dot(h.axes[2])) * h.h.z;
}

// Use the face normals and edge cross products of both boxes. For cars
// still driving, height can reject the hit but cannot lift one over the other.
function overlap(a, b, upright, supported, best) {
  delta.subVectors(b.center, a.center);
  let depth = Infinity;
  for (let i = 0; i < (upright ? 6 : 15); i++) {
    if (i < 3) axis.copy(a.axes[i]);
    else if (i < 6) axis.copy(b.axes[i - 3]);
    else {
      axis.crossVectors(a.axes[Math.floor((i - 6) / 3)], b.axes[i % 3]);
      if (axis.lengthSq() < 1e-10) continue;
      axis.normalize();
    }
    const d = delta.dot(axis), pen = radius(a, axis) + radius(b, axis) - Math.abs(d);
    if (pen <= 1e-6) return best;
    // Two resting bodies separate along the road even if the shortest
    // unconstrained displacement would drive one into the asphalt.
    let distance = pen;
    if (supported) {
      axis.addScaledVector(ground, -axis.dot(ground));
      const horizontal = axis.length();
      if (horizontal < 1e-5) continue;
      axis.divideScalar(horizontal);
      distance /= horizontal;
    }
    if (distance < depth) {
      shortest.copy(axis).multiplyScalar(d < 0 ? -1 : 1);
      depth = distance;
    }
  }
  if (depth <= best) return best;
  n.copy(shortest);
  point.addVectors(a.center, b.center).multiplyScalar(0.5).addScaledVector(n, (radius(a, n) - radius(b, n)) * 0.5);
  return depth;
}

function yawInv(c) {
  return 12 / (c.T.mass * (c.T.len ** 2 + c.T.wid ** 2));
}

function support(c, box) {
  if (c._bodyLive) {
    if (c.fallen) return null;
    const deck = c.wreckDeck || c.rival?.wreckDeck;
    if (deck) {
      const face = deck(c.body.pos);
      if (face) {
        if (face.air) return null;
        const height = tmp.subVectors(c.body.pos, face).dot(face.N);
        return height <= radius(box, face.N) + 0.025 ? face.N : null;
      }
    }
    return c.body.pos.y <= c.y + radius(box, up) + 0.005 ? up : null;
  }
  if (!c.driver) return c.air || c.yOff > 0 ? null : up;
  const { trackBody, air } = c.driver;
  return trackBody.flight || air.y > 0 ? null : trackBody.frame.N;
}

// Velocity is stored in the unwrapped route frame until a chassis detaches.
// The same projected normal maps a world impulse back to those coordinates.
function prepare(c, box, s, supportNormal, sign) {
  const { r, move, local } = s;
  move.copy(n);
  if (supportNormal && (sign * n.dot(supportNormal) < 0 || !c._bodyLive))
    move.addScaledVector(supportNormal, -n.dot(supportNormal));
  s.inv = move.lengthSq() / c.T.mass;
  if (c._bodyLive) {
    r.subVectors(point, c.body.pos);
    return tmp.crossVectors(c.body.w, r).add(c.body.vel).dot(n);
  }
  r.subVectors(point, box.center).addScaledVector(box.axes[1], box.h.y - c.T.h / 2);
  if (c.driver) {
    const { trackBody: { frame: f }, routeProj: p } = c.driver;
    const u = n.dot(f.T), l = n.dot(f.right);
    local.set(u * p.sin - l * p.cos, n.dot(f.N), u * p.cos + l * p.sin);
  } else local.copy(n);
  s.yaw = torque.crossVectors(r, n).dot(c.driver?.trackBody.frame.N || up);
  const speed = c.vx * local.x + (c.vy || 0) * local.y + c.vz * local.z + c.spin * s.yaw;
  if (supportNormal) local.y = 0;
  return speed;
}

function effectiveInv(c, s) {
  if (!c._bodyLive) return s.inv + s.yaw ** 2 * yawInv(c);
  torque.crossVectors(s.r, n);
  return s.inv + torque.dot(c.body._invI(tmp.copy(torque)));
}

function impulse(traffic, c, { r, move, local, yaw }, j) {
  if (c._bodyLive) {
    c.body.sleep = false; c.body.calm = 0;
    c.body._impulse(r, tmp.copy(n).multiplyScalar(j));
    c.body.vel.addScaledVector(tmp.subVectors(move, n), j / c.T.mass);
  } else {
    if (local.x ** 2 + local.z ** 2 > 1e-10)
      traffic.knock(c, j * local.x / c.T.mass, j * local.z / c.T.mass, j * yaw * yawInv(c));
    c.vy = (c.vy || 0) + j * local.y / c.T.mass;
  }
}

function sync(c) {
  if (c._bodyLive) {
    const b = c.body;
    if (!c.fallen && !c.wreckDeck && !c.rival?.wreckDeck) containWreck(c.route,b);
    c.x = b.pos.x; c.z = b.pos.z; c.vx = b.vel.x; c.vz = b.vel.z; c.vy = b.vel.y;
    c.air = !b.sleep;
    b.pose(c.root);
  }
  if (c.rival) {
    const r = c.rival;
    r.x = c.x; r.zw = c.z; r.wx = c.vx; r.wz = c.vz;

    return;
  }
  c.route.project(c.x, c.z, proj);
  c.zr = proj.z; c.l = proj.lateral; c.y = proj.y;
  if (c._bodyLive) c.yOff = c.root.position.y - c.y;
  else c.root.position.set(c.x, c.y + c.yOff, c.z);
}

function separate(c, distance, { move }) {
  if (c._bodyLive) c.body.pos.addScaledVector(move, distance);
  else if (c.driver) {
    shiftTraffic(c, move.x * distance, move.y * distance, move.z * distance);
    return;
  } else {
    c.x += move.x * distance; c.z += move.z * distance;
    c.yOff = Math.max(0, (c.yOff || 0) + move.y * distance);
  }
  sync(c);
}

function resolve(traffic, a, b, id) {
  const countA = hull(a, A), countB = hull(b, B);
  const planeA = support(a, A[0]), planeB = support(b, B[0]);
  if (planeA && planeB) ground.addVectors(planeA, planeB).normalize();
  const upright = A[0].axes[1].y === 1 && B[0].axes[1].y === 1;
  let depth = 0;
  for (let i = 0; i < countA; i++) for (let j = 0; j < countB; j++)
    depth = overlap(A[i], B[j], upright, planeA && planeB, depth);
  if (!depth) return false;

  const closing = prepare(a, A[0], left, planeA, -1) - prepare(b, B[0], right, planeB, 1);
  if (left.inv + right.inv < 1e-12) return false;
  if (closing > 1e-5) {
    // A severe change in speed releases the suspension constraint. Preserve
    // the incoming velocity and let the off-centre impulse generate the tumble.
    const bounce = closing > 2 ? 1.14 : 1;
    const estimate = closing * bounce / (effectiveInv(a, left) + effectiveInv(b, right));
    if (!a._bodyLive && estimate * left.move.length() > 12 * a.T.mass)
      traffic.launch(a, a.vx, a.vz, a.vy || 0, a.spin, 0);
    if (!b._bodyLive && estimate * right.move.length() > 12 * b.T.mass)
      traffic.launch(b, b.vx, b.vz, b.vy || 0, b.spin, 0);
    const j = closing * bounce / (effectiveInv(a, left) + effectiveInv(b, right));
    impulse(traffic, a, left, -j);
    impulse(traffic, b, right, j);
    if (closing > 4 && !sounded.has(id)) {
      sounded.add(id);
      traffic.fx?.('impact', point.x, point.y, point.z, closing);
    }
  }
  const correction = (depth + 0.002) / (left.inv + right.inv);
  separate(a, -correction / a.T.mass, left);
  separate(b, correction / b.T.mass, right);
  return true;
}

// Once per physics step, after player and rival impulses. Revisit earlier
// pairs when another car has been pushed back into them in a pileup.
export function solveTrafficPairs(traffic, rivals) {
  let cars = traffic.cars;
  let resolved = false;
  // Include detached race chassis without registering them as traffic,
  // spawning a second mesh, or changing their race progress.
  if (rivals) for (const r of rivals) {
    if (!r.active || !r._bodyLive || r.out) continue;
    if (cars === traffic.cars) {
      cars = traffic.contactCars ??= [];
      cars.length = 0;
      cars.push(...traffic.cars);
    }
    const body = r.body;
    const proxy = r.contactBody ??= {
      rival: r, route: traffic.net.main, root: r.model.root, body, _bodyLive: true,
      T: { mass: body.m, len: 2 * body.h.z },
    };
    proxy.y = r.y;
    cars.push(proxy);
  }
  sounded.clear();
  for (const c of cars) if (c._bodyLive) sync(c);
  // Dense alternating truck/hatch queues converge more slowly than
  // equal masses. Stop on the first clean sweep even for long queues.
  const limit = cars.length > 6 ? 128 : 40;
  for (let pass = 0; pass < limit; pass++) {
    let touched = false;
    for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j], reach = (a.T.len + b.T.len) / 2 + 2.5;
      const pa = a._bodyLive ? a.body.pos : a.driver?.position || a;
      const pb = b._bodyLive ? b.body.pos : b.driver?.position || b;
      if (Math.abs(pa.z - pb.z) > reach || Math.abs(pa.x - pb.x) > reach) continue;
      if (resolve(traffic, a, b, i * cars.length + j)) touched = true;
    }
    if (!touched) break;
    resolved = true;
  }
  return resolved;
}
