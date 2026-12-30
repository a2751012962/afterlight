import * as THREE from 'three';
import { CAR_LAYER } from './carReflect.js';

// A slot represents a pair, in the same local coordinates as the lamp lenses.
// Pack the origin, forward and transverse axes with a few optical parameters.
// Fixed capacity keeps the shader variant stable during traffic pooling.
export const PAIR_LIMIT = 10;
const slots = () => ({value:Array.from({length:PAIR_LIMIT},()=>new THREE.Vector4())});
export const headlights = {
  count:{value:0}, centre:slots(), axis:slots(), right:slots(), blocker:slots(),
  second:slots(), limits:slots(), rear:slots(),
};
const gt={nose:2.14,height:.43,offset:.60,width:1.96,length:4.6,power:1,roof:1.14,tail:2.30,tailY:.734,tailX:.652};
const hauler={nose:9.58,height:1.42,offset:1,width:2.64,length:19.4,power:1.36,roof:3.9,tail:9.67,tailY:1.6,tailX:.92};
export function trafficLamps(type,T) {
  return {
    nose:T.len*.5+(type==='truck'||type==='van' ? .02 : -.03),
    height:type==='truck'?1:type==='van' ? .9 : .7,
    offset:T.wid*.5-.28, width:T.wid,length:T.len,
    power:type==='truck'?1.06:.78,
    roof:T.h,tail:T.len*.5+.02,tailY:type==='truck'?1.05:type==='van' ? .95 : .75,tailX:T.wid*.5-.22,
  };
}

const pool=[], selected=[];
const origin=new THREE.Vector3(),forward=new THREE.Vector3(),side=new THREE.Vector3();
const up=new THREE.Vector3(), delta=new THREE.Vector3(), across=new THREE.Vector3();
function collect(node,shape,player,power,stop=false) {
  const i=selected.length;
  const item=pool[i]??(pool[i]={position:new THREE.Vector3()});
  item.position.setFromMatrixPosition(node.matrixWorld);
  item.d2=item.position.distanceToSquared(player);
  if (item.d2>95*95) return;
  item.node=node;
  item.shape=shape;
  item.power=power;
  item.stop=stop;
  selected.push(item);
}

// The two closest intercepting vehicles mask each lamp separately. Project body
// width onto the lamp's transverse axis, including yaw and bank. Broadening
// the edge with range gives a penumbra without another shadow-map pass.
function findBlockers(i,source) {
  const dst=headlights.blocker.value[i],next=headlights.second.value[i],limits=headlights.limits.value[i];
  dst.set(0,0,0,0);
  next.set(0,0,0,0);
  limits.set(0,0,0,0);
  for(const other of selected) {
    if(other===source)continue;
    delta.subVectors(other.position,origin);
    const z=delta.dot(forward);
    const h=delta.dot(up);
    if(z<.1 || z>56 || h>1.2 || h+other.shape.roof< -1.2)continue;
    across.setFromMatrixColumn(other.node.matrixWorld,0).normalize();
    const c=Math.abs(side.dot(across)),s=Math.abs(forward.dot(across));
    const {width,length}=other.shape;
    const half=(width*c+length*s)*.5;
    const front=Math.max(.25,z-.5*(length*c+width*s));
    const x=delta.dot(side);
    if(front>=46 || Math.abs(x)>half+.85+.26*front)continue;
    if(!dst.z || front<dst.z){
      next.copy(dst); limits.z=limits.x; limits.w=limits.y;
      dst.set(x,half,front,z);
      limits.x=h+.09; limits.y=h+other.shape.roof;
    }else if(!next.z || front<next.z){
      next.set(x,half,front,z);
      limits.z=h+.09; limits.w=h+other.shape.roof;
    }
  }
}

