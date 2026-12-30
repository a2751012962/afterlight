import { CAR_DIMS } from '../car/dimensions.js';
import * as THREE from 'three';

// Project the player footprint onto the actual road triangles, including
// inclined track and painted lines. Rivals and launch ramps keep the
// shared five-region mesh, so only one car transform is needed.
const roadToCar = {value: new THREE.Matrix4().makeTranslation(0,1e5,0)};
const tailRadiance = {value: new THREE.Color(0)};

export function placeGroundShadow(model, enabled) {
  const {contact,root}=model;
  const projected=enabled && root.visible && contact.visible;
  const tail=model.mats?.tail;
  if (projected && tail) tailRadiance.value.copy(tail.emissive).multiplyScalar(tail.emissiveIntensity);
  else tailRadiance.value.setScalar(0);
  contact.material.visible=!projected;
  if(projected) roadToCar.value.copy(root.matrixWorld).invert();
  else roadToCar.value.makeTranslation(0,1e5,0);
}

const profile=`
  varying vec3 vContact;

  // First component is transmitted light, second is visibility of
  // narrow direct reflections near the contact patch.
  vec2 groundTransmission(vec3 p) {
    if(abs(p.x)>1.65 || abs(p.z)>3.4 || abs(p.y)>.30) return vec2(1.);
    // Cosine-weighted blockage of the sky at each edge of the pan.
    // d is positive inside. More daylight enters the higher rear diffuser.
    float aft=smoothstep(1.50,2.34,-p.z);
    vec2 dEdge=vec2(.90,2.26)-abs(p.xz+vec2(0.,.025));
    float gap=.235+.098*aft;
    vec2 blocked=.5+.5*dEdge*inversesqrt(dEdge*dEdge+gap*gap);
    vec2 fade=1.-smoothstep(vec2(1.28,2.72),vec2(1.65,3.4),abs(p.xz));
    float floorAO=.82*blocked.x*blocked.y*fade.x*fade.y;
    // Front and rear tread widths are 255 and 300 mm respectively.
    bool front=p.z>.01;
    vec2 axle=front ? vec2(${CAR_DIMS.track/2},${CAR_DIMS.zFront}) :
                      vec2(${CAR_DIMS.track/2+.02},${-CAR_DIMS.zRear});
    vec2 d=abs(p.xz)-axle;
    vec2 patchDist=max(abs(d)-vec2(front ? .094 : .116,.055),vec2(0.));
    float pin=1.-smoothstep(.0,.082,length(patchDist));
    vec2 falloff=d/vec2(front ? .46 : .51,.64);
    float tyreAO=.66*exp2(-4.65*dot(falloff,falloff));
    float arch=mix(tyreAO,.948,pin);
    float h=abs(p.y);
    float visible=(1.-floorAO)*(1.-arch);
    float glint=mix(.024,1.,smoothstep(.0015,.065,dot(patchDist,patchDist)));
    return mix(vec2(visible,glint),vec2(1.),smoothstep(.07,.30,h));
  }
`;

export function bindGroundShadow(mat) {
  const compile=mat.onBeforeCompile, key=mat.customProgramCacheKey();
  mat.onBeforeCompile=function(shader,renderer) {
    compile.call(this,shader,renderer);
    shader.uniforms.uRoadToCar=roadToCar;
    if (this.defines?.NEON_DECK) shader.uniforms.uTailRadiance=tailRadiance;
    shader.vertexShader='uniform mat4 uRoadToCar; varying vec3 vContact;\n'+
      shader.vertexShader.replace('#include <project_vertex>',`
        #include <project_vertex>
        vec4 floorPoint=vec4(transformed,1.);
        #ifdef USE_INSTANCING
          floorPoint=instanceMatrix*floorPoint;
        #endif
        vContact=(uRoadToCar*(modelMatrix*floorPoint)).xyz;
      `);
    shader.fragmentShader='#ifdef NEON_DECK\nuniform vec3 uTailRadiance;\n#endif\n'+profile+shader.fragmentShader.replace('#include <aomap_fragment>',`
      #include <aomap_fragment>
      vec2 transmissionAtRoad=groundTransmission(vContact);
      reflectedLight.directSpecular*=transmissionAtRoad.y;
      #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect*=transmissionAtRoad.y;
      #endif
    `).replace('#include <opaque_fragment>',`
      outgoingLight*=transmissionAtRoad.x;
      #ifdef NEON_DECK
        // Two rear LED banks, in car space. Irradiance falls off with
        // distance and both the emitter and receiver incidence angles.
        float aft=-vContact.z-2.296;
        if (aft>0. && aft<4. && abs(vContact.x)<3. && abs(vContact.y)<.3) {
          vec2 dx=vContact.x+vec2(-.652,.652);
          float height=.733-vContact.y;
          vec2 d2=dx*dx+aft*aft+height*height;
          vec2 irradiance=(height*aft)/(d2*d2);
          float fade=(1.-smoothstep(2.,3.,abs(vContact.x)))*(1.-smoothstep(2.4,4.,aft));
          outgoingLight+=uTailRadiance*.009*dot(irradiance,vec2(1.))*fade;
        }
      #endif
      #include <opaque_fragment>
    `);
  };
  mat.customProgramCacheKey=()=>key+'|ground5';
  return mat;
}

