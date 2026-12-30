import { refineStaticBatch } from '../world/sceneryBounds.js';
import { arcLights } from '../world/fantasy.js';
import * as THREE from 'three';

// Low frequency sky comes from the biome PMREM. This cube stores only local
// occluders, with premultiplied coverage at the silhouette.
export const paintProbe = {
  localScenery: {value:null},
  probeOrigin: {value:new THREE.Vector3()},
  probeStrength: {value:0},
  deckFinish: {value:0},
};

const leaves=new THREE.MeshBasicMaterial({vertexColors:true});
const hills=new THREE.MeshBasicMaterial({vertexColors:true,color:0x77776a});
const facades=new THREE.MeshBasicMaterial({color:0x464353});
const alloy=new THREE.MeshBasicMaterial({vertexColors:true,color:0xa6b4c5});
const steel=new THREE.MeshBasicMaterial();
const bitumen=new THREE.MeshBasicMaterial({color:0x343844});
const stripe=new THREE.MeshBasicMaterial({vertexColors:true});
const sodium=new THREE.MeshBasicMaterial({color:0xffdda3});

// Use the actual rolled beam normals in the car reflections. This probe
// needs only the light returned toward the car, never the full shadow pass.
function reflectedRail() {
  return new THREE.ShaderMaterial({
    uniforms:{
      skylight:{value:new THREE.Color(.24,.28,.34)},
      roadLight:{value:new THREE.Color(.04,.035,.03)},
      sunlight:{value:new THREE.Color(0)},
      sunDir:{value:new THREE.Vector3(0,1,0)},
    },
    vertexShader:`
      varying vec3 beamNormal;
      varying vec3 toProbe;
      void main() {
        vec4 world = modelMatrix * vec4(position,1.);
        beamNormal = mat3(modelMatrix) * normal;
        toProbe = cameraPosition - world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader:`
      uniform vec3 skylight, roadLight, sunlight, sunDir;
      varying vec3 beamNormal;
      varying vec3 toProbe;
      void main() {
        vec3 n=normalize(beamNormal);
        vec3 r=reflect(-normalize(toProbe),n);
        float sky=smoothstep(-.48,.58,r.y);
        float lit=max(dot(sunDir,n),0.);
        float spec=pow(max(dot(r,sunDir),0.),20.);
        vec3 beam=mix(roadLight,skylight,sky) + sunlight*lit*(.09+.46*spec);
        gl_FragColor=vec4(beam,1.);
      }
    `,
  });
}

const isSky = o => o.isHemisphereLight;
const isSun = o => o.isDirectionalLight;

export class PaintProbe {
  constructor() {
    this.scene=new THREE.Scene();
    this.rt=new THREE.WebGLCubeRenderTarget(256,{generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter});
    this.camera=new THREE.CubeCamera(.25,65,this.rt);
    this.clear=new THREE.Color();
    this.beam=reflectedRail();
    this.point=new THREE.Vector3();
    this.ready=false;
    paintProbe.localScenery.value=this.rt.texture;
  }

  update(renderer,world,root,enabled) {
    paintProbe.probeStrength.value=enabled ? 1 : 0;
    paintProbe.deckFinish.value=world.net.themeW(root.position.z,'stunt');
    if(!enabled) return;
    const p=this.point.copy(root.position);
    p.y+=.92;
    if(this.ready && this.seed===world.net.seed && p.distanceToSquared(this.camera.position)<(arcLights.arcPower.value>0?.16:1.44)) return;
    const u=this.beam.uniforms;
    const hemi=world.scene?.children.find(isSky);
    const key=world.scene?.children.find(isSun);
    if(hemi){
      u.skylight.value.copy(hemi.color).multiplyScalar(.234*hemi.intensity);
      u.roadLight.value.copy(hemi.groundColor).multiplyScalar(.09*hemi.intensity);
    }
    if(key){
      u.sunlight.value.copy(key.color).multiplyScalar(.12*key.intensity);
      u.sunDir.value.subVectors(key.position,key.target.position).normalize();
    }
    const scene=this.scene;
    scene.clear();
    const entry=world.net.stuntAt(p.z)?.z0;
    const daylight=1.-THREE.MathUtils.smoothstep(world.atmoNight,.57,.98);
    stripe.color.setHex(0x898987).multiplyScalar(.24+.76*daylight);
    steel.color.setHex(0xb2c1d1).multiplyScalar(.37+.63*daylight);
    for(const ch of world.chunks.values()) {
      const far=ch.z0>p.z+65 || ch.z1<p.z-65;
      // A complete bridge (up to 625 m) lives in its entry chunk. Keep
      // testing the span that contains the car even beyond that chunk.
      if(far && !(ch.z0<=entry && entry<ch.z1)) continue;
      for(const o of ch.objects) {
        const src=o.mesh, kind=src.material?.userData?.probeType;
        if (far && !kind) continue;
        const mat=kind==='guide'||kind==='arc'?src.material : kind==='truss'?alloy :
          o.key==='canopyProxy'?leaves : o.key==='lampHead'?sodium :
          o.key==='lampPole'||src.material===world.mats.post?steel : src.material===world.mats.rail?this.beam :
          src.material===world.mats.marking?stripe :
          src.material===world.mats.asphalt||src.material===world.mats.asphaltAlt?bitumen :
          src.material===world.mats.terrain?hills : o.key==='building'?facades : null;
        if(!mat) continue;
        if(!o.probeMesh) {
          const mesh=src.isInstancedMesh ? new THREE.InstancedMesh(src.geometry,mat,0) : new THREE.Mesh(src.geometry,mat);
          if(src.isInstancedMesh) {
            mesh.instanceMatrix=src.instanceMatrix;
            mesh.instanceColor=src.instanceColor;
            mesh.boundingSphere=src.boundingSphere;
            mesh.count=src.count;
          }
          if(o.key==='canopyProxy') refineStaticBatch(mesh);
          mesh.matrixAutoUpdate=false;
          mesh.matrix.copy(src.matrix);
          o.probeMesh=mesh;
        }
        scene.add(o.probeMesh);
      }
    }
    this.camera.position.copy(p);
    const alpha=renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    renderer.setClearColor(0,0);
    try {
      this.camera.update(renderer,scene);
      paintProbe.probeOrigin.value.copy(p);
      this.seed=world.net.seed;
      this.ready=true;
    } finally {
      renderer.setClearColor(this.clear,alpha);
      scene.clear();
    }
  }
}

export function bindProbe(shader) {
  Object.assign(shader.uniforms,paintProbe,arcLights);
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`
    #include <common>
    uniform samplerCube localScenery;
    uniform vec3 probeOrigin;
    uniform float probeStrength, deckFinish;
    uniform float arcPower;
    uniform vec3 arcCentres[4],arcColours[4];
    vec4 scenery(vec3 ray, vec3 eye) {
      vec3 offset=cameraPosition-probeOrigin-transformDirectionByInverseViewMatrix(eye,viewMatrix)*length(vViewPosition);
      // Approximate parallax at the verge, fading out for distant traffic.
      float weight=probeStrength*(1.-smoothstep(3.8,9.,length(offset)));
      // Project downward rays onto the road at the probe's contact height.
      // The correction tracks the door and sill as they pass a white line.
      float downward=smoothstep(.09,.36,-ray.y);
      float roadDist=max(.16,offset.y+.92)/max(.04,-ray.y);
      vec3 r=normalize(ray*mix(14.,roadDist,downward)+offset);
      // Estimate the solid angle of a fragment before the divergent exit.
      // A folded fender can cover many cube texels in a single pixel.
      vec3 dx=dFdx(r), dy=dFdy(r);
      float footprint=max(dot(dx,dx),dot(dy,dy));
      if (weight<.001) return vec4(0.);
      float halfFace=.5*float(textureSize(localScenery,0).x);
      float lod=.5*log2(max(1.,footprint*halfFace*halfFace));
      vec4 sampleColour=textureLod(localScenery,r,clamp(lod+.43,.82,6.));
      // Keep struts metallic. Only a saturated guide contributes extra
      // chroma, attenuated by its coverage in the selected mip level.
      float cyan=max(0.,min(sampleColour.g,sampleColour.b)-sampleColour.r);
      sampleColour.rgb *= 1.+.71*smoothstep(.18,.79,cyan);
      return sampleColour*weight;
    }
  `);
}
