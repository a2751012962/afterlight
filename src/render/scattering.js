import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { beamOptics, lampUniforms, PAIR_LIMIT } from './headlights.js';
import { projectLampBounds } from './beamBounds.js';

const LOCAL_LIMIT = 24;
const vertexShader = /* glsl */`
  varying vec2 vUv;
  void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }
`;

// Gather a 4x4 footprint before thresholding. A subpixel LED contributes
// in proportion to its coverage, without turning diffuse white surfaces into lights.
const highlights = /* glsl */`
  varying vec2 vUv;
  uniform sampler2D tDiffuse;
  vec3 bright(vec2 uv){
    vec3 c=max(vec3(0.),texture2D(tDiffuse,uv).rgb);
    float peak=max(c.r,max(c.g,c.b));
    return c*(smoothstep(.93,1.85,peak)*min(1.,4./max(.01,peak)));
  }
  void main(){
    vec2 d=1./vec2(textureSize(tDiffuse,0));
    vec3 sum=bright(vUv-d)+bright(vUv+d)+bright(vUv+vec2(d.x,-d.y))+bright(vUv+vec2(-d.x,d.y));
    gl_FragColor=vec4(.25*sum,1.);
  }
`;

const diffusion = /* glsl */`
  varying vec2 vUv;
  uniform sampler2D tDiffuse;
  void main(){
    vec2 d=1.5/vec2(textureSize(tDiffuse,0));
    vec3 glow=vec3(0.);
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      float w=float((2-abs(x))*(2-abs(y)));
      glow+=w*texture2D(tDiffuse,vUv+vec2(x,y)*d).rgb;
    }
    gl_FragColor=vec4(glow/16.,1.);
  }
`;

