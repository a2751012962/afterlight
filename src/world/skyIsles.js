import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { bindLighting } from './sunlight.js';
export { SUN_DIRECTION, islandKey, loadIslandLight } from './sunlight.js';
import { RNG } from '../util.js';
import { getTerrainTextures } from '../render/terrainTex.js';

const TAU = Math.PI * 2;
const turns = [-.34,.98];
const cube = new THREE.BoxGeometry();
const chip = new THREE.IcosahedronGeometry(1);
const tuft = mergeVertices(chip.clone().deleteAttribute('normal').deleteAttribute('uv'));
tuft.computeVertexNormals();
const bough = new THREE.CylinderGeometry(.27,1,1,6);
const cloud = mergeVertices(new THREE.IcosahedronGeometry(1,1).deleteAttribute('uv'));
// Irregular planes with a common bedding angle and short, broken lower faces.
const slab = new THREE.DodecahedronGeometry(1);
function escarpment() {
  const geo=new THREE.SphereGeometry(1,120,42);
  const p=geo.attributes.position, v=new THREE.Vector3();
  for(let i=0;i<p.count;i++) {
    v.fromBufferAttribute(p,i);
    const {x,y,z}=v;
    const bed=y*23+x*3.6+Math.cos(z*6+x*3)*.83;
    const fault=Math.sin(x*19-z*8+y)*.048+Math.sin(x*37+z*19)*.024;
    const strata=Math.sin(bed*1.94)*.02+Math.cos(bed*.82)*.038;
    const radius=1+strata+fault+.093*Math.sin(x*6-z*2+y*2);
    const w=(1+.18*y)*radius;
    const bottom=.14*Math.cos(x*7-z*2)+.089*Math.sin(x*28+z*17)+.48*x
      -.31*Math.exp(-((x+.36)**2+z*z)*14);
    p.setXYZ(i,x*w, Math.min(.71,y+(y<0 ? bottom*y*y : 0)), z*w);
  }
  const rock=mergeVertices(geo.deleteAttribute('uv').deleteAttribute('normal'));
  rock.computeVertexNormals();
  return rock;
}
const shaft = new THREE.CylinderGeometry(0.83,1,1,9);
const drum = new THREE.CylinderGeometry(1,1,1,16);
const canopy = new THREE.CylinderGeometry(0.16,1,1,16);
const brass = new THREE.TorusGeometry(1,0.087,5,36);
const jewel = new THREE.OctahedronGeometry(1);

