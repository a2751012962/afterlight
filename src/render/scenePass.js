import * as THREE from 'three';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { createOutputPass } from './speedfx.js';
import { Scattering } from './scattering.js';
// Resolve MSAA once and tone-map directly into the buffer read by the detail pass.
export class ScenePass extends RenderPass {
  constructor(scene, camera, samples) {
    super(scene, camera);
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.quality = 'high';
    this.scattering = new Scattering();
    this.output = createOutputPass();
    this.output.uniforms.airLight.value = this.scattering.target.texture;
    this.output.uniforms.lightGlow.value = this.scattering.glow.texture;
    this.output.uniforms.sceneDepth.value = this.target.depthTexture;
  }
  setSize(width, height) {
    this.target.setSize(width, height);
    this.scattering.setSize(width, height, this.quality);
  }
  setSamples(samples, quality = this.quality) {
    this.quality = quality;
    this.scattering.setSize(this.target.width, this.target.height, quality);
    if (this.target.samples === samples) return;
    this.target.dispose();
    this.target.samples = samples;
  }
  render(renderer, writeBuffer, readBuffer) {
    super.render(renderer, writeBuffer, this.target);
    this.scattering.render(renderer, this.target, this.scene, this.camera);
    this.output.uniforms.invProjection.value = this.camera.projectionMatrixInverse;
    this.output.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    this.output.render(renderer, readBuffer, this.target);
  }
  dispose() { this.target.dispose(); this.scattering.dispose(); this.output.dispose(); }
}
