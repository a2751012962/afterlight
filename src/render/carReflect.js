import { bindGroundShadow } from './groundLight.js';
// Reflect local geometry at the drawing buffer's native resolution. The film
// controls reflection strength without mixing neighbouring pixels.
import * as THREE from 'three';

export const CAR_LAYER = 5;
export const CARREFL_U = { uCarRT: { value: null }, uCarTM: { value: new THREE.Matrix4() }, uCarPlane: { value: new THREE.Vector4(0, 1, 0, -1e5) }, uCarK: { value: 0 } };

const _n = new THREE.Vector3(), _p = new THREE.Vector3(), _camPos = new THREE.Vector3(), _view = new THREE.Vector3();
const _target = new THREE.Vector3(), _look = new THREE.Vector3(), _rot = new THREE.Matrix4(), _clear = new THREE.Color();

export class CarReflection {
  constructor() {
    this.rt = new THREE.WebGLRenderTarget(16, 16, {
      type: THREE.HalfFloatType, depthBuffer:true, generateMipmaps:false, minFilter:THREE.LinearFilter,
    });
    this.size=new THREE.Vector2();
    this.cam = new THREE.PerspectiveCamera(); this.cam.layers.set(CAR_LAYER); CARREFL_U.uCarRT.value = this.rt.texture; this.lightClock = 0;
  }
  update(renderer, scene, camera, root, k) {  // k: 0..1 strength (0 skips the pass entirely)
    CARREFL_U.uCarK.value = 0; if (!(k > 0.001) || !root.visible) return;
    // the car's meshes (not its contact-shadow blob) and every light go on the reflection layer
    if (this.car !== root) {
      this.car = root;
      root.traverse(o => { if (o.userData.noRefl) o.layers.disable(CAR_LAYER); else o.layers.enable(CAR_LAYER); });
    }
    if (--this.lightClock <= 0) { this.lightClock = 90; scene.traverse((o) => { if (o.isLight) o.layers.enable(CAR_LAYER); }); }
    const {x:w,y:h}=renderer.getDrawingBufferSize(this.size);
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    // mirror plane: through the car's ground contact point, normal = the car's up axis
    _p.setFromMatrixPosition(root.matrixWorld); _n.set(0, 1, 0).transformDirection(root.matrixWorld);
    _camPos.setFromMatrixPosition(camera.matrixWorld); _view.subVectors(_p, _camPos); if (_view.dot(_n) > 0) return; // camera under the plane
    _view.reflect(_n).negate().add(_p); _rot.extractRotation(camera.matrixWorld); _look.set(0, 0, -1).applyMatrix4(_rot).add(_camPos);
    _target.subVectors(_p, _look).reflect(_n).negate().add(_p); const c = this.cam; c.position.copy(_view); c.up.set(0, 1, 0).applyMatrix4(_rot).reflect(_n);
    c.lookAt(_target); c.near = camera.near; c.far = camera.far; c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix); c.projectionMatrixInverse.copy(camera.projectionMatrixInverse); const tm = CARREFL_U.uCarTM.value;
    tm.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1); tm.multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    CARREFL_U.uCarPlane.value.set(_n.x, _n.y, _n.z, _n.dot(_p));
    // render: no background, no shadow-map refresh, transparent clear
    const prevTarget = renderer.getRenderTarget(), prevBg = scene.background, prevShadow = renderer.shadowMap.autoUpdate, prevAlpha = renderer.getClearAlpha();
    renderer.getClearColor(_clear); scene.background = null; renderer.shadowMap.autoUpdate = false; renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.rt); renderer.render(scene, c); renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(_clear, prevAlpha); renderer.shadowMap.autoUpdate = prevShadow; scene.background = prevBg; CARREFL_U.uCarK.value = k;
  }
}
// Chain the reflection lookup onto a Standard/Physical material (keeps any existing patch). gain scales how strongly this surface mirrors the car.
export function addCarReflection(mat, gain = 1) {
  if (mat.userData.carRefl) return mat;
  mat.userData.carRefl = true; const prev = mat.onBeforeCompile; const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    Object.assign(sh.uniforms, CARREFL_U); sh.uniforms.uCarGain = { value: gain };
    sh.vertexShader = sh.vertexShader .replace('#include <common>', '#include <common>\nuniform mat4 uCarTM; uniform vec4 uCarPlane; varying vec4 vCarUv; varying float vCarD;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          vec4 cw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            cw = instanceMatrix * cw;
          #endif
          cw = modelMatrix * cw;
          vCarUv = uCarTM * cw;
          vCarD = dot(uCarPlane.xyz, cw.xyz) - uCarPlane.w;
        }`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec4 uCarPlane; uniform sampler2D uCarRT; uniform float uCarK; uniform float uCarGain; varying vec4 vCarUv; varying float vCarD;',
      )
      .replace(
        '#include <aomap_fragment>',
        `{
          float kd = uCarK * uCarGain * (1.0 - smoothstep(0.35, 1.6, abs(vCarD)));
          if (kd > 0.001 && vCarUv.w > 0.0) {
            vec2 cuv = vCarUv.xy / vCarUv.w;
            float rg = clamp(material.roughness, 0.0, 1.0);
            float dry=smoothstep(.095,.54,rg);
            vec2 tilt=(normal-normalize(mat3(viewMatrix)*uCarPlane.xyz)).xy;
            #ifdef NEON_DECK
              // A continuous clear film spans the scratches in the metal below.
              cuv+=tilt*vec2(.004,.007);
            #else
              cuv+=tilt*vec2(.038,.053);
            #endif
            vec4 acc=texture2D(uCarRT,cuv);
            vec2 inb = smoothstep(vec2(0.),vec2(.018),min(cuv,1.-cuv));
            // A continuous low sheen under the tyre paths links patches of
            // reflected bodywork. Leave the polished bridge deck intact.
            #ifdef NEON_DECK
              float spread=smoothstep(.19,.69,rg);
              float a=acc.a*inb.x*inb.y*kd*mix(.91,.38,spread);
            #else
            float spread=smoothstep(.105,.214,rg);
            float film=mix(1.,.42,spread);
            float a = acc.a * inb.x * inb.y * kd * mix(film,.154,dry);
            #endif
            if (a > 0.001) {
              a = min(a, 0.94);
              vec3 carCol = acc.rgb / max(acc.a, 1e-3);
              // Coarse asphalt spreads intense rim glints across the microfacets.
              float light=dot(carCol,vec3(.21,.72,.07));
              float fr = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 5.0);
              #ifdef NEON_DECK
              // Replace the sky under reflected objects, including the
              // clearcoat layer. Compress only bright emitters.
              clearcoatSpecularIndirect*=1.-a;
              float f=mix(.36,.82,fr)/(1.+1.6*light);
              // Keep the narrow reflected white LED cores above grey bodywork.
              float white=min(carCol.r,min(carCol.g,carCol.b));
              f=mix(f,mix(.46,.88,fr)/(1.+.42*light),smoothstep(.62,2.3,white));
              #else
              carCol=mix(carCol,vec3(light),.41*spread)/(1.+dry*light*.72);
              float f = mix(0.38, .94, fr) * mix(1.0, 0.57, rg);
              #endif
              reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, carCol * f, a);
              reflectedLight.directSpecular *= 1.0-a*0.8;
            } else if (acc.a < 0.001) {
              // Additive exhaust carries radiance even over an empty alpha channel.
              reflectedLight.indirectSpecular += acc.rgb * kd * 0.38 * inb.x * inb.y;
            }
          }
        }
        #include <aomap_fragment>`,
      )
      // a low sun glinting off the glossy deck reaches 10+ in HDR and bloomed into a white wall across the screen: keep the glint, cap how hot it gets
      .replace('#include <opaque_fragment>', 'outgoingLight = min(outgoingLight, vec3(1.7));\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '|carRefl6'; mat.needsUpdate = true;
  return bindGroundShadow(mat);
}