export function updateHeadlights(game,enabled=true,showroom) {
  headlights.count.value=0;
  selected.length=0;
  if(!enabled) {
    if(!showroom)return;
    const {body,mats}=showroom;
    body.updateWorldMatrix(true,false);
    origin.setFromMatrixPosition(body.matrixWorld);
    collect(body,gt,origin,mats.head.emissiveIntensity/5,mats.tail?.emissiveIntensity>5);
    return packLights(.28);
  }
  const player=game.model.root.position;
  const night=Math.max(game.world.atmoNight??.5,game.tunnelBlend||0);
  const adaptation=.23+.77*THREE.MathUtils.smoothstep(night,.46,.96);
  collect(game.model.body,gt,player,game.wrecked?0:game.model.mats.head.emissiveIntensity/5,
    game.model.mats.tail?.emissiveIntensity>5);
  for(const r of game.race.list) {
    if(r.active && r.model.root.visible && !r.out && r.mode!=='down')collect(r.model.body,gt,player,1,
      r.model.mats.tail.emissiveIntensity>5);
  }
  for(const c of game.traffic.cars) {
    const live=c.active && c.root.visible && !c.fallen;
    const near=live && c.root.position.distanceToSquared(player)<55*55;
    for(const part of c.reflectionParts) {
      if(near)part.layers.enable(CAR_LAYER);
      else part.layers.disable(CAR_LAYER);
    }
    c.tail.emissiveIntensity=c.braking && !c.air && !c.taken ? 4 : 1;
    if(live)collect(c.root,c.lamps,player,c.air||c.taken?0:1,c.braking);
  }
  const boss=game.boss.m;
  if(game.boss.present && boss.body.visible)collect(boss.body,hauler,player,1);
  selected.sort((a,b)=>a.d2-b.d2);
  packLights(adaptation);
}

function packLights(adaptation) {
  for(const item of selected) {
    if(!item.power || item.d2>=78*78)continue;
    const i=headlights.count.value++;
    const {node,shape}=item;
    origin.set(0,shape.height,shape.nose).applyMatrix4(node.matrixWorld);
    side.setFromMatrixColumn(node.matrixWorld,0).normalize();
    forward.setFromMatrixColumn(node.matrixWorld,2).normalize();
    up.crossVectors(forward,side);
    const fade=1-THREE.MathUtils.smoothstep(item.d2,48*48,78*78);
    headlights.centre.value[i].set(origin.x,origin.y,origin.z,shape.offset);
    headlights.axis.value[i].set(forward.x,forward.y,forward.z,item.power*shape.power*adaptation*fade);
    headlights.right.value[i].set(side.x,side.y,side.z,shape.height);
    headlights.rear.value[i].set(shape.nose+shape.tail,shape.tailY-shape.height,shape.tailX,item.stop?2.85:1);
    findBlockers(i,item);
    if(headlights.count.value===PAIR_LIMIT)break;
  }
}

export const lampUniforms = {
  lampCount:headlights.count,lampCentre:headlights.centre,lampAxis:headlights.axis,
  lampRight:headlights.right,lampBlocker:headlights.blocker,lampSecond:headlights.second,
  lampLimits:headlights.limits,lampRear:headlights.rear,
};

export const beamOptics=/* glsl */`
  uniform int lampCount;
  uniform vec4 lampCentre[${PAIR_LIMIT}],lampAxis[${PAIR_LIMIT}],lampRight[${PAIR_LIMIT}],lampBlocker[${PAIR_LIMIT}];
  uniform vec4 lampSecond[${PAIR_LIMIT}],lampLimits[${PAIR_LIMIT}],lampRear[${PAIR_LIMIT}];

  // Intersect the two light rays with the near face and belly of the car.
  // Aperture width sets the penumbra, so it grows away from the blocker.
  vec2 transmission(vec4 b,vec2 height,vec2 dx,float x,float y,float z){
    if(b.z<=0. || z<=b.z)return vec2(1.);
    float t=b.z/z;
    vec2 hit=vec2(x)-dx*(1.-t);
    float edge=.025+.145*(1.-t);
    vec2 covered=1.-smoothstep(vec2(b.y-edge),vec2(b.y+edge),abs(hit-b.x));
    float rayY=y*t;
    float body=smoothstep(height.x-.075,height.x+.05,rayY)*(1.-smoothstep(height.y-.12,height.y+.04,rayY));
    // A tyre shadow follows each ray at the blocker, not the receiver.
    vec2 wheel=1.-smoothstep(vec2(.073),vec2(.205),abs(abs(hit-b.x)-b.y+.13));
    vec2 mask=max(vec2(body),wheel*smoothstep(height.x-.14,height.x-.07,rayY)*(1.-smoothstep(height.x+.22,height.x+.42,rayY)));
    return 1.-.984*covered*mask*smoothstep(b.z,min(b.z+.44,b.w+.15),z);
  }

  // Both the road and the airborne light use the same dipped optics.
  vec2 beamPattern(int i,vec2 fromLamp,float x,float y,float z,out float vertical){
    vec2 slope=fromLamp/(z+1.35);
    float lift=.037*z*smoothstep(.04,.28,x/z);
    float cutoff=1.-smoothstep(-.020*z-.045,.006*z+.054,y-lift);
    float depth=(y+.075*z)/(.12*z+.15);
    vertical=exp2(-depth*depth)*cutoff;
    vec2 pattern=.76*exp2(-slope*slope*168.)+.24*exp2(-slope*slope*22.);
    vec4 bounds=lampLimits[i];
    pattern*=transmission(lampBlocker[i],bounds.xy,fromLamp,x,y,z);
    return pattern*transmission(lampSecond[i],bounds.zw,fromLamp,x,y,z);
  }
  vec3 beamTint(float height){
    return mix(vec3(1.,.905,.76),vec3(.80,.91,1.),1.-smoothstep(.54,.8,height));
  }
`;

