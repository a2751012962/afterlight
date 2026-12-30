import test from 'node:test';
import assert from 'node:assert/strict';
import {Group, MeshStandardMaterial, Mesh, MeshBasicMaterial, ShaderLib, Vector3, Raycaster, LinearMipmapLinearFilter} from 'three';
import {CarModel, sampleCoveredNormals, forgedRim} from '../src/car/carModel.js';
import {RoadNetwork} from '../src/world/roads.js';
import {buildTracks} from '../src/world/stunts.js';
import {PaintProbe,paintProbe,bindProbe} from '../src/render/paintProbe.js';
import {DirectionalLight, HemisphereLight, Scene} from 'three';

test('clearcoat and alloy use matching centroid normal declarations at MSAA silhouettes',()=>{
  for(const source of [ShaderLib.standard,ShaderLib.physical]){
    const sh={...source};
    sampleCoveredNormals(sh);
    for (const stage of [sh.vertexShader,sh.fragmentShader]) {
      assert.equal(stage.match(/centroid varying vec3 vNormal;/g)?.length,1);
    }
  }
});

function span(){
  const net=new RoadNetwork(), piece=net.stuntAt(16100);
  const z0=Math.floor(piece.z0/96)*96;
  const mats={},objects=[];
  for(const k of ['steel','rail','under','stunt','glass'])mats[k]=new MeshBasicMaterial();
  mats.steel.userData.probeType='truss';
  mats.rail.userData.probeType='guide';
  buildTracks(net,z0,z0+96,objects,mats);
  return {net,objects,z0,z1:z0+96,mats};
}

test('bridge trusses are capped, with six independent faces and outward normals',()=>{
  const {objects,mats}=span(), steel=objects.find(o=>o.mesh.material===mats.steel);
  const {position:p,normal:n}=steel.geo.attributes;
  assert.equal(p.count%24,0);
  assert.ok(p.count>24);
  const c=new Vector3(),v=new Vector3(),w=new Vector3();
  for(let i=0;i<p.count;i+=24){
    c.set(0,0,0);
    for(let j=0;j<24;j++)c.add(v.fromBufferAttribute(p,i+j));
    c.multiplyScalar(1/24);
    for(let j=0;j<24;j++){
      v.fromBufferAttribute(p,i+j).sub(c);
      w.fromBufferAttribute(n,i+j);
      assert.ok(w.dot(v)>.03,'outward normal '+(i+j));
    }
  }
});

test('a long span remains in the paint probe beyond its owning chunk',()=>{
  const ch=span(), {net,mats}=ch;
  const world={net,mats,chunks:new Map([[ch.z0,ch]])};
  assert.ok(ch.z1+65<16100);
  const probe=new PaintProbe(), seen=[];
  probe.camera.update=(_,scene)=>seen.push(...scene.children.map(o=>o.geometry));
  const r={getClearAlpha(){return 0},getClearColor(){},setClearColor(){}};
  const root={position:new Vector3(0,0,16100)};
  probe.update(r,world,root,true);
  const originals=ch.objects.filter(o=>o.mesh.material.userData.probeType);
  assert.equal(originals.length,2);
  assert.deepEqual(new Set(seen),new Set(originals.map(o=>o.geo)));
  assert.equal(probe.scene.children.length,0);
  probe.update(r,world,root,false);
  assert.equal(paintProbe.probeStrength.value,0);
  probe.update(r,world,{position:new Vector3(0,0,0)},true);
  assert.equal(seen.length,2);
  probe.rt.dispose();
});


test('the reflected W-beam keeps the rail geometry and follows changes in road lighting',()=>{
  const rail=new MeshStandardMaterial(), mesh=new Mesh(undefined,rail);
  const scene=new Scene(), sun=new DirectionalLight(0xffeecc,4), sky=new HemisphereLight(0xefffff,0x332211,1);
  scene.add(sun,sky,mesh);
  const world={scene,mats:{rail},net:{themeW:()=>0,stuntAt:()=>null},
    chunks:new Map([[0,{z0:0,z1:96,objects:[{mesh}]}]])};
  const probe=new PaintProbe(), root={position:new Vector3()}, seen=[];
  probe.camera.update=(_,sample)=>{
    assert.equal(sample.children.length,1);
    const projected=sample.children[0];
    assert.equal(projected.geometry,mesh.geometry);
    assert.notEqual(projected.material,rail);
    const {sunlight,skylight,roadLight,sunDir}=projected.material.uniforms;
    seen.push({projected,sun:sunlight.value.r,sky:skylight.value.b,
      ground:roadLight.value.r,direction:sunDir.value.clone()});
  };
  const renderer={getClearAlpha(){return 1},getClearColor(){},setClearColor(){}};
  try {
    probe.update(renderer,world,root,true);
    probe.update(renderer,world,root,true);
    root.position.z=3;
    sun.target.position.set(0,1,2);
    sun.intensity=2;
    sky.intensity=.25;
    probe.update(renderer,world,root,true);
    assert.equal(seen.length,2);
    assert.equal(seen[0].projected,seen[1].projected);
    assert.ok(seen[0].sun>0 && seen[0].sky>seen[0].ground && seen[0].ground>0);
    assert.equal(seen[0].sun,seen[1].sun*2);
    assert.equal(seen[0].sky,seen[1].sky*4);
    assert.equal(seen[0].ground,seen[1].ground*4);
    assert.equal(seen[1].direction.z,-1);
    assert.equal(probe.scene.children.length,0);
    assert.equal(mesh.parent,scene);
    assert.equal(mesh.material,rail);
  } finally {
    probe.rt.dispose();
    probe.beam?.dispose();
    rail.dispose();
    mesh.geometry.dispose();
  }
});

