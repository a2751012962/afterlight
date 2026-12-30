// Sky dome, distant mountain silhouettes, sea, fog and lights driven by biome palette.
import { canvas, canvasTexture } from './canvas.js';
import * as THREE from 'three';
import { createRanges } from '../world/ranges.js';
import { SHADOW_LAYER } from './layers.js';
import { setWindTime } from '../world/verge.js';
import { createBay, positionBay } from '../world/bay.js';
import { createSkyIsles, SUN_DIRECTION } from '../world/skyIsles.js';
import { photo } from './photoAssets.js';
import { setRoadCarEnv } from './carEnv.js';
import { biomeWeights } from '../world/roads.js';
import { getMaterials, ROAD_U } from './materials.js';
import { clamp, lerp, smoothstep } from '../util.js';
// Blue hour -> deeper dusk -> desert afterglow -> night city
const PALETTES = [
  {
    // coast: low amber light and cool skylight after a rain shower
    zenith: 0x1572c4, horizon: 0xe7b599, glow: 0xff994e, fog: 0x9ebfd2, hemiSky: 0xcde7ff, hemiGround: 0x52423e,
    sun: 0xffdfb2, sunI: 6.8, hemiI: 1.16, fogD: 0.00093, stars: 0.0, far: 0x46739c, cloud: 0xffdac2, exposure: 1.08, sea: 0x087da3, road: 0x313234, roadB: 0x1b1c1e, roadS: 0x25edff, roadMix: 0,
  },
  {
    zenith: 0x397dcb, horizon: 0xb7dbea, glow: 0xffc070, fog: 0x8fbad0, hemiSky: 0xc4e2f0, hemiGround: 0x3a4a30,  // forest valley: clear morning, cool haze
    sun: 0xffe3b0, sunI: 4.65, hemiI: 1.26, fogD: 0.0008, stars: 0.0, far: 0x5a8a9a, cloud: 0xfff2dc, exposure: 1.1, sea: 0x1a5a7a, road: 0x2a2a2b, roadB: 0x161617, roadS: 0x3de5ff, roadMix: 0,
  },
  {
    zenith: 0x8a58a2, horizon: 0xf5a088, glow: 0xffc890, fog: 0xc8889a, hemiSky: 0xdcb0b8, hemiGround: 0x6a3a28,  // desert: coral sunset, indigo zenith
    sun: 0xffd29b, sunI: 4.05, hemiI: 1.42, fogD: 0.0006, stars: 0.05, far: 0x8a5a78, cloud: 0xffa48a, exposure: 1.08, sea: 0x203a7a, road: 0x56504c, roadB: 0x2c2a28, roadS: 0xffbe65, roadMix: 0,
  },
  {
    zenith: 0x1a2a66, horizon: 0x544a8e, glow: 0xf08b79, fog: 0x262a4a, hemiSky: 0x5a6c9c, hemiGround: 0x2a2630,  // city edge: dusk-blue night, coral horizon
    sun: 0x9fb2e0, sunI: 0.7, hemiI: 1.5, fogD: 0.0009, stars: 0.45, far: 0x161c34, cloud: 0x4a3a6a, exposure: 1.25, sea: 0x081430, road: 0x505257, roadB: 0x26272a, roadS: 0x27edff, roadMix: 1,
  },
];
const FANTASY = {  // the fantasy stretches repaint the sky over whatever biome they cross
  // neon tunnel: dusk-blue night over the city, light haze so the towers show between the arches
  neon: { zenith: 0x34286e, horizon: 0x9c5a9c, glow: 0xf08b79, fog: 0x2a1f4a, hemiSky: 0x8a62b8, hemiGround: 0x2a1c2c, sun: 0x9fb2e0, sunI: 0.6, hemiI: 1.6, fogD: 0.0012, stars: 0.4, far: 0x161a34, cloud: 0x4a3a6a, exposure: 0.72, sea: 0x0a1230, road: 0x343a42, roadB: 0x11151b, roadS: 0x2beaff, roadMix: 1 },
  // sky road: high clear air, gold sun, the sea far below
  skyway: { zenith: 0x2a66e6, horizon: 0x70bcf2, glow: 0xffb878, fog: 0x8abce8, hemiSky: 0xd6e2ee, hemiGround: 0x6a7fa0, sun: 0xfff0da, sunI: 2.4, hemiI: 2.0, fogD: 0.00035, stars: 0.0, far: 0x8d9bd4, cloud: 0xfff0da, exposure: 1.05, sea: 0x1a4f8a, road: 0x343a42, roadB: 0x11151b, roadS: 0x35efff, roadMix: 1 },
  // stunt track: a high clear late afternoon, ink-blue overhead through steel blue to a warm peach horizon, a low warm sun that rakes the steel and makes it shine
  stunt: { zenith: 0x2a63c8, horizon: 0x8cc6ef, glow: 0xffb266, fog: 0x9ab8d8, hemiSky: 0xcfdcef, hemiGround: 0x3a3a44, sun: 0xffd09a, sunI: 2.8, hemiI: 1.8, fogD: 0.0006, stars: 0.0, far: 0x6f8fb8, cloud: 0xffd8b8, exposure: 1.1, sea: 0x10306a, road: 0x34383f, roadB: 0x1c1f25, roadS: 0x25edff, roadMix: 0 },
  // giant rings: a burning gold-and-rose sunset
  rings: { zenith: 0x7a2238, horizon: 0xf2704e, glow: 0xff9a66, fog: 0xc0524e, hemiSky: 0xffa088, hemiGround: 0x3a2a2c, sun: 0xffae88, sunI: 2.6, hemiI: 1.9, fogD: 0.0009, stars: 0.0, far: 0x7a3040, cloud: 0xffa070, exposure: 1.12, sea: 0x2a1030, road: 0x343a42, roadB: 0x11151b, roadS: 0x35efff, roadMix: 1 },
};
const KEYS = ['zenith', 'horizon', 'glow', 'fog', 'hemiSky', 'hemiGround', 'sun', 'far', 'cloud', 'sea', 'road', 'roadB', 'roadS'];
const SCALARS = ['sunI', 'hemiI', 'fogD', 'stars', 'exposure', 'roadMix'];
const toC = (p) => { const o = {}; for (const k of KEYS) o[k] = new THREE.Color(p[k]); for (const k of SCALARS) o[k] = p[k]; return o; };
const FAN_C = Object.fromEntries(Object.entries(FANTASY).map(([k, p]) => [k, toC(p)]));
const PAL_C = PALETTES.map((p) => { const o = {}; for (const k of KEYS) o[k] = new THREE.Color(p[k]); for (const k of SCALARS) o[k] = p[k]; return o; });

