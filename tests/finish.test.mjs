import { cockpit, cockpitGeometry } from '../src/car/cockpit.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { MeshPhysicalMaterial, ShaderLib } from 'three';
import { addPaintFlakes } from '../src/car/carModel.js';
import finish from '../src/car/finish.json' with { type: 'json' };

test('paint grain follows the body and leaves clearcoat normals alone', () => {
  const material = new MeshPhysicalMaterial(finish.paint);
  addPaintFlakes(material);
  const shader = {...ShaderLib.physical, uniforms:{}};
  material.onBeforeCompile(shader);
  assert.match(shader.vertexShader,/panelAxis\s*=\s*normalMatrix/);
  assert.match(shader.fragmentShader,/cross\(panelAxis,\s*normal\)/);
  assert.ok(shader.fragmentShader.includes('#include <clearcoat_normal_fragment_begin>'));
  const film = shader.fragmentShader.indexOf('roughnessFactor += .11*film');
  assert.ok(film > 0 && film < shader.fragmentShader.indexOf('#include <lights_physical_fragment>'));
});

test('base, clear coat and rubber maintain their roughness order even with road film', () => {
  const {glass, paint, tyre, rim} = finish;
  assert.ok(1 < glass.ior && glass.ior < 2 && glass.metalness === 0);
  assert.ok(tyre.metalness === 0 && rim.metalness > paint.metalness);
  assert.ok(paint.clearcoatRoughness < paint.roughness && paint.roughness + .11 < tyre.roughness);
  assert.ok(paint.roughness + .11 + .45 <= 1);
});

test('two-seat interior stays inside the roof and batches to one shared mesh', () => {
  const mat = new MeshPhysicalMaterial({vertexColors:true});
  const a = cockpit(mat), b = cockpit(mat);
  assert.equal(a.geometry, b.geometry);
  assert.ok(a.userData.shared && a.userData.noRefl);
  const g = cockpitGeometry(), {min, max} = g.boundingBox;
  assert.ok(min.x >= -.6 && max.x <= .6 && max.y < 1.09 && min.y > .37);
  assert.ok(g.attributes.position.count / 3 < 4000);
  assert.ok(g.attributes.color.count === g.attributes.position.count);
  const headrests = new Set();
  for (let i=0; i<g.attributes.position.count; i++) {
    const p=g.attributes.position;
    if (p.getY(i)>1.0) headrests.add(Math.sign(p.getX(i)));
  }
  assert.deepEqual(headrests,new Set([-1,1]));
  assert.equal(g.groups.length,0);
});
