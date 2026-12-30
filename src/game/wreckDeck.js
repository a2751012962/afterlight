import * as THREE from 'three';
import { clamp } from '../util.js';
import { stuntPose } from '../world/stunts.js';

// Follow the local sheet of a loop with the wreck. A world-height query
// alone cannot distinguish the two levels or support an inverted impact.
export function wreckDeck(net, z, lat) {
  const frame = {}, corner = {}, delta = new THREE.Vector3(), right = new THREE.Vector3();
  let detached = false;
  const deck = position => {
    if (detached) return null;
    for (let i = 0; i < 3; i++) {
      if (!stuntPose(net, z, lat, frame)) return null;
      delta.subVectors(position, frame);
      if (i === 2) break;
      right.crossVectors(frame.T, frame.N);
      z += clamp(delta.dot(frame.T) / frame.stretch, -2, 2);
      lat += clamp(delta.dot(right), -2, 2);
    }
    if (Math.abs(lat) > net.main.half + net.main.shoulder || delta.dot(frame.N) < -0.4) {
      detached = true;
      return null;
    }
    return frame;
  };
  // Sample each corner on the same local sheet. Never advance the centre
  // tracker (or detach the wreck) just because one bumper is over an edge.
  deck.corner = point => {
    let s = z, l = lat, f = frame;
    for (let i = 0; i < 3; i++) {
      delta.subVectors(point, f);
      const ds = delta.dot(f.T) / f.stretch;
      const dl = delta.dot(right.crossVectors(f.T, f.N));
      if (Math.abs(ds) + Math.abs(dl) < 0.001) break;
      s += ds; l += dl;
      f = stuntPose(net, s, l, corner);
      if (!f || f.piece !== frame.piece) return null;
    }
    return Math.abs(l) <= net.main.half + net.main.shoulder ? f : null;
  };
  return deck;
}

