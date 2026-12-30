import * as THREE from 'three';
import { hashf, noise2, RNG } from '../util.js';
import { addSprigs } from './sprigs.js';
import { propAsset } from './propAssets.js';

// Height, crown radius, height of the lowest fork, vertical depth of a tuft,
// full-light colour. All foliage volumes have closed faces, including distant LODs.
const species = [
  [8.5,4.6,0.56,0.85,0x78922e], // wind-shaped stone pine
  [6.4,3.5,0.24,1.08,0x9ca763], // olive
  [13,3.8,0.19,0.73,0x347252], // cedar
  [9.8,2.8,0.32,1.72,0x86ac3d], // deciduous
  [8.6,4.5,0.31,1.52,0x568633], // holm oak
  [10.7,1.25,0.11,1.85,0x487440], // cypress
  [2.05,1.7,0.04,0.49,0x6a942e], // oleander
  [1.36,1.6,0.03,0.4,0x929746], // scrub
];
const cache = new Map();
// Branch volumes remain opaque. Between the small outer shoots let some rays
// through, using coordinates relative to the trunk in the light's tangent plane.
// The holes remain anchored as the shadow camera snaps to the texel grid.
export const canopyDepth=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,vertexColors:true});
canopyDepth.onBeforeCompile=shader=>{
  shader.vertexShader='varying vec3 canopy;\n'+shader.vertexShader.replace('#include <project_vertex>',`
    #include <project_vertex>
    vec3 local=mat3(modelViewMatrix)*mat3(instanceMatrix)*transformed;
    // The sculpt carries brown bark and green shoots as vertex colours.
    // Compute this before applying instance tint. Forks must stay opaque.
    float leaf=step(color.r*1.06+.001,color.g);
    vec2 seed=fract(instanceMatrix[3].xz*vec2(.131,.173));
    vec2 tilt=normalize(vec2(.75,seed.x-.5));
    vec2 plane=mat2(tilt.x,tilt.y,-tilt.y,tilt.x)*local.xy;
    canopy=vec3(plane*(.89+.22*seed.y)+seed*7.,leaf);
  `);
  shader.fragmentShader=`
    varying vec3 canopy;
    float sprig(vec2 p) {
      vec3 k=fract(p.xyx*vec3(.1031,.0973,.1099));
      k+=dot(k,k.yzx+33.33);
      return fract((k.x+k.y)*k.z);
    }
    float shoots(vec2 p) {
      vec2 cell=floor(p), f=fract(p);
      vec2 corner=f.x>f.y?vec2(1.,0.):vec2(0.,1.);
      vec3 w=vec3(1.-max(f.x,f.y),abs(f.x-f.y),min(f.x,f.y));
      w=w*w*(3.-2.*w);
      return dot(w,vec3(sprig(cell),sprig(cell+corner),sprig(cell+1.)))/dot(w,vec3(1.));
    }
  `+shader.fragmentShader.replace('#include <clipping_planes_fragment>',`
    #include <clipping_planes_fragment>
    if(canopy.z>.5) {
      vec2 uv=canopy.xy;
      uv*=vec2(9.2,11.4);
      uv.x+=uv.y*.43;
      // Triangular cells avoid the straight crosses of a square grid.
      float spray=shoots(uv);
      float branch=shoots(mat2(.33,-.23,.23,.33)*uv);
      if(.69*spray+.31*branch<.397) discard;
    }
  `);
};
const up = new THREE.Vector3(0,1,0);
const polar = (a,r,y) => new THREE.Vector3(Math.cos(a)*r,y,Math.sin(a)*r);