const skyVert = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w; // far plane
}`;
const skyFrag = /* glsl */ `
uniform vec3 zenith; uniform vec3 horizon; uniform vec3 glow; uniform vec3 glowDir; uniform vec3 cloudCol;
uniform float stars; uniform float time; uniform float sunDisk;
uniform float daylight;
uniform sampler2D skyRadiance;
uniform bool hasSky;
varying vec3 vDir;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*noise(p); p*=2.07; a*=.5;} return s; }
void main(){
  vec3 d = normalize(vDir);
  float h = d.y;
  float t = pow(smoothstep(-0.05, 0.75, h), 0.55);
  vec3 col = mix(horizon, zenith, t);
  float g = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(glowDir.x, 0.0, glowDir.z))), 0.0);
  float band = 1.0 - smoothstep(-0.02, 0.42, h);
  col += glow * (pow(g, 4.0) * 0.55 + pow(g, 24.0) * 0.6) * band;
  col += glow * pow(g, 2.0) * 0.12 * (1.0 - smoothstep(0.0, 0.8, h));
  // clouds: thin stratus streaks lit from glow side
  if (h > 0.0 && daylight < 1.0) {
    vec2 uv = d.xz / (h + 0.12) * 1.6 + vec2(time * 0.004, 0.0);
    float c = fbm(uv * vec2(1.0, 3.2));
    c = smoothstep(0.5, 0.82, c) * smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(0.25, 0.6, h));
    vec3 lit = mix(cloudCol, glow * 1.1, pow(g, 3.0) * 0.8 * band + 0.1);
    col = mix(col, lit, c * 0.75);
  }
  if (daylight>0.0 && h>0.0) {
    // The source panorama peaks at (622,229) of 1024x512. Rotate its solar
    // meridian onto the key light for both the sky dome and PMREM captures.
    vec2 radial=normalize(glowDir.xz);
    float azimuth=atan(d.z*radial.x-d.x*radial.y,dot(d.xz,radial));
    float altitude=asin(clamp(h,0.,1.));
    vec2 uv=vec2(622.5/1024.+azimuth*.15915494,.5+altitude*.268);
    float depth=smoothstep(.025,.56,h);
    vec3 blue=mix(vec3(.285,.59,1.05),vec3(.008,.106,.39),pow(depth,.46));
    vec3 gold=mix(vec3(.74,.47,.32),vec3(1.76,.79,.22),pow(g,12.));
    vec3 c=mix(gold,blue,smoothstep(.022,.21,h));
    vec2 wind=d.xz/(h+.09)+vec2(time*.0025,0.);
    float veil=fbm(wind*vec2(2.7,6.8)+fbm(wind*3.9)*.79);
    float lit=smoothstep(.48,.80,veil);
    if(hasSky){
      vec3 radiance=texture2D(skyRadiance,uv).rgb;
      float y=dot(radiance,vec3(.213,.715,.072));
      float broad=smoothstep(.05,.98,h);
      float cloud=smoothstep(.84-.46*broad,2.71-1.58*broad,y);
      float light=smoothstep(.72,6.,y);
      vec3 scud=mix(vec3(.23,.29,.46),vec3(1.24,.74,.38),light);
      float plume=smoothstep(.34,.73,veil+.053*fbm(wind*18.0));
      float breeze=cloud*(.25+.66*plume)*smoothstep(.033,.15,h);
      c=mix(c,scud,breeze);
      c*=.78+.19*min(1.8,y);
      lit*=.42;
    }
    c=mix(c,mix(vec3(1.2,.75,.48),vec3(.78,.84,1.),depth),lit*.70*smoothstep(.06,.17,h));
    col=mix(col,c,daylight);
  }
  // stars
  if (stars > 0.01 && h > 0.05) {
    vec2 sp = d.xz / (h + 0.4) * 220.0;
    vec2 cell = floor(sp);
    float r = hash(cell);
    float s = step(0.985, r) * (1.-smoothstep(0.,.3,length(fract(sp)-.5))) * (0.5 + 0.5 * sin(time * 2.0 + r * 50.0));
    col += vec3(0.85, 0.9, 1.0) * s * stars * smoothstep(0.05, 0.4, h);
  }
  // sun disk with a bright corona just above the horizon (HDR, so bloom and the lens flare pick it up)
  vec3 sd = normalize(glowDir);
  float sc = dot(d, sd);
  float corona=pow(max(sc,0.),2800.)*1.65+pow(max(sc,0.),106.)*.28;
  col += sunDisk*((glow*1.3+vec3(.28,.15,.08))*corona
              + vec3(9.,7.4,4.9)*smoothstep(.999907,.999948,sc));
  // below horizon: darken toward sea/haze
  col = mix(col, horizon * 0.55, 1.-smoothstep(-.25, 0., h));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const shadowOffset = new THREE.Vector3(), shadowRight = new THREE.Vector3(), shadowUp = new THREE.Vector3();
