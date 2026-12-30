import { receiveHeadlights } from './headlights.js';
import { bindGroundShadow } from './groundLight.js';
// Procedural textures and shared materials (no external assets).
import { aggregateGLSL } from './roadFinish.js';
import { canvas, canvasTexture } from './canvas.js';
import * as THREE from 'three';
import { addCarReflection } from './carReflect.js';
import { hash2, noise2, fbm2 } from '../util.js';
import { getTerrainTextures } from './terrainTex.js';

// A fixed separable tent (four hardware bilinear taps) avoids screen-space
// random rotation on the shallow-angle road. Keep the engine's point-light path.
export const roadShadowChunk = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  /float phi = interleavedGradientNoise[^;]*;[\s\S]*?\) \* 0\.2;/,
  `vec2 uv = shadowCoord.xy * shadowMapSize;
   vec2 f = fract(uv + .5);
   vec2 origin = (floor(uv + .5) - .5) * texelSize;
   // Pair the four shifted weights (1-f, 2-f, 1+f, f) per axis.
   // Hardware comparison filtering interpolates each pair in one tap.
   vec2 a=3.-2.*f, b=1.+2.*f;
   vec2 lo=origin+(f-1.)/a*texelSize;
   vec2 hi=origin+(1.+f/b)*texelSize;
   float z=shadowCoord.z;
   vec2 row=vec2(
     a.x*texture(shadowMap,vec3(lo,z))+b.x*texture(shadowMap,vec3(hi.x,lo.y,z)),
     a.x*texture(shadowMap,vec3(lo.x,hi.y,z))+b.x*texture(shadowMap,vec3(hi,z)));
   shadow=dot(row,vec2(a.y,b.y))*(1./16.);`
);

// All callers sample one complete tile. Hash lattice corners once per
// octave, including the shared right and bottom edges for seamless repeats.
function tileField(period, octaves, seed) {
  const levels=[];
  for(let i=0,p=period; i<octaves; i++,p*=2) {
    const side=p+1, grid=new Float64Array(side*side);
    for(let y=0;y<=p;y++) for(let x=0;x<=p;x++)
      grid[y*side+x]=hash2(x%p+(seed+i)*131,y%p)/2147483648-1;
    levels.push(grid);
  }
  const norm=1-2**-octaves;
  return (u,v)=>{
    let sum=0;
    for(let i=0,p=period,amp=.5; i<octaves; i++,p*=2,amp*=.5) {
      const x=u*p, y=v*p, ix=Math.floor(x), iy=Math.floor(y), f=x-ix, g=y-iy;
      const a=f*f*(3-2*f), b=g*g*(3-2*g), data=levels[i], j=iy*(p+1)+ix;
      const tl=data[j], tr=data[j+1], bl=data[j+p+1], br=data[j+p+2];
      sum+=amp*(tl+(tr-tl)*a+(bl-tl)*b+(tl-tr-bl+br)*a*b);
    }
    return sum/norm;
  };
}

function heightToNormal(hgt, size, strength) {
  const c = canvas(size, size), ctx = c.getContext('2d'), img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = hgt[y * size + ((x - 1 + size) % size)], xp = hgt[y * size + ((x + 1) % size)], ym = hgt[((y - 1 + size) % size) * size + x];
      const yp = hgt[((y + 1) % size) * size + x]; let nx = (xm - xp) * strength; let ny = (ym - yp) * strength; let nz = 1;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const o = (y * size + x) * 4; img.data[o] = (nx * 0.5 + 0.5) * 255; img.data[o + 1] = (ny * 0.5 + 0.5) * 255; img.data[o + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16;
  return t;
}

function makeTex(c, srgb) {
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildAsphalt(size = 512) {  // Dry albedo, water retention and grain relief
  const alb = canvas(size, size), rough = canvas(size, size), actx = alb.getContext('2d'), rctx = rough.getContext('2d');
  const aimg = actx.createImageData(size, size), rimg = rctx.createImageData(size, size), hgt = new Float32Array(size * size);
  const binder=tileField(16,3,2), moisture=tileField(4,3,5);
  // The base holds only the slowly varying binder, moisture and relief.
  // Individual angular faces are evaluated in road coordinates at draw time.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, grain = (hash2(x * 7 + 3, y * 13 + 1) / 4294967296) * 2 - 1, mid = binder(u,v);
      const big = moisture(u,v);
      const wet = Math.min(1, Math.max(0, (big + 0.055) * 2.85)) * 0.9;
      const o = (y * size + x) * 4;
      // Only the film shader darkens wet binder. Baking it into the stone
      // colour as well repeats the same puddle at three different scales.
      const l = 41 + grain*7.4 + mid*2.4;
      aimg.data[o] = l * .96; aimg.data[o+1] = l * .98;
      aimg.data[o+2] = l * 1.04; aimg.data[o+3] = 255;
      const rv = Math.round(255*(.58 + .047*grain + .048*mid - .39*wet));
      rimg.data[o] = rimg.data[o+1] = rimg.data[o+2] = rv;
      rimg.data[o+3] = 255;
      hgt[y * size + x] = (grain*1.13 + mid*.31) * (1 - wet*.78);
    }
  }
  actx.putImageData(aimg, 0, 0); rctx.putImageData(rimg, 0, 0);
  const normalMap = heightToNormal(hgt,size,.18);
  return {map:makeTex(alb,true),roughnessMap:makeTex(rough,false),normalMap};
}