function treeModel(id, detail) {
  const model = id < 6 && (detail===2 || !detail) && propAsset('coastTree'+id+(detail ? '' : 'Far'));
  if(model) return model;
  const key = id*3+detail;
  if (cache.has(key)) return cache.get(key);
  const [height,radius,start,depth,green] = species[id];
  const random = new RNG(5201+id*169), leaf = new RNG(155+id);
  const p=[], c=[], index=[];
  const bark = new THREE.Color(id===1 ? 0x856c50 : 0x634531);
  function vertex(v, color, exposure) {
    p.push(v.x,v.y,v.z);
    c.push(color.r*exposure,color.g*exposure,color.b*exposure);
  }
  // Tapered bark with a low poly cross-section; connected rings follow each branch.
  function stem(nodes, widths, sides) {
    const axis = nodes.at(-1).clone().sub(nodes[0]).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(up,axis);
    const first=p.length/3;
    nodes.forEach((v,j)=>{
      for (let k=0;k<sides;k++) {
        const point=polar(k*Math.PI*2/sides,widths[j],0).applyQuaternion(q).add(v);
        vertex(point,bark,0.64+0.2*(k%3)+j*0.09);
        const a=first+j*sides+k,b=first+j*sides+(k+1)%sides;
        if(j) index.push(a-sides,a,b,b,b-sides,a-sides);
      }
    });
  }
  function tuft(v, width, h, span, tint, gain, rings, sides) {
    const first=p.length/3;
    vertex(new THREE.Vector3(v.x,v.y-h*0.81,v.z),tint,gain*0.22);
    const angle=leaf.next()*6.28;
    for(let j=0;j<rings;j++){
      const t=(j+1)/(rings+1),y=Math.cos((1-t)*Math.PI),r=Math.sqrt(1-y*y);
      for(let k=0;k<sides;k++) {
        const a=angle+6.283185*(k+j*0.38)/sides;
        const rad=r*leaf.range(0.52,1.32);
        const pt=new THREE.Vector3(v.x+Math.cos(a)*rad*width,v.y+(y+leaf.range(-0.29,0.29))*h,v.z+Math.sin(a)*rad*span);
        vertex(pt,tint,gain*leaf.range(0.34,1.32)*(0.13+1.26*t));
        const u=first+1+j*sides+k,w=first+1+j*sides+(k+1)%sides;
        if(!j) index.push(first,u,w);
        else index.push(u-sides,u,w,w,w-sides,u-sides);
        if(j===rings-1) index.push(first+1+sides*rings,w,u);
      }
    }
    vertex(new THREE.Vector3(v.x+width*0.19,v.y+h*0.84,v.z-span*0.11),tint,gain*1.15);
  }
  const shrub=id>=6, cedar=id===2, cypress=id===5, pine=id===0;
  const count=shrub ? 9 : cedar ? 27 : cypress ? 19 : 16;
  const lean=pine ? 1.92 : id===1 ? 0.91 : 0.29;
  const trunk=t=>new THREE.Vector3(lean*(t*t+0.11*Math.sin(6*t)),t*height,0.13*Math.sin(t*7));
  const w=shrub ? 0.08 : cypress ? 0.16 : cedar ? 0.29 : 0.32;
  stem([trunk(-0.07),trunk(start/2),trunk(start),trunk(0.69),trunk(0.94)],
    [w*1.56,w,w*0.81,w*0.4,0.02],detail ? 8 : 4);
  for(let i=0;i<count;i++){
    const t=i/(count-1), a=i*2.39996+random.range(-0.28,0.28);
    const h=start+t*(0.91-start);
    const r=radius*(cedar ? 0.83-t*0.72 : cypress ? 0.68-0.46*t : Math.sqrt(1-t)*0.92)*random.range(0.52,1.24);
    const from=trunk(h), y=cedar ? random.range(-0.92,0.8)*(1-t)+0.39*t : (1-h)*height*random.range(0.4,0.8);
    const tip=from.clone().add(polar(a,r,y));
    const mid=from.clone().lerp(tip,0.58);
    mid.y-=Math.min(y*0.34,0.61);
    const tint=new THREE.Color(green).lerp(new THREE.Color(0xbdaf37),random.range(0,cedar ? 0.025 : 0.12));
    const gain=(0.58+t*0.47)*random.range(0.76,1.17);
    const span=radius*(cypress ? 0.66 : 0.39)*(1-(cedar || cypress ? 0.63 : 0.22)*t);
    const size=depth*random.range(0.78,1.2)*(1-(cedar || cypress ? 0.56 : 0.1)*t)*(cedar?1.47:1);
    if(!detail && i%2 && i!==count-1 && !cypress) continue;
    if(detail || !shrub) stem([from,mid,tip],[w*0.54,w*0.31,0.018],detail ? 5 : 3);
    const core=detail ? .71 : 1.09;
    tuft(tip,span*core,size,span*core,tint,gain,detail ? 3 : 2,detail ? 8 : 6);
    if(!detail) continue;
    // Secondary branches with individual lobes around each crown. Radial clusters
    // break the silhouette from every angle, including the mirror camera.
    for(let j=0;j<(detail===2 ? 11 : 3);j++){
      const b=a+j*2.4;
      const v=tip.clone().add(polar(b,span*leaf.range(0.27,1.09),size*leaf.range(-0.69,0.78)));
      if(detail===2 && j%3===0) stem([mid,v],[w*0.14,0.012],3);
      const s=leaf.range(0.23,0.54);
      tuft(v,span*s,size*s,span*s,tint,gain*leaf.range(0.79,1.29),2,5);
      if(detail===2) {
        for(let k=0;k<9;k++){
          const bud=v.clone().add(polar(k*2.4,span*s*leaf.range(0.62,1.2),size*s*leaf.range(-0.84,0.98)));
          const blossom=id===6 && k===2;
          // Tetrahedral shoots with a sunlit tip and dark leaf undersides.
          const start=p.length/3, paint=blossom ? new THREE.Color(0xf48792) : tint;
          const shoot=polar(k*2.4,span*0.2,leaf.range(-0.035,0.18));
          vertex(bud.clone().sub(shoot),paint,gain*0.31);
          vertex(bud.clone().add(polar(k*2.4+1.57,span*0.105,-0.01)),paint,gain*0.73);
          vertex(bud.clone().add(polar(k*2.4-1.57,span*0.105,0.06)),paint,gain);
          vertex(bud.clone().add(shoot),paint,gain*leaf.range(1.02,2.4));
          for(const n of [0,1,2,0,3,1,1,3,2,2,3,0]) index.push(start+n);
        }
      }
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(c,3));
  geo.setAttribute('treeLight',new THREE.BufferAttribute(new Uint8Array(p.length/3*4),4,true));
  geo.setIndex(index);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  cache.set(key,geo);
  return geo;
}


// Preserve per-chunk culling, but submit copies of each tree geometry
// in a single draw. Only upload a new instance list when the visible set changes.
export function batchDistantTrees(scene) {
  const batches = new Map(), frustum = new THREE.Frustum(), clip = new THREE.Matrix4();
  const sources = [];
  scene.onBeforeRender = (_, __, camera) => {
    if (!camera.layers.isEnabled(0)) return;
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const b of batches.values()) b.n = b.total = 0;
    for (const tree of sources) {
      if (!tree.intersectsFrustum(frustum)) continue;
      const geo = tree.geometry;
      let b = batches.get(geo);
      if (!b) batches.set(geo, b = { list: [], counts: [], versions: [], n: 0, total: 0 });
      // Per-instance frustum culling can change the prefix even when
      // all the same chunks remain in view.
      const i = b.n++, version = tree.instanceMatrix.version;
      if (b.list[i] !== tree || b.counts[i] !== tree.count || b.versions[i] !== version) {
        b.dirty = true;
        b.list[i] = tree; b.counts[i] = tree.count; b.versions[i] = version;
      }
      b.total += tree.count;
    }
    for (const [geo,b] of batches) {
      if (!b.dirty && b.n === b.list.length) continue;
      b.dirty = false;
      b.list.length = b.n;
      let mesh = b.mesh;
      if (!mesh || mesh.instanceMatrix.count < b.total) {
        if (mesh) { scene.remove(mesh); mesh.dispose(); }
        const capacity = Math.max(256, THREE.MathUtils.ceilPowerOfTwo(b.total));
        mesh = b.mesh = new THREE.InstancedMesh(geo, b.list[0].material, capacity);
        mesh.name = 'Batched ' + b.list[0].name;
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3);
        mesh.receiveShadow = true;
        mesh.frustumCulled = mesh.matrixAutoUpdate = false;
        scene.add(mesh);
      }
      mesh.count = 0;
      for (const tree of b.list) {
        mesh.instanceMatrix.array.set(tree.instanceMatrix.array.subarray(0,tree.count*16), mesh.count*16);
        mesh.instanceColor.array.set(tree.instanceColor.array.subarray(0,tree.count*3), mesh.count*3);
        mesh.count += tree.count;
      }
      mesh.visible = b.total > 0;
      if(mesh.visible) {
        // A nearby sculpt can have only a handful of visible instances.
        // Upload the active prefix, never the unused capacity.
        for(const attribute of [mesh.instanceMatrix,mesh.instanceColor]) {
          attribute.clearUpdateRanges();
          attribute.addUpdateRange(0, mesh.count * attribute.itemSize);
          attribute.needsUpdate = true;
        }
      }
    }
  };
  return sources;
}