test('outside rays reach the machined rim at every angle and miss the brake aperture',()=>{
  const ray=new Raycaster();
  ray.ray.direction.set(-1,0,0);
  for (const width of [.255,.3]) {
    const g=forgedRim(width), mesh=new Mesh(g,new MeshBasicMaterial());
    assert.equal(g,forgedRim(width));
    assert.equal(g.attributes.color.count,g.attributes.position.count);
    assert.ok(g.index.count/3<2400);
    for(let i=0;i<48;i++){
      const a=(i+.137)*Math.PI/24;
      for(const r of [.213,.220,.231,.236,.24]){
        ray.ray.origin.set(.3,r*Math.cos(a),r*Math.sin(a));
        const hits=ray.intersectObject(mesh);
        if(r<.214 || r>.239)assert.equal(hits.length,0);
        else {
          assert.equal(hits.length,1);
          assert.ok(hits[0].face.normal.x>0);
        }
      }
    }
  }
});

test('local reflection sampling uses a complete mip chain and evaluates derivatives before branching',()=>{
  const probe=new PaintProbe();
  try {
    assert.ok(probe.rt.texture.generateMipmaps);
    assert.equal(probe.rt.texture.minFilter,LinearMipmapLinearFilter);
    const sh={...ShaderLib.physical,uniforms:{}};
    bindProbe(sh);
    const code=sh.fragmentShader;
    const dx=code.indexOf('dFdx(r)'),dy=code.indexOf('dFdy(r)');
    assert.ok(Math.min(dx,dy)>0 && Math.max(dx,dy)<code.indexOf('if (weight<'));
    assert.equal(code.match(/textureLod\(localScenery/g)?.length,1);
    assert.equal(sh.uniforms.localScenery.value,probe.rt.texture);
  } finally {
    probe.rt.dispose();
  }
});

test('the GT replaces both old emitters with a single uninterrupted running lens',()=>{
  const body = new Group();
  const mats = new Proxy({}, {get: (obj, k)=>obj[k] ??= new MeshStandardMaterial()});
  const model = {mats, body, wheels:[]};
  const meshes = ['tailBar','tailC-10','tailC12'].map(name=>({name,materials:['tail']}));
  CarModel.prototype._useAsset.call(model, {meshes,points:{}}, body, mats);
  const tail = body.children.filter(m=>m.material === mats.tail);
  assert.equal(tail.length, 1);
  const [guide] = tail;
  const {position,coreSize,uv} = guide.geometry.attributes;
  assert.equal(coreSize.count,position.count);
  assert.equal(uv.count,position.count);
  const ray = new Raycaster();
  ray.ray.direction.set(0,0,1);
  function inspect(x,y,stopOnly) {
    ray.ray.origin.set(x,y,-3);
    const hits = ray.intersectObject(guide);
    assert.equal(hits.length,1);
    assert.equal(coreSize.getZ(hits[0].face.a),Number(stopOnly));
    assert.ok(hits[0].face.normal.z < -.99);
    return hits[0];
  }
  for(let i=-76;i<=76;i++){
    const hit=inspect(i*.01+.0001,.7901,false);
    assert.ok(Math.abs(hit.uv.y-.1)<.001);
    assert.equal(coreSize.getX(hit.face.a),767);
  }
  for(const side of [-1,1]) for(const y of [.749,.718]) for(let j=0;j<4;j++)
    inspect(side*(.572+.053*j),y+.0002,false);
  for(let i=-7;i<=7;i++) inspect(.023*i,.6711,true);
  for(const brake of [false,true,false]){
    CarModel.prototype.update.call(model,{brake,pitch:0,roll:0});
    assert.equal(guide.material.emissiveIntensity,brake?7:3.5);
  }
});
