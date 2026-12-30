import { Vector3 } from 'three';
import { stuntPose } from '../world/stunts.js';
import { RigidBox } from './crash.js';
import { applyTrick } from './vehicleContact.js';

// The route is unfolded. Only the local track frame gives the actual velocity
// and direction of gravity at a missed landing, particularly upside down.
export function beginFall(g) {
  const b = g.trackBody, f = b.frame, v = g.vehicle, pr = g.routeProj;
  const T = new Vector3(0,0,1).applyQuaternion(b.attitude);
  const N = new Vector3(0,1,0).applyQuaternion(b.attitude);
  const velocity = f.T.clone().multiplyScalar(v.vx*pr.sin + v.vz*pr.cos)
    .addScaledVector(f.right, v.vz*pr.sin - v.vx*pr.cos).addScaledVector(f.N, g.air.vy);
  const q = b.attitude.clone(), point = (b.flight || f.position).clone();
  const spin = new Vector3(.55, v.w, -.12 * velocity.dot(f.right)).applyQuaternion(q);
  if (g.trick) {
    const {t, T:duration, dir, kind} = g.trick;
    const u = Math.min(1, t/duration);
    spin.addScaledVector(kind === 'roll' ? T : N, 12*Math.PI*u*(1-u)*dir/duration);
    applyTrick(g.trick, point, q);
  }
  point.add(new Vector3(0,.6,0).applyQuaternion(q));
  const body = new RigidBox(.95,.6,2.25,v.p.mass).reset(point,q,velocity,spin);
  return {body, t:0, duration:1.5, remaining:1.5, pos:body.pos, T, N, air:true,
    label: Math.abs(pr.lateral) > g.route.half + g.route.shoulder ? '冲出赛道' :
      f.air || g.longJump ? '飞跃未过' : '脱离赛道'};
}

// Check a short swept interval so a fast follower cannot arrive at the
// chosen point just as the transition lifts. Keep collisions enabled.
function blocked(g, route, z, l, speed) {
  const s = route.sample(z, {});
  const x = s.x + s.nx*l, wz = z + s.nz*l;
  function overlaps(d, side, closing, across, width=2.45, length=7) {
    // Both axes must overlap at the same time. A car can slide through
    // the entire lane between the two endpoints of the prediction.
    let enter = 0, exit = .52;
    function slab(offset, velocity, extent) {
      if (Math.abs(velocity) < 1e-6) return Math.abs(offset) < extent;
      const t = -offset/velocity, span = extent/Math.abs(velocity);
      enter = Math.max(enter,t-span);
      exit = Math.min(exit,t+span);
      return enter < exit;
    }
    return slab(d,closing,length) && slab(side,across,width);
  }
  function world(p, length, width, vel) {
    const dx = p.x-x, dz = p.z-wz;
    const along = vel ? vel.x*s.sin + vel.z*s.cos : 0;
    const across = vel ? vel.x*s.nx + vel.z*s.nz : 0;
    return overlaps(dx*s.sin + dz*s.cos, dx*s.nx + dz*s.nz, along-speed, across, width, length);
  }
  for (const c of g.traffic.cars) {
    if (c._bodyLive && world(c.body.pos, 10, 5, c.body.vel)) return true;
    const across = c.vx*s.nx + c.vz*s.nz;
    if (c.route === route && overlaps(c.zr-z,c.l-l,c.dir*c.v-speed,across,2.7,10)) return true;
    if (world(c, 9, 2.7, {x:c.vx,z:c.vz})) return true;
  }
  for (const r of g.race.list) {
    if (!r.active) continue;
    if (r._bodyLive && world(r.body.pos, 8, 4, r.body.vel)) return true;
    if (route === g.net.main && overlaps(r.s-z,r.lat-l,r.v-speed,r.latV || 0)) return true;
  }
  if (g.boss?.present && world({x:g.boss.x,z:g.boss.zw}, 15, 4)) return true;
  for (const o of g.obstacles.list) if (world(o, 8, o.kind === 'bar' ? 2.7 : 1.6)) return true;
  for (const o of g.destr?.items() || []) if (world(o, 6, 2.4)) return true;
  for (const r of g.ramps.live.values())
    if (r.route === route && r.z >= z-4 && r.z < z+14 && Math.abs(l-r.l)<r.w/2+1) return true;
  return false;
}

// Search only backwards. Stay on the current branch unless it runs out.
// Multi-jump decks have level sections between jumps, so a missed third
// jump need not send the player back through the first two.
export function recoverySpot(g, from, speed = 0) {
  const {net, routeProj:pr} = g;
  let route = g.route, z = Math.min(pr.z, from, route.z1-5);
  let lanes;
  for (let i=0; i<240; i++, z-=6) {
    if (z < route.z0+5) { route = net.main; lanes = null; }
    if (!lanes) {
      lanes = [];
      for (let n=0; n<route.spec.lanes; n++) {
        const lane = g.traffic.laneInfo(route,n);
        if (lane.dir>0) lanes.push(lane.l);
      }
      lanes.sort((a,b)=>Math.abs(a-pr.lateral)-Math.abs(b-pr.lateral));
    }
    if (route === net.main) {
      const piece = net.stuntAt(z);
      if (piece?.kind === 'skyjump') {
        speed = Math.max(speed, 40);
        const pose = stuntPose(net,z,0,{});
        if (pose.air || pose.N.y < .998 || Math.abs(pose.T.y) > .05 ||
            [6,18,30,42,54].some(d=>stuntPose(net,z+d,0,{})?.air)) continue;
      } else {
        const feature = piece || net.gapAt(z) || net.stuntAt(z+55) || net.gapAt(z+32) || net.gapAt(z+55);
        if (feature) {
          speed = Math.max(speed, 40);
          z = Math.min(z, feature.z0-54);
          continue;
        }
      }
    }
    for (const l of lanes) if (!blocked(g,route,z,l,speed)) return {route,z,l,speed};
  }
  return null;
}