// Store diffuse sky occlusion under a canopy directly on the terrain vertices.
// The edge weight reaches zero at both seams of a streamed chunk.
export function shadeGround(geometry, trees, z0, z1) {
  const {position:p,color:c}=geometry.attributes;
  const visibility=geometry.userData.skyVisibility=new Float32Array(p.count).fill(1);
  let columns=1;
  while(columns<p.count && p.getZ(columns)===p.getZ(0)) columns++;
  const step=columns<p.count ? p.getZ(columns)-p.getZ(0) : 1;
  for(const tree of trees) {
    const r=tree.radius;
    const first=Math.max(0,Math.floor((tree.z-3.3*r-z0)/step)*columns);
    const end=Math.min(p.count,(Math.ceil((tree.z+r-z0)/step)+1)*columns);
    for(let i=first;i<end;i++){
      const z=p.getZ(i), dz=z-tree.z;
      if(dz>r || dz < -3.3*r)continue;
      const dx=p.getX(i)-tree.x;
      if(Math.abs(dx)>1.6*r)continue;
      const k=Math.max(0,1-(dx*dx+dz*dz)/(r*r));
      // A broad penumbra along the projected direction of the low coastal
      // sun. The shadow map handles the sharp, moving canopy silhouette.
      const across=dx-.32*dz, along=dz+1.31*r;
      const w=Math.max(0,1-(across*across*1.04+along*along*.35)/(r*r));
      if(!k&&!w)continue;
      const ao=Math.min(1,k*k+.67*w)*Math.min(1,(z-z0)/3,(z1-z)/3);
      visibility[i]*=1-.66*ao;
      c.setXYZ(i,c.getX(i)*(1-.72*ao),c.getY(i)*(1-.66*ao),c.getZ(i)*(1-.47*ao));
    }
  }
  c.needsUpdate=true;
}

