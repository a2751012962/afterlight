import * as THREE from 'three';
import { RNG } from '../util.js';

// Short-range beads over the broad, slow mist. One draw for both contact patches.
// Each drop is a stretched octahedron aligned to its instantaneous velocity.
export function tyreSpray() {
  const rng = new RNG(781), points = [], seeds = [], faces = [];
  for (let i=0; i<180; i++) {
    const seed=[rng.next(),rng.next(),rng.next(),(i%2 ? 1:-1)*rng.range(0.4,1)];
    for (const p of [[1,0,0],[0,1,0],[-1,0,0],[0,-1,0],[0,0,-1],[0,0,1]]) {
      points.push(...p);
      seeds.push(...seed);
    }
    for (let k=0;k<4;k++) {
      const a=i*6+k, b=i*6+(k+1)%4;
      faces.push(a,b,i*6+5,b,a,i*6+4);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geo.setAttribute('seed',new THREE.Float32BufferAttribute(seeds,4));
  geo.setIndex(faces);
  geo.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,.3,-3.4),4);
  const drive = new THREE.Vector3();
  const mat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, uniforms:{drive:{value:drive}},
    vertexShader:`
      uniform vec3 drive;
      attribute vec4 seed;
      varying float sheen;
      void main(){
        float s=sign(seed.w), power=drive.y;
        float phase=fract(drive.x*(4.5+seed.z*2.)+seed.x);
        float t=phase*.193;
        float vy=(.65+2.8*seed.y)*(.45+.55*power);
        float vz=-(6.+power*(6.+7.*seed.z));
        float vx=s*(.42+3.*abs(seed.w))-drive.z;
        vec3 origin=vec3(s*(.76+seed.y*.21),.054,-1.74);
        vec3 bead=origin+t*vec3(vx,vy-4.905*t,vz);
        vec3 velocity=vec3(vx,vy-9.81*t,vz);
        float radius=.005+.008*abs(seed.w);
        float stretch=radius*(1.1+seed.x*1.65);
        bead+=vec3(position.xy*radius,0.)-normalize(velocity)*position.z*stretch;
        sheen=power*(.048+.145*pow(abs(seed.w),3.))*(1.-smoothstep(.26,1.,phase))
              *smoothstep(0.,.045,bead.y);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(bead,1.);
      }`,
    fragmentShader:`
      varying float sheen;
      void main(){
        gl_FragColor=vec4(.74,1.12,1.43,sheen);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const mesh=new THREE.Mesh(geo,mat);
  mesh.name='Tyre beads';
  mesh.userData.noRefl=true;
  mesh.visible=false;
  mesh.userData.update=(time,power,lateral)=>{
    mesh.visible=power>0.01;
    drive.set(time,power,THREE.MathUtils.clamp(lateral*.32,-2.3,2.3));
  };
  return mesh;
}
