import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh, MeshStandardMaterial, MeshPhysicalMaterial, ShaderLib, Vector3 } from 'three';
import { addCarReflection } from '../src/render/carReflect.js';
import { bindGroundShadow, placeGroundShadow } from '../src/render/groundLight.js';
import { contactGeometry } from '../src/car/carModel.js';

function compile(mat,source) {
  const sh={...source,uniforms:{}};
  mat.onBeforeCompile(sh,{});
  assert.equal(sh.vertexShader.match(/varying vec3 vContact;/g)?.length,1);
  assert.equal(sh.fragmentShader.match(/groundTransmission\(vContact\)/g)?.length,1);
  assert.ok(sh.fragmentShader.includes('#include <aomap_fragment>'));
  assert.ok(sh.fragmentShader.includes('#include <opaque_fragment>'));
  return sh;
}

test('a banked car projects the same footprint across lane markings and reflective decks',()=>{
  const root=new Group(), contact=new Mesh();
  root.add(contact);
  root.position.set(-2815,37.7,15860);
  root.rotation.set(.31,-.84,1.42);
  root.updateMatrixWorld();
  const road=addCarReflection(new MeshPhysicalMaterial());
  const lane=bindGroundShadow(new MeshStandardMaterial());
  const deck=compile(road,ShaderLib.physical), line=compile(lane,ShaderLib.standard);
  assert.ok(deck.fragmentShader.includes('texture2D(uCarRT'));
  assert.equal(deck.uniforms.uRoadToCar,line.uniforms.uRoadToCar);
  const model={root,contact}, local=new Vector3(-.86,0,-1.34);
  const world=local.clone().applyMatrix4(root.matrixWorld);
  const lookup=()=>world.clone().applyMatrix4(deck.uniforms.uRoadToCar.value);
  placeGroundShadow(model,true);
  assert.ok(lookup().distanceTo(local)<1e-8);
  assert.equal(contact.material.visible,false);
  assert.equal(contact.visible,true);
  for(const mode of ['ramp','air','hidden']){
    root.visible=mode!=='hidden';
    contact.visible=mode!=='air';
    placeGroundShadow(model,mode!=='ramp');
    assert.ok(Math.abs(lookup().y)>1000);
    assert.equal(contact.material.visible,true);
    assert.equal(contact.visible,mode!=='air');
  }
});

test('the neon road follows rear LED power and clears the spill when the car leaves the surface',()=>{
  const deck=new MeshPhysicalMaterial();
  deck.defines.NEON_DECK=1;
  const shader=compile(addCarReflection(deck),ShaderLib.physical);
  const model={root:new Group(),contact:new Mesh(),mats:{tail:new MeshStandardMaterial({emissive:0xff0000,emissiveIntensity:3.5})}};
  const light=shader.uniforms.uTailRadiance.value;
  placeGroundShadow(model,true);
  assert.equal(light.r,3.5);
  model.mats.tail.emissiveIntensity=7;
  placeGroundShadow(model,true);
  assert.equal(light.r,7);
  model.contact.visible=false;
  placeGroundShadow(model,true);
  assert.equal(light.r,0);
  assert.ok(!compile(addCarReflection(new MeshStandardMaterial()),ShaderLib.standard).uniforms.uTailRadiance);
});

test('the fallback mesh clears both the 12 mm road paint and the 20 mm stunt deck',()=>{
  const geo=contactGeometry(),p=geo.attributes.position;
  for(let i=0;i<p.count;i++)assert.ok(p.getY(i)>.020 && p.getY(i)<.030);
});