export class Groves {
  constructor(chunk) {
    this.chunk=chunk;
    this.batches=new Map();
    this.trees=[];
  }
  add(i,x,y,z,scale,shrub,forest=false,distance=30,preferred=null) {
    const rand=seed=>hashf(this.chunk,i,seed);
    const grove=noise2(x/44,z/58,124);
    let id;
    if(shrub) id=grove+rand(212)>0.87 ? 6 : 7;
    else {
      const mix=forest ? [2,4,2,3] : grove < -0.1 ? [1,4,0,3,1,5] : [2,3,4,0,0,1];
      id=mix[Math.floor(rand(213)*mix.length)];
      let used=0;
      for(const t of this.trees) {
        if(Math.abs(t.z-z)>38 || Math.abs(t.x-x)>23) continue;
        if((t.x-x)**2+(t.z-z)**2<23) return;
        used |= 1<<t.id;
      }
      if(id===2 && distance<27 && !forest) id=1;
      if(preferred!==null) id=preferred;
      for(let n=0;n<6 && (used & (1<<id));n++) id=(id+1)%6;
      if(used & (1<<id)) return;
      this.trees.push({x,z,id,radius:2.25+species[id][1]*scale});
    }
    const level=distance<39 ? 2 : distance<91 ? 1 : 0;
    // Keep the spacing rule at species level, then choose a sculpt for this
    // plant, never changing the choice as the camera crosses a chunk boundary.
    const variant=id===0 && level===2 ? Math.floor(rand(240)*3) : 0;
    const key=(variant ? variant+7 : id)*3+level;
    if(!this.batches.has(key)) this.batches.set(key,[]);
    this.batches.get(key).push({x,y,z,angle:rand(218)*6.283,
      width:scale*(0.75+0.49*rand(215)), height:scale*(0.7+0.56*rand(214)),
      lean:(rand(224)-0.36)*(id===5 ? 0.055 : 0.18), aspect:0.76+0.47*rand(225),
      tint:new THREE.Color().setHSL(0.084+rand(216)*0.41,0.23+rand(219)*0.34,0.77+rand(220)*0.19)});
  }
  flush(objects,material) {
    const transform=new THREE.Object3D();
    for(const [key,list] of this.batches) {
      const sculpt=Math.floor(key/3),level=key%3, id=sculpt>=8 ? 0:sculpt;
      const alt=sculpt>=8 && propAsset('coastTree'+(sculpt-2));
      const midGeo=id<5 && level===1 && propAsset('coastTree'+id+'LOD');
      const hiGeo=alt || midGeo || treeModel(id,level);
      const loGeo=(alt && propAsset(alt.name+'Far')) || treeModel(id,0);
      const mesh=new THREE.InstancedMesh(hiGeo,material,list.length);
      list.forEach(({x,y,z,width,height,angle,tint,lean,aspect},i)=>{
        transform.position.set(x,y,z);
        transform.rotation.set(0,angle,lean,'YXZ');
        transform.scale.set(width,height,width*aspect);
        transform.updateMatrix();
        mesh.setMatrixAt(i,transform.matrix);
        mesh.setColorAt(i,tint);
      });
      mesh.name='Grove '+id;
      mesh.castShadow=level===2;
      mesh.receiveShadow=true;
      mesh.computeBoundingSphere();
      if(level===2 && id<6)addSprigs(mesh,objects);
      const silhouette=level===2 && (id>=6 ? treeModel(id,1) : propAsset(hiGeo.name+'LOD'));
      const skyline=propAsset(loGeo.name.replace(/Far$/,'Skyline'));
      objects.push({mesh,reflect:level===2,cast:mesh.castShadow,hiGeo,loGeo,skyline,silhouette,key:'grove'});
    }
  }
}