// Integrate only the part of each light volume between the eye and the
// first opaque surface. All distances, including the shadow fade, are metres.
const fragmentShader = beamOptics + /* glsl */`
  varying vec2 vUv;
  uniform sampler2D sceneDepth;
  uniform mat4 invProjection, eyeToWorld, shadowTransform;
  uniform highp sampler2DShadow lightShadow;
  uniform vec3 sunDir, sunEnergy;
  uniform float haze, shadowStrength;
  uniform int localCount, shadowIndex, steps;
  uniform vec4 source[${LOCAL_LIMIT}], energy[${LOCAL_LIMIT}], cone[${LOCAL_LIMIT}];
  uniform float innerCos[${LOCAL_LIMIT}];

  // Henyey-Greenstein phase relative to isotropic scattering.
  float phase(float cosine,float g){
    float k=1.+g*g-2.*g*cosine;
    return (1.-g*g)/(k*sqrt(k));
  }

  float visibility(vec3 p){
    vec4 q=shadowTransform*vec4(p,1.);
    if(q.w<=0.)return 1.;
    vec3 uvw=q.xyz/q.w;
    vec3 edge=min(uvw,1.-uvw);
    float fade=smoothstep(0.,.055,min(min(edge.x,edge.y),edge.z));
    if(fade<=0.)return 1.;
    return mix(1.,texture(lightShadow,uvw-vec3(0.,0.,.00025)),fade*shadowStrength);
  }

  vec3 daylight(vec3 eye,vec3 ray,float end,float jitter){
    if(dot(sunEnergy,sunEnergy)==0.)return vec3(0.);
    float range=min(end,68.);
    float integral=range;
    if(shadowIndex==-1){
      float ds=range/float(steps);
      integral=0.;
      for(int j=0;j<steps;j++){
        float t=(float(j)+jitter)*ds;
        integral+=visibility(eye+ray*t)*ds;
      }
    }
    return sunEnergy*(integral*phase(dot(ray,sunDir),.61)*exp(-.004*range));
  }

  // Substitution t = closest + b*tan(theta) cancels inverse square
  // falloff. Even a very small source gets samples near its luminous core.
  float localLight(int i,vec3 eye,vec3 ray,float end){
    vec3 origin=eye-source[i].xyz;
    float radius=source[i].w;
    float closest=-dot(ray,origin);
    vec3 offset=origin+closest*ray;
    float perp2=dot(offset,offset);
    if(perp2>=radius*radius)return 0.;
    float halfChord=sqrt(radius*radius-perp2);
    float lo=max(-closest,-halfChord),hi=min(end-closest,halfChord);
    if(hi<=lo)return 0.;
    float b=sqrt(perp2+.16);
    float start=atan(lo,b),arc=atan(hi,b)-start;
    float sum=0.;
    for(int j=0;j<6;j++){
      float u=b*tan(start+arc*((float(j)+.5)/6.));
      vec3 p=offset+ray*u;
      float d2=dot(p,p);
      float inv=inversesqrt(d2+.0001);
      float attenuation=1.-pow(d2/(radius*radius),2.);
      float weight=attenuation*attenuation*phase(-u*inv,.28);
      if(cone[i].w> -1.)weight*=smoothstep(cone[i].w,innerCos[i],dot(cone[i].xyz,p)*inv);
      if(i==shadowIndex)weight*=visibility(source[i].xyz+p);
      sum+=weight*pow(d2+.16,1.-energy[i].w*.5);
    }
    return sum*arc/(6.*b)*exp(-.009*max(closest,0.));
  }

  // Clip the sight line against a pair of sloped planes in lamp space.
  void clipPlane(inout vec2 span,float distance,float slope){
    if(abs(slope)<.00001){
      if(distance<0.)span.y=-1.;
    }else if(slope>0.)span.x=max(span.x,-distance/slope);
    else span.y=min(span.y,-distance/slope);
  }

  uniform vec4 beamUV[${PAIR_LIMIT}],tailUV[${PAIR_LIMIT}];
  bool inVolume(vec4 box) {
    return all(greaterThanEqual(vUv,box.xy)) && all(lessThanEqual(vUv,box.zw));
  }
  vec3 vehicle(int i,vec3 eye,vec3 ray,float end){
    bool frontVisible=inVolume(beamUV[i]),rearVisible=inVolume(tailUV[i]);
    if(!frontVisible && !rearVisible)return vec3(0.);
    vec4 c=lampCentre[i],a=lampAxis[i],r=lampRight[i],tail=lampRear[i];
    mat3 frame=mat3(r.xyz,cross(a.xyz,r.xyz),a.xyz);
    vec3 o=(eye-c.xyz)*frame,d=ray*frame;
    vec3 result=vec3(0.);
    // Short, broad rear lobes. Integrate the two apertures separately.
    // Reject the pair together before integrating the two apertures.
    vec3 rear=o-vec3(0.,tail.y,-tail.x);
    vec3 closest=rear+d*clamp(-dot(rear,d),0.,end);
    if(rearVisible && dot(closest,closest)<(3.+tail.z)*(3.+tail.z))for(int side=0;side<2;side++){
      vec3 p=o-vec3(side==0?-tail.z:tail.z,tail.y,-tail.x);
      float t=clamp(-dot(p,d),0.,end);
      vec3 nearPoint=p+t*d;
      if(dot(nearPoint,nearPoint)>9.)continue;
      float halfSpan=sqrt(max(0.,9.-dot(nearPoint,nearPoint)));
      float begin=max(0.,t-halfSpan);
      float ds=(min(end,t+halfSpan)-begin)/6.;
      for(int j=0;j<6;j++){
        vec3 q=p+d*(begin+(float(j)+.5)*ds);
        float aft=-q.z;
        if(aft<=-.04)continue;
        vec2 width=vec2(.046,.016)+vec2(.43,.064)*aft*aft;
        float lobe=exp2(-dot(q.xy*q.xy,1./width));
        float falloff=smoothstep(-.04,.08,aft)*(1.-smoothstep(1.3,3.,aft))/(1.+4.*aft*aft);
        // The LED optic directs most of its light towards following
        // traffic, with very little flux above the horizontal cutoff.
        float upper=1.-smoothstep(.08+.10*aft,.175+.23*aft,q.y);
        result+=vec3(.031,.0005,.00021)*lobe*falloff*ds*tail.w*upper*(1.-smoothstep(4.,9.,dot(q,q)));
      }
    }
    // Outside both vertical planes for the entire visible segment.
    if(!frontVisible || max(o.z,o.z+d.z*end)<.06 || min(o.z,o.z+d.z*end)>46.)return result*a.w;
    vec2 span=vec2(0.,end);
    clipPlane(span,o.z-.06,d.z);
    clipPlane(span,46.-o.z,-d.z);
    clipPlane(span,.06+.043*o.z-o.y,.043*d.z-d.y);
    clipPlane(span,.35+.39*o.z+o.y,.39*d.z+d.y);
    clipPlane(span,c.w+.6+.46*o.z-o.x,.46*d.z-d.x);
    clipPlane(span,c.w+.6+.46*o.z+o.x,.46*d.z+d.x);
    if(span.y>span.x){
      float ds=(span.y-span.x)/float(steps);
      float sum=0.;
      for(int j=0;j<steps;j++){
        float t=span.x+(float(j)+.5)*ds;
        vec3 p=o+d*t;
        float vertical;
        vec2 pattern=beamPattern(i,vec2(p.x)-vec2(-c.w,c.w),p.x,p.y,p.z,vertical);
        float falloff=(1.-smoothstep(24.,46.,p.z))/(1.+.12*p.z*p.z);
        sum+=dot(pattern,vec2(1.))*vertical*falloff;
      }
      result+=beamTint(r.w)*(.039*ds*sum*phase(-d.z,.42)*exp(-.009*span.x));
    }
    return result*a.w;
  }

  void main(){
    float depth=texture2D(sceneDepth,vUv).x;
    vec4 view=invProjection*vec4(vUv*2.-1.,depth*2.-1.,1.);
    vec3 eye=eyeToWorld[3].xyz;
    vec3 ray=mat3(eyeToWorld)*normalize(view.xyz);
    float end=min(180.,length(view.xyz)/max(view.w,.000001));
    float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
    vec3 light=daylight(eye,ray,end,jitter);
    for(int i=0;i<localCount;i++)light+=energy[i].rgb*localLight(i,eye,ray,end);
    for(int i=0;i<lampCount;i++)light+=vehicle(i,eye,ray,end);
    light*=haze;
    // Soft shoulder on overlapping beams, preserving their chromaticity.
    gl_FragColor=vec4(light/(1.+max(light.r,max(light.g,light.b))*.85),end);
  }
`;