const daylightWhite = new THREE.Color(0xffffff);

export function positionSun(light, focus, dir) {  // Keep the light direction fixed and align its orthographic projection to the shadow grid.
  const { camera, mapSize } = light.shadow; shadowOffset.copy(dir).multiplyScalar(124); const target = light.target.position.copy(focus);
  if (light.castShadow) {
    shadowRight.crossVectors(camera.up, shadowOffset).normalize(); shadowUp.crossVectors(shadowOffset, shadowRight).normalize();
    const dx = (camera.right - camera.left) / mapSize.x, dy = (camera.top - camera.bottom) / mapSize.y, x = focus.dot(shadowRight), y = focus.dot(shadowUp);
    target.addScaledVector(shadowRight, Math.round(x / dx) * dx - x); target.addScaledVector(shadowUp, Math.round(y / dy) * dy - y);
  }
  light.position.copy(target).add(shadowOffset);
}

// Three r187 accepts an existing PMREM target for textures, but fromScene
// always calls _allocateTarget. Reuse the two fixed-size HDR targets without
// an intermediate copy, retaining Three's complete GGX filtering path.
export class SceneReflections extends THREE.PMREMGenerator {
  capture(scene, previous) {
    this.reuse = previous;
    try {
      const next = this.fromScene(scene, 0, .1, 200);
      if (previous && next !== previous) previous.dispose();
      return next;
    } finally {
      this.reuse = null;
    }
  }
  _allocateTarget() {
    return this.reuse?.width === this._cubeSize ? this.reuse : super._allocateTarget();
  }
}

