// Local u follows the shore and d runs inland. Boats use a separate depth range.
// Bake light and marine haze into the vertices so small features survive the world fog.
import * as THREE from 'three';
import { lightHarbour } from './sunlight.js';
import { NOISE, wearNoise } from '../render/wear.js';

// The mirror draws this material too. Keep the strata in the cliff's local
// coordinates so parallax never makes the grain slide over the masonry.
function harbourFinish(mat) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uWearNoise={value:wearNoise};
    const vary='varying vec4 vShore;\n';
    sh.vertexShader=vary+'attribute float surface;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vShore=vec4(position,surface>1. ? 0. : surface);
      if (surface<0.) {
        vec3 eye=normalize(cameraPosition-(modelMatrix*vec4(position,1.)).xyz);
        float grazing=1.-abs(dot(eye,vec3(-.877,0.,-.48)));
        vShore.w*= (.73+.67*smoothstep(-.04,.18,-eye.y))*(1.+3.*pow(max(0.,grazing),5.));
      }
    `).replace('#include <project_vertex>',`
      #include <project_vertex>
      // Bias the pane depth, never its screen position. At 1.5 km the
      // windows can otherwise land in the wall's 24-bit depth interval.
      if (surface<0. || surface>1.) gl_Position.z-=.00054;
    `);
    sh.fragmentShader=vary+NOISE+sh.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec3 p=vShore.xyz;
      float stone=max(0.,vShore.w);
      float glass=max(0.,-vShore.w);
      float broad=wNoise(p*vec3(.076,.123,.084));
      float grain=wNoise(vec3(p.x*.23,p.y*.54+p.z*.043+broad,p.z*.21));
      float vein=smoothstep(.54,.83,grain);
      diffuseColor.rgb*=1.+stone*(.42*(broad-.54)+.49*(grain-.52)-.19*vein);
      // Cool sky seen in the shaded panes. The yellow windows keep their
      // own interior light. Broad changes only, even at long range.
      diffuseColor.rgb+=glass*vec3(.058,.117,.168)*(.21+.79*broad);
      diffuseColor.rgb*=1.+.09*(broad-.5);
    `);
  };
}


