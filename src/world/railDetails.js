// Two instanced assemblies per road segment. Local +X faces traffic, +Z runs
// along the barrier, Y=0 is the asphalt level. All dimensions are in metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

let kit;
function buildKit(profile, postMaterial) {
  const parts = [];
  const steel = 0xa7b2bd, zinc = 0xd7dfe3, shadow = 0x4a5560;
  const amber = 0xffaa24, white = 0xfff9dd, red = 0xe74124;
  function add(geo, color) {
    const c = new THREE.Color(color), rgb = new Float32Array(geo.attributes.position.count * 3);
    for (let i=0;i<rgb.length;i+=3) c.toArray(rgb,i);
    geo.setAttribute('color',new THREE.BufferAttribute(rgb,3));
    parts.push(geo);
  }
  function box(x,y,z,w,h,d,color) {
    add(new THREE.BoxGeometry(w,h,d).translate(x,y,z),color);
  }
  function finish() {
    const model = mergeGeometries(parts);
    model.computeBoundingSphere();
    parts.length = 0;
    return model;
  }

  // A recessed web, steel flanges, blockout and cast anchor shoe.
  box(-0.067,0.445,0, 0.026,0.734,0.132,shadow);
  for (const sign of [-1,1]) {
    box(-0.067,0.445,sign*0.069, 0.12,0.734,0.022,steel);
    box(-0.076,0.113,sign*0.128, 0.055,0.025,0.045,zinc);
  }
  box(-0.054,0.07,0, 0.226,0.066,0.338,shadow);
  box(0,0.65,0, 0.106,0.19,0.135,steel);

  // Pressed lap follows both ribs of the W section. The plate is offset
  // from the beam, including at the valley, so no decals or coplanar seams.
  const lap = new THREE.PlaneGeometry(1,1,3,profile.length-1);
  const p = lap.attributes.position;
  for (let i=0;i<profile.length;i++) {
    const [depth,y] = profile[profile.length-1-i];
    // The edges turn back into the main rail rather than floating above it.
    p.setXYZ(4*i,depth-0.005,y,0.15);
    p.setXYZ(4*i+1,depth+0.009,y,0.141);
    p.setXYZ(4*i+2,depth+0.009,y,-0.141);
    p.setXYZ(4*i+3,depth-0.005,y,-0.15);
  }
  lap.computeVertexNormals();
  add(lap,zinc);
  for (const y of [0.575,0.725]) for (const z of [-0.081,0.081]) {
    const bolt = new THREE.CylinderGeometry(0.016,0.022,0.018,6);
    // Omit the internal cap against the lap.
    bolt.setIndex(Array.from(bolt.index.array).slice(0,54));
    add(bolt.rotateZ(-Math.PI/2).translate(0.091,y,z),shadow);
  }
  const post = finish();
  box(-0.068,0.432,0, 0.12,0.793,0.16,steel);
  const farPost = finish();

  // Reflective inserts are coloured solids, with opposite faces for the
  // two directions of travel. There is no emission or additional lighting.
  box(-0.026,0.866,0, 0.157,0.116,0.053,shadow);
  for (const sign of [-1,1]) {
    box(-0.026,0.868,0.031*sign, 0.124,0.079,0.015,sign>0?red:white);
  }
  box(0.058,0.868,0, 0.013,0.079,0.046,amber);
  box(0.661,-0.012,0, 0.181,0.03,0.153,shadow);
  box(0.661,0.007,0, 0.148,0.024,0.109,amber);
  // A storm-water intake cast into the shoulder, with separate transverse ribs.
  box(0.402,-0.018,0, 0.219,0.016,0.62,0x242c34);
  for (let i=-3;i<=3;i++) box(0.402,-0.006,i*0.089, 0.201,0.012,0.028,steel);
  const reflector = finish();
  box(-0.026,0.86,0, 0.139,0.086,0.055,white);
  const farReflector = finish();

  const material = postMaterial.clone();
  material.color.set(0xffffff);
  material.vertexColors = true;
  material.roughness = 0.39;
  material.metalness = 0.47;
  return {post,farPost,reflector,farReflector,material};
}

// Interpolate the beam vertices directly. Following the global arc grid
// avoids a duplicate post at the join between independently loaded chunks.
export function collectPosts(posts, secs, offset, side, hasBeam) {
  for (let i=1;i<secs.length;i++) {
    const a=secs[i-1], b=secs[i];
    if (!hasBeam(a) || !hasBeam(b) || b.arc<=a.arc) continue;
    const slot = Math.ceil((a.arc-2)/4), arc = slot*4+2;
    if (arc>=b.arc) continue;
    const marker = slot%3===0, clearance = marker ? 0.39 : 0.22;
    const before = i>1 && hasBeam(secs[i-2]) ? secs[i-2] : a;
    const after = i+1<secs.length && hasBeam(secs[i+1]) ? secs[i+1] : b;
    if (arc-before.arc<clearance || after.arc-arc<clearance) continue;
    const t = (arc-a.arc)/(b.arc-a.arc);
    const x=a.x+a.nx*offset, z=a.z+a.nz*offset;
    const dx=b.x+b.nx*offset-x, dz=b.z+b.nz*offset-z;
    const length=Math.hypot(dx,dz);
    if (length<0.01) continue;
    const c=side*dz/length, s=side*dx/length;
    const matrix = new THREE.Matrix4().set(
      c,0,s,x+dx*t,
      0,1,side*(b.y-a.y)/length,a.y+(b.y-a.y)*t,
      -s,0,c,z+dz*t,
      0,0,0,1,
    );
    posts.push({matrix,marker});
  }
}

export function installPosts(posts, profile, mats, objects) {
  if (!posts.length) return;
  kit ??= buildKit(profile,mats.post);
  function batch(name,group,hiGeo,loGeo,cast) {
    if (!group.length) return;
    const mesh = new THREE.InstancedMesh(hiGeo,kit.material,group.length);
    mesh.name = name;
    group.forEach(({matrix},i)=>mesh.setMatrixAt(i,matrix));
    mesh.computeBoundingSphere();
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    // The chunk owns instance buffers only. The two meshes share an
    // immutable kit across chunks, and use World's existing near/far swap.
    objects.push({mesh,geo:null,hiGeo,loGeo,cast,reflect:true});
  }
  batch('W-beam supports',posts,kit.post,kit.farPost,true);
  batch('Verge reflectors and drains',posts.filter(p=>p.marker),kit.reflector,kit.farReflector,false);
}
