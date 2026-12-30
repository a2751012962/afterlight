import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

let shared;

// Cabin coordinates are in metres in the same frame as the exported body.
// Bake the stitching, bolsters and belts into the cabin's single draw call.
export function cockpitGeometry() {
  if (shared) return shared;
  const parts = [];
  const graphite = 0x242931, suede = 0x413b38, saddle = 0x98614a;
  function part(g, color, x, y, z, tilt=0, roll=0) {
    if (g.index) g = g.toNonIndexed();
    g.deleteAttribute('uv');
    g.rotateZ(roll).rotateX(tilt).translate(x, y, z);
    const points = g.getAttribute('position'), rgb = new THREE.Color(color);
    const colors = new Float32Array(points.count*3);
    for (let i=0; i<points.count; i++) {
      // The lower cushion and footwell are shielded by the doors.
      const ao = .31 + .69*THREE.MathUtils.smoothstep(points.getY(i),.46,1.01);
      colors.set([rgb.r*ao,rgb.g*ao,rgb.b*ao],3*i);
    }
    g.setAttribute('color',new THREE.BufferAttribute(colors,3));
    parts.push(g);
  }
  function pad(w,h,d,r,...args) {
    part(new RoundedBoxGeometry(w,h,d,1,r),...args);
  }
  for (const x of [-.285,.285]) {
    pad(.412,.096,.47,.031,graphite,x,.44,-.12);
    pad(.35,.475,.097,.04,suede,x,.683,-.38,-.29);
    pad(.228,.18,.092,.035,saddle,x,.976,-.469,-.22);
    pad(.175,.119,.029,.013,suede,x,.976,-.427,-.22);
    for (const s of [-1,1]) {
      pad(.069,.352,.138,.03,saddle,x+s*.168,.697,-.334,-.32,s*.045);
      pad(.072,.136,.134,.03,saddle,x+s*.15,.874,-.404,-.28,s*.32);
      pad(.045,.219,.014,.005,0x942c1e,x+s*.095,.841,-.349,-.30,s*.17);
      pad(.056,.025,.018,.006,graphite,x+s*.08,.908,-.373,-.30);
      part(new THREE.BoxGeometry(.006,.131,.008),0xe1b599,x+s*.084,.981,-.512,-.22);
    }
  }
  pad(1.18,.136,.32,.046,graphite,0,.696,.422);
  pad(.222,.163,.9,.034,graphite,0,.478,.05);
  pad(.306,.092,.185,.039,0x313943,.285,.775,.32);
  part(new THREE.TorusGeometry(.138,.015,7,32),graphite,.285,.764,.174,-.35);
  part(new THREE.TorusGeometry(.138,.016,6,4,.24),0xf1b66c,.285,.764,.174,-.35,1.45);
  pad(.254,.028,.035,.012,0x5f6668,.285,.761,.176,-.35);
  pad(.077,.066,.053,.023,graphite,.285,.758,.165,-.35);
  shared = mergeGeometries(parts);
  shared.computeBoundingBox();
  for (const g of parts) g.dispose();
  return shared;
}

export function cockpit(material) {
  const cabin = new THREE.Mesh(cockpitGeometry(),material);
  cabin.name = 'GT interior';
  cabin.userData.shared = true;
  cabin.userData.noRefl = true;
  return cabin;
}