// Everything on an island except the moving water shares a single draw.
function landform(seed, small) {
  const rng = new RNG(seed), range = (a,b) => rng.range(a,b);
  const pos = [], tones = [], directions = [], index = [];
  const p = new THREE.Vector3(), n = new THREE.Vector3(), color = new THREE.Color();
  const m = new THREE.Matrix4(), normals = new THREE.Matrix3(), rotation = new THREE.Euler();
  function part(g, tint, x,y,z, w,h,d, yaw=0, lean=0, rough=0) {
    const {position,normal} = g.attributes, start = pos.length / 3;
    m.makeRotationFromEuler(rotation.set(0,yaw,lean,'YXZ')).scale(p.set(w,h,d)).setPosition(x,y,z);
    normals.getNormalMatrix(m);
    for (let i=0; i<position.count; i++) {
      p.fromBufferAttribute(position,i);
      // Displace by object coordinates so points shared by adjacent faces stay welded.
      if (rough) p.multiplyScalar(1 + rough * Math.sin(p.x*29+p.y*49+p.z*19));
      p.applyMatrix4(m);
      n.fromBufferAttribute(normal,i).applyMatrix3(normals).normalize();
      color.set(tint);
      directions.push(n.x,n.y,n.z);
      pos.push(p.x,p.y,p.z);
      tones.push(color.r,color.g,color.b);
    }
    if (g.index) for (const i of g.index.array) index.push(start+i);
    else for (let i=0;i<position.count;i++) index.push(start+i);
  }
  const stone = [0x554245,0x776368,0xb78b64,0x8c746b,0x494252];
  const leaf = [0x306043,0x669143,0x8c9838,0x214c48,0x486935];
  const ashlar = [0xffdfaa,0xffe5be,0xeac194,0xfbd79d];
  const pick = palette => rng.pick(palette);
  part(escarpment(),0x786456,0,-13,0,53,27,32);
  part(cloud,0x587235,0,5,0,55,5,31,0,0,0.07);
  // Tilted rock columns break the underside into a central spur and side ledges.
  for (let i=0;i<66;i++) {
    const a = i*2.4, r = Math.sqrt((i+1)/66);
    const x = Math.cos(a)*r*49, z = Math.sin(a)*r*27;
    const length = range(6,13)+(1-r)*range(5,19);
    part(slab,pick(stone),x,6-length,z,range(5,12),length,range(5,10),a,-x*0.003,0.11);
    if (r>0.73) {
      part(cloud,pick(leaf),x,5,z,range(6,13),range(2,5),range(4,8),a,0,0.15);
      if (i%2) {
        const count = rng.int(3,9);
        for (let j=0;j<count;j++) {
          const width = 2.3-j*0.21;
          part(chip,pick(leaf),x*1.12+Math.sin(j),5-j*2.4,z*1.21,width,3,width,a,0,0.13);
        }
      }
    }
  }
  for (let i=0;i<18;i++) {
    const x = range(-71,71), r = range(0.6,3.3);
    part(slab,pick(stone),x*.75,range(-47,-25)+Math.abs(x)*0.38,range(-16,18),r*.67,r*.53,r*.7,range(0,TAU),0.3,0.15);
  }

  // Limestone ribs and mineral seams run down the seaward face. One end of
  // each outcrop is buried in the larger mass to avoid detached specks.
  for (let i=0;i<19;i++) {
    const x=-43+4.8*i, rim=Math.sqrt(1-(x/51)**2);
    const z=-rim*27.5, drop=(small ? 16 : 19)*rim+range(1,10);
    const rockTint=i%4===1 ? 0xbe916c : pick(stone);
    part(chip,rockTint,x,4-drop*0.5,z,range(3,7),drop*0.64,5,-0.15,-x/116,0.17);
    if(i%3===0) {
      part(cloud,pick(leaf),x,2,z-1,6,2.2,4,0.7,0,0.08);
      for(let j=0;j<5;j++) {
        part(chip,pick(leaf),x+Math.sin(j)*1.6,2-j*3,z-3,2.8-j*0.4,3,2,0,-0.2,0.11);
      }
    }
  }
  // Wind-scoured stone shelves partly overhang the darker mineral core.
  for(let i=0;i<11;i++) {
    const x=i*7-35, r=Math.sqrt(1-(x/45)**2);
    const y=-18*r-range(0,8), z=-23*r;
    part(chip,pick(stone),x,y,z,8,3,7,0,-0.19,0.23);
    part(chip,pick(stone),x,y-4,z+1,6,5,5,0,-0.18,0.24);
    if(i%3===1) part(chip,pick(leaf),x+1,y+2,z-3,5,2,4,0,-0.23,0.29);
  }

  // Broken striations and scree ledges on the seaward face.
  for (let i=0;i<190;i++) {
    const x=range(-48,48), rim=Math.sqrt(1-(x/51)**2);
    const y=range(-26*rim,4), z=-(27+y*.17)*rim;
    const w=range(1.6,6);
    part(chip,pick(stone),x,y,z-range(-1,3),w,range(.40,1.65),range(1.4,4.2),range(-.3,.3),-.08,.19);
    if (i%6===0) part(cloud,pick(leaf),x,y+.9,z-2,w*.74,.83,2,0,-.06,.23);
  }

  // A sea-green pavilion crowns the outer island. Its open colonnade
  // and roof lantern give it a different profile from the aqueduct.
  function pavilion() {
    const x=-6;
    part(drum,0xab7853,x,9,0,25,4,24);
    part(drum,0xffedcc,x,12,0,23,2,22);
    for(let i=0;i<9;i++) {
      const a=i*TAU/9, cx=x+19*Math.cos(a), cz=18*Math.sin(a);
      part(drum,0xa97754,cx,14,cz,3.4,2.5,3.4);
      part(shaft,pick(ashlar),cx,25,cz,2.4,20,2.4);
      part(drum,0xfac66d,cx,34,cz,3.3,2,3.3);
    }
    part(drum,0xffdfa7,x,36,0,25,3.5,24);
    part(drum,0x6e503c,x,38,0,26,1.2,25);
    part(canopy,0x317e82,x,45,0,26,14,25);
    part(canopy,0x56a39e,x,48,0,18,17,17);
    part(drum,0xdca146,x,56,0,4,4,4);
    part(chip,0xffc85b,x,62,0,2.2,6,2.2);
    // A broken entrance and trailing ivy at the edge of the plaza.
    for(const side of [-1,1]) {
      const h=side>0 ? 14 : 22;
      part(cube,0xaf8358,x+side*10,10,-23,7,6,7);
      part(shaft,0xffdcad,x+side*10,12+h/2,-23,2.7,h,2.7);
      part(cube,0xf9ce84,x+side*10,12+h,-23,6,2,6);
      part(cloud,pick(leaf),x+side*10,14+h,-23,5,2.8,4,0,0,0.2);
    }
  }
  // An arcade with genuinely open vaults. Each arch stone spans the full
  // depth of the aqueduct, with a raised keystone and a stepped cornice.
  function observatory() {
    const spans=3, span=24, rise=23, start=-span*spans/2;
    for (let i=0;i<=spans;i++) {
      const x = start+i*span;
      part(cube,0xe3b483,x,(rise+5)/2,0,5.3,rise-5,8);
      part(cube,0xc39263,x,8,0,7.2,7,10);
      part(cube,0xffebbd,x,rise-0.7,0,7,2.3,9.5);
      part(cube,0xf7d199,x,rise+5,0,5.3,10,8);
      // Recessed pier between projecting pilasters and a stepped capital.
      for (const side of [-1,1]) {
        part(cube,0xd9ae82,x+side*2,16.9,-4.21,1.18,12.5,1.14);
        part(cube,0xf1d0a0,x+side*2,21.2,-4.28,1.6,.78,1.49);
      }
      for (const h of [10.8,12.0,20.6,23.4,24.2])
        part(cube,0xe4c391,x,h,0,h>20?7.65:6.52,.45,10.1);
      if (i===spans) break;
      const radius = (span-5.3)/2;
      for (let j=0;j<13;j++) {
        const angle = (j+0.5)*Math.PI/13, key = j===6;
        const mid = radius + (key ? 1.1 : 1.5);
        part(cube,pick(ashlar),x+span/2+mid*Math.cos(angle),rise+mid*Math.sin(angle),0,
          key ? 4.6 : 3.1,3.1,key ? 9.3 : 8,0,angle);
      }
      for (let j=0;j<19;j++) {
        const a=(j+.5)*Math.PI/19, r=radius+1.52;
        part(cube,j===9?0xd29859:pick(ashlar),x+span/2+r*Math.cos(a),rise+r*Math.sin(a),-4.24,
          j===9?3.35:1.8,1.86,1.07,0,a);
      }
      for (const s of [-1,1]) part(cube,0xeec99e,x+span/2+s*8,rise+9.5,0,5.5,5,7.8);
    }
    const roof = rise+(span-5.3)/2+3.3;
    part(cube,0xffdfa7,0,roof,0,span*spans+8,3,9);
    part(cube,0xb78b61,0,roof+2,0,span*spans+9,1.2,10);
    for (let i=0;i<=spans;i++) {
      const x = start+i*span;
      part(cube,pick(ashlar),x,roof+4,0,4,5,8.8);
      if (i===0 || i===spans) part(chip,0xe5aa4b,x,roof+8,0,1.65,3.5,1.65);
    }
    // Two brass armillary rings cradle a faceted azurite above the central vault.
    part(cube,0x674e3e,0,roof+1.41,-4.65,81.6,.52,.6);
    part(cube,0xc39765,0,roof+3.15,-4,79,.44,1.05);
    for (let j=0;j<40;j++){
      const x=-39+j*2;
      part(cube,0xd4af82,x,roof+2.6,-4,.49,1.6,.94);
      if (j%2===0) part(cube,0xc6a273,x,roof-1.82,-4,1.55,.99,1.54);
    }
    const cy=roof+20;
    part(drum,0xa2754c,0,roof+4,0,10,4,7);
    part(drum,0xffdf9f,0,roof+6,0,8,2,6);
    part(brass,0xd69237,0,cy,0,16,16,16,0.19,0.31);
    part(brass,0xffc469,0,cy,0,12,15,13,1.12,-0.44);
    for(let j=0;j<36;j++){
      const a=j*TAU/36, r=16.1;
      part(cube,0xffd48b,r*Math.cos(a),cy+r*Math.sin(a),-.19*r*Math.cos(a),j%3?1.16:3.1,.7,2.64,.19,a);
    }
    part(jewel,0x3ac2d8,0,cy,0,6,10,6,0.38,-0.18);
    part(chip,0xffdfa7,0,cy+18,0,2.4,5,2.4);
    for (const side of [-1,1]) {
      // The windward parapet has partly collapsed.
      for(let i=0;i<5;i++) {
        const x=side*(19+4*i);
        const h=side>0 ? 4+i*0.7 : 6-i*0.8;
        part(cube,0xc69160,x,roof+h/2,0,4,h,7);
      }
      for(let j=0;j<11;j++) {
        const x=side*range(22,35);
        part(chip,pick(leaf),x,roof+range(3,5),range(-4,3),4,2.4,2.7,0,0,0.1);
      }
    }
  }
  if (small) pavilion(); else observatory();
  // Wind-shaped pines. Forks follow a spiral around the trunk, with separate
  // tapered limbs and groups of shoots that share the island lighting bake.
  const pine = new RNG(seed+312), twig=(a,b)=>pine.range(a,b);
  const greens=[0x365437,0x475e2b,0x456234,0x4f6b34,0x52723c];
  function limb(x,y,z,dx,dy,dz,r) {
    const length=Math.hypot(dx,dy,dz);
    part(bough,0x603e29,x+dx*.5,y+dy*.5,z+dz*.5,r,length,r,
      Math.atan2(-dz,dx),-Math.atan2(Math.hypot(dx,dz),dy));
  }
  function umbrella(x,z,size) {
    const cy=6+size, fork=cy-.44*size;
    limb(x,4,z,-size*.04,fork-3,0,size*.061);
    for(let j=0;j<12;j++) {
      const angle=j*2.4;
      const spread=size*(.61-.028*j)*twig(.75,1.1);
      const dx=Math.cos(angle)*spread, dz=Math.sin(angle)*spread;
      const base=fork+size*(j*.021-.044);
      const y=cy+size*(.027*j+twig(-.18,.02));
      limb(x-size*.04,base,z,dx+size*.04,y-base,dz,size*(j<4?.038:.026));
      const tone=pine.pick(greens);
      part(cloud,tone,x+dx,y,z+dz,size*.31,size*.12,size*.26,angle,twig(-.2,.2),.23);
      for(let k=0;k<20;k++) {
        const a=k*2.4+j, radius=twig(.17,.34)*size;
        const u=x+dx+radius*Math.cos(a), v=z+dz+radius*Math.sin(a);
        const h=y+twig(-.08,.13)*size, width=size*twig(.075,.16);
        part(tuft,pine.pick(greens),u,h,v,width,width*.61,width*.94,a,.18,.29);
        const shoot=width*twig(.31,.63);
        part(tuft,tone,u+width*Math.cos(a),h+.36*width,v+width*Math.sin(a),shoot,shoot*.72,shoot,a,.1,.26);
      }
    }
  }
  umbrella(-42,3,small?13:20);
  umbrella(38,-7,small?21:12);
  umbrella(small?-14:19,9,8);
  for (const x of [-46,-35,32,43]) {
    const height = range(8,16);
    part(cloud,0x254939,x,7+height,11,2.6,height,2.6,0,0.06,0.12);
  }
  // Jagged undersides and plant roots tracing the joints in the cap rock.
  for (let i=0;i<41;i++) {
    const x=range(-47,47), edge=Math.sqrt(1-(x/51)**2);
    const z=-30*edge, y=range(3.3,5.8), drop=range(2,12);
    const a=range(-.15,.15);
    part(cloud,pick(stone),x,y-5,z+2,range(2,4),range(2.2,8),3,0,a,.24);
    for(let j=0;j<5;j++) {
      const tip=1-j*.15;
      part(chip,pick(leaf),x+j*a*3,y-drop*j*.21,z-.6+j*.26,tip*1.55,tip*3.2,tip*1.7,j,a,.16);
    }
  }
  for(let i=0;i<48;i++){
    const x=range(-39,39), edge=Math.sqrt(1-(x/42)**2);
    const y=range(-30,-19)*edge;
    part(slab,pick(stone),x,y,-18*edge+range(-2,3),range(3.9,7.8),range(1.2,3.6),5,i,-x*.004,.14);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(tones,3));
  geo.setAttribute('normal',new THREE.Float32BufferAttribute(directions,3));
  geo.setIndex(index);
  return geo;
}

