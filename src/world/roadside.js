import { Vector3 } from 'three';

// Match the innermost W-beam ridge in roadmesh.js, leaving one centimetre
// for curvature and interpolation between consecutive physics samples.
export function railLimit(route, frame) {
  return route.half + route.shoulder + (frame?.piece ? -.05 : .25 - .075 - .01);
}

// Flat routes have a continuous barrier above the visible rail. Allow
// airborne exits on stunt decks and over the edge of the sky road.
export function airWall(route, z, frame) {
  if (frame?.piece || frame?.air || route.type === 'stunt') return false;
  const theme = route.net?.surfaceAt?.(z);
  return theme !== 'stunt' && theme !== 'skyway';
}

const pr = {}, axis = new Vector3(), local = new Vector3();
export function containWreck(route, body) {
  const {pos,vel,h,q} = body;
  route.project(pos.x,pos.z,pr);
  const side = Math.sign(pr.lateral);
  if (!airWall(route,pr.z) || (route.railAt && !route.railAt(pr.z)[side>0 ? 1 : 0])) return;
  axis.set(-side*pr.cos,0,side*pr.sin);
  const extent = (x,y,z) => Math.abs(local.set(x,y,z).applyQuaternion(q).dot(axis));
  const depth = Math.abs(pr.lateral) + extent(h.x,0,0) + extent(0,h.y,0) + extent(0,0,h.z)
    - railLimit(route);
  if (!(depth > 0)) return;
  pos.addScaledVector(axis,-depth);
  vel.addScaledVector(axis,-1.2*Math.max(0,vel.dot(axis)));
}