export function createBay() {
  const positions = [], colors = [], indices = [], surfaces = [];
  const paints = new Map(), haze = new THREE.Color(0x91b5db);
  let seed = 731;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  const pick = list => list[Math.floor(random() * list.length)];
  const { sin, cos, PI } = Math;
  const bell = (x, width) => Math.exp(-((x / width) ** 2));

  function point(u, y, d, paint, light = 1, stone = false) {
    surfaces.push(stone ? 1 : paint===0xffc450 ? 2 : paint===0x39594b || paint===0x304349 ? -1 : 0);
    const x = 980 - 0.48 * u + 0.877 * d, z = 1390 + 0.877 * u + 0.48 * d;
    const mist = THREE.MathUtils.clamp(0.067 + (z - 1100) * 0.000095 + d * 0.00042, 0.045, 0.44);
    return vertex(x,y,z,paint,light,mist);
  }
  function vertex(x,y,z,paint,light,mist) {
    if (!paints.has(paint)) paints.set(paint, new THREE.Color(paint));
    const c = paints.get(paint), i = positions.length / 3;
    const k = light * (1 - mist), warm = Math.min(1, light * 0.82);
    positions.push(x, y, z);
    colors.push(c.r * k * (0.82 + warm * 0.36) + haze.r * mist,
      c.g * k + haze.g * mist, c.b * k * (1.32 - warm * 0.5) + haze.b * mist);
    return i;
  }
  function quad(a, b, c, d) {
    indices.push(a, b, c, a, c, d);
  }
  // Closed ends, open base. The dark downhill face picks up the sea's cool bounce.
  function masonry(u, y, d, w, h, depth, paint) {
    const l = u - w / 2, r = l + w, f = d - depth / 2, b = f + depth;
    function wall(x0,z0,x1,z1,k) {
      quad(point(x0,y,z0,paint,k*0.72),point(x1,y,z1,paint,k*0.72),
        point(x1,y+h,z1,paint,k),point(x0,y+h,z0,paint,k));
    }
    wall(l,f,r,f,0.84); wall(r,f,r,b,1.18); wall(l,b,l,f,0.42); wall(r,b,l,b,0.8);
    quad(point(l,y+h,f,paint,1.22),point(r,y+h,f,paint,1.22),
      point(r,y+h,b,paint,1.22),point(l,y+h,b,paint,1.22));
  }
  // Loft circular sections with a shared, gently irregular outline.
  function loft(u,y,d,w,depth,h,profile,n,paint,rough = 0, crag = false) {
    const phase = random() * PI;
    let last;
    for (const [v,r,light] of profile) {
      const row = [];
      for (let i=0; i<n; i++) {
        const a = phase + i * 2 * PI / n;
        const k = r * (1 + rough * (0.48*sin(3*a) + random()-0.5));
        const illumination = 0.85 + 0.4 * cos(a-0.6);
        const strata = crag ? 0.61+0.19*cos(a*5)+0.24*sin(a*4+v)+0.18*cos(v*50+i) : 1;
        row.push(point(u + w*k*cos(a) - (crag ? v*w*0.37 : 0), y + h*(v+r*rough*(random()-0.5)*0.28),
          d + depth*k*sin(a),paint,light*illumination*strata,crag));
      }
      if (last) for (let i=0;i<n;i++) {
        const j=(i+1)%n;
        if (!r) indices.push(last[i],last[j],row[i]);
        else quad(last[i],last[j],row[j],row[i]);
      }
      last=row;
    }
  }

  const coast = u => 23*sin(u/66) + 14*sin(u/39) + 6*cos(u/14)
    - 92*bell(u+172,92) + 70*bell(u-323,70) - 78*bell(u-512,82);
  const peak = u => (115 + 71*bell(u+123,87) + 37*bell(u-20,86) + 46*bell(u-502,68)
    + 14*sin(u/21) + 7*cos(u/7) + 4*sin(u/3)) * Math.min(1,(700-Math.abs(u))/105);
  function height(u, v) {
    // v parametrises the escarpment. Erosion cuts a deep ravine beneath the viaduct.
    const cliff = 0.6 + 0.29*bell(u+130,140) + 0.24*bell(u-495,80);
    const rise = Math.min(1, v * 1.45);
    const ridge = peak(u) * (1 - (1-rise)**(cliff*2)) * (1-0.96*bell(u-323,45));
    const weathering = 2.6*sin(u*0.22+v*17) + 2*cos(u/6-v*48) + sin(u/1.7+v*78);
    return ridge + weathering - 6 - Math.max(0,v-0.73)*690;
  }
  function depthAt(u,v) {
    return coast(u) + 153*v*v + 48*v + sin(v*98 + sin(u/17)*2)*1.8
      + 4.4*sin(u/4+v*2) + 2.4*cos(u/1.7+v);
  }

  let previous;
  for (let j=0;j<=36;j++) {
    const v=j/36, row=[];
    for (let i=0;i<=350;i++) {
      const u=i*4-700, d=depthAt(u,v), y=height(u,v);
      const flank = (depthAt(u+2,v)-depthAt(u-2,v))*0.25;
      const shelf = sin(v*87+0.9*sin(u/28)+0.26*cos(u/4));
      const vegetation = v>0.5+0.05*sin(u/11)+0.03*random() || (shelf>0.74 && v>0.17);
      const paint = vegetation ? (v>0.57 ? 0x596f3a : 0x768141)
        : y<4 ? 0x6f6b63 : shelf<-0.62 ? 0x98806b : shelf>0.38 ? 0xdec59c : 0xb8a18a;
      const shade = THREE.MathUtils.clamp(0.51+0.38*flank+v*0.38+0.23*sin(u/18)+0.54*(random()-0.5),0.14,1.4);
      row.push(point(u,y,d,paint,shade,!vegetation));
      if (j && i) quad(previous[i-1],previous[i],row[i],row[i-1]);
    }
    previous=row;
  }

  const rock = [[0,1,0.5],[0.5,0.92,0.84],[0.86,0.68,1.06],[1,0,1.25]];
  for (let i=0;i<139;i++) {
    const u=random()*1280-640, w=3+random()**2*12;
    loft(u,-4,coast(u)-random()*24,w,w*0.71,w*(0.8+random()),rock,7,
      pick([0x97887a,0xb4987c,0xc5af95]),0.54,true);
  }
  const crag=[[0,1.2,0.54],[0.21,0.94,0.84],[0.36,1,1.11],[0.43,0.86,0.74],
    [0.69,0.8,1.25],[0.81,0.71,0.79],[0.95,0.5,1.17],[1,0,1.3]];
  for (const [u,d,h] of [[-167,-175,23],[-139,-157,15],[546,-252,80],[594,-205,51]]) {
    loft(u,-6,d,20,25,h,crag,15,0xbdac94,0.46,true);
    for (let i=0;i<8;i++) {
      loft(u+random()*47-24,-5,d+random()*36-29,9+random()*8,10,
        h*(0.15+random()*0.47),crag,6,0xc3a27d,0.52,true);
    }
    loft(u-8,h-10,d,10,10,8,rock,8,0x636635,0.4);
  }

  const stucco = [0xf9e3c0,0xfff6e6,0xe67e4e,0xf5bd5e,0xfbf2e2,0xe89f82,0xa2c4c4,0xc8d49f,0xfff3cf];
  function villa(u,y,d,w,h) {
    const style=Math.floor((u+d+1200)*1.87)%7;
    const depth=12+random()*9, paint=pick(stucco), f=d-depth/2;
    const rooms=style===0 ? 1.36 : style===1 ? 0.72 : 1;
    const top=y+h*rooms;
    masonry(u,y-12,d,w,h*rooms+12,depth,paint);
    const tile=pick([0xc65421,0x983619,0xe9772d,0xa04929]), half=w/2+0.8;
    const pitch=1.6+random()*4.5;
    if(style===1 || style===2) {
      // Limewash terraces with set-back roof rooms and an overhanging cornice.
      masonry(u,top-0.4,d,w+1.9,1.3,depth+1.8,0xffedcb);
      masonry(u,top+0.8,f,w,1.4,1.3,paint);
      masonry(u-w*0.14,top+0.7,d+1,w*0.56,4.5,depth*0.55,0xfff1ce);
      masonry(u-w*0.14,top+5,d+1,w*0.64,0.9,depth*0.66,tile);
    } else {
      const l=point(u-half,top,f-0.7,tile), r=point(u+half,top,f-0.7,tile);
      const a=point(u-half,top,d+depth/2+0.7,tile), b=point(u+half,top,d+depth/2+0.7,tile);
      if(style===0 || style===3) {
        // Narrow gables face the sea, with a shaded and a sunlit roof pitch.
        const ridge=top+pitch+3.6;
        const p=point(u,ridge,f-0.7,tile,1.24), q=point(u,ridge,d+depth/2+0.7,tile,1.55);
        quad(l,a,q,p); quad(p,q,b,r);
        indices.push(point(u-half,top,f-0.6,paint),point(u+half,top,f-0.6,paint),
          point(u,ridge,f-0.6,paint,0.65),a,b,q);
      } else {
        const p=point(u-half*0.67,top+pitch,d,tile,1.48), q=point(u+half*0.67,top+pitch,d,tile,1.48);
        quad(l,r,q,p); quad(a,b,q,p); indices.push(l,p,a,r,q,b);
      }
    }
    if (random()<0.54) masonry(u+w*0.24,top,d+2,2.4,6,2.2,0xe9c196);
    for (let k=0;k<Math.floor((top-y)/6);k++) {
      const level=top-5.15-k*6;
      const count=Math.max(1,Math.floor(w/(style===4 ? 7 : 4.8)));
      for (let j=0;j<count;j++) {
        const x=u-w/2+(j+0.5)*w/count, r=style===4?2.05:1.12;
        const c=random()<0.16 ? 0xffc450 : style===3 ? 0x39594b : 0x304349;
        const a=point(x+r,level+3.1,f-0.15,c), b=point(x-r,level+3.1,f-0.15,c);
        quad(point(x-r,level,f-0.15,c),point(x+r,level,f-0.15,c),a,b);
        if(style===4) {
          const l=point(x-r*0.7,level+4.4,f-0.15,c), h=point(x+r*0.7,level+4.4,f-0.15,c);
          quad(a,b,l,h);
          indices.push(l,h,point(x,level+4.9,f-0.15,c));
        }
      }
      if (random()<0.4) {
        masonry(u,level-0.9,f-0.8,w-1,1,2,0xfdf4dc);
        const awning=pick([0xa53528,0x38776b,0xd79b3b]);
        quad(point(u-half+1.7,level+3.4,f-2.8,awning),point(u+half-1.7,level+3.4,f-2.8,awning),
          point(u+half-1.7,level+4.4,f-0.25,awning),point(u-half+1.7,level+4.4,f-0.25,awning));
      }
    }
  }
  for (let j=0;j<5;j++) {
    for (let u=-346;u<605;) {
      const w=11+random()*14;
      u+=w+random()*6;
      if (Math.abs(u-323)<57 || Math.abs(u-95)<46 && j>=2) continue;
      const town=bell(u-101,185)+0.83*bell(u-460,66)+0.59*bell(u+302,86);
      if (random()>town || j>2 && random()<0.26) continue;
      const v=0.13+0.116*j+random()*0.07;
      if (Math.abs(u+119)<51 && v>0.39) continue;
      const y=height(u,v), d=depthAt(u,v)-11;
      if (y<5) continue;
      // Buttressed terraces extend into the slope even at the cliff's steepest lip.
      const base = Math.max(-3,y-16);
      masonry(u,base,d+8,w+3,y-base,36,0x8e7358);
      for (const side of [-1,1]) masonry(u+side*w*0.42,base,d-10,2.3,y-base,4,0xc3a078);
      if (j<3) {
        const preserve=seed;
        const foot=Math.max(-4,height(u,v-0.32)-18);
        loft(u+5,foot,d+1,w*0.96,21,base-foot+6,crag,7,0xbba181,0.36,true);
        loft(u-w*0.38,base-3,d-12,7,6,8,rock,6,0x485927,0.48);
        seed=preserve;
      }
      masonry(u,y-1,d,w+4,1.8,22,0xefdbb3);
      const h=9+random()*15, savedSeed=seed;
      villa(u,y,d,w,h);
      seed=savedSeed;
    }
  }

  // A tiled cupola with lantern, recessed belfry and a terraced nave.
  const base=height(91,0.56), behind=depthAt(91,0.56)-13;
  masonry(91,base-52,behind,81,53,52,0xccaf8b);
  masonry(91,base-2,behind,84,4,55,0xf7e2bc);
  masonry(85,base,behind,48,23,42,0xffefce);
  masonry(85,base+22,behind,52,3,45,0xed9b54);
  for (const x of [66,78,92,104]) masonry(x,base,behind-21,2.4,22,3,0xe4b97b);
  masonry(85,base,behind-21,8,13,2,0x602f1e);
  for (let i=0;i<5;i++) masonry(85,base-7+i*1.7,behind-31+i,28,1.7,7,0xf7d7a5);
  const dome=[[0,1,0.84],[0.27,0.98,0.96],[0.57,0.85,1.17],[0.79,0.62,1.22],[1,0,1.4]];
  loft(85,base+24,behind,19,19,23,dome,20,0x43918c);
  masonry(85,base+46,behind,6,7,6,0xffe5a8);
  loft(85,base+53,behind,4,4,6,dome,10,0xe5823a);
  masonry(120,base,behind-10,15,45,15,0xffefd5);
  for (const h of [27,43,57]) masonry(120,base+h,behind-10,18,2,18,0xf2bb71);
  for (const side of [-1,1]) for (const back of [-1,1])
    masonry(120+side*5.5,base+45,behind-10+back*5.5,4,12,4,0xfff1cc);
  loft(120,base+59,behind-10,8,8,15,dome,14,0xdd8739);
  masonry(120,base+73,behind-10,1.4,7,1.4,0xebbc58);

  // A fortified signal station stands above the ridge. A squat flanking
  // bastion and a taller watchtower break the profile of the hilltop.
  const fort=depthAt(-116,0.62)-4;
  masonry(-116,152,fort,77,46,41,0xc69669);
  masonry(-116,195,fort,79,4,43,0xffdfae);
  masonry(-118,198,fort+6,42,15,23,0xf5c991);
  masonry(-118,211,fort+6,45,3,26,0x974934);
  for(let i=0;i<6;i++) masonry(-135+i*6,203,fort-5.5,2.8,5.5,0.7,0x46382b);
  // Recessed portcullis with a sandstone arch and steel-blue shadow.
  masonry(-121,173,fort-21,11,12,1.2,0x393136);
  const gate=point(-121,185,fort-21.8,0x453b37);
  for(let i=0;i<9;i++) {
    const corner=(step,r,c)=>point(-121+r*cos(step*PI/9),185+r*sin(step*PI/9),fort-21.8,c);
    const a=corner(i,5.5,0x352f34), b=corner(i+1,5.5,0x352f34);
    indices.push(gate,a,b);
    quad(a,b,corner(i+1,8,0xffdea5),corner(i,8,0xe5b275));
  }
  for (let i=0;i<12;i++) masonry(-151+i*6.3,199,fort-19,3.5,4.4,4,0xf1bc79);
  for(const [u,h] of [[-148,218],[-95,239]]) {
    const front=fort-14;
    masonry(u,164,front,21,h-164,23,0xc68a5d);
    for(const s of [-1,1]) {
      masonry(u+s*9.6,164,front-11.4,2.8,h-168,2.1,0xe5b683);
      masonry(u+s*7.5,h-22,front-12.6,2.3,18,2,0xe9bc80);
      masonry(u+s*4.6,h-32,front-11.6,1.7,5,0.7,0x473c37);
      masonry(u+s*10.6,h-14,front,0.65,7,3.1,0x473c37);
      masonry(u+s*10.6,h-33,front,0.65,5,2.2,0x473c37);
    }
    masonry(u,h-20,front,23,1.9,26,0xf5ce91);
    masonry(u,h-6.2,front,23.7,1.8,25,0x985637);
    masonry(u,h-5,front,24,5,26,0xfdd59b);
    for (let j=0;j<4;j++) {
      masonry(u-10+j*6.7,h,front-11,4,5,4,0xfadb9f);
      masonry(u-10+j*6.7,h,front+11,4,5,4,0xfadb9f);
    }
    for (const dx of [-4.8,0,4.8]) masonry(u+dx,h-15,front-11.6,2.7,7,0.7,0x51342c);
  }
  masonry(-95,239,fort-14,1.25,17,1.25,0x81573a);
  quad(point(-95,256,fort-14,0xe65524),point(-82,255,fort-11,0xff842d),
    point(-83,249,fort-11,0xc44629),point(-95,250,fort-14,0xce4c28));

  // Continuous dipping limestone beds. Each section specifies height,
  // setback, mineral colour and exposure. A recessed tidal notch cuts
  // underneath the low shelf before the talus slopes up towards the fort.
  const strata=[
    [-6,-49,0x615d52,0.5],[2,-48,0x897968,0.64],[6,-38,0x524746,0.51],
    [10,-40,0x5e5045,0.54],[15,-49,0x96765a,0.75],[19,-48,0xe1c7a0,1.12],
    [22,-37,0xc4a178,0.81],[33,-31,0x8f7258,0.62],[39,-34,0xd5b688,1.01],
    [43,-23,0xc6a97f,1.09],[55,-18,0x8b725a,0.68],[62,-25,0xab8b6d,0.84],
    [68,-21,0xdbb889,1.14],[71,-9,0x8c8952,0.86],[78,-6,0x867055,0.63],
    [92,-4,0xb89573,0.94],[97,6,0xe1c69c,1.04],[102,17,0x7b833d,0.87],
    [113,21,0x6a6950,0.72],[119,17,0x958064,0.8],[126,18,0xd4ac83,1.11],
    [129,31,0xad8e70,0.86],[140,34,0x856c54,0.7],[148,32,0xc3a17d,0.84],
    [153,33,0xf1ca91,1.05],[158,46,0x788843,0.91],[166,53,0x987254,0.79],
    [174,61,0xc8a275,0.98],[180,69,0x65793c,0.98],[176,95,0x576833,0.79],
  ];
  function bed(u,k) {
    const [elevation,setback]=strata[k];
    const t=Math.max(0,elevation)/180;
    const summit=bell(u+144,95);
    const dip=(8*sin((u+112)/46+2*t)+4*sin(u/29-t)+1.3*cos(u/8+2*t))*Math.min(1,t*5);
    const shoulder=THREE.MathUtils.smoothstep(u,-293,-185)*(1-THREE.MathUtils.smoothstep(u,-83,-25));
    const y=elevation*(0.79+0.12*summit)*(0.38+0.62*shoulder)+dip+2.5*cos(u/5+t*9);
    const fold=5*sin(u/16+t*6)+4*cos(u/6-t*7)+2*sin(u/3.3+t*10);
    const inlet=15*bell(u+201,18)+10*bell(u+87,12);
    const recess=(1-summit)*(48+120*t)+65*bell(u+235,40)*t;
    const d=coast(u)+setback+fold+inlet+recess;
    return {y,d};
  }
  let lastBed;
  for(let i=0;i<=58;i++) {
    const u=-310+i*5, row=[];
    for(let k=0;k<strata.length;k++) {
      const [,,tint,exposure]=strata[k], {y,d}=bed(u,k);
      const slope=(bed(u+2,k).d-bed(u-2,k).d)/4;
      const shade=THREE.MathUtils.clamp(0.76+slope*0.24+0.09*cos(u/19)+0.07*sin(k*5+u/3),0.44,1.16);
      row.push(point(u,y,d,tint,shade*exposure,true));
      if(lastBed && k>0) quad(lastBed[k-1],row[k-1],row[k],lastBed[k]);
    }
    lastBed=row;
  }
  // A few short joints split the broad faces without scattering fine detail.
  for (const [u,k,w] of [[-192,6,16],[-142,8,17],[-165,12,20],[-129,15,13],
    [-155,20,19],[-108,10,15],[-185,22,14],[-92,6,23],[-94,18,11]]) {
    const {y,d}=bed(u,k);
    loft(u,y-13,d+1,w,14,21,crag,7,0xab9377,0.48,true);
    loft(u-4,y+3,d-5,8,7,6,rock,6,0x526636,0.4);
  }
  // Large fallen slabs overlap in fans, leaving the wave-cut recesses exposed.
  for(const [center,level,radius] of [[-217,0,40],[-149,0,32],[-82,0,26],[-155,9,37],[-95,13,24]]) {
    for(let j=0;j<12;j++) {
      const t=random()*2-1, u=center+t*radius;
      const {y,d}=bed(u,level===0 ? 1 : level);
      const r=(1.2-Math.abs(t)*0.65)*(6+random()*14);
      const setback=level===0 ? -8-random()*14 : -random()*7;
      loft(u,y-6,d+setback,r,r*0.72,6+r*(0.42+random()*0.6),rock,6,
        pick([0xc5a987,0x877464,0xaa876c,0xd8c3a1]),0.44,true);
    }
  }
  for (const [u,k] of [[-225,12],[-205,16],[-184,16],[-170,24],[-147,25],[-135,16],
    [-119,12],[-109,12],[-97,16],[-89,20],[-77,16],[-67,9],[-46,5]]) {
    const {y,d}=bed(u,k);
    for(let j=0;j<4;j++) {
      const size=4+random()*7;
      loft(u+random()*14-7,y-3,d+random()*5,size,size*0.8,size*0.89,rock,6,
        pick([0x526434,0x385537,0x6d772e]),0.37);
    }
    if(k===16 || k===24) {
      loft(u,y-2,d+2,1.25,1.25,11,[[0,1,0.6],[1,0.6,0.85]],5,0x725339);
      loft(u,y+7,d+2,11,8,7,rock,8,0x354c29,0.28);
      loft(u+7,y-1,d,2.6,2.6,14+random()*10,rock,6,0x254639,0.2);
    }
  }
  // Keep the harbour, bridge and upland planting independent of cliff sampling.
  seed=4055614563;
  // Slender beacon and lantern at the end of the stone breakwater.
  const pier=coast(166)-50;
  masonry(165,-3,pier+12,18,10,56,0x8a7565);
  masonry(165,6,pier+12,20,2,56,0xf0d5ab);
  loft(165,8,pier,8,8,21,[[0,1,0.68],[0.16,1,0.96],[0.18,0.87,1],[1,0.63,1.1]],12,0xfff0cd);
  loft(165,24,pier,6,6,7,[[0,1,0.86],[1,0.91,1.1]],12,0xc83b2a);
  loft(165,31,pier,7,7,2,[[0,1,0.76],[1,1,1]],12,0x383944);
  loft(165,33,pier,4.6,4.6,7,[[0,1,1],[1,1,1.5]],10,0xffc850);
  loft(165,40,pier,5.8,5.8,5,[[0,1,1],[1,0,1.38]],12,0xad3829);
  for(let j=0;j<6;j++) masonry(165+4.5*cos(j*PI/3),33,pier+4.5*sin(j*PI/3),0.72,7,0.72,0x393b43);

  // Deep, open barrel vaults under the coastal viaduct.
  const front=coast(323)-92;
  masonry(323,57,front+7,191,5,17,0xf3d4a0);
  masonry(323,57,front+6,192,1.7,19,0x8c644d);
  masonry(323,61.7,front-1,190,2.4,2.5,0xffdfaa);
  for (const u of [233,413]) {
    masonry(u,-4,front+25,27,64,51,0x9e876f);
    loft(u,-4,front,22,18,55,crag,11,0xb8a18a,0.44,true);
  }
  for (let i=0;i<=4;i++) {
    const u=243+i*40;
    masonry(u,-3,front+7,7,61,14,0xb59d85);
    masonry(u,-3,front+7,13,11,22,0x726457);
    masonry(u,7,front+7,13.5,2,23,0xc3a37a);
    masonry(u,9,front+7,9,23,17,0xbe9871);
    masonry(u,31,front+7,12,4,19,0xffdda6);
    if(i===4) break;
    function slice(a) {
      const x=u+20-17*cos(a), y=34+20*sin(a);
      return [point(x,y,front,0xefc79b),point(x,58,front,0xd3b594),
        point(x,y,front+14,0x715744),point(x,58,front+14,0xb99572),
        point(x,y,front-0.6,0xf5c788),point(u+20-20*cos(a),34+23*sin(a),front-0.6,0xffe1b5)];
    }
    let left=slice(0);
    for (let j=1;j<=14;j++) {
      const right=slice(j*PI/14);
      quad(left[4],right[4],right[5],left[5]);
      quad(left[0],right[0],right[1],left[1]); quad(left[0],right[0],right[2],left[2]);
      quad(left[2],right[2],right[3],left[3]);
      left=right;
    }
  }

  // A low limestone quay follows the inlet below the houses. The sloped
  // batter of the retaining wall picks up a dark tidal band just above sea level.
  let quay;
  for (let u=12;u<=224;u+=4) {
    const d=coast(u)-21-6*sin(u/29);
    const edge=[
      point(u,-2,d-3,0x364548),point(u,2,d-2,0x74604c),
      point(u,6,d,0xd2a071),point(u,6.4,d-1,0xffdea4),
      point(u,8,d-1,0xffefd0),point(u,8,d+28,0xccaa84),
    ];
    if (quay) for(let i=1;i<edge.length;i++) quad(quay[i-1],quay[i],edge[i],edge[i-1]);
    if (u%16===0) masonry(u,-1,d,2.6,10,5,0xf1bb88);
    quay=edge;
  }

  const crown=[[0,0.61,0.5],[0.38,1,0.77],[0.76,0.82,1.17],[1,0,1.34]];
  for(let i=0;i<594;i++) {
    const u=random()*1270-635, v=0.19+0.54*random();
    if (Math.abs(u-323)<46 || Math.abs(u-95)<42 && v>0.35) continue;
    const y=height(u,v), d=depthAt(u,v);
    if (y<5) continue;
    const cypress=random()<0.27, r=cypress?1.6+random()*1.6:3+random()*7;
    const foliage=pick([0x325138,0x526728,0x617032,0x314527,0x485530]);
    loft(u,y-5,d,r,r,cypress?20+random()*15:1.68*r,crown,6,foliage,0.38);
    if (!cypress && i%3===0) loft(u+r*0.78,y-3,d,r,r,r*1.53,crown,5,foliage,0.35);
  }

  const material=new THREE.MeshBasicMaterial({vertexColors:true, fog:false, side:THREE.DoubleSide});
  function finish(name) {
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    geometry.setIndex(indices);
    positions.length=colors.length=indices.length=0;
    const mesh=new THREE.Mesh(geometry,material);
    mesh.name=name;
    return mesh;
  }
  const shore=finish('Cliff town');
  lightHarbour(shore.geometry);
  shore.geometry.setAttribute('surface',new THREE.Int8BufferAttribute(surfaces,1));
  shore.material=material.clone();
  harbourFinish(shore.material);
  // Sloops share one mesh and its mirrored draw. x is measured
  // along the keel towards the bow, z across the beam. Heel the entire rig.
  function sloop(cx,cz,yaw,heel,scale,trim) {
    const c=cos(yaw), s=sin(yaw), ca=cos(heel), sa=sin(heel);
    function p(x,y,z,paint,k=1,level=false) {
      const across=level ? z : z*ca+y*sa;
      return vertex(cx+scale*(x*c-across*s),scale*(level ? y : y*ca-z*sa),
        cz+scale*(x*s+across*c),paint,k,0.018+cz*0.00004);
    }
    // Rounded hull stations with a flared bow, deck, boot stripe and antifouling.
    const sections=[[-10,1.62,1.64],[-8,2.26,1.49],[-4,2.74,1.36],
      [0,2.68,1.41],[4,2.14,1.56],[7,1.23,1.77],[10,0.07,2.18]];
    const cabinEnds=[];
    for (const side of [-1,1]) {
      let last;
      for (const [x,w,h] of sections) {
        const row=[p(x*0.8,-1.5,0,0x5d2d29),p(x*0.92,0.03,side*w*0.83,0xa9482b),
          p(x*0.96,0.39,side*w*0.92,0x182e46),p(x*0.98,0.62,side*w*0.97,0x152136),
          p(x*0.98,0.63,side*w*0.97,0xfff1d8),p(x,h,side*w,0xfdf8ee,1.26),p(x,h,0,0xc79c6b)];
        if(last) for(let i=1;i<row.length;i++) quad(last[i-1],last[i],row[i],row[i-1]);
        else for(let i=1;i<row.length-1;i++) indices.push(row[0],row[i],row[i+1]);
        last=row;
      }
      // Low coachroof with wraparound smoked glazing.
      let cabin;
      for (const [x,w,h] of [[-5,1.66,2.24],[-3,1.84,2.92],[1,1.5,2.74],[4,1,1.75]]) {
        const rise=h-1.32;
        const section=[p(x,1.32,side*w,0xcdcec9),p(x,h-0.58*rise,side*w*0.93,0x1c4760),
          p(x,h-0.17*rise,side*w*0.88,0x142d43),p(x,h,side*w*0.84,0xffeedb,1.46),p(x,h+0.08,0,0xfff9df)];
        if(cabin) for(let i=1;i<section.length;i++) quad(cabin[i-1],cabin[i],section[i],section[i-1]);
        if(x===-5 || x===4) cabinEnds.push(section);
        cabin=section;
      }
      // Two diverging, gently scalloped wakes taper out behind the stern.
      let foam;
      for (let i=0;i<=14;i++) {
        const t=i/14, x=5-37*t, z=side*(1.7+9*t+0.27*sin(32*t));
        const width=0.18+1.1*sin(t*PI);
        const edge=[p(x,0.09,z,0x63aeba,1,true),p(x,0.23+0.2*sin(21*t)**2,z+side*width,0xe6ffff,1.14-t*0.63,true),
          p(x,0.08,z+side*width*1.3,0x69a7b9,1,true)];
        if(foam) for(let j=1;j<3;j++) quad(foam[j-1],foam[j],edge[j],edge[j-1]);
        foam=edge;
      }
    }
    for(let i=0;i<2;i++) {
      const a=cabinEnds[i], b=cabinEnds[i+2];
      for(let j=0;j<3;j++) quad(a[j],a[j+1],b[j+1],b[j]);
      indices.push(a[3],b[3],a[4]);
    }
    function spar(a,b,r,paint) {
      const along=new THREE.Vector3().subVectors(b,a).normalize();
      const up=new THREE.Vector3(-along.y,along.x,0).normalize();
      const across=new THREE.Vector3().crossVectors(up,along);
      let pair;
      for(let i=0;i<=5;i++) {
        const t=i*2*PI/5;
        const delta=up.clone().multiplyScalar(r*cos(t)).addScaledVector(across,r*sin(t));
        const edge=[a,b].map(v=>p(v.x+delta.x,v.y+delta.y,v.z+delta.z,paint,0.85+0.34*cos(t)));
        if(pair) quad(...pair,edge[1],edge[0]);
        pair=edge;
      }
    }
    const V=THREE.Vector3, mast=new V(0,24,0);
    spar(new V(0,1.5,0),mast,0.19,0xd0d8e6);
    spar(new V(0,3.53,0),new V(-9.7,3.75,1.9),0.17,0x26374c);
    spar(new V(9.62,2,0),new V(0,22.6,0),0.056,0x465165);
    spar(new V(-9.75,1.6,0),mast,0.055,0x495668);
    for(const side of [-1,1]) spar(new V(-1,1.41,side*2.53),new V(0,16,0),0.043,0x576474);
    // Broadseam camber peaks forward of mid-chord, with progressive twist
    // towards the masthead. Separate leeches leave a slit of light between sails.
    for(const main of [true,false]) {
      let prev;
      for (const t of [0,0.055,0.17,0.31,0.46,0.6,0.76,0.86,0.91,0.96,1]) {
        const row=[];
        for(let i=0;i<=8;i++) {
          const q=i/8, chord=main ? 9.32*(1-t)+sin(PI*t)*1.1 : 8.24*(1-t);
          const x=main ? -0.24-q*chord : 9.38*(1-t)+0.21-q*chord;
          const y=main ? 3.79+19.4*t+0.24*q : 2.34+19.5*t+1.52*q*(1-t);
          const z=chord*(sin(PI*q)*0.22*(1.2-q*0.42)+q*(0.19+t*0.12));
          const cloth=main && t>=0.91 ? trim : main ? 0xfffbec : 0xddecff;
          const shade=(main?1.09:0.91)+0.48*cos(q*PI)+0.15*t;
          row.push(p(x,y,z,cloth,t===0 ? shade*0.52 : shade));
        }
        if(prev) for(let i=1;i<row.length;i++) {
          if(t===1 && !main) indices.push(prev[i-1],prev[i],row[i]);
          else quad(prev[i-1],prev[i],row[i],row[i-1]);
        }
        prev=row;
      }
    }
    indices.push(p(0,24,0,trim),p(-2.56,23.74,0.45,trim),p(0,23.23,0,trim,0.78));
  }
  sloop(247,410,-0.46,-0.12,1,0xe45831);
  sloop(205,505,2.64,0.15,0.78,0x247f99);

  const bay=new THREE.Group();
  bay.name='Gulf of the Bell Tower';
  bay.add(shore,finish('Sloops'));
  return bay;
}

// Both the visible scene and mirror use these same offsets. A full headland
// translation would put the nearer boats on land at the crest of the inlet.
export function positionBay(group,focus,z,weight) {
  const inlet=Math.sin(z/1210);
  group.position.set(focus.x,-290*(1-weight),focus.z);
  group.children[0].position.set(-437*inlet,0,-424*inlet);
  group.children[1].position.set(-23*inlet,0,-108*inlet);
}