const slot = (length=LOCAL_LIMIT) => ({value:Array.from({length},()=>new THREE.Vector4())});
const direction=new THREE.Vector3(), position=new THREE.Vector3();
const down=new THREE.Vector3(0,-1,0);
const up=new THREE.Vector3(0,1,0), wash=new THREE.Color(.45,.8,1.);
const frustum=new THREE.Frustum(), viewProjection=new THREE.Matrix4(), bounds=new THREE.Sphere();

export class Scattering {
  constructor(){
    this.target=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:false});
    this.bright=this.target.clone();
    this.glow=this.target.clone();
    this.extract=new ShaderPass({name:'Highlights',vertexShader,fragmentShader:highlights,uniforms:{tDiffuse:{value:null}}});
    this.diffuse=new ShaderPass({name:'Diffusion',vertexShader,fragmentShader:diffusion,uniforms:{tDiffuse:{value:null}}});
    this.uniforms={
      ...lampUniforms,beamUV:slot(PAIR_LIMIT),tailUV:slot(PAIR_LIMIT),
      sceneDepth:{value:null},invProjection:{value:null},eyeToWorld:{value:null},
      sunDir:{value:new THREE.Vector3()},sunEnergy:{value:new THREE.Color()},
      lightShadow:{value:null},shadowTransform:{value:new THREE.Matrix4()},shadowStrength:{value:0},
      shadowIndex:{value:-2},localCount:{value:0},source:slot(),energy:slot(),cone:slot(),
      innerCos:{value:new Float32Array(LOCAL_LIMIT)},steps:{value:12},haze:{value:1},
    };
    this.pass=new ShaderPass(new THREE.ShaderMaterial({name:'LightScattering',
      vertexShader,fragmentShader,uniforms:this.uniforms,depthTest:false,depthWrite:false}));
  }

  setSize(width,height,quality){
    const scale=Math.min(quality==='low' ? .25 : .5,
      (quality==='high'?800:quality==='medium'?560:360)/Math.max(width,height));
    this.target.setSize(Math.ceil(width*scale),Math.ceil(height*scale));
    this.bright.setSize(Math.ceil(width/4),Math.ceil(height/4));
    this.glow.setSize(Math.ceil(width/8),Math.ceil(height/8));
    this.uniforms.steps.value=quality==='high'?16:quality==='medium'?12:8;
  }

  add(position,color,intensity,range,decay,axis=null,outer=-1,inner=1){
    const u=this.uniforms,i=u.localCount.value;
    if(i>=LOCAL_LIMIT || intensity<=0)return;
    u.source.value[i].set(position.x,position.y,position.z,range || 50);
    u.energy.value[i].set(color.r*intensity,color.g*intensity,color.b*intensity,decay);
    u.cone.value[i].set(axis?.x??0,axis?.y??0,axis?.z??0,outer);
    u.innerCos.value[i]=Math.max(outer+.0001,inner);
    u.localCount.value++;
  }

  point(light,p,eye){
    if(light.intensity<=0)return;
    const overhead=light.userData.overhead;
    const range=light.distance || 50;
    bounds.set(p,range);
    if(!frustum.intersectsSphere(bounds))return;
    const fade=1.-THREE.MathUtils.smoothstep(eye.distanceTo(p),range*1.6,range*3.2);
    this.add(p,light.color,.00155*light.intensity*fade,range,light.decay,
      overhead?down:null,overhead ? .34 : -1,.92);
  }

  render(renderer,target,scene,camera){
    const u=this.uniforms;
    u.invProjection.value=camera.projectionMatrixInverse;
    u.eyeToWorld.value=camera.matrixWorld;
    u.sceneDepth.value=target.depthTexture;
    projectLampBounds(camera,u);
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    u.localCount.value=0;
    u.sunEnergy.value.setScalar(0);
    u.shadowIndex.value=-2;
    u.lightShadow.value=null;
    u.haze.value=scene.fog?.isFogExp2 ? THREE.MathUtils.clamp(scene.fog.density/.0009,.45,1.45) : .6;
    // The game's local light pool and studio lights live directly on their
    // scenes. Vehicle optics above replace the single car-mounted fill spot.
    for(const light of scene.children){
      if(!light.isLight || !light.visible || !light.intensity || light.userData.fillOnly)continue;
      if(!light.isPointLight && !light.isSpotLight && !light.isDirectionalLight)continue;
      position.setFromMatrixPosition(light.matrixWorld);
      if(light.target)direction.setFromMatrixPosition(light.target.matrixWorld).sub(position).normalize();
      const shadow=light.castShadow && light.shadow.map?.depthTexture;
      if(shadow?.compareFunction!=null){
        u.lightShadow.value=shadow;
        u.shadowTransform.value.copy(light.shadow.matrix);
        u.shadowStrength.value=light.shadow.intensity;
        u.shadowIndex.value=light.isDirectionalLight?-1:u.localCount.value;
      }
      if(light.isDirectionalLight){
        u.sunDir.value.copy(direction).negate();
        u.sunEnergy.value.copy(light.color).multiplyScalar(light.intensity*.000034);
      }else if(light.isSpotLight){
        this.add(position,light.color,.00068*light.intensity,light.distance,light.decay,direction,
          Math.cos(light.angle),Math.cos(light.angle*(1-light.penumbra)));
      }else{
        this.point(light,position,camera.position);
      }
    }
    if(this.fins){
      for(let i=0;i<this.fins.length;i++){
        const color=this.finColours[i>>1];
        if(color.g || color.r || color.b)this.add(this.fins[i],color,.032,7,1.65);
      }
    }
    if(this.uplights){
      for(const p of this.uplights){
        bounds.set(p,3.6);
        if(frustum.intersectsSphere(bounds))this.add(p,wash,.065,3.6,1.7,up,.68,.97);
      }
    }
    if(this.extraLights){
      for(const light of this.extraLights)this.point(light,light.position,camera.position);
    }
    this.pass.render(renderer,this.target,target);
    this.extract.render(renderer,this.bright,target);
    this.diffuse.render(renderer,this.glow,this.bright);
  }

  dispose(){
    this.target.dispose();this.pass.dispose();
    this.bright.dispose();this.extract.dispose();
    this.glow.dispose();this.diffuse.dispose();
  }
}
