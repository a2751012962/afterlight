import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Freestanding bays around the turntable. The actual battens and their recesses
// also appear in the planar reflection. Wall wash is evaluated in panel space.
export function addDisplayHall(scene) {
  const bays=12, radius=12.3, span=radius*Math.tan(Math.PI/bays)*2;
  const alloy=new THREE.MeshStandardMaterial({color:0x5c7081,roughness:.36,metalness:.53});
  const dark=new THREE.MeshStandardMaterial({color:0x15212c,roughness:.47,metalness:.46});
  const lens=new THREE.MeshBasicMaterial({color:new THREE.Color(2.35,3.6,4.3)});
  const wall=new THREE.MeshStandardMaterial({color:0x708795,metalness:.18,roughness:.55});
  wall.onBeforeCompile=sh=>{
    sh.fragmentShader=sh.fragmentShader.replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      vec2 p=vec2((vUv.x-.5)*${span.toFixed(4)},vUv.y*9.);
      float beam=(abs(p.x)-1.93)/(.38+.41*p.y);
      float wash=exp(-beam*beam)/(1.+p.y*p.y*.8);
      float pool=exp(-.3*p.y*p.y);
      totalEmissiveRadiance+=vec3(.33,.59,.73)*(wash*.71+pool*.055);
      diffuseColor.rgb*=.56+.42*exp(-.32*p.y);
    `);
  };
  wall.defines={USE_UV:''};
  const palette=new Map(), uplights=[];
  const axis=new THREE.Matrix4(), local=new THREE.Object3D();
  function box(mat,x,y,z,w,h,d,angle=0) {
    local.position.set(x,y,z);
    local.rotation.set(0,0,angle);
    local.scale.set(w,h,d);
    local.updateMatrix();
    if(!palette.has(mat))palette.set(mat,[]);
    palette.get(mat).push(new THREE.Matrix4().multiplyMatrices(axis,local.matrix));
  }
  for(let i=0;i<bays;i++){
    const a=2*Math.PI*i/bays;
    axis.makeRotationY(a).setPosition(-Math.sin(a)*radius,0,-Math.cos(a)*radius);
    box(wall,0,4.48,-.08,span+.12,9,.16);
    box(dark,0,.104,.036,span,.208,.088);
    box(alloy,0,.225,.092,span,.035,.08);
    box(alloy,0,4.46,.075,span,.105,.15);
    box(dark,0,4.62,.065,span,.185,.14);
    box(lens,0,4.61,.144,span-1.46,.039,.048);
    box(dark,-span/2,2.3,.17,.42,4.6,.54);
    box(alloy,-span/2,2.29,.42,.28,4.58,.12);
    for(const s of [-1,1]){
      const x=1.93*s;
      box(dark,x,.094,.267,.98,.16,.37);
      box(alloy,x,.13,.42,1.01,.06,.055);
      box(lens,x,.172,.27,.88,.018,.126);
      uplights.push(local.position.clone().applyMatrix4(axis));
      box(alloy,s*(span/2-.46),3.97,.19,.18,1.36,.28,-s*Math.PI/4);
      box(dark,s*(span/2-.30),1.84,.055,.065,3.65,.09);
    }
  }
  for(const [mat,poses] of palette){
    const g=mat===wall?new THREE.BoxGeometry():new RoundedBoxGeometry(1,1,1,1,.045);
    const batch=new THREE.InstancedMesh(g,mat,poses.length);
    poses.forEach((m,i)=>batch.setMatrixAt(i,m));
    scene.add(batch);
  }

  const mirror=new Reflector(new THREE.CircleGeometry(13.4,120),{
    textureWidth:2560,textureHeight:1440,color:0xa4afbc,
  });
  mirror.rotation.x=-Math.PI/2;
  mirror.position.y=-.002;
  scene.add(mirror);
  const stone=new THREE.MeshStandardMaterial({
    color:0x526675,roughness:.64,metalness:.09,transparent:true,opacity:.59,
  });
  stone.onBeforeCompile=sh=>{
    sh.vertexShader='varying vec2 slab;\n'+sh.vertexShader.replace('#include <begin_vertex>',
       '#include <begin_vertex>\nslab=position.xy;');
    sh.fragmentShader=`
      varying vec2 slab;
      float fleck(vec2 p){
        vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float mineral(vec2 v){
        vec2 i=floor(v),f=fract(v);
        f=f*f*(3.-2.*f);
        return mix(mix(fleck(i),fleck(i+vec2(1,0)),f.x),
                   mix(fleck(i+vec2(0,1)),fleck(i+1.),f.x),f.y)-.5;
      }
    `+sh.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 p=slab;
      vec2 pixel=max(fwidth(p),vec2(.0001));
      float grain=mineral(p*4.+mineral(p*1.8))*.28 + mineral(p*23.)*.22
                  +mineral(p*83.)*.27*(1.-smoothstep(.005,.013,max(pixel.x,pixel.y)));
      vec2 edge=abs(fract(p/2.4)-.5)*2.4;
      vec2 seam=clamp((.005+.5*pixel-edge)/pixel,0.,1.)*min(vec2(1.),.01/pixel);
      float grout=max(seam.x,seam.y);
      diffuseColor.rgb*=1.+grain-.31*grout;
      diffuseColor.a=clamp(diffuseColor.a+grain*.38+grout*.10,.44,.86);
    `).replace('#include <opaque_fragment>',`
      // The showroom car is stationary. Occlusion follows its actual footprint,
      // with separate small contact areas at each tyre.
      vec2 outside=max(abs(slab)-vec2(.69,1.71),0.);
      float chassis=exp(-dot(outside,outside)*4.4);
      vec2 tire=(abs(slab)-vec2(.851,1.35))*vec2(5.7,4.1);
      float contact=exp(-dot(tire,tire));
      outgoingLight*=(1.-.85*chassis)*(1.-.96*contact);
      diffuseColor.a=mix(diffuseColor.a,.88,contact);
      #include <opaque_fragment>
    `);
  };
  const floor=new THREE.Mesh(new THREE.CircleGeometry(13.4,120),stone);
  floor.rotation.x=-Math.PI/2;
  floor.receiveShadow=true;
  scene.add(floor);
  return uplights;
}

