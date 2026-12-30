import * as THREE from 'three';
import { prepareAsset } from '../render/prepareAsset.js';
import { buildRanges } from './rangeData.js';
import { smoothstep } from '../util.js';
import { SUN_DIRECTION } from './sunlight.js';

let pending;
export async function prepareRanges() {
  pending = await prepareAsset(() =>
    new Worker(new URL('./rangeWorker.js', import.meta.url), { type: 'module' }), 1600);
}

// Three concentric belts of carved terrain. Every crest has slopes on both sides.
export function createRanges(sunDirection=SUN_DIRECTION) {
  const ranges=new THREE.Group(), data=pending??buildRanges();
  pending=undefined;
  for(let layer=0;layer<3;layer++){
    const {pos,indices,grain,radius,peak,count,rows}=data[layer];
    const colors=new Float32Array(pos.length);
    const tint=new THREE.Color(),warm=new THREE.Color(0xf5bd89);
    const haze=new THREE.Color([0x99b1d1,0x75a0ca,0x628fac][layer]);
    const base=new THREE.Color([0x425b87,0x284b72,0x1b494c][layer]);
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.BufferAttribute(pos,3));
    g.setIndex(new THREE.BufferAttribute(indices,1));
    g.computeVertexNormals();
    const n=g.attributes.normal;
    for(let i=0;i<n.count;i++){
      const x=pos[i*3],y=pos[i*3+1],z=pos[i*3+2];
      // Match the key light used by the road, tree shadows and visible sun.
      const light=Math.max(0,n.getX(i)*sunDirection.x+n.getY(i)*sunDirection.y+n.getZ(i)*sunDirection.z);
      const ledge=smoothstep(0.2,0.75,light)*smoothstep(0.09,0.45,y/peak);
      const scatter=0.11+(1-smoothstep(0,peak*0.58,y))*0.32+(2-layer)*0.032;
      tint.copy(base).multiplyScalar(0.77+light*0.6+grain[i]*0.25);
      tint.lerp(warm,ledge*(layer===0 ? 0.29 : 0.21));
      tint.lerp(haze,scatter);
      const glow=Math.exp(-Math.pow((x-0.19*radius)/(0.24*radius),2));
      if(z>0) tint.lerp(warm,glow*(0.56-layer*0.11));
      tint.toArray(colors,3*i);
    }
    g.setAttribute('color',new THREE.BufferAttribute(colors,3));
    const m=new THREE.MeshBasicMaterial({vertexColors:true,fog:false,side:THREE.DoubleSide});
    m.onBeforeCompile=sh=>{
      sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vSlope;')
        .replace('#include <begin_vertex>','#include <begin_vertex>\nvSlope=position;');
      sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`
        #include <common>
        varying vec3 vSlope;
        float stone(vec3 v){ v=fract(v*vec3(.1031,.0973,.1099));v+=dot(v,v.yzx+33.33);return fract((v.x+v.y)*v.z); }
        float crag(vec3 p){
          vec3 i=floor(p),f=smoothstep(vec3(0.),vec3(1.),fract(p));
          vec2 c=vec2(mix(stone(i),stone(i+vec3(1,0,0)),f.x),
                      mix(stone(i+vec3(0,1,0)),stone(i+vec3(1,1,0)),f.x));
          i.z++;
          vec2 d=vec2(mix(stone(i),stone(i+vec3(1,0,0)),f.x),
                      mix(stone(i+vec3(0,1,0)),stone(i+vec3(1,1,0)),f.x));
          return mix(mix(c.x,c.y,f.y),mix(d.x,d.y,f.y),f.z);
        }`).replace('#include <color_fragment>',`
        #include <color_fragment>
        vec3 p=vSlope*vec3(.036,.019,.039);
        p.x+=p.y*.64;
        float vein=crag(p*.46+crag(p*.14))*.41+crag(p)*.35+crag(2.8*p)*.24;
        float fracture=abs(crag(p*vec3(2.2,.78,1.79)+vein*2.)-.5);
        float bedding=crag(vec3(p.x*.62,p.y*5.+p.x*.91,p.z*.39)+vein*1.4);
        float seam=crag(p*vec3(3.4,1.65,2.9)+bedding*.76+vein);
        float edge=1.-smoothstep(.018,.148,abs(.44-seam));
        float relief=smoothstep(.08,.37,fracture)*.24+.29*bedding;
        // Preserve resolved rock strata while suppressing subpixel seams.
        float seamCoverage=1.-smoothstep(.24,.68,fwidth(seam));
        diffuseColor.rgb*=.307+.81*vein+1.16*relief-edge*.21*seamCoverage;
        diffuseColor.rgb+=vec3(.25,.164,.104)*smoothstep(.57,.74,vein)*smoothstep(60.,310.,vSlope.y);`);
    };
    // Keep the continuous normals of the whole ridge. Each sector has an
    // independent bounding volume, but shares the same GPU vertex buffers.
    const belt=new THREE.Group(), point=new THREE.Vector3();
    belt.name='Range '+layer;
    const span=count/12*rows*6;
    for(let start=0;start<indices.length;start+=span){
      const sector=new THREE.BufferGeometry(), box=new THREE.Box3();
      for(const name of ['position','normal','color']) sector.setAttribute(name,g.attributes[name]);
      sector.setIndex(new THREE.BufferAttribute(indices.subarray(start,start+span),1));
      for(let j=start;j<start+span;j++)
        box.expandByPoint(point.fromBufferAttribute(g.attributes.position,indices[j]));
      sector.boundingSphere=box.getBoundingSphere(new THREE.Sphere());
      belt.add(new THREE.Mesh(sector,m));
    }
    ranges.add(belt);
  }
  return ranges;
}