const lighting=beamOptics+/* glsl */`
  vec3 lowBeams(vec3 point,vec3 N,vec3 V,vec3 albedo,float rough,inout float ambient){
    vec3 result=vec3(0.);
    vec3 R=reflect(-V,N);
    for(int i=0;i<lampCount;i++){
      vec4 source=lampCentre[i],axis=lampAxis[i],lateral=lampRight[i];
      vec3 p=point-source.xyz;
      float z=dot(p,axis.xyz);
      if(z>46. || z< -lampRear[i].x-5.5)continue;
      float x=dot(p,lateral.xyz);
      vec3 upAxis=cross(axis.xyz,lateral.xyz);
      if(z<=.06){
        if(abs(x)>3.1)continue;
        vec4 tail=lampRear[i];
        float aft=-z-tail.x;
        float h=dot(p,upAxis);
        #ifdef LAMP_PAVEMENT
          // The GT already has a wheel-specific contact pass. Ground the
          // other vehicles with a small underbody footprint and tyre shadows.
          if(i>0 && aft<.42 && abs(h+lateral.w)<.34){
            // Preserve a softer penumbra around the sill, with a separate
            // dark contact core only where a wheel touches the road.
            bool truck=tail.x>8.,van=tail.x>4.95 && !truck;
            float axle=truck ? min(abs(z+1.32),min(abs(aft+1.62),abs(aft+2.92))) :
                min(abs(z+(van?1.02:.82)),abs(aft+(van?.92:.82)));
            float lateralGap=abs(x)-tail.z;
            float tyreX=abs(lateralGap-(truck?-.03:van?.12:.14));
            vec2 pin=max(vec2(tyreX,axle)-vec2(truck?.185:.098,.064),0.);
            float contact=.97*(1.-smoothstep(.0,.118,length(pin)));
            float well=.78*exp2(-12.*tyreX*tyreX-5.4*axle*axle);
            float pan=(1.-smoothstep(-.12,.56,lateralGap))*(1.-smoothstep(-.67,.40,max(z,aft)));
            float shade=1.-(1.-.73*pan)*(1.-max(well,contact));
            ambient*=1.-shade*(1.-smoothstep(.07,.33,abs(h+lateral.w)));

          }
        #endif
        if(aft<=.0 || aft>5.5 || abs(h-tail.y)>2.)continue;
        float drop=tail.y-h;
        vec2 dx=vec2(x)-vec2(-tail.z,tail.z);
        vec2 d2=dx*dx+aft*aft+drop*drop+.08;
        vec2 inv=inversesqrt(d2);
        float strength=axis.w*tail.w*(1.-smoothstep(3.2,5.5,aft));
        vec3 red=vec3(1.,.013,.006);
        #ifdef LAMP_PAVEMENT
          vec2 lobe=exp2(-dx*dx/(.032+.021*aft*aft));
          float diffuse=dot(1./(d2*d2),vec2(1.))*max(drop,0.)*aft;
          float gloss=dot(lobe*inv,vec2(1.))*smoothstep(0.,.65,aft)*(1.-rough);
          float facing=smoothstep(.1,.85,dot(R,axis.xyz));
          result+=red*strength*(.041*diffuse+.104*gloss*facing);
        #else
          result+=red*strength*.14*max(0.,dot(N,axis.xyz))*dot(1./d2,vec2(1.))*smoothstep(.05,.4,aft);
        #endif
        continue;
      }
      if(abs(x)>source.w+.46*z+.92)continue;
      float y=dot(p,upAxis);
      vec2 fromLamp=vec2(x)-vec2(-source.w,source.w);
      #ifdef LAMP_PAVEMENT
        // The recessed LED itself is visible in the wet film at angles
        // outside the dipped cone. Intersect the reflected view with the
        // lens plane, then integrate a finite aperture over the rough film.
        float toward=-dot(R,axis.xyz);
        if(z<6. && toward>.25 && y<-.04 && y> -1.6) {
          float distanceToFace=z/toward;
          float dy=y+distanceToFace*dot(R,upAxis);
          vec2 dx=fromLamp+distanceToFace*dot(R,lateral.xyz);
          vec2 sigma=vec2(.085,.016)+distanceToFace*(.006+.034*rough)*vec2(1.,1.45);
          vec2 core=exp2(-dx*dx/(sigma.x*sigma.x)-dy*dy/(sigma.y*sigma.y));
          vec4 bounds=lampLimits[i];
          core*=transmission(lampBlocker[i],bounds.xy,fromLamp,x,y,z);
          core*=transmission(lampSecond[i],bounds.zw,fromLamp,x,y,z);
          float visibility=smoothstep(.25,.70,toward)*(1.-smoothstep(2.5,6.,z));
          float strength=dot(core,vec2(1.))*axis.w*visibility*(1.-rough)*(1.-rough);
          result+=beamTint(lateral.w)*strength*.009/(sigma.x*sigma.y);
        }
      #endif
      if(y>.18+.04*z || y<-.43*z-.35)continue;
      // Low beam cutoff and horizontal fan. Lenses are resolved side by side
      // at short range. The wider shoulders overlap beyond the hot spots.
      float vertical;
      vec2 pattern=beamPattern(i,fromLamp,x,y,z,vertical);
      float reach=1.-smoothstep(24.,46.,z);
      float beam=dot(pattern,vec2(1.))*vertical*axis.w*reach;
      if(beam<.0004)continue;
      vec3 L=normalize(-p);
      float cosine=max(0.,dot(N,L));
      float fall=1./(1.+.007*z*z);
      float response=beam*fall;
      vec3 tint=beamTint(lateral.w);
      #ifdef LAMP_PAVEMENT
        // Retroreflective paint and aggregate return some light to the driver.
        float roadFacing=clamp(cosine*z/max(lateral.w,.3),0.,1.);
        float scatter=mix(.075,.158,rough)+.41*min(.65,albedo.g);
        // Narrow glints appear only when facing the oncoming lamp.
        float rx=dot(R,lateral.xyz);
        vec2 off=rx+fromLamp*inversesqrt(vec2(z*z+y*y)+fromLamp*fromLamp);
        vec2 error=off*off/(.00010+.0019*rough*rough);
        float reflected=dot(.8*exp2(-error)+.20*exp2(-error*.17),pattern);
        float elevation=dot(R-L,upAxis);
        reflected*=smoothstep(.83,.997,dot(R,L))*exp2(-elevation*elevation/(.020+.14*rough));
        float flash=1.62*reflected*vertical*axis.w*reach*(1.-rough);
        result+=tint*roadFacing*(scatter*response+flash);
      #else
        // Resolve both lens reflections on clear coat. A broader, paint-
        // coloured response sits below the narrow dielectric highlight.
        vec2 inv=inversesqrt(fromLamp*fromLamp+vec2(z*z+y*y));
        vec2 rDot=((-z*dot(R,axis.xyz)-y*dot(R,upAxis))-fromLamp*dot(R,lateral.xyz))*inv;
        vec2 nDot=clamp(((-z*dot(N,axis.xyz)-y*dot(N,upAxis))-fromLamp*dot(N,lateral.xyz))*inv,0.,1.);
        vec2 angle=max(vec2(0.),1.-rDot);
        vec2 gloss=exp2(-angle/(.0012+.045*rough*rough+.007/(1.+z*z)));
        float fresnel=.18+.82*pow(1.-clamp(dot(V,N),0.,1.),4.);
        float glint=dot(gloss*pattern*nDot,vec2(1.))*vertical*axis.w*reach*fall;
        result+=tint*(response*cosine*(albedo*2.04+vec3(.059))+(2.1+4.4*fresnel)*glint);
      #endif
    }
    return result/(1.+max(result.r,max(result.g,result.b))*1.35);
  }
`;