export class Atmosphere {
  constructor(scene, renderer) {
    this.scene = scene; this.renderer = renderer; this.glowDir = SUN_DIRECTION.clone(); this.cur = {};
    for (const k of KEYS) this.cur[k] = new THREE.Color();
    const sky = photo('evening_road_01_puresky');
    if (sky) { sky.mapping = THREE.UVMapping; sky.wrapS = THREE.RepeatWrapping; }
    this.skyU = {  // sky
      skyRadiance: {value:sky}, hasSky: {value:!!sky},
      zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, glow: { value: new THREE.Color() }, glowDir: { value: this.glowDir },
      cloudCol: { value: new THREE.Color() }, stars: { value: 0 }, time: { value: 0 }, sunDisk: { value: 1 }, daylight: { value: 0 },
    };
    const skyMat = new THREE.ShaderMaterial({ uniforms: this.skyU, vertexShader: skyVert, fragmentShader: skyFrag, side: THREE.BackSide, depthWrite: false, fog: false });
    // Keep both backgrounds in the opaque pass, after the road and cars.
    // The depth test can reject covered samples before shading water and sky.
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 24), skyMat); this.sky.frustumCulled = false; this.sky.renderOrder = 1000; scene.add(this.sky);
    this.ranges = createRanges(this.glowDir);
    this.bay = createBay();
    // The water reflects only the coastal mesh. Reuse the same geometry, mirrored
    // about sea level, without re-rendering all cars, mountains and foliage.
    this.mirrorScene = new THREE.Scene();
    this.mirrorBay = this.bay.clone();
    this.mirrorBay.scale.y = -1;
    this.mirrorScene.add(this.mirrorBay);
    this.seaReflection = new THREE.WebGLRenderTarget(640,360,{depthBuffer:true});
    this.mirrorSize=new THREE.Vector2();
    this.mirrorClear = new THREE.Color();
    this.isles = createSkyIsles();
    scene.add(this.ranges,this.bay,this.isles);
    const M = getMaterials(); this.seaMat = M.water; const seaGeo = new THREE.PlaneGeometry(9000, 9000, 1, 1).rotateX(-Math.PI / 2); const uv = seaGeo.attributes.uv;  // sea
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 225, uv.getY(i) * 225); // 40 m tiles
    this.sea = new THREE.Mesh(seaGeo, this.seaMat); this.sea.receiveShadow = false; this.sea.renderOrder = 900; scene.add(this.sea);
    this.seaMat.userData.bayMap.value=this.seaReflection.texture;
    scene.fog = new THREE.FogExp2(0x56688a, 0.0008); scene.background = null;  // fog
    // lights
    this.hemi = new THREE.HemisphereLight(0x7f93c4, 0x2c2a2c, 1); scene.add(this.hemi); this.sun = new THREE.DirectionalLight(0xffb27a, 1.8); this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048); const sc = this.sun.shadow.camera; sc.left = -38; sc.right = 38;
    sc.top = 34; sc.bottom = -24; sc.near = 1; sc.far = 245;
    sc.layers.enable(SHADOW_LAYER);
    this.sun.shadow.bias = -0.00013; this.sun.shadow.normalBias = 0.027;
    this.sun.shadow.radius=1.56;
    this.sun.shadow.intensity=.96;
    scene.add(this.sun); scene.add(this.sun.target);
    // env map
    this.pmrem = new SceneReflections(renderer); this.envScene = new THREE.Scene(); this.envSky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat);
    this.envScene.add(this.envSky); this.envGround = new THREE.Mesh(new THREE.CircleGeometry(90, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x1a1c22 }));
    this.envGround.position.y = -6; this.envScene.add(this.envGround);
    // a crisp dark horizon band: glossy paint and road then show a sharp sky/ground line, the signature of a real car reflection, instead of a soft gradient smear
    this.envHorizon = new THREE.Mesh(new THREE.CylinderGeometry(85, 85, 9, 64, 1, true), new THREE.MeshBasicMaterial({ color: 0x202020, side: THREE.BackSide }));
    this.envHorizon.position.y = -3.6; this.envScene.add(this.envHorizon);
    // overhead light strips: upward-facing clear coat (hood, roof, wing) picks up crisp long streaks,
    // the arcade-racer cue, instead of reflecting only a soft sky gradient
    this.envStrips = new THREE.Group(); this.envStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.1, 2.0), side: THREE.DoubleSide });
    for (const [z, w] of [[-34, 2.4], [-6, 4.2], [26, 2.4]]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(150, w).rotateX(Math.PI / 2), this.envStripMat); m.position.set(0, 52, z); this.envStrips.add(m);
    }
    this.envScene.add(this.envStrips);
    // city night: a ring of lit skyline and neon around the horizon, so glossy road and paint pick up coloured city light (faded in with the city weight)
    {
      const c = canvas(2048, 256), x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 2048, 256);
      let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let bx = 0; bx < 2048; ) {
        const bw = 30 + rnd() * 90, top = 40 + rnd() * 150; x.fillStyle = '#07070b'; x.fillRect(bx, top, bw, 256 - top);
        for (let wy = top + 6; wy < 250; wy += 9) {
          for (let wx = bx + 4; wx < bx + bw - 6; wx += 8) {
            if (rnd() < 0.3) { x.fillStyle = rnd() < 0.8 ? 'rgba(255,190,120,0.8)' : 'rgba(170,200,255,0.8)'; x.fillRect(wx, wy, 4, 5); }
          }
        }
        if (rnd() < 0.6) {
          const pal = ['#ff2f9a', '#25d4ff', '#9a46ff', '#ff7a26', '#2affc3']; x.fillStyle = pal[Math.floor(rnd() * pal.length)];
          if (rnd() < 0.5) x.fillRect(bx + 4, top - 3, bw - 8, 4); else x.fillRect(bx + bw * 0.3, top + 20 + rnd() * 40, 8 + rnd() * 18, 30 + rnd() * 50);
        }
        bx += bw + rnd() * 10;
      }
      const t = canvasTexture(c); t.wrapS = THREE.RepeatWrapping;
      this.envCity = new THREE.Mesh(
        new THREE.CylinderGeometry(80, 80, 40, 64, 1, true),
        new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(3, 3, 3), side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false }),
      );
      this.envCity.position.y = 10; this.envCity.visible = false; this.envScene.add(this.envCity);
    }
    // car-only extras: a veil that darkens sky and clouds (paint keeps its colour) and long softbox
    // panels either side above the horizon (flanks and shoulders pick up a crisp bright line)
    this.carEnvExtras = new THREE.Group();
    this.carVeil = new THREE.Mesh(
      new THREE.SphereGeometry(93, 32, 16),
      new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    this.carEnvExtras.add(this.carVeil); this.carPanelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 3), side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      for (const [y, h] of [[9, 3.2], [16, 1.4]]) {
        const p = new THREE.Mesh(new THREE.PlaneGeometry(130, h).rotateY(Math.PI / 2), this.carPanelMat); p.position.set(s * 55, y, 0); this.carEnvExtras.add(p);
      }
    }
    this.carEnvExtras.visible = false; this.envScene.add(this.carEnvExtras); this.carEnvRT = null; this.envRT = null;
    this.envKey = -1; this.tunnelFactor = 0; this.exposure = 1; this.weights = [1, 0, 0, 0];
  }
  reflectCoast(camera) {
    const renderer=this.renderer;
    const target=renderer.getRenderTarget(), alpha=renderer.getClearAlpha();
    renderer.getClearColor(this.mirrorClear);
    const {x:w,y:h}=renderer.getDrawingBufferSize(this.mirrorSize);
    this.seaReflection.setSize(w,h);
    renderer.setRenderTarget(this.seaReflection);
    renderer.setClearColor(0,0);
    this.mirrorBay.position.copy(this.bay.position);
    this.mirrorBay.position.y*=-1;
    for(let i=0;i<this.bay.children.length;i++)
      this.mirrorBay.children[i].position.copy(this.bay.children[i].position);
    renderer.render(this.mirrorScene,camera);
    renderer.setRenderTarget(target);
    renderer.setClearColor(this.mirrorClear,alpha);
  }
  setShadowQuality(q) {
    // Manual quality changes resize the atlas without changing
    // the directional shadow count baked into all lit shaders.
    const size = q === 'high' ? 2048 : q === 'medium' ? 1024 : 768;
    this.sun.shadow.mapSize.set(size, size);
  }
  update(dt, z, camera, focus, time) {
    setWindTime(time);
    const w = biomeWeights(z, this.weights);
    for (const k of KEYS) {
      const c = this.cur[k]; c.setRGB(0, 0, 0);
      for (let i = 0; i < 4; i++) if (w[i] > 0) { c.r += PAL_C[i][k].r * w[i]; c.g += PAL_C[i][k].g * w[i]; c.b += PAL_C[i][k].b * w[i]; }
    }
    const sc = {};
    for (const k of SCALARS) { sc[k] = 0; for (let i = 0; i < 4; i++) sc[k] += PAL_C[i][k] * w[i]; }
    const C = this.cur; let skyMix = w[0] + w[1] * 0.91 + w[2] * 0.76;
    if (this.net) {  // a fantasy stretch takes over the palette as you drive into it
      for (const th in FAN_C) {
        const fw = this.net.themeW(z, th); if (fw <= 0) continue;
        skyMix *= 1 - fw; const F = FAN_C[th];
        for (const k of KEYS) C[k].lerp(F[k], fw);
        for (const k of SCALARS) sc[k] = lerp(sc[k], F[k], fw);
      }
    }
    this.skyU.zenith.value.copy(C.zenith); this.skyU.daylight.value = skyMix; this.skyU.horizon.value.copy(C.horizon);
    this.skyU.glow.value.copy(C.glow); this.skyU.cloudCol.value.copy(C.cloud); this.skyU.stars.value = sc.stars;
    // the sun has set over the city; elsewhere it hangs on the horizon
    this.skyU.sunDisk.value = 1 - w[3]; this.sunVis = this.skyU.sunDisk.value * (1 - this.tunnelFactor); this.sunColor = (this.sunColor || new THREE.Color()).copy(C.glow);
    this.skyU.time.value = time; const tf = this.tunnelFactor;
    this.scene.fog.color.copy(C.fog); this.scene.fog.density = sc.fogD; this.hemi.color.copy(C.hemiSky); this.hemi.groundColor.copy(C.hemiGround);
    this.hemi.intensity = sc.hemiI * (1 - tf * 0.75); this.sun.color.copy(C.sun); this.sun.intensity = sc.sunI * (1 - tf * 0.95); this.seaMat.color.copy(C.sea);
    ROAD_U.uRoadA.value.copy(C.road); ROAD_U.uRoadB.value.copy(C.roadB); ROAD_U.uRoadS.value.copy(C.roadS); ROAD_U.uRoadMix.value = sc.roadMix;
    if (this.net && this.net.main) ROAD_U.uRoadHalf.value = this.net.main.half;
    this.exposure = sc.exposure;
    this.sky.position.copy(camera.position);  // follow camera
    // Bounded, depth-dependent parallax for the endless route. Use the vehicle
    // rather than the camera as the origin, so orbiting reveals real geometry.
    const travel = Math.sin(z/1700);
    const inlet = Math.sin(z/1210);
    this.ranges.position.set(focus.x,0,focus.z);
    this.ranges.children.forEach((m,i)=>{
      m.position.x = inlet*(78+80*i);
      m.position.z = -travel*(130+125*i);
      m.children[0].material.color.copy(C.far).lerp(daylightWhite,skyMix);
    });
    this.bay.visible=w[0]>0.01;
    // Approach the headland on a diagonal, then pass it. Depth and bearing
    // change more quickly than the outer ranges without crossing the road.
    positionBay(this.bay,focus,z,w[0]);
    this.seaMat.userData.bayStrength.value=w[0];
    this.seaMat.userData.seaTime.value=time;
    if(this.bay.visible) this.reflectCoast(camera);
    this.isles.visible=skyMix>0.25;
    this.isles.position.set(focus.x,travel*12,focus.z-travel*145);
    this.isles.userData.update(time);
    const tile = 40;
    this.sea.position.set(Math.round(camera.position.x / tile) * tile, 0, Math.round(camera.position.z / tile) * tile); const M = getMaterials();
    M.waterNormal.offset.set(time * 0.006, time * 0.011);
    positionSun(this.sun, focus, this.glowDir);  // sun / shadow follows the focus point
    // env map refresh when palette changes noticeably
    const key = Math.round(w[0] * 20) * 10000 + Math.round(w[1] * 20) * 100 + Math.round(w[2] * 20) + Math.round(w[3] * 20) * 1000000; this.updateReflections(key, C, w[3]);
  }
  updateReflections(key, C, city) {
    if (key !== this.envKey) {
      this.envKey = key; this.envGround.material.color.copy(C.hemiGround).multiplyScalar(0.6); this.envCity.material.opacity = city;
      this.envHorizon.material.color.copy(C.far).lerp(C.hemiGround, 0.5).multiplyScalar(0.4); this.envCity.visible = city > 0.02;
      this.envStripMat.color.copy(C.sun).lerp(new THREE.Color(1, 1, 1), 0.6).multiplyScalar(.31+city*1.64);
      this.envRT = this.pmrem.capture(this.envScene, this.envRT);
      this.scene.environment = this.envRT.texture;
      // Bootstrap both maps together, then leave an ordinary frame between
      // the two six-face captures when crossing a biome boundary.
      if (this.carEnvRT) { this.deferPaint = true; return; }
    }
    if (this.deferPaint) { this.deferPaint = false; return; }
    if (this.carEnvKey !== key) {
      this.carPanelMat.color.copy(C.sun).lerp(new THREE.Color(1, 1, 1), 0.7).multiplyScalar(globalThis.__carPanel ?? .81);
      this.carVeil.material.opacity = globalThis.__carVeil ?? .25;
      this.carEnvExtras.visible = true;
      try { this.carEnvRT = this.pmrem.capture(this.envScene, this.carEnvRT); }
      finally { this.carEnvExtras.visible = false; }
      setRoadCarEnv(this.carEnvRT.texture); this.carEnvKey = key;
    }
  }
}