function buildGrayNoise(size, scale, contrast, seed, base = 128) {
  const field=tileField(scale,4,seed);
  const c = canvas(size, size), ctx = c.getContext('2d'), img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = field(x/size,y/size), g = (hash2(x + seed, y * 3) / 4294967296) * 2 - 1;
      const l = Math.max(0, Math.min(255, base + n * contrast + g * contrast * 0.35)), o = (y * size + x) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = l;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function buildConcrete(size = 256) {
  const c = buildGrayNoise(size, 8, 40, 33, 170), ctx = c.getContext('2d'); ctx.strokeStyle = 'rgba(60,60,60,0.35)'; ctx.lineWidth = 2;
  // panel joints every 2 m along the road
  for (let i = 0; i <= 2; i++) { ctx.beginPath(); ctx.moveTo((i * size) / 2, 0); ctx.lineTo((i * size) / 2, size); ctx.stroke(); }
  return makeTex(c, true);
}

function buildWaterNormal(size = 256) {
  const hgt = new Float32Array(size * size), swell=tileField(8,4,71), ripple=tileField(24,2,72);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) { hgt[y * size + x] = swell(x/size,y/size) + 0.4 * ripple(x/size,y/size); }
  return heightToNormal(hgt, size, 2.2);
}

let _cache = null;
// per-biome road surface, blended by the atmosphere with the sky palette:
// roadA = lane panel colour, roadB = edge band colour, roadMix = 0 plain asphalt .. 1 full composite deck
export const ROAD_U = {
  uRoadA: { value: new THREE.Color(0x2454ee) }, uRoadB: { value: new THREE.Color(0x202735) }, uRoadS: { value: new THREE.Color(0x25edff) }, uRoadMix: { value: 0 },
  uRoadHalf: { value: 7 },
};
export function getMaterials() {
  if (_cache) return _cache;
  const asphaltT = buildAsphalt(512);
  for (const t of [asphaltT.map, asphaltT.roughnessMap, asphaltT.normalMap]) t.anisotropy = 8;
  const tdC = buildGrayNoise(512, 8, 62, 11, 188);  // terrain detail: soil/grass speckle with short blade strokes and pebbles, high enough contrast to read up close
  {
    const x = tdC.getContext('2d');
    for (let i = 0; i < 5200; i++) {
      const px = (hash2(i, 7) / 4294967296) * 512, py = (hash2(i, 9) / 4294967296) * 512, r = hash2(i, 13) / 4294967296, len = 3 + r * 9;
      const ang = -Math.PI / 2 + ((hash2(i, 17) / 4294967296) - 0.5) * 0.9; x.strokeStyle = r > 0.55 ? `rgba(255,255,255,${0.12 + r * 0.14})` : `rgba(0,0,0,${0.1 + r * 0.22})`;
      x.lineWidth = 1 + (r > 0.9 ? 1 : 0); x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len);
      x.stroke();
    }
    for (let i = 0; i < 700; i++) {
      const r = hash2(i, 23) / 4294967296; x.fillStyle = r > 0.5 ? 'rgba(230,225,215,0.35)' : 'rgba(30,26,22,0.35)'; x.beginPath();
      x.arc((hash2(i, 29) / 4294967296) * 512, (hash2(i, 31) / 4294967296) * 512, 0.8 + r * 1.6, 0, Math.PI * 2); x.fill();
    }
  }
  const terrainDetail = makeTex(tdC, true), terrainBump = makeTex(tdC, false);
  const galvC = buildGrayNoise(256, 16, 34, 57, 176);  // galvanised guard-rail steel: spangle blotches + streaks along the beam
  {
    const x = galvC.getContext('2d');
    for (let i = 0; i < 900; i++) {
      const r = hash2(i, 41) / 4294967296; x.fillStyle = `rgba(${r > 0.5 ? '255,255,255' : '40,44,48'},${0.05 + r * 0.08})`;
      x.fillRect((hash2(i, 43) / 4294967296) * 256, (hash2(i, 47) / 4294967296) * 256, 4 + r * 14, 3 + r * 10);
    }
    for (let i = 0; i < 160; i++) { x.fillStyle = `rgba(60,50,40,${0.05 + (hash2(i, 53) / 4294967296) * 0.1})`; x.fillRect(0, (hash2(i, 59) / 4294967296) * 256, 256, 1); }
  }
  const galv = makeTex(galvC, true), galvR = makeTex(galvC, false), concreteMap = buildConcrete(256);
  const waterNormal = buildWaterNormal(256);

  const M = {};
  M.asphalt = new THREE.MeshStandardMaterial({
    color: 0xffffff, map: asphaltT.map, roughnessMap: asphaltT.roughnessMap, normalMap: asphaltT.normalMap, normalScale: new THREE.Vector2(.17,.17),
    // < 1 scales the roughness map down: a dark, glossy surface that mirrors the sky and the low sun
    roughness: 0.6, metalness: 0, envMapIntensity: 1.55, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
  // the low sun's highlight on the road: weaker overall and broken up by the roughness map, so it reads as worn asphalt catching light instead of a flat blown-out sheet
  M.asphalt.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, ROAD_U);
    sh.vertexShader = sh.vertexShader .replace('#include <common>', '#include <common>\nvarying vec2 vRUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvRUv = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      ${aggregateGLSL}
      varying vec2 vRUv;
      uniform vec3 uRoadA; uniform vec3 uRoadB; uniform vec3 uRoadS; uniform float uRoadMix; uniform float uRoadHalf;
      float rdEdge; float rdSeam; float rdLine; float rdWater; float rdTrack; float aggregate; float grit;
      vec2 wearBands;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
      {
        // composite deck: coloured lane panels with seams every 4 m, dark asphalt band at the edges
        float rl = vRUv.x * 7.0;
        float ra = vRUv.y * 7.0;
        // Rain collects in shallow hollows, except along the two well-travelled
        // paths in each lane. Use two incommensurate scales to hide tiling.
        vec2 patchUV = vec2(rl * 0.063, ra * 0.032);
        float pool = texture2D(roughnessMap, patchUV, 1.4).g * 0.58
                   + texture2D(roughnessMap, vRUv * vec2(0.83,0.47) + 0.31, 1.0).g * 0.27
                   + texture2D(roughnessMap, vec2(rl*0.088+ra*0.064,ra*0.19-rl*0.05), 0.8).g * 0.15;
        float lateral = mod(rl + sin(ra*0.108)*0.072,3.5)-1.75;
        float tyreD = abs(abs(lateral)-0.81);
        rdTrack = (1.0 - smoothstep(0.05,0.38,tyreD)) * (1.0-uRoadMix);
        wearBands=roadWear(vec2(rl,ra),rdTrack)*(1.-uRoadMix);
        // A shallow film breaks at exposed stones and where tyres displace it.
        // Integrate the edge over the pixel footprint at grazing angles.
        float stone = texture2D(roughnessMap, vRUv*vec2(2.77,1.61),0.0).g;
        vec3 gravel=texture2D(map,vRUv*vec2(1.93,2.37)+vec2(.27,.31)).rgb;
        aggregate=clamp((dot(gravel,vec3(.3,.59,.11))-.021)*42.,-.52,.77);
        vec2 chip = crushedStone(vec2(rl,ra))*(1.-uRoadMix);
        vec2 coarse = crushedStone(vec2(ra,-rl)*.48+vec2(5.,9.))*(1.-uRoadMix);
        grit = .24*chip.x + .91*chip.y + .13*coarse.x + .61*coarse.y;
        // Exposed chips displace the film. Reduce the broad, soft substrate
        // contrast where individual facets are visible.
        diffuseColor.rgb *= max(.38,1. + .54*aggregate + .56*grit);
        float pocket = texture2D(roughnessMap, vec2(.173*rl+.049*ra,.09*ra-.063*rl),2.).g;
        // The rumpled margins hold more water than the compacted paths.
        float verge = smoothstep(uRoadHalf-1.54,uRoadHalf-.38,abs(rl));
        // Long channels beside the swept tyre paths collect runoff. Tie their
        // direction to the road, while shorter crossflows lead to the verge.
        vec2 grooves = vec2(.78*rl+.027*ra, .135*ra-.042*rl);
        float runoff = texture2D(roughnessMap,grooves+vec2(.2,.53),1.6).g;
        float gutter = 1.-smoothstep(.055,.31,abs(tyreD-.37));
        float flow = (.48-runoff)*.225 + (.45-stone)*.056;
        float depth = .446-pool + (.46-pocket)*.47 + (.42-stone)*.17
                    - .104*rdTrack - .038*aggregate - .034*grit + .035*verge
                    + (1.-uRoadMix)*(flow + gutter*(.030+.027*verge));
        float edgeWidth = .046+min(.086,fwidth(depth)*.72);
        float standing = smoothstep(-edgeWidth,edgeWidth,depth);
        float fringe = smoothstep(-.115,.018,depth)*(1.-standing);
        // Keep shallow drainage at the verge continuous, without bright
        // isolated pools across the full width of the outer lane.
        rdWater = (.29+(.41-.14*verge)*standing+.09*fringe)*(1.-.18*rdTrack);
        diffuseColor.rgb *= 1.0 - .21*rdWater - .083*rdTrack;
        diffuseColor.rgb *= 1. - .32*wearBands.x + .066*wearBands.y;
        diffuseColor.rgb *= mix(vec3(1.),vec3(.86,.94,1.02),rdWater);
        diffuseColor.rgb *= 1.-.21*smoothstep(uRoadHalf-.65,uRoadHalf+.65,abs(rl));
        rdEdge = smoothstep(uRoadHalf - 1.75, uRoadHalf - 1.45, abs(rl));
        // thin glowing inlay where the deck meets the edge band
        rdLine = 1.0 - smoothstep(0.03, 0.07, abs(abs(rl) - (uRoadHalf - 1.6)));
        float fa = abs(fract(ra / 4.0) - 0.5) * 4.0;
        float fl = abs(fract(rl / 3.5) - 0.5) * 3.5;
        rdSeam = max(1.0 - smoothstep(1.9, 1.97, fa), 1.0 - smoothstep(1.7, 1.74, fl)) * (1.0 - rdEdge);
        rdSeam = 1.0 - smoothstep(0.0, 1.0, 1.0 - rdSeam);
        float lv = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        float vr = clamp(lv / 0.06, 0.55, 1.5);
        vec3 deck = mix(uRoadA * vr, uRoadB * vr, rdEdge) * (1.0 - rdSeam * 0.55);
        diffuseColor.rgb = mix(diffuseColor.rgb, deck, uRoadMix);
      }`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
      metalnessFactor = mix(metalnessFactor, 0.3 * (1.0 - rdEdge) * (1.0 - rdSeam), uRoadMix);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
      totalEmissiveRadiance += uRoadS * rdLine * uRoadMix * 0.9;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, mix(0.67,0.184,rdWater) + 0.058*rdTrack + (.141*aggregate + .116*grit)*(1.-.80*rdWater), 0.91*(1.0-uRoadMix));
      roughnessFactor += (.048*wearBands.y-.143*wearBands.x)*(1.-rdWater);
      roughnessFactor = mix(roughnessFactor, mix(roughnessFactor * 0.72, roughnessFactor * 1.1, max(rdEdge, rdSeam)), uRoadMix);`,
      );
    sh.fragmentShader = sh.fragmentShader
    .replace('#include <shadowmap_pars_fragment>', roadShadowChunk+'\n#include <shadowmask_pars_fragment>')
    .replace('#include <normal_fragment_maps>', `
      vec3 pavementNormal=normal;
      #include <normal_fragment_maps>
      // Water fills the high-frequency relief of the asphalt aggregate.
      normal=normalize(mix(normal,pavementNormal,rdWater*.69*(1.-uRoadMix)));
    `)
    .replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      float directVisibility=getShadowMask();
      reflectedLight.indirectDiffuse*=mix(vec3(.83,.89,.97),vec3(1.),directVisibility);
      reflectedLight.indirectSpecular*=mix(vec3(.87,.95,1.),vec3(1.),directVisibility);
      #if NUM_HEMI_LIGHTS > 0
        // Sky remains visible to the road inside a cast shadow.
        reflectedLight.indirectDiffuse+=diffuseColor.rgb*hemisphereLights[0].skyColor*
          (1.-directVisibility)*(.38-.21*rdWater);
      #endif
      float aspBreak = mix(mix(1.1, 1.0, uRoadMix), 0.45, smoothstep(0.4, 0.78, roughnessFactor));
      reflectedLight.directSpecular *= mix(0.6, 0.4, uRoadMix) * aspBreak;
      // the low sun's lobe saturates to a flat white sheet: compress its bright end hard
      float aspD = dot(reflectedLight.directSpecular, vec3(0.3, 0.59, 0.11));
      reflectedLight.directSpecular *= 1.0 / (1.0 + max(aspD - 0.12, 0.0) * 5.0);
      // soft-compress only the bright end of the sky reflection (the low sun), keep the dim wet gloss
      float aspL = dot(reflectedLight.indirectSpecular, vec3(0.3, 0.59, 0.11));
      reflectedLight.indirectSpecular *= aspBreak / (1.0 + max(aspL - 0.3, 0.0) * 2.2);
      // the graphite deck under a bright daytime sky: keep reflections, not a white sheet
      reflectedLight.indirectSpecular *= mix(0.23 + rdWater*0.64, 0.55, uRoadMix);
      // wet asphalt mirrors the sky as a grey sheen, not a blue one (the deck reads neutral graphite)
      reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, vec3(dot(reflectedLight.indirectSpecular, vec3(0.3, 0.59, 0.11))), 0.12 + 0.38 * uRoadMix);
      #if NUM_DIR_LIGHTS > 0
      {
        // the low sun's reflection streak: on a road it stretches toward the viewer, so match the
        // reflected ray to the sun horizontally (tight) and let it run below the sun (loose)
        vec3 Ls = directionalLights[0].direction;
        vec3 Rv = reflect(-normalize(vViewPosition), normalize(normal));
        if (Ls.z < -0.05 && Rv.z < -0.05) {
          float sx = Ls.x / -Ls.z;
          float sy = Ls.y / -Ls.z;
          float tx = Rv.x / -Rv.z;
          float ty = Rv.y / -Rv.z;
          float below = sy - ty;
          float wdt = 0.019 + 0.070 * max(below, 0.0);
          float dx = (tx - sx) / wdt;
          float streak = exp(-dx*dx) * exp(-below*below*19.);
          streak *= clamp(.69 + aggregate*1.64, .085, 1.64);
          float distanceFalloff=1.0-0.56*smoothstep(27.,100.,length(vViewPosition));
          reflectedLight.directSpecular += directionalLights[0].color * streak * mix(0.032+0.196*rdWater, 0.07, uRoadMix) * aspBreak*distanceFalloff*directVisibility;
        }
      }
      #endif
      #ifdef USE_FOG
      {
        // Damp compressed tracks return more horizon light. A dry shoulder
        // reflects less sky, even at grazing incidence.
        float gz = pow(1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0), 5.0);
        float sheen=.046+.055*rdWater+.023*rdTrack-.017*wearBands.y+.022*wearBands.x;
        reflectedLight.indirectSpecular += fogColor * gz * mix(sheen, 0.12, uRoadMix) * aspBreak;
      }
      #endif`,
    );
  };
  M.asphalt.customProgramCacheKey = () => 'asphaltSpec22';
  // lift the albedo past 1: the shaded half of the road reads as grey asphalt rather than a black void
  M.asphalt.color.setScalar(1.45); M.asphaltAlt = M.asphalt.clone(); M.asphaltAlt.onBeforeCompile = M.asphalt.onBeforeCompile;
  M.asphaltAlt.customProgramCacheKey = M.asphalt.customProgramCacheKey; M.asphaltAlt.polygonOffsetFactor = -2; M.asphaltAlt.polygonOffsetUnits = -4;
  M.shoulder = new THREE.MeshStandardMaterial({
    color: 0x52514e, roughness: .82, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  // Compacted aggregate along the verge. Both ribbons use four metres per UV.
  M.shoulder.onBeforeCompile = sh => {
    sh.uniforms.vergeStone={value:asphaltT.map};
    sh.vertexShader = 'varying vec2 vVerge;\n'+sh.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\nvVerge=uv*4.;');
    sh.fragmentShader = 'varying vec2 vVerge; uniform sampler2D vergeStone;\n'+aggregateGLSL+sh.fragmentShader
      .replace('#include <shadowmap_pars_fragment>',roadShadowChunk)
      .replace('#include <map_fragment>', `
        vec2 gravel=crushedStone(vVerge*.37);
        // Keep the short axis resolved when a grazing pixel spans many stones.
        float sand=texture2D(vergeStone,vVerge*vec2(.146,.107)).g;
        float mineral=.20*gravel.x+.54*gravel.y+clamp((sand-.022)*31.,-.36,.36);
        float width=max(.001,fwidth(vVerge.y));
        float joint=abs(mod(vVerge.y+2.5,5.)-2.5);
        float seam=clamp((.009-joint)/width+.5,0.,1.)*min(1.,.018/width);
        diffuseColor.rgb*=(1.+mineral)*(1.-.61*seam);
      `).replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor=clamp(roughnessFactor-.26*mineral,.59,.98);
      `);
  };
  M.shoulder.customProgramCacheKey = () => 'compactedVerge1';
  M.marking = new THREE.MeshStandardMaterial({
    color: 0xcacdc8, roughnessMap: asphaltT.roughnessMap, normalMap: asphaltT.normalMap, normalScale: new THREE.Vector2(0.09,0.09), vertexColors: true, roughness: 0.74,
    metalness: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  });
  // The thermoplastic follows the same aggregate as the base course.
  M.marking.onBeforeCompile = sh => {
    sh.uniforms.chips={value:asphaltT.map};
    sh.fragmentShader=aggregateGLSL+'uniform sampler2D chips;\n'+sh.fragmentShader.replace('#include <shadowmap_pars_fragment>',roadShadowChunk);
    sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      vec2 markUv=vRoughnessMapUv;
      vec2 grain = crushedStone(markUv*7.);
      diffuseColor.rgb *= 1. + .097*grain.x + .085*grain.y;
      float abrasion=texture2D(roughnessMap,markUv*vec2(4.9,2.5)).g;
      float chip=texture2D(chips,markUv*vec2(2.93,3.72)).g;
      float wear=smoothstep(.026,.046,chip + (.41-abrasion)*.081 + .023*grain.y);
      float near=1.-smoothstep(10.,45.,length(vViewPosition));
      diffuseColor.rgb *= mix(.96,(.52+.41*abrasion)*(1.-.87*wear),near);
      totalEmissiveRadiance += diffuseColor.rgb*0.14*smoothstep(25.,75.,length(vViewPosition));
      roughnessFactor += 0.16;
    `);
  };
  // Brushed-aluminium beam with galvanized uprights and amber safety reflectors.
  M.rail = new THREE.MeshStandardMaterial({ color: 0xc8d4df, map: galv, roughnessMap: galvR, metalness: 0.79, roughness: 0.52, envMapIntensity: 1.27 });
  M.post = new THREE.MeshStandardMaterial({ color: 0x838a92, metalness: 0.62, roughness: 0.48 });
  M.railLed = new THREE.MeshStandardMaterial({ color:0xff9b2d, emissive:0xff6b0b, emissiveIntensity:0.6, roughness:0.28 }); M.railLed.userData.noWear = true;
  M.concrete = new THREE.MeshStandardMaterial({ color: 0xc8c2b8, map: concreteMap, roughness: 0.85, metalness: 0 });
  M.tunnel = new THREE.MeshStandardMaterial({ color: 0x9a9894, map: concreteMap, vertexColors: true, roughness: 0.75, metalness: 0, envMapIntensity: 0.2, side: THREE.FrontSide });
  M.tunnelLight = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffc27a, emissiveIntensity: 2.2 });
  M.terrain = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, map: terrainDetail, bumpMap: terrainBump, bumpScale: 0.94, roughness: 0.92, metalness: 0 });
  // ground textures: grass / sand on the flats, triplanar fractured rock on slopes, blended per biome and by height
  M.terrain.customProgramCacheKey = () => 'terrainTex12';
  M.terrain.onBeforeCompile = (sh) => {
    const TT = getTerrainTextures(); // The terrain worker can run while geometry is being built.
    sh.uniforms.tGrass = { value: TT.grass }; sh.uniforms.tSand = { value: TT.sand }; sh.uniforms.tRock = { value: TT.rock }; sh.uniforms.tMacro = { value: TT.macro };
    sh.vertexShader = sh.vertexShader .replace('#include <common>', '#include <common>\nvarying vec3 vTWp;\nattribute vec3 tmix;\nvarying vec3 vTMix;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTWp = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTMix = tmix;');
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <common>',
      '#include <common>\nvarying vec3 vTWp;\nvarying vec3 vTMix;\nuniform sampler2D tGrass;\nuniform sampler2D tSand;\nuniform sampler2D tRock;\nuniform sampler2D tMacro;\nfloat gTH = 0.0;\nfloat gBumpK = 1.0;',
    );
    // bump from the blended ground height computed in map_fragment (runs before normal_fragment_maps)
    const bpf = THREE.ShaderChunk.bumpmap_pars_fragment.replace(
      /vec2 dHdxy_fwd\(\) \{[\s\S]*?return vec2\( dBx, dBy \);\s*\}/,
      'vec2 dHdxy_fwd() { return clamp(vec2(dFdx(gTH), dFdy(gTH)) * bumpScale * gBumpK, vec2(-0.12), vec2(0.12)); }',
    );
    if (bpf === THREE.ShaderChunk.bumpmap_pars_fragment) console.warn('terrain: bump override not applied');
    sh.fragmentShader = sh.fragmentShader.replace('#include <bumpmap_pars_fragment>', bpf);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
        vec3 wN = inverseTransformDirection(normalize(vNormal), viewMatrix);
        float flatness = smoothstep(0.5, 0.85, abs(wN.y));
        float vDist = length(vViewPosition);
        vec2 gp = vTWp.xz;
        // ground: grass and sand, each from two scales of its tile
        vec4 g1 = texture2D(tGrass, gp / 4.0);
        vec2 slopeUV=mat2(.8,-.6,.6,.8)*gp+vTWp.y*vec2(.36,.45);
        vec4 g2 = texture2D(tGrass, slopeUV / 10.8 + vec2(.37,.61));
        vec4 s1 = texture2D(tSand, gp / 3.7);
        vec4 s2 = texture2D(tSand, gp / 14.0 + vec2(0.21, 0.43));
        vec3 grassC = g1.rgb * 2.0 * mix(vec3(1.0), g2.rgb * 2.0, 0.5);
        vec3 sandC = s1.rgb * 2.0 * mix(vec3(1.0), s2.rgb * 2.0, 0.5);
        // wind ripples only on near-level sand: on slopes they read as diagonal smears
        float ripK = smoothstep(0.93, 0.985, abs(wN.y));
        sandC = mix(vec3(1.0) + (sandC - vec3(1.0)) * 0.35, sandC, ripK);
        float sandW = clamp(vTMix.x, 0.0, 1.0);
        vec3 groundC = mix(grassC, sandC, sandW);
        float groundH = mix(g1.a * 0.7 + g2.a * 0.3, s1.a * 0.7 + s2.a * 0.3, sandW);
        // rock: full triplanar, 6 m plates with a 23 m macro layer
        vec3 bw = pow(abs(wN), vec3(4.0));
        bw /= bw.x + bw.y + bw.z + 1e-4;
        vec4 rA = texture2D(tRock, vTWp.zy / 6.0) * bw.x + texture2D(tRock, vTWp.xz / 6.0) * bw.y + texture2D(tRock, vTWp.xy / 6.0) * bw.z;
        vec4 rB = texture2D(tRock, vTWp.zy / 23.0 + 0.3) * bw.x + texture2D(tRock, vTWp.xz / 23.0 + 0.3) * bw.y + texture2D(tRock, vTWp.xy / 23.0 + 0.3) * bw.z;
        // broad 70 m plates; the 6 m detail fades out with distance (at grazing views it only filters into streaks)
        vec4 rC = texture2D(tRock, vTWp.zy / 70.0 + 0.7) * bw.x + texture2D(tRock, vTWp.xz / 70.0 + 0.7) * bw.y + texture2D(tRock, vTWp.xy / 70.0 + 0.7) * bw.z;
        float rFar = smoothstep(25.0, 90.0, vDist);
        rA = mix(rA, vec4(0.5), rFar * 0.85);
        vec3 rockC = rA.rgb * 2.0 * mix(vec3(1.0), rB.rgb * 2.0, 0.9) * mix(vec3(1.0), rC.rgb * 2.0, 0.9);
        float rockH = rA.a * 0.5 + rB.a * 0.3 + rC.a * 0.2;
        // desert rock shows layered red strata
        float warp = texture2D(map, vTWp.xz * 0.0007 + vec2(0.3, 0.6)).g + 0.5 * texture2D(map, vTWp.xz * 0.0019 + vec2(0.1, 0.2)).r;
        // irregular layer thickness: a slow height-dependent stretch so the terraces don't repeat like corrugation
        float lw = texture2D(map, vec2(vTWp.y * 0.011, 0.37)).g;
        float layer = vTWp.y / 4.2 + warp * 1.1 + lw * 1.2;
        // analytic stripes have no mipmaps: fade each term once it gets finer than a few pixels (else it aliases into streaks)
        float lfw = fwidth(layer);
        float band = 0.5 + 0.38 * sin(layer * 6.2832) * (1.0 - smoothstep(0.12, 0.35, lfw)) + 0.12 * sin(layer * 17.0) * (1.0 - smoothstep(0.03, 0.1, lfw));
        vec3 strataTint = mix(vec3(1.12, 0.86, 0.72), vec3(1.0, 0.98, 0.92), smoothstep(0.35, 0.75, band));
        // crisp terraces: each 4.2 m layer has a pale cap, a dark undercut ledge and a soft body (antialiased with fwidth)
        float lf = fract(layer);
        float aa = max(lfw, 0.015);
        float cap = smoothstep(0.0, aa * 1.5, lf) * (1.0 - smoothstep(0.16, 0.16 + aa * 2.0, lf));
        float undercut = smoothstep(0.82, 0.82 + aa * 2.0, lf);
        // ledges come and go along their length (erosion), and their strength varies layer to layer
        float lid = floor(layer);
        float hz2 = mix(vTWp.x, vTWp.z, step(bw.z, bw.x));
        float ledgeK = smoothstep(0.35, 0.6, texture2D(map, vec2(hz2 * 0.006 + lid * 0.137, lid * 0.071)).r) * (0.55 + 0.45 * fract(sin(lid * 12.9898) * 43758.5453));
        float terrace = (1.0 + 0.32 * cap * ledgeK - 0.38 * undercut * ledgeK);
        terrace = mix(1.0, terrace, 1.0 - smoothstep(0.25, 0.6, lfw));
        rockC *= mix(vec3(1.0), vec3(0.6 + 0.75 * band) * strataTint * terrace, vTMix.y * 0.9);
        // rock on steep ground and on desert slopes; height-blended so it breaks through in crisp patches
        // large-scale breakup: dirt patches, clumps, dry patches, rock outcrops
        vec4 m1 = texture2D(tMacro, gp / 45.0);
        vec4 m2 = texture2D(tMacro, gp / 160.0 + vec2(0.5, 0.27));
        float dryGround = vTMix.y * (1.0 - smoothstep(0.93, 0.99, abs(wN.y)));
        float steepBase = max(1.0 - flatness, dryGround);
        float outcrop = max(m1.a, m2.a * 0.8) * (1.0 - sandW * (1.0 - vTMix.y)) * smoothstep(0.6, 0.98, 1.0 - abs(wN.y) + 0.65);
        float rockW = smoothstep(0.35, 0.65, steepBase + (rockH - groundH) * 0.35 + outcrop * 0.7);
        vec3 detail = mix(groundC, rockC, rockW);
        float nearK = 1.0 - smoothstep(18.0, 101.0, vDist);
        detail = mix(vec3(1.0), detail, 0.45 + 0.48 * nearK);
        // macro relief (clumps, outcrops) keeps shading structure on distant hillsides
        float macroH = m1.g * 0.8 + m2.g * 1.6 + (m1.a + m2.a) * 0.8;
        gTH = mix(groundH, rockH, rockW) * nearK + macroH * 0.9;
        gBumpK = (0.18 + 0.52 * nearK) * mix(0.58, 1.0, rockW);
        // grassland: bare dirt patches, darker clumps, dry straw patches
        float grassK = (1.0 - sandW) * (1.0 - rockW);
        float dirtM = smoothstep(0.62, 0.72, m1.r * 0.55 + m2.r * 0.45);
        float clumpM = smoothstep(0.32, 0.68, m1.g * 0.6 + m2.g * 0.4);
        float dryM = smoothstep(0.48, 0.66, m2.b * 0.7 + m1.b * 0.3);
        detail *= mix(vec3(1.0), vec3(1.25, 0.95, 0.7), dirtM * grassK * 0.6);
        // clumps vary in hue (deep green to sunlit yellow-green), not just darkness
        detail *= mix(vec3(1.0), mix(vec3(.59, 1.01, .78), vec3(1.13, 1.30, .84), clumpM), (1.0 - rockW) * (1.0 - sandW) * 0.9);
        detail *= mix(1.0, 0.8 + 0.4 * clumpM, (1.0 - rockW) * sandW * 0.8);
        detail *= mix(vec3(1.0), vec3(1.22, 1.17, 0.62), dryM * grassK * (1.0 - vTMix.z * 0.6) * 0.8);
        // Resolve tussocks from the existing mip-filtered blades.
        // Distance and soil weights keep sand, rock and the horizon quiet.
        float middle=smoothstep(18.,54.,vDist)*(1.-smoothstep(128.,270.,vDist));
        float tuft=clamp((g1.a-.63)*.67+(g2.a-.63)*.92,-.40,.36);
        detail*=1.+grassK*(middle*tuft+nearK*clamp((g1.a-g2.a)*.37,-.13,.15));
        gTH+=middle*grassK*(g2.a-.63)*.42;
        // erosion gullies running down slopes: dark runnels a few metres apart, meandering, broken up along their length
        {
          float sideX = step(bw.z, bw.x);
          float hzc = mix(vTWp.x, vTWp.z, sideX);
          vec4 gq = texture2D(tMacro, vec2(hzc / 9.0, vTWp.y / 55.0));
          vec4 gq2 = texture2D(tMacro, vec2(hzc / 23.0 + 0.4, vTWp.y / 90.0));
          float gully = smoothstep(0.54, 0.68, gq.g * 0.65 + gq2.r * 0.35) * smoothstep(0.3, 0.55, gq2.b + 0.15);
          float slopeK = (1.0 - flatness) * (1.0 - sandW * (1.0 - vTMix.y));
          detail *= mix(1.0, 0.5, gully * slopeK * (0.6 + 0.4 * vTMix.y));
          gTH -= gully * slopeK * 1.2;
        }
        // desert: dark varnish and pale drift patches
        // very large light/dark mottling (~400 m) so distant hillsides are not one flat sheet
        float mFar = texture2D(tMacro, gp / 420.0 + vec2(0.13, 0.71)).g;
        detail *= mix(1.0, 0.7 + 0.6 * smoothstep(0.3, 0.7, mFar), (1.0 - sandW) * 0.85);
        float desK = vTMix.y;
        detail *= mix(1.0, 0.7 + 0.6 * smoothstep(0.3, 0.7, m1.r * 0.6 + m2.b * 0.4), desK * 0.9);
        // macro tone patches from the old grey noise map
        vec4 tM = texture2D(map, vMapUv * 0.071 + vec2(0.37, 0.11));
        vec4 tN = texture2D(map, vMapUv * 0.023 + vec2(0.71, 0.53));
        diffuseColor.rgb *= detail * 0.5 * (0.7 + 0.5 * tM.g);
        float lush = smoothstep(0.5, 0.64, tN.g) * (1.0 - sandW);
        float dry = smoothstep(0.52, 0.68, tM.r) * (1.0 - lush);
        float flatK = 1.0 - rockW;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.78, 1.12, 0.72), lush * flatK);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.22, 1.1, 0.9), dry * flatK);
        // Close turf is shaded by the blade layer.
        {
          float gK = (1.0 - sandW) * (1.0 - rockW);
          float gl = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(gl), diffuseColor.rgb, 1.18) * (.78-.28*nearK), gK);
          diffuseColor.rgb = max(diffuseColor.rgb, vec3(0.0));
        }
      #endif`,
    );
  };
  M.water = new THREE.MeshStandardMaterial({
    color: 0x0a1c34, roughness: 0.34, metalness: 0.0, normalMap: waterNormal, normalScale: new THREE.Vector2(0.029, 0.021), envMapIntensity: 0.74,
  });
  M.water.userData.noWear=true;
  M.water.userData.bayMap={value:null};
  M.water.userData.bayStrength={value:0};
  M.water.userData.seaTime={value:0};
  M.water.onBeforeCompile = sh => {
    const {bayMap,bayStrength,seaTime}=M.water.userData;
    Object.assign(sh.uniforms,{bayMap,bayStrength,seaTime});
    const varyings='\nvarying vec4 seaClip; varying vec2 seaXZ;\n';
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>'+varyings)
      .replace('#include <project_vertex>',`
        #include <project_vertex>
        seaClip=gl_Position;
        seaXZ=(modelMatrix*vec4(transformed,1.)).xz;
      `);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>','#include <common>'+varyings+
      `uniform sampler2D bayMap; uniform float bayStrength; uniform float seaTime;
       float swellHash(vec2 p) {
         vec3 t=fract(p.xyx*vec3(.1031,.0973,.1099));
         t+=dot(t,t.yzx+33.33);
         return fract((t.x+t.y)*t.z);
       }
       float swell(vec2 p) {
         vec2 i=floor(p),f=fract(p);
         f=f*f*(3.-2.*f);
         return 2.*mix(mix(swellHash(i),swellHash(i+vec2(1,0)),f.x),
                   mix(swellHash(i+vec2(0,1)),swellHash(i+1.),f.x),f.y)-1.;
       }`)
      .replace('#include <fog_fragment>',`
      #ifdef USE_FOG
        float waterFog = 1.0-exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor*vec3(0.39,0.78,0.95),waterFog);
      #endif
      if(bayStrength>0.01){
        vec2 uv=seaClip.xy/seaClip.w*0.5+0.5;
        // Three crossing wind fields in metres. Integrate the smallest waves
        // into a smooth distant reflection as the viewing angle flattens.
        vec2 p=mat2(.89,.456,-.456,.89)*seaXZ;
        float broad=swell(p*vec2(.018,.025)+seaTime*vec2(-.082,.035));
        vec2 chop=p*vec2(.048,.116)+seaTime*vec2(.08,-.44);
        vec2 fine=seaXZ*vec2(.122,.311)+seaTime*vec2(-.29,.61);
        float wave=.47*broad+.85*swell(chop+broad)/(1.+.42*length(fwidth(chop)));
        float ripple=swell(fine+vec2(broad,wave)*.72)/(1.+.25*length(fwidth(fine)));
        // Resolve distant capillary waves in angular space. Shore-facing
        // crests break up the vertically stretched silhouettes of buildings.
        vec2 slant=normalize(vec3(seaXZ.x-cameraPosition.x,-cameraPosition.y,
                                  seaXZ.y-cameraPosition.z)).xy;
        vec2 ridge=slant*vec2(84.,345.);
        float crest=swell(ridge+vec2(1.3*wave,2.6*broad+seaTime*.68));
        float cap=swell(ridge*1.83+vec2(.27*seaTime,2.*crest-.83*seaTime));
        float bend=crest*.65+cap*.42+ripple*.58;
        float backwash=swell(slant*vec2(53.,198.)+vec2(crest,seaTime*.41)+broad);
        uv+=vec2(.004*wave+.017*bend+.014*backwash,.009*wave+.019*bend);
        vec4 reflected=texture2D(bayMap,uv);
        vec3 depthTint=mix(vec3(.015,.187,.236),vec3(.123,.252,.383),smoothstep(70.,450.,seaClip.w));
        vec3 water=mix(gl_FragColor.rgb*vec3(.35,.74,.93),depthTint,.55);
        water*=1.0+.093*wave+.18*bend;
        float fade=.52*smoothstep(70.,620.,seaClip.w)*(.78+.22*backwash);
        water=water*(1.-fade*reflected.a)+reflected.rgb*vec3(.79,.88,.93)*fade;
        water+=vec3(.36,.5,.57)*smoothstep(.3,.85,bend)*(.46+.32*wave);
        gl_FragColor.rgb=mix(gl_FragColor.rgb,water,bayStrength);
      }
    `);
  };
  M.waterNormal = waterNormal; M.signBack = new THREE.MeshStandardMaterial({ color: 0x55595c, metalness: 0.5, roughness: 0.5 });
  M.chevron = null; // created lazily by signs module
  // These surfaces already evaluate wear in road coordinates. Global dust
  // would deposit a second layer unrelated to the tyre paths and drainage.
  for (const k of ['asphalt','asphaltAlt','shoulder','marking']) M[k].userData.noWear = true;
  for(const k of ['asphalt','asphaltAlt','marking','shoulder']) receiveHeadlights(M[k],true);
  for(const k of ['post','rail','concrete']) receiveHeadlights(M[k]);
  bindGroundShadow(M.marking);
  bindGroundShadow(M.shoulder);
  for (const k of ['asphalt', 'asphaltAlt']) addCarReflection(M[k]);
  _cache = M;
  return M;
}

export function makeSignTexture(lines, opts = {}) {  // Canvas-text sign texture helper
  const w = opts.w || 512, h = opts.h || 256, c = canvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = opts.bg || '#1d5a3a'; ctx.fillRect(0, 0, w, h); ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, w - 20, h - 20); ctx.fillStyle = opts.fg || '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const n = lines.length;
  lines.forEach((ln, i) => {
    const size = ln.size || (i === 0 ? 82 : 46); ctx.font = `${ln.bold === false ? 500 : 700} ${size}px "Noto Sans SC","Microsoft YaHei","PingFang SC",system-ui,sans-serif`;
    ctx.fillText(ln.text, w / 2, (h * (i + 0.5)) / n + (ln.dy || 0));
  });
  const t = canvasTexture(c, true, 4);
  return t;
}
