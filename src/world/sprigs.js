import * as THREE from 'three';
import { RNG } from '../util.js';

// Outer shoots use the crown's own tips, colour and baked sky access.
const cache = new WeakMap();
const leaves = new THREE.MeshLambertMaterial({
  vertexColors:true, alphaToCoverage:true, alphaTest:.005, side:THREE.DoubleSide,
});
leaves.userData.noWear=true;
leaves.onBeforeCompile = sh => {
  sh.vertexShader='varying vec2 shoot;\n'+sh.vertexShader.replace('#include <begin_vertex>', `
    #include <begin_vertex>
    shoot=uv;
    vec3 base=(instanceMatrix*vec4(position,1.)).xyz;
    transformed-=extension*smoothstep(40.,85.,distance(cameraPosition,base));
  `);
  sh.vertexShader='attribute vec3 extension;\n'+sh.vertexShader;
  sh.fragmentShader='varying vec2 shoot;\n'+sh.fragmentShader.replace('#include <color_fragment>',`
    #include <color_fragment>
    float x=abs(shoot.x);
    float y=shoot.y+.046*sign(shoot.x);
    float width=.87-.71*shoot.y*shoot.y;
    float row=y*6.6-x*1.31;
    float u=fract(row)-.5;
    float v=(x/width-.48)*1.97;
    // Estimate the projected footprint before fract() folds adjacent rows.
    // Integrate the ellipse along its row when the camera can no longer
    // resolve a single leaflet. Keep the branch edge and stem independent.
    vec2 pixel = fwidth(shoot);
    float rowSpan = dot(pixel,vec2(1.31,6.6));
    float vSpan = min(1.,1.97*pixel.x/width);
    float resolved = 1.-smoothstep(.16,.76,rowSpan);
    float halfRow = sqrt(max(0.,1.-v*v)/13.);
    float band = clamp(.5+(halfRow-abs(u))/max(.025,rowSpan),0.,1.);
    float envelope = 1.-smoothstep(1.-vSpan,1.+vSpan+.001,abs(v));
    float coverage = mix(1.78*halfRow,band,resolved)*envelope;
    float tip = 1.-smoothstep(.78,1.,shoot.y);
    float stem = clamp(.5+(.028-x)/max(.002,pixel.x),0.,1.);
    diffuseColor.a *= max(stem,coverage)*tip;
    diffuseColor.rgb *= .86+.32*shoot.y+.16*resolved*sin(6.283185*u);
  `).replace('#include <alphatest_fragment>',`
    // The material already computes fractional coverage, so pass it directly
    // to MSAA instead of applying a second threshold to the subpixel rows.
    if (diffuseColor.a < alphaTest) discard;
  `).replace('#include <normal_fragment_begin>',`
    #include <normal_fragment_begin>
    normal*=faceDirection;
  `).replace('#include <lights_fragment_end>',`
    #include <lights_fragment_end>
    #if NUM_DIR_LIGHTS > 0
      float forward=max(0.,dot(-normalize(vViewPosition),directionalLights[0].direction));
      reflectedLight.indirectDiffuse+=diffuseColor.rgb*directionalLights[0].color*
        vec3(.138,.112,.031)*(.18+.82*forward*forward);
    #endif
  `);
};

function stems(geo) {
  if(cache.has(geo))return cache.get(geo);
  const {position,normal,color,treeLight}=geo.attributes;
  const p=[],n=[],c=[],uv=[],offset=[],idx=[],rng=new RNG(175+position.count);
  const axis=new THREE.Vector3(), side=axis.clone(), tip=axis.clone(), point=axis.clone();
  const size=position.count>30000 ? .72 : 1;
  for(let i=0;i<position.count;i++){
    if(color.getY(i)<color.getX(i) || treeLight.getX(i)<.26 || rng.next()>.235*size)continue;
    tip.fromBufferAttribute(position,i);
    axis.fromBufferAttribute(normal,i);
    axis.y+=rng.range(-.18,.81);
    axis.normalize();
    const gain=.6+treeLight.getX(i)*.56;
    const w=rng.range(.069,.178)*size, h=rng.range(.19,.51)*size;
    side.set(rng.next()-.5,rng.next()-.5,rng.next()-.5).cross(axis).normalize();
    const j=p.length/3;
    for(const y of [0,1])for(const x of [-1,1]){
      point.copy(axis).multiplyScalar(h*y-.13).addScaledVector(side,x*w);
      offset.push(point.x,point.y,point.z);
      p.push(tip.x+point.x,tip.y+point.y,tip.z+point.z);
      n.push(axis.x,axis.y+.36,axis.z);
      c.push(gain*color.getX(i),gain*color.getY(i),gain*color.getZ(i));
      uv.push(x,y);
    }
    idx.push(j,j+1,j+2,j+2,j+1,j+3);
  }
  const g=new THREE.BufferGeometry();
  for(const [name,data] of Object.entries({position:p,normal:n,color:c,uv,extension:offset}))
    g.setAttribute(name,new THREE.Float32BufferAttribute(data,name==='uv'?2:3));
  g.setIndex(idx);g.normalizeNormals();g.computeBoundingSphere();
  cache.set(geo,g);
  return g;
}

export function addSprigs(tree,objects) {
  if(!tree.geometry.attributes.treeLight || !tree.geometry.name.startsWith('coastTree'))return;
  const shoots=new THREE.InstancedMesh(stems(tree.geometry),leaves,0);
  shoots.instanceMatrix=tree.instanceMatrix;
  shoots.instanceColor=tree.instanceColor;
  shoots.count=tree.count;
  shoots.receiveShadow=true;
  shoots.computeBoundingSphere();
  objects.push({mesh:shoots,key:'sprigs'});
}