// Variable-radius tubes fall off the cliff lip and fan out in the wind.
function cascades(streams) {
  const pos=[], path=[], indices=[];
  const spray = new RNG(481);
  for (const [x,z,length,width] of streams) {
    for (let j=0;j<9;j++) {
      const offset=width*(j ? spray.range(-1.26,1.26) : 0);
      const r=width*(j ? spray.range(.061,.21) : 1.05);
      const reach=j ? spray.range(.72,1.13) : 1;
      const phase=spray.range(-3,3);
      const count=j ? 6 : 14;
      for (let i=0;i<=48;i++) {
        const t=i/48;
        const speed=reach*t;
        // Wind separates the outer rivulets as the water atomizes.
        const drift=speed*speed*(10+phase*2.4)+t*t*(offset*1.8+Math.sin(phase+t*6)*2.3);
        const radius=r*(1.21-.74*Math.sin(t*2.9)+2.68*t*t);
        for(let k=0;k<count;k++){
          const a=k*TAU/count, idx=pos.length/3;
          pos.push(x+offset+radius*Math.cos(a)+drift,
            7.8-length*speed*speed*1.57, z-14*speed+radius*Math.sin(a)-(j ? width*.69 : 0));
          path.push(t,phase+Math.floor(x)*7,Math.cos(a));
          const next = k===count-1 ? idx-count+1 : idx+1;
          if(i>0) indices.push(idx-count,next,idx,next,idx-count,next-count);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('path',new THREE.Float32BufferAttribute(path,3));
  g.setIndex(indices);
  return g;
}

export function createSkyIsles() {
  const group = new THREE.Group(), clock = {value:0};
  // The road's small shadow frustum cannot cover the islands. The bake stores
  // visibility and reflected energy independently, so moving between biomes
  // still changes the colour and intensity of both sky and sunlight.
  const land = new THREE.MeshLambertMaterial({vertexColors:true,fog:false,alphaToCoverage:true});
  land.onBeforeCompile = sh => {
    sh.uniforms.islandStone = {value:getTerrainTextures().rock};
    sh.uniforms.bounceGain = land.userData.bounceGain;
    sh.vertexShader = 'attribute vec4 islandLight; varying vec4 lightField; varying vec3 rockP;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        lightField = islandLight;
        rockP = position;
      `);
    sh.fragmentShader = 'varying vec4 lightField; varying vec3 rockP; uniform sampler2D islandStone; uniform float bounceGain;\n' +
      sh.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        float crystal = step(diffuseColor.r*3.,diffuseColor.b)*step(.42,diffuseColor.b);
        float foliage = step(diffuseColor.r, diffuseColor.g*.94)*(1.-crystal);
        float brass = step(.35,diffuseColor.r)*step(diffuseColor.b,diffuseColor.g*.55)*step(diffuseColor.g,.66)*step(10.,rockP.y);
        float stone = (1.-foliage)*(1.-brass)*(1.-crystal)*smoothstep(4.,10.,rockP.y);
        float bedrock = (1.-smoothstep(3.,9.,rockP.y))*(1.-foliage);
        vec2 uv = vec2(rockP.x+.39*rockP.z, rockP.y+.15*rockP.z);
        vec4 mineral = texture2D(islandStone, uv*vec2(.096,.14));
        vec4 vein = texture2D(islandStone, uv*vec2(.04,.09)+.51);
        float grain = dot(mineral.rgb,vec3(.52,1.18,.30));
        float layers = rockP.y*.43+vein.a*.82+rockP.x*.052;
        float lip = (1.-smoothstep(.04,.17,abs(fract(layers)-.5)))*(1.-smoothstep(.2,.48,fwidth(layers)));
        // Sunlit limestone courses laid in staggered rows, fading below a pixel.
        vec2 block=vec2(rockP.x*.31+rockP.z*.27,rockP.y*.88);
        vec2 slope=fwidth(block);
        block.x+=floor(block.y)*.5;
        vec2 joint=abs(fract(block)-.5);
        vec2 gaps=smoothstep(vec2(.415),vec2(.5),joint)*(1.-smoothstep(vec2(.18),vec2(.5),slope));
        // Recess the joint on the shaded side of each block. The
        // opposite arris picks up a narrow warm return from the sun.
        float mortar=max(gaps.x,gaps.y);
        float arris=step(.5,fract(block.y))*gaps.y;
        diffuseColor.rgb*=1.-stone*(.41*mortar-.25*arris);
        diffuseColor.rgb*=mix(vec3(1.),vec3(1.06,1.014,.93),stone);
        // Break the leaf edge up in object space. Reuse mip-filtered mineral
        // detail so miniature crowns do not sparkle in the chase camera.
        vec4 buds=texture2D(islandStone,uv*.27);
        float twig=smoothstep(.22,.56,buds.a*.71+mineral.a*.29);
        diffuseColor.a*=mix(1.,.86+.14*twig,foliage);
        diffuseColor.rgb*=mix(vec3(1.),vec3(.95,1.08,.87)*(.52+.83*twig),foliage);
        diffuseColor.rgb *= mix(1.,.55+grain*.45, .51+.49*bedrock);
        diffuseColor.rgb *= 1.+bedrock*(.93*(vein.a-.51)-lip*.43);
        diffuseColor.rgb *= mix(vec3(1.),vec3(.68,.79,.82),bedrock*.52);
      `).replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        float access=lightField.r;
        reflectedLight.indirectDiffuse *= (.119+1.20*access*access)*mix(vec3(1.),vec3(.92,1.,1.11),stone*(1.-access));
        reflectedLight.directDiffuse *= lightField.g;
        vec3 diffuseBounce=vec3(.39,.42,.49)*lightField.b;
        #if NUM_DIR_LIGHTS > 0
          diffuseBounce += directionalLights[0].color*vec3(.14,.099,.063)*lightField.a;
          vec3 viewRay = normalize(vViewPosition);
          vec3 reflected = reflect(-viewRay,normal);
          float elevation=inverseTransformDirection(reflected,viewMatrix).y;
          float sky=smoothstep(-.12,.22,elevation);
          float horizon=1.-smoothstep(.015,.14,abs(elevation-.075));
          vec3 environment=mix(vec3(.052,.045,.041),vec3(.22,.43,.84),sky)+vec3(1.1,.81,.42)*horizon;
          reflectedLight.indirectDiffuse+=environment*(brass*vec3(1.22,.78,.19)+crystal*vec3(.26,1.19,1.49))*access;
          reflectedLight.indirectDiffuse+=directionalLights[0].color*diffuseColor.rgb*foliage*(.18+twig)*access*.035;
          float glint = pow(max(0.,dot(reflected,directionalLights[0].direction)),25.);
          reflectedLight.directDiffuse += directionalLights[0].color*glint*lightField.g*(.023+brass*.89+crystal*1.53+stone*.042);
        #endif
        reflectedLight.indirectDiffuse += diffuseColor.rgb*diffuseBounce*bounceGain;
      `).replace('#include <opaque_fragment>', `
        float haze = .04 + smoothstep(920.,1810.,length(vViewPosition))*.128;
        outgoingLight = mix(outgoingLight,vec3(.44,.49,.65),haze);
        #include <opaque_fragment>
      `);
  };
  land.userData.bounceGain={value:1};
  land.name='Floating terraces';
  const water = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, fog:false, uniforms:{clock},
    vertexShader:`
      uniform float clock;
      attribute vec3 path;
      varying vec3 flow;
      void main(){
        flow=path;
        vec3 p=position;
        p.x+=sin(path.x*18.0-clock*3.8+path.y)*path.x*.47;
        p.z+=sin(path.x*25.0-clock*4.9+path.y)*path.x*.31;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
      }`,
    fragmentShader:`
      uniform float clock;
      varying vec3 flow;
      float droplets(vec2 p) {
        vec2 f = fract(p);
        f = f*f*(3.-2.*f);
        vec2 i = floor(p);
        vec4 q = dot(i,vec2(7.83,41.57))+vec4(0.,7.83,41.57,49.4);
        vec4 n = fract(sin(q)*4317.77);
        return mix(mix(n.x,n.y,f.x),mix(n.z,n.w,f.x),f.y);
      }
      void main(){
        float age=flow.x, offset=flow.z;
        vec2 tube=vec2(offset*3.37+flow.y,age*14.-clock*3.9);
        tube.x+=.29*sin(tube.y*.7+flow.y)+.6*age*age*sin(tube.y*1.8+offset);
        float plume=droplets(tube);
        float froth=droplets(tube*vec2(3.7,2.46)+plume*1.35);
        float foam=.65*plume+.35*froth;
        float edge=1.-smoothstep(.18,1.,abs(offset));
        float spray=smoothstep(.24,.88,age);
        float breakup=smoothstep(.21,.68,foam);
        float fade=(1.-smoothstep(.28,.93,age))*(.042+.38*edge)*(.04+1.17*breakup);
        fade*=mix(1.,.21+.87*smoothstep(.21,.82,foam),spray);
        fade+=.17*spray*(1.-smoothstep(.58,1.,age))*edge;
        vec3 water=mix(vec3(.025,.14,.24),vec3(.96,1.21,1.36),breakup*.63+.14*spray);
        water*=1.-.7*spray;
        water+=vec3(.74,.53,.32)*pow(max(0.,offset),3.)*(.23+foam);
        gl_FragColor=vec4(water,fade);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  for (const small of [false,true]) {
    const island = new THREE.Group();
    island.position.set(...(small ? [600,310,1340] : [-87,222,1100]));
    island.rotation.y = turns[+small];
    island.scale.setScalar(small ? 1.02 : 1.23);
    const streams = small ? [[-12,-28,88,3.5],[-19,-27,64,1.4]] :
      [[-17,-29,104,3.7],[-10,-30,71,1.3],[21,-28,83,2.3]];
    const geo = landform(small?535:53,small);
    bindLighting(geo,turns[+small],+small);
    island.add(new THREE.Mesh(geo,land),new THREE.Mesh(cascades(streams),water));
    group.add(island);
  }
  group.userData.update = seconds => { clock.value = seconds; };
  return group;
}
