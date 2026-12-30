// Millimetre-scale fittings for afterlight_gt.glb, in the body frame (+Z forward).
// Batch by finish so the individual fins, lamp facets and fasteners share draws.
import * as THREE from 'three';
import { bindGuide, lightGuide } from './tailOptics.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Outer skin X in mm, sampled every five degrees at each Blender arch cut.
// The rear intake intersects the leading edge, so only the liner continues
// through that section of the opening. Positive Z points towards the nose.
const wheelArches = [
  { z:1.36, radius:0.40, start:-20, skin:[
    897,900,902,908,916,925,921,916,912,908,904,901,898,896,895,
    894,895,896,898,899,900,902,902,903,904,905,906,907,909,912,
    915,919,923,927,931,936,940,945,939,932,926,922,919,918,915,
  ]},
  { z:-1.34, radius:0.41, start:25, skin:[
    968,975,983,987,982,978,974,970,967,965,963,961,960,959,959,
    960,961,963,965,967,970,973,977,981,979,973,968,964,960,957,
    954,952,951,950,949,945,
  ]},
];

function archSurface(side, arch, liner) {
  const {z,radius,start,skin} = arch;
  const vertices=[], uvs=[], indices=[];
  const samples = skin.length-1, steps = samples*2;
  const first = liner && z<0 ? -18 : 0;
  for (let i=first; i<=steps; i++) {
    const t = Math.max(0,i/2), lo = Math.floor(t);
    const x = THREE.MathUtils.lerp(skin[lo],skin[Math.min(samples,lo+1)],t-lo)*0.001;
    const angle = THREE.MathUtils.degToRad(start+i*2.5);
    const taper = THREE.MathUtils.smoothstep(Math.min(i,steps-i),0,9);
    const width = (z>0 ? 0.054 : 0.045)*taper;
    // A rolled painted return blends into the fender, then folds underneath
    // to meet the dark wheel tub. Keep the factory cut radius for tyre travel.
    const edge = x+width*0.82-0.002;
    const profile = liner ? [
      [i<0 ? THREE.MathUtils.lerp(0.831,edge,THREE.MathUtils.smoothstep(i,-5,0)) : edge,-0.002],
      [0.79,-0.003],[0.703,-0.002],[0.64,0],
    ] : [
      [x-0.019,0.008+0.032*taper], [x+width*0.12,0.006+0.026*taper],
      [x+width*0.63,0.005+0.017*taper], [x+width*0.92,0.004+0.009*taper],
      [x+width,0.003+0.003*taper], [x+width*0.965,0.001], [edge,-0.002],
    ];
    const stride = profile.length;
    for (let j=0;j<stride;j++) {
      const [out,dr] = profile[j], k=vertices.length/3;
      vertices.push(side*out,0.345+(radius+dr)*Math.sin(angle),z+(radius+dr)*Math.cos(angle));
      uvs.push((i-first)/(steps-first),j/(stride-1));
      if (j===0 || i===first) continue;
      const a=k-stride-1, b=k-stride, c=k-1;
      if (side>0) indices.push(a,b,c, c,b,k);
      else indices.push(a,c,b, c,k,b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

let fittings;
function buildFittings() {
  const batches = new Map();
  function part(finish, geometry, x, y, z) {
    if (!batches.has(finish)) batches.set(finish, []);
    const g = geometry.index ? geometry.toNonIndexed() : geometry; batches.get(finish).push(g.translate(x, y, z));
  }
  const bar = (finish, w,h,d, x,y,z, tilt = 0) => part(finish, new RoundedBoxGeometry(w,h,d,1,Math.min(0.006,h/3,d/3)).rotateX(tilt),x,y,z);
  // Rails follow surface samples on the Blender shell in body coordinates.
  for(const side of [-1,1]) {
    for (const arch of wheelArches) {
      part('paint',archSurface(side,arch,false),0,0,0);
      part('trim',archSurface(side,arch,true),0,0,0);
    }
    function strip(finish,r,samples) {
      const path=new THREE.CatmullRomCurve3(samples.map(([x,y,z])=>new THREE.Vector3(side*x,y,z)));
      const seal = r < .004;
      part(finish,new THREE.TubeGeometry(path,samples.length*(seal?6:3),r,seal?8:6,false),0,0,0);
    }
    strip('rimDark',0.013,[[.548,.815,.59],[.531,.94,.47],[.523,1.036,.26],[.513,1.054,-.07],
      [.502,1.056,-.31],[.487,1.04,-.62],[.521,.925,-.75],[.565,.81,-.76]]);
    strip('trim',0.011,[[.565,.81,-.76],[.565,.775,-.5],[.556,.76,-.32],[.549,.754,0],[.543,.752,.33],[.548,.79,.59]]);
    strip('trim',0.024,[[.558,.77,-.32],[.532,.887,-.36],[.5,1.045,-.44]]);
    // The intake bisects the door shut line. Sample the shoulder from above
    // and the flank from the side, leaving the vent opening uninterrupted.
    // Satin rubber seal. Keep the return above the curved panel between
    // samples, with no polished metal facets following the door gap.
    strip('trim',.0035,[
      [.554,.748,-.32],[.64,.77,-.32],[.73,.792,-.32],[.79,.8,-.32],
      [.835,.797,-.32],[.854,.794,-.32],[.86,.782,-.32],[.877,.73,-.32],
      [.892,.68,-.32],[.904,.64,-.32],[.909,.611,-.32],
    ]);
    strip('trim',.0035,[
      [.923,.529,-.314],[.925,.52,-.314],[.914,.5,-.314],[.889,.46,-.314],
      [.869,.42,-.31],[.858,.38,-.3],[.853,.344,-.286],[.855,.315,-.25],
      [.855,.305,-.2],[.849,.302,0],[.845,.302,.2],[.85,.302,.3],
      [.857,.302,.4],[.869,.302,.5],[.883,.302,.6],[.897,.304,.7],
      [.911,.317,.8],[.922,.352,.854],[.931,.4,.87],[.941,.44,.88],
      [.936,.48,.89],[.93,.52,.896],[.918,.59,.901],[.902,.66,.901],
      [.881,.74,.894],[.874,.762,.891],[.864,.768,.883],[.837,.771,.853],
      [.79,.768,.824],[.73,.761,.79],[.64,.741,.728],[.563,.726,.681],
    ]);

    // Local tangent of the door at the latch, from the paint shell. A
    // recessed surround and a swept pull follow both the rake and the taper.
    const latch = (finish,w,h,d,radius,lift,rise) => {
      const g = new RoundedBoxGeometry(w,h,d,2,radius), p = g.attributes.position;
      for (let i=0;i<p.count;i++) {
        const dy=p.getY(i)+rise, dz=p.getZ(i);
        const skin=.878-.31*dy-.061*dz;
        const crown=.003*(1-(2*dz/d)**2);
        p.setXYZ(i,p.getX(i)+side*(skin+lift+crown),dy+.025*dz,dz);
      }
      g.computeVertexNormals();
      part(finish,g,0,.69,-.145);
    };
    latch('trim',.016,.042,.181,.008,.002,0);
    latch('rimDark',.014,.024,.154,.007,.012,.002);
    latch('hub',.006,.007,.127,.003,.019,.007);

    // Two cambered vanes grow out of the black duct. The measured inner
    // wall recedes from x=.890 at z=-.50 to x=.859 at z=-.90.
    for (const lower of [false,true]) {
      const g = new RoundedBoxGeometry(.072,.015,.384,2,.006), p=g.attributes.position;
      for(let i=0;i<p.count;i++) {
        const t=(p.getZ(i)+.192)/.384, z=-.9+t*.384;
        const u=side*p.getX(i)/.072+.5;
        const wall=.859+.031*t;
        const chord=.091-.069*t;
        p.setXYZ(i,side*(wall-.009+u*chord),
          p.getY(i)+(lower ? .493 : .579)+.026*t+.009*Math.sin(Math.PI*t)-.009*u,z);
      }
      g.computeVertexNormals();
      part('rimDark',g,0,0,0);
    }
  }
  // Extrude a closed transverse profile. Both sides keep outward-facing
  // normals by reflecting the path before triangulation.
  function shell(finish, side, z, depth, bevel, draw) {
    const path = new THREE.Shape();
    draw((x,y)=>path.moveTo(side*x,y),(x,y)=>path.lineTo(side*x,y),
      (cx,cy,x,y)=>path.quadraticCurveTo(side*cx,cy,side*x,y));
    path.closePath();
    const geo = new THREE.ExtrudeGeometry(path,{
      depth,curveSegments:6,bevelThickness:bevel,bevelSize:bevel,bevelSegments:2,
    });
    part(finish,geo,0,0,z);
  }
  // Recessed plate carrier. Raised satin ribs stand clear of the honeycomb.
  bar('carbon',0.57,0.169,0.026,0,0.52,-2.218); bar('hub',0.49,0.009,0.015,0,0.606,-2.238);
  shell('carbon',1,-2.275,0.14,0.008,(move,line,bend)=>{
    move(-0.74,0.36); line(0.74,0.36); bend(0.68,0.205,0.54,0.212);
    bend(0,0.266,-0.54,0.212); bend(-0.68,0.205,-0.74,0.36);
  });
  shell('carbon',1,-2.321,0.25,0.006,(move,line,bend)=>{
    move(-0.69,0.193); bend(0,0.265,0.69,0.193); line(0.63,0.165);
    bend(0,0.218,-0.63,0.165);
  });
  // One uninterrupted centreline from corner to corner, inside a rolled seal.
  part('tailLens',new RoundedBoxGeometry(1.58,.05,.022,3,.007),0,.79,-2.272);
  part('tailLens',new RoundedBoxGeometry(1.565,.044,.014,3,.006),0,.79,-2.286);
  part('tail',lightGuide(1.544,.031,.009,1.534,.012),0,.79,-2.295);
  // The low crown of the clear cover separates trim reflections from the
  // emissive guide. No transmitted image or scene colour lookup is needed.
  part('opticGlass',new RoundedBoxGeometry(1.567,.041,.011,3,.005),0,.79,-2.302);
  // Gurney flap on the measured trailing edge and its rolled top seam.
  bar('carbon',1.78,0.023,0.01,0,1.149,-2.189,-0.09);
  bar('rimDark',1.78,0.007,0.016,0,1.16,-2.189,-0.09);
  for (const side of [-1,1]) {
    // Staggered hexagonal ducts with open centres, set behind two vanes.
    for (let i=0;i<11;i++) for (let j=0;j<5;j++) {
      const x=0.337+0.0351*i, y=0.404+0.0405*j+(i%2)*0.02025;
      part('rimDark',new THREE.CylinderGeometry(0.0227,0.0187,0.021,6,1,true)
        .rotateY(Math.PI/6).rotateX(Math.PI/2),side*x,y,-2.242);
    }
    for (const y of [0.437,0.549]) bar('carbon',0.402,0.011,0.048,side*0.515,y,-2.242,0.34);
    shell('tailLens',side,-2.298,0.036,0.004,(move,line,bend)=>{
      move(0.438,0.358); line(0.712,0.37); bend(0.685,0.34,0.614,0.341); line(0.46,0.34);
    });
    bar('chrome',0.094,0.016,0.024,side*0.361,0.354,-2.294);
    // Wrap the channel lip into the bumper and curl it back under the floor.
    shell('carbon',side,-2.331,0.19,0.009,(move,line,bend)=>{
      move(0.295,0.197); bend(0.64,0.205,0.689,0.296); bend(0.701,0.329,0.643,0.332);
      line(0.744,0.364); bend(0.812,0.365,0.764,0.279); bend(0.702,0.159,0.587,0.153);
      bend(0.398,0.155,0.295,0.197);
    });
    shell('rimDark',side,-2.346,0.018,0.003,(move,line,bend)=>{
      move(0.369,0.181); bend(0.628,0.166,0.728,0.295);
      bend(0.668,0.148,0.369,0.181);
    });
    for (const [x,rake] of [[0.303,0.028],[0.495,0.059]]) {
      shell('carbon',side,-2.339,0.2,0.004,(move,line,bend)=>{
        move(x,0.326); line(x+0.026,0.326); bend(x+0.027,0.267,x+rake+0.031,0.183);
        line(x+rake,0.172); bend(x+0.001,0.24,x,0.326);
      });
      // Brushed titanium shoe protects the lower edge of each carbon strake.
      shell('hub',side,-2.345,.078,.0015,(move,line,bend)=>{
        move(x+rake-.004,.175); line(x+rake+.031,.185);
        line(x+rake+.032,.176); line(x+rake-.002,.166);
      });
    }
    // Rolled stainless tips over dark inner sleeves, with a recessed soot-black cap.
    const x = side*0.18; part('exhaust',new THREE.TorusGeometry(0.057,0.0055,8,36),x,0.31,-2.312);
    part('bore',new THREE.CylinderGeometry(0.052,0.05,0.053,32,1,true).rotateX(Math.PI/2),x,0.31,-2.284);
    part('exhaust',new THREE.TorusGeometry(.0495,.0022,6,48),x,.31,-2.302);
    // Recessed bore stays ahead of the diffuser substrate.
    part('bore',new THREE.CircleGeometry(.052,48).rotateY(Math.PI),x,.31,-2.286);
    part('hub',new THREE.TorusGeometry(.063,.002,6,48),x,.31,-2.301);
    // A flanged surround separates the satin exhaust outlets from the weave.
    part('rimDark',new THREE.TorusGeometry(.065,.0035,8,48),x,.31,-2.29);
    for(const dir of [-1,1]){
      const bx=x+.079*dir;
      part('rimDark',new THREE.CylinderGeometry(.009,.009,.004,12).rotateX(Math.PI/2),bx,.304,-2.284);
      part('hub',new THREE.CylinderGeometry(.005,.006,.006,6).rotateX(Math.PI/2),bx,.304,-2.286);
    }
    // Wing pylons have bolted shoes on the deck and a clamp beneath the foil.
    bar('carbon',0.079,0.028,0.186,side*0.42,0.906,-1.95); bar('rimDark',0.065,0.035,0.13,side*0.42,1.094,-1.99);
    // Raised endplate reinforcement with a tapered return below the wing.
    const flange = new THREE.Shape();
    flange.moveTo(0,0); flange.lineTo(0.37,0);
    flange.quadraticCurveTo(0.363,-0.025,0.31,-0.028);
    flange.quadraticCurveTo(0.126,-0.026,0.06,-0.07);
    flange.lineTo(0,-0.07); flange.closePath();
    const panel = new THREE.ExtrudeGeometry(flange,{depth:0.005,bevelSegments:2,bevelSize:0.003,bevelThickness:0.002,curveSegments:6});
    part('rimDark',panel.rotateY(-Math.PI/2),side*0.904+0.0025,1.152,-2.207);
    for (const dz of [-0.112,0.112]) {
      part('hub',new THREE.CylinderGeometry(0.012,0.012,0.006,6).rotateZ(Math.PI/2),side*0.909,1.138,-2.02+dz);
    }
    shell('rimDark',side,-2.282,.021,.003,(move,line,bend)=>{
      move(.524,.766); line(.789,.766); line(.78,.724);
      bend(.773,.699,.748,.699); line(.54,.699);
    });
    shell('opticGlass',side,-2.305,.004,.0015,(move,line,bend)=>{
      move(.53,.764); line(.784,.764); line(.776,.724);
      bend(.769,.702,.748,.702); line(.544,.702);
    });
    for (let i=0;i<2;i++) {
      const y=.749-i*.031;
      shell('tailLens',side,-2.292,.013,.0015,(move,line,bend)=>{
        move(.535,y+.012); line(.781,y+.012); bend(.775,y-.012,.754,y-.012);
        line(.548,y-.012);
      });
      for (let j=0;j<4;j++) {
        const x=.572+.053*j;
        part('tail',lightGuide(.046,.021,.008,.04,.011,side*.53),side*x,y,-2.296);
      }
    }
  }
  bar('rimDark',.38,.031,.022,0,.671,-2.282);
  bar('tailLens',.366,.024,.008,0,.671,-2.294);
  for (let i=-7;i<=7;i++) part('tail',lightGuide(.021,.017,.006,.017,.009,0,true),i*.023,.671,-2.3);
  return Array.from(batches, ([finish, parts]) => [finish, mergeGeometries(parts)]);
}

export function fitGT(body, materials) {
  materials.opticGlass = new THREE.MeshPhysicalMaterial({
    color:0x6d1016, transparent:true, opacity:.095, depthWrite:false,
    roughness:.19, clearcoat:.64, clearcoatRoughness:.16, envMapIntensity:.86,
  });
  materials.opticGlass.onBeforeCompile = materials.tailLens.onBeforeCompile;
  materials.opticGlass.userData.noWear = true;
  materials.tail.onBeforeCompile = bindGuide;
  materials.tail.userData.noWear = materials.tailLens.userData.noWear = true;
  fittings ??= buildFittings(); materials.bore = new THREE.MeshBasicMaterial({color:0x090a0e,side:THREE.DoubleSide});
  for (const [finish, geo] of fittings) {
    const mesh = new THREE.Mesh(geo, materials[finish]);
    mesh.receiveShadow = finish === 'paint';
    mesh.userData.shared = true; mesh.name = 'GT fittings ' + finish; body.add(mesh);
  }
}