export function receiveHeadlights(material,pavement=false) {
  const previous=material.onBeforeCompile,key=material.customProgramCacheKey();
  material.onBeforeCompile=function(sh,renderer) {
    previous.call(this,sh,renderer);
    Object.assign(sh.uniforms,lampUniforms);
    sh.fragmentShader=(pavement?'#define LAMP_PAVEMENT\n':'')+lighting+
      sh.fragmentShader.replace('#include <opaque_fragment>',`
        if(lampCount>0){
          vec3 viewWorld=vViewPosition*mat3(viewMatrix);
          float contactVisibility=1.;
          vec3 headlight=lowBeams(cameraPosition-viewWorld,normalize(normal*mat3(viewMatrix)),
            normalize(viewWorld),diffuseColor.rgb,material.roughness,contactVisibility);
          outgoingLight=(outgoingLight+headlight)*contactVisibility;
        }
        #include <opaque_fragment>
      `);
  };
  material.customProgramCacheKey=()=>key+(pavement?'|beamRoad1':'|beamBody1');
  return material;
}

// Existing GT glass is centred on the two moulded LED strips. Light the
// projector apertures through it without moving the lens or changing the body.
export function projectorGlass(lens,head) {
  lens.onBeforeCompile=sh=>{
    sh.uniforms.projectorPower={get value(){return head.emissiveIntensity;}};
    sh.vertexShader='varying vec2 optic;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      optic=vec2(abs(position.x)-.60,position.y-.43);
    `);
    sh.fragmentShader='varying vec2 optic; uniform float projectorPower;\n'+sh.fragmentShader.replace('#include <opaque_fragment>',`
      vec2 local=vec2(abs(optic.x)-.057,optic.y);
      float radius=length(local);
      float aa=max(.0006,.55*fwidth(radius));
      float iris=1.-smoothstep(.022-aa,.022+aa,radius);
      float led=1.-smoothstep(.011-aa,.011+aa,radius);
      float flange=1.-smoothstep(.001,.003+aa,abs(radius-.023));
      float angle=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
      diffuseColor.a=mix(diffuseColor.a,.98,iris);
      outgoingLight+=vec3(.74,.89,1.)*(.16*flange+iris*.42+led)*projectorPower*(.32+.68*angle);
      #include <opaque_fragment>
    `);
  };
  lens.customProgramCacheKey=()=>'projectorGlass1';
}

// One depth-tested draw for directional lens glare. No screen sample,
// convolution, or fullscreen bloom. The lens and its glint share an origin.
export function lampGlints() {
  const material=new THREE.ShaderMaterial({
    uniforms:{lampCentre:headlights.centre,lampAxis:headlights.axis,lampRight:headlights.right,lampRear:headlights.rear},
    // The road consumes reflection alpha as opaque surface coverage. A
    // glint contributes light only, never the silhouette of its quad.
    transparent:true,depthTest:true,depthWrite:false,blending:THREE.CustomBlending,
    blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor,
    blendSrcAlpha:THREE.ZeroFactor,blendDstAlpha:THREE.OneFactor,
    vertexShader:`
      uniform vec4 lampCentre[${PAIR_LIMIT}],lampAxis[${PAIR_LIMIT}],lampRight[${PAIR_LIMIT}],lampRear[${PAIR_LIMIT}];
      varying vec2 uvLamp;
      varying vec3 radiance;
      void main(){
        int i=gl_InstanceID/4;
        bool rear=(gl_InstanceID%4)>=2;
        vec4 centre=lampCentre[i],axis=lampAxis[i],side=lampRight[i];
        float signX=float(gl_InstanceID%2)*2.-1.;
        vec3 source=centre.xyz+axis.xyz*.118+side.xyz*centre.w*signX;
        vec4 tail=lampRear[i];
        if(rear)source=centre.xyz-axis.xyz*(tail.x+.062)+cross(axis.xyz,side.xyz)*tail.y+side.xyz*tail.z*signX;
        vec3 eye=normalize(cameraPosition-source);
        float facing=smoothstep(.32,.945,dot(axis.xyz,eye)*(rear ? -1. : 1.));
        float level=smoothstep(.54,.8,side.w);
        radiance=mix(vec3(.71,.9,1.),vec3(1.,.92,.80),level)*axis.w*facing*facing;
        if(rear)radiance=vec3(.50,.007,.002)*tail.w*axis.w*facing;
        uvLamp=position.xy*2.;
        vec4 p=viewMatrix*vec4(source,1.);
        p.xy+=uvLamp*(rear ? vec2(.43,.185) : vec2(.54,.29));
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`
      varying vec2 uvLamp;
      varying vec3 radiance;
      void main(){
        float d=dot(uvLamp,uvLamp);
        float veil=.12*exp2(-10.*d)+2.12*exp2(-97.*d);
        float line=.24*exp2(-13.*uvLamp.x*uvLamp.x-440.*uvLamp.y*uvLamp.y);
        gl_FragColor=vec4(radiance*(veil+line)*(1.-smoothstep(.55,1.,d)),1.);
      }`,
  });
  const g=new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1,1));
  g.instanceCount=0;
  const mesh=new THREE.Mesh(g,material);
  mesh.frustumCulled=false;
  // Same source and same depth test in the reflected view, including when
  // the low virtual camera cannot see the recessed projector itself.
  mesh.layers.enable(CAR_LAYER);
  mesh.renderOrder=4;
  return mesh;
}

