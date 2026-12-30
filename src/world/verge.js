import * as THREE from 'three';
import { hashf, noise2, RNG } from '../util.js';
import { biomeWeights } from './roads.js';
import { buildMeadow } from './meadow.js';
import { buildWSamples } from './terrain.js';

const widths=buildWSamples();
const patchModels=[];
const wind={value:0};
export function setWindTime(t){wind.value=t;}
const material=new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide});
material.userData.noWear=true;
material.onBeforeCompile=sh=>{
  sh.uniforms.breeze=wind;
  sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nuniform float breeze;')
    .replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vec3 anchor=instanceMatrix[3].xyz;
      float flex=position.y*position.y;
      float windward=sin(dot(anchor.xz,vec2(4.18,1.75)));
      float blade=sin(dot(position.xz,vec2(6.7,4.9))+windward*3.);
      transformed.y*=.84+.21*blade+.13*windward;
      transformed.x+=flex*(.22*windward+.16*blade);
      transformed.z+=flex*.19*cos(windward*4.+position.x*7.);
      float gust=sin(breeze*1.8+anchor.z*.78+anchor.x*.4);
      transformed.x+=flex*(.074*gust+.028*sin(breeze*3.+anchor.z*1.9));
      transformed.z+=flex*.055*gust;
      transformed.y*=1.-smoothstep(60.,114.,distance(anchor,cameraPosition));
    `);
};

// Blades have folded, tapered cross-sections, and the flowers are closed
// clusters with darker undersides. All colours are per vertex.
function patchModel(kind) {
  if(patchModels[kind])return patchModels[kind];
  const rng=new RNG(2823+kind), pos=[],colors=[],idx=[];
  const base=new THREE.Color([0x758729,0xb09942,0x647736,0x5f832a][kind]);
  const tips=new THREE.Color([0xcddd54,0xf7db92,0xad82f2,0xffbc29][kind]);
  function pt(x,y,z,col,k) {
    pos.push(x,y,z);colors.push(col.r*k,col.g*k,col.b*k);
  }
  for(let j=0;j<14;j++){
    // Uneven rooting over the entire patch. Independent bearings avoid a
    // radial fan when a low camera sees many crowns against the grass bank.
    const a=rng.next()*6.283;
    const dx=Math.cos(a),dz=Math.sin(a),x=rng.range(-1.09,1.09),z=rng.range(-.71,.71);
    const bud=kind>0 && j%3===0;
    const h=rng.range(.17,.45)+(bud ? .22 : 0),w=bud ? .009 : rng.range(.006,.015);
    const bend=bud ? .085 : rng.range(.04,.2);
    const b=pos.length/3;
    pt(x-dz*w,-.21,z+dx*w,base,.41);
    pt(x+dz*w,-.21,z-dx*w,base,.43);
    pt(x+dx*bend*.28,h*.53,z+dz*bend*.28,base,1.07);
    pt(x+dx*bend*.42-dz*w,h*.54,z+dz*bend*.42+dx*w,base,.64);
    pt(x+dx*bend*.42+dz*w,h*.54,z+dz*bend*.42-dx*w,base,.81);
    const tx=x+dx*bend,tz=z+dz*bend;
    pt(tx,h,tz,base,1.16);
    idx.push(b,b+1,b+2,b,b+2,b+3,b+2,b+1,b+4,b+2,b+5,b+3,b+2,b+4,b+5);
    if(!bud)continue;
    const head=kind===1 ? .027 : kind===2 ? .058 : .073;
    const len=kind===1 ? .18 : kind===2 ? .16 : .064;
    for(let k=0;k<5;k++){
      const q=k*6.283/5;
      pt(tx+head*Math.cos(q),h+len*.25,tz+head*Math.sin(q),tips,rng.range(.55,1.05));
      const v=b+6+k,u=b+6+(k+1)%5;
      idx.push(b+5,v,u,b+11,u,v);
    }
    pt(tx+dx*.03,h+len,tz+dz*.03,tips,1.08);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setIndex(idx);g.computeVertexNormals();
  return patchModels[kind]=g;
}

// Interpolate the actual terrain triangle, not the underlying noise function.
export function vergePoint(geo,row,col,u,v,out) {
  const p=geo.attributes.position,n=widths.length;
  let i=row*n+col,step=1;
  if(u+v>1){i+=n+1;step=-1;u=1-u;v=1-v;}
  const j=i+step,k=i+step*n;
  const coord=get=>get(i)*(1-u-v)+get(j)*u+get(k)*v;
  return out.set(coord(i=>p.getX(i)),coord(i=>p.getY(i)),coord(i=>p.getZ(i)));
}

export function buildVerge(...args) {
  for (const _ of vergeSteps(...args)) { /* synchronous generation */ }
}

export function* vergeSteps(geo,ctxAll,z0,objects,clear) {
  const {net,ctx}=ctxAll;
  const biome=biomeWeights(z0+48,[0,0,0,0]);
  if(biome[0]+biome[1]<.42)return;
  yield* buildMeadow(geo,widths,ctxAll,clear,wind,objects);
  const m=new THREE.Object3D(),ci=Math.round(z0/96);
  const rows=geo.attributes.position.count/widths.length-1;
  const rng=new RNG(Math.floor(hashf(ci,51,553)*4294967296));
  const lists=[[],[],[],[]],first=widths.indexOf(-44);
  for(let sample=0;sample<2100;sample++){
    if(sample%350===0) yield;
    const row=Math.floor(rng.next()*rows),col=first+Math.floor(rng.next()*44);
    const u=rng.next(),v=rng.next(),w=widths[col]+2*u;
    if(Math.abs(w)<net.main.half+net.main.shoulder+1.2)continue;
    const p=vergePoint(geo,row,col,u,v,m.position);
    if(p.y<2.7||!clear(net,ctx,w,p.z,1.2))continue;
    const field=noise2(w/6,p.z/7,801);
    if(field+rng.next()*.74<.16)continue;
    const cluster=noise2(w/13,p.z/16,817);
    const kind=cluster>.35 && field>.05?(noise2(w/4,p.z/6,869)>.13?3:2):cluster<-.17?1:0;
    const size=rng.range(.65,1.54);
    m.scale.set(size*(1.03+.52*field),size*rng.range(.56,1.19),size*(1.1-.43*cluster));
    m.rotation.y=rng.next()*6.283;
    m.updateMatrix();
    const shade=geo.userData.skyVisibility, i=row*widths.length+col;
    const visibility=shade ? .5*(shade[i+1]+shade[i+widths.length]) : 1;
    lists[kind].push({matrix:m.matrix.clone(),visibility});
  }
  lists.forEach((list,kind)=>{
    if(!list.length)return;
    const mesh=new THREE.InstancedMesh(patchModel(kind),material,list.length);
    const tint=new THREE.Color();
    list.forEach(({matrix,visibility},i)=>{
      mesh.setMatrixAt(i,matrix);
      mesh.setColorAt(i,tint.setScalar(visibility));
    });
    mesh.receiveShadow=true;mesh.computeBoundingSphere();
    objects.push({mesh,key:'verge'});
  });
}
