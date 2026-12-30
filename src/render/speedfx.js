import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// Drive screen effects from propulsion. Coasting, a hit
// from behind or gravity alone should not look like boost ignition.
export function accelerationLevel(game, throttle) {
  if (game.wrecked || game.crashSeq || game.fall || game.choice || (game.race.on && game.race.countT > 0)) return 0;
  if (game.burstT > 0 || game.overdriveT > 0) return 1;
  if (game.padT > 0 || (game.nitroCue && game.perfectN)) return .86;
  if (game.nitroCue) return .68;
  const v=game.vehicle;
  return throttle && !v.braking && v.u>0 ? .36*Math.min(1,v.speed/13)*Math.min(1,Math.max(0,v.ax)/7) : 0;
}

// Draw motion cues at display resolution in the existing final pass.
export function updateSpeedLines(uniforms,dt,target,color) {
  const v=uniforms.streak.value;
  v.w += (target-v.w)*(1-Math.exp(-dt*(target>v.w ? 16 : 10)));
  if (v.w<.002) v.w=0;
  v.set(color[0]/255,color[1]/255,color[2]/255,v.w);
  uniforms.travel.value=(uniforms.travel.value+dt*(.88+1.16*v.w))%512;
}
export function updateImpact(v,fx,dt) {
  if(fx){
    const [r=255,g=255,b=255,a=1]=(fx.color.match(/[\d.]+/g)||[]).map(Number);
    v.set(r/255,g/255,b/255,Math.min(.12,fx.a*.2)*a);
  }
  v.w*=Math.exp(-dt*12);
  if(v.w<.001)v.w=0;
}
// Arcade-racer grade applied after tone mapping: punchy saturation, S-curve contrast, teal shadows /
// warm highlights, vignette and a sun lens flare (halo, anamorphic
// streak, ghosts) whose visibility is read from the frame itself, so trees and hills occlude it.
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, sat: { value: 1.11 }, contrast: { value: 0.226 }, vignette: { value: 0.42 }, sunUv: { value: new THREE.Vector2(0.5, 0.5) },
    sunOn: { value: 0 }, sunCol: { value: new THREE.Color(1, 0.7, 0.45) }, aspect: { value: 1.6 }, texel: { value: new THREE.Vector2(1 / 1280, 1 / 800) },
    impact: {value:new THREE.Vector4(0,0,0,0)}, streak: {value:new THREE.Vector4(0,0,0,0)}, travel:{value:0},
    ignition: {value:0},
    sharpen: { value: 0.29 }, clarity: { value: 0.065 }, screenRatio:{value:1},
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float sat, contrast, vignette, sunOn, aspect;
    uniform vec2 sunUv;
    uniform vec3 sunCol;
    uniform vec2 texel;
    uniform float sharpen, clarity, travel, ignition, screenRatio;
    uniform vec4 streak, impact;
    varying vec2 vUv;
    float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
    void main() {
      vec2 dc = vUv - 0.5;
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // crispness: a small unsharp mask for texture detail, plus wider local contrast ("clarity")
      // on luminance so midtones separate instead of sitting in a flat murk
      {
        vec3 east=texture2D(tDiffuse,vUv+vec2(texel.x,0.)).rgb;
        vec3 west=texture2D(tDiffuse,vUv-vec2(texel.x,0.)).rgb;
        vec3 north=texture2D(tDiffuse,vUv+vec2(0.,texel.y)).rgb;
        vec3 south=texture2D(tDiffuse,vUv-vec2(0.,texel.y)).rgb;
        vec3 n1=east+west+north+south;
        // Leave flat gradients alone. Limit overshoot at bright edges and fine chrome.
        vec3 residual = c - n1 * 0.25;
        float contrast = abs(lum(residual));
        float edge = smoothstep(0.004, 0.035, contrast) * (1.0 - smoothstep(0.12, 0.32, contrast));
        float highContrast=smoothstep(.19,.46,max(length(east-west),length(north-south)));
        float reduce=smoothstep(1.12,2.7,screenRatio);
        float fine=(1.-highContrast)*(1.-.68*reduce);

        // Recover a partially covered edge along its gradient. Lock extrema
        // to the local colour bounds to avoid bright outlines on branches.
        vec3 lo=min(min(east,west),min(north,south));
        vec3 hi=max(max(east,west),max(north,south));
        // An isolated sample brighter or darker than all four neighbours
        // is unstable under tiny viewpoint changes. Correct just the
        // unsupported peak, preserving continuous contours and midtones.
        vec3 peak=c-clamp(c,lo,hi);
        float pulse=smoothstep(.07,.37,abs(lum(peak)));
        c += clamp(residual*(sharpen*edge*fine*(1.-pulse)),vec3(-.045),vec3(.045)) - peak*(.36*pulse);
        vec2 grad=abs(vec2(lum(east-west),lum(north-south)));
        float span=max(grad.x,grad.y);
        float resolve=smoothstep(.024,.105,span)*(1.-smoothstep(.42,.78,span));
        vec3 axisPair=grad.x>grad.y ? east+west : north+south;
        vec3 detail=clamp((c-.5*axisPair)*.48,vec3(-.059),vec3(.059));
        c=mix(c,clamp(c+detail,min(c,lo),max(c,hi)),resolve*fine);
        // Cover the screen pixel's footprint only on high-contrast edges
        // where the scene is larger than the physical display.
        if(reduce>0. && span>.045){
          vec2 d=texel*min(1.3,.28*screenRatio);
          vec3 area=.25*(texture2D(tDiffuse,vUv+d).rgb+texture2D(tDiffuse,vUv-d).rgb+
                         texture2D(tDiffuse,vUv+vec2(d.x,-d.y)).rgb+texture2D(tDiffuse,vUv+vec2(-d.x,d.y)).rgb);
          c=mix(c,area,reduce*smoothstep(.045,.28,span)*.82);
        }
        vec2 o2 = texel * 7.0;
        float lw = lum(texture2D(tDiffuse, vUv + o2).rgb + texture2D(tDiffuse, vUv - o2).rgb
                 + texture2D(tDiffuse, vUv + vec2(o2.x, -o2.y)).rgb + texture2D(tDiffuse, vUv + vec2(-o2.x, o2.y)).rgb) * 0.25;
        float lc = lum(c);
        float mid = 4.0 * lc * (1.0 - clamp(lc, 0.0, 1.0));
        c *= 1.0 + clamp((lc - lw) * clarity * mid / max(lc, 0.05), -0.12, 0.12);
        c = max(c, 0.0);
      }
      // Keep scenery in focus at speed. Peripheral streaks and the
      // ignition wave below move independently of the image.
      vec2 flow = vUv - vec2(.5,.53);
      float rush = min(1.,streak.w*.68);
      // lens flare
      if (sunOn > 0.001) {
        float v = 0.0;
        for (int i = 0; i < 5; i++) {
          float a = float(i) * 1.2566;
          v += lum(texture2D(tDiffuse, sunUv + vec2(cos(a), sin(a) * aspect) * 0.006).rgb);
        }
        v = smoothstep(0.55, 0.92, v / 5.0) * sunOn;
        vec2 asp = vec2(aspect, 1.0);
        vec2 d = (vUv - sunUv) * asp;
        float r = length(d);
        vec3 fl = sunCol * (0.3 * exp(-r * 9.0) + 0.05 * exp(-r * 2.6));
        fl += mix(sunCol, vec3(0.75, 0.85, 1.0), 0.35) * 0.16 * exp(-abs(d.y) * 70.0) * exp(-abs(d.x) * 4.5);
        vec2 ax = vec2(0.5) - sunUv;
        for (int i = 0; i < 4; i++) {
          float k = 0.55 + float(i) * 0.48;
          float sz = 0.035 + 0.03 * fract(float(i) * 0.618);
          float rr = length((vUv - (sunUv + ax * k)) * asp);
          vec3 gc = i == 0 ? vec3(0.5, 0.8, 1.0) : i == 1 ? vec3(1.0, 0.6, 0.3) : i == 2 ? vec3(0.6, 1.0, 0.7) : vec3(0.9, 0.5, 1.0);
          fl += gc * 0.017 * (1.-smoothstep(sz*.2,sz*1.18,rr));
        }
        c += fl * v;
      }
      // saturation with a vibrance bias (muted colours gain more than already-vivid ones)
      float l = lum(c);
      float mx = max(c.r, max(c.g, c.b));
      float mn = min(c.r, min(c.g, c.b));
      float s0 = (mx - mn) / max(mx, 1e-4);
      // extra saturation in the darks: the shadow side keeps colour instead of sinking to grey mud
      c = mix(vec3(l), c, sat + (1.0 - s0) * 0.20 + 0.035 * (1.0 - smoothstep(0.02, 0.3, l)));
      c = max(c, 0.0);
      // lift the toe a touch so shadow sides keep their colour instead of crushing to black
      c = c * 0.965 + vec3(0.015, 0.015, 0.016);
      // S-curve contrast
      vec3 cc = clamp(c, 0.0, 1.0);
      c = mix(c, cc * cc * (3.0 - 2.0 * cc), contrast);
      // split toning
      l = lum(c);
      // (cool toning kept faint: dark graphite decks must stay neutral, not read as blue floors)
      c += vec3(-0.006, 0.004, 0.012) * (1.0 - l) * (1.0 - l);
      c += vec3(0.035, 0.012, -0.022) * l * l;
      // Roll the bright channels off separately. Scaling all channels by the
      // red peak suppresses the green/blue energy in the sunset corona.
      vec3 head=max(c-.91,0.);
      c=min(c,vec3(.91))+.09*(1.-exp(-11.11*head));
      // vignette
      c *= 1.0 - vignette * pow(clamp(length(dc * vec2(1.25, 1.0)) * 1.25, 0.0, 1.0), 2.6);
      if (streak.w>.01) {
        vec2 p=flow*vec2(clamp(aspect,1.,2.),1.28);
        float r=length(p);
        // Fixed angular lanes, each with an independently moving tapered stroke.
        float lane=atan(p.y,p.x+1.e-7)*30.55775;
        float seed=fract(sin(floor(lane)+.71)*251.411);
        float d=abs(fract(lane)-.19-.6*seed)*r;
        float px=max(texel.y,1./1400.)*30.55775;
        float width=px*(.55+.96*rush*seed);
        float core=1.-smoothstep(.15*width,1.25*width,d);
        float glow=1.-smoothstep(0.,4.5*width,d);
        float age=fract(travel*(.75+floor(8.*seed)*.0625)+seed*13.);
        float t=(.19+age*1.48-r)/(.08+.17*seed+.27*rush);
        float head=smoothstep(.0,.13,t)*(1.-smoothstep(.17,1.,t));
        float rim=smoothstep(.16,.52,length(flow*vec2(1.,.64)));
        float mask=rim*smoothstep(.08,.37,abs(flow.x)+max(flow.y,0.)*.53);
        vec3 tint=mix(streak.rgb,vec3(1.),.22*seed);
        float beam=(core+.32*glow)*head*(.36+.7*seed);
        float wave=ignition*(1.-smoothstep(.0,.17,abs(length(flow)-(.14+.52*(1.-ignition)))));
        c+=(1.-c)*mask*(tint*beam*min(streak.w,1.35)+streak.rgb*(.14*rush*rush+.35*wave));
      }
      // An impact tints the periphery only. Preserve the centre and the HUD.
      c=mix(c,impact.rgb,impact.a*smoothstep(.29,.72,length(vUv-vec2(.5,.45))));
      gl_FragColor = vec4(c, 1.0);
    }`,
};
// Limit specular peaks before ACES, then convert to sRGB in the same pass.
const OutputShader = {
  uniforms: { tDiffuse: { value: null }, maxL: { value: 4.0 }, toneMappingExposure: { value: 1 },
    airLight:{value:null},lightGlow:{value:null},sceneDepth:{value:null},invProjection:{value:new THREE.Matrix4()} },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    #include <tonemapping_pars_fragment>
    uniform sampler2D tDiffuse; uniform float maxL; varying vec2 vUv;
    uniform sampler2D airLight, sceneDepth, lightGlow;
    uniform mat4 invProjection;
    vec3 glare(){
      vec2 d=1.3/vec2(textureSize(lightGlow,0));
      vec3 wide=texture2D(lightGlow,vUv+d).rgb+texture2D(lightGlow,vUv-d).rgb
        +texture2D(lightGlow,vUv+vec2(d.x,-d.y)).rgb+texture2D(lightGlow,vUv+vec2(-d.x,d.y)).rgb;
      return .055*texture2D(lightGlow,vUv).rgb+.006*wide;
    }
    // Bilateral upsampling keeps distant shafts off nearby silhouettes.
    vec3 inScattering(){
      float depth=texture2D(sceneDepth,vUv).r;
      vec4 view=invProjection*vec4(vUv*2.-1.,depth*2.-1.,1.);
      float distanceToEye=min(180.,length(view.xyz)/max(view.w,.000001));
      ivec2 size=textureSize(airLight,0);
      vec2 p=vUv*vec2(size)-.5;
      vec2 f=fract(p);
      vec4 sum=vec4(0.);
      for(int y=0;y<2;y++)for(int x=0;x<2;x++){
        ivec2 offset=ivec2(x,y);
        vec4 tap=texelFetch(airLight,clamp(ivec2(floor(p))+offset,ivec2(0),size-1),0);
        vec2 weight=1.-abs(f-vec2(offset));
        float delta=(tap.a-distanceToEye)/(.1+.08*distanceToEye);
        sum+=vec4(tap.rgb,1.)*(weight.x*weight.y/(1.+delta*delta));
      }
      return sum.rgb/max(.025,sum.a);
    }
    void main() {
      vec4 t = texture2D(tDiffuse, vUv);
      t.rgb+=inScattering();
      t.rgb+=glare();
      float l = max(t.r, max(t.g, t.b));
      t.rgb *= min(1.0, maxL / max(l, 1e-4));
      gl_FragColor = sRGBTransferOETF(vec4(ACESFilmicToneMapping(t.rgb), t.a));
    }`,
};
export function createOutputPass() { return new ShaderPass(OutputShader); }
export function createGradePass() { return new ShaderPass(GradeShader); }
