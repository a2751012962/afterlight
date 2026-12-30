import * as THREE from 'three';
import { RNG, noise2 } from '../util.js';

// Four small clumps in one atlas. Linear grey is the sky exposure of a blade,
// alpha its coverage. Generate once, without requests or canvas readback.
function bladeAtlas() {
  const w = 1024, h = 128, bytes = new Uint8Array(w * h * 4), random = new RNG(9123);
  for (let tile = 0; tile < 4; tile++) {
    for (let i = 0; i < 66; i++) {
      const base = random.range(19, 237), lean = random.range(-42, 42);
      const height = Math.floor(random.range(48, 120) * (1 - Math.abs(base - 128) / 345));
      const width = random.range(1.46, 4.27), shade = random.range(.53, 1);
      for (let y = 0; y < height; y++) {
        const t = y / height, mid = base + lean * t * (.3 + .7 * t), r = width * (1 - t * t) * .5;
        for (let x = Math.floor(mid - r); x <= Math.ceil(mid + r); x++) {
          if (x < 3 || x > 252) continue;
          const a = Math.min(1, r + .52 - Math.abs(x - mid));
          if (a <= 0) continue;
          const j = 4 * (w * y + tile * 256 + x);
          const value = shade * (.42 + .58 * t) * (x < mid ? .82 : 1);
          bytes[j] = 255 * value;
          bytes[j + 1] = 255 * value * (1 - t * .126);
          bytes[j + 2] = 255 * value * (.64 + t * .31);
          bytes[j + 3] = Math.max(bytes[j + 3], a * 255);
        }
      }
    }
  }
  // Filter colour times area so mip levels do not pick up black from
  // transparent texels. Undo the weighting only for resolved blades.
  for (let i=0; i<bytes.length; i+=4) {
    const a=bytes[i+3]/255;
    for (let c=i; c<i+3; c++) bytes[c]*=a;
  }
  const map = new THREE.DataTexture(bytes, w, h);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}

function meadowMaterial(wind) {
  const mat = new THREE.MeshLambertMaterial({
    map: bladeAtlas(), side: THREE.DoubleSide, alphaTest: .19, alphaToCoverage: true,
  });
  mat.userData.noWear = true;
  mat.onBeforeCompile = sh => {
    sh.uniforms.gustTime = wind;
    sh.vertexShader = 'uniform float gustTime; attribute vec2 bladeRoot;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vec3 root = instanceMatrix[3].xyz;
      float keep = 1. - smoothstep(31., 68., distance(root, cameraPosition));
      vec2 cell = root.xz + bladeRoot * vec2(3.68, 5.67);
      vec3 h = fract(cell.xyx * vec3(.1031,.1030,.0973));
      h += dot(h, h.yzx+33.33);
      vec2 jitter = fract((h.xx+h.yz)*h.zy) - .5;
      transformed.xz += jitter * .31;
      vec2 p = (instanceMatrix * vec4(transformed.x, 0., transformed.z, 1.)).xz;
      float breeze = sin(dot(p,vec2(.42,.74)) + sin(p.x * .78) + gustTime * 1.62);
      transformed.x += position.y * (.16 * breeze + .22 * jitter.x);
      transformed.z += position.y * (.09 * breeze + .17 * jitter.y);
      transformed.xz = mix(bladeRoot,transformed.xz,keep);
      transformed.y = (position.y + .045) * keep * (.94 + .41*jitter.y) - .045;
    `);
    sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', `
      float area=diffuseColor.a;
      if (area<.035) discard;
      diffuseColor.rgb *= mix(.54,1.,area) / max(area,.30);
      diffuseColor.a = smoothstep(.038,.635,area);
    `).replace('#include <normal_fragment_begin>', `
      #include <normal_fragment_begin>
      // Both sides belong to the same upright clump with a sky-facing normal.
      normal *= faceDirection;
    `).replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      // Forward scatter from leaves broadens the warm side of the field.
      float tip = smoothstep(.11,.93,vMapUv.y);
      reflectedLight.indirectDiffuse *= mix(vec3(.74,.87,.97),vec3(1.12,1.16,.99),tip);
      #if NUM_DIR_LIGHTS > 0
        vec3 eye=normalize(vViewPosition), sun=directionalLights[0].direction;
        float forward = max(0.,dot(-eye,sun));
        reflectedLight.directDiffuse *= vec3(1.095,1.10,.97) + vec3(.83,.59,.21)*tip*forward*forward;
        float sheen=max(0.,dot(reflect(-sun,normal),eye));
        reflectedLight.directDiffuse += directionalLights[0].color*tip*(.012*pow(sheen,7.));
      #endif
    `);
  };
  return mat;
}

// A 2 x 3 m cell, shared by every instance. Positions are in cell coordinates.
function meadowGeometry() {
  const random = new RNG(2279), p = [], uv = [], normals = [], idx = [], roots = [];
  for (let i = 0; i < 60; i++) {
    const x = random.range(-.49, .49), z = random.range(-.49, .49);
    const a = random.next() * 6.283, w = random.range(.29, .56);
    const dx = Math.cos(a) * w / 2, dz = Math.sin(a) * w / 3;
    const h = random.range(.24, .54), s = (i % 4) / 4, j = i * 4;
    for (const [side, tip] of [[-1,0],[1,0],[-1,1],[1,1]]) {
      p.push(x + dx * side + .032 * tip, tip ? h : -.045, z + dz * side);
      uv.push(s + (side + 1) * .125, tip ? 1 : .005);
      roots.push(x,z);
      normals.push(.59 * Math.sin(a), .94, .59 * Math.cos(a));
    }
    idx.push(j,j+1,j+2, j+2,j+1,j+3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p,3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('bladeRoot', new THREE.Float32BufferAttribute(roots,2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals,3));
  geo.setIndex(idx);
  geo.normalizeNormals();
  return geo;
}

let blades, meadow;
export function* buildMeadow(ground, widths, context, clear, wind, objects) {
  const { net, ctx } = context, { position:p } = ground.attributes;
  const cols = widths.length, rows = p.count / cols - 1;
  const a = new THREE.Vector3(), b = a.clone(), c = a.clone(), d = a.clone();
  const pivot = a.clone(), up = a.clone(), m = new THREE.Matrix4(), tint = new THREE.Color();
  const first = widths.indexOf(-44), end = widths.indexOf(44);
  blades ??= meadowGeometry();
  meadow ??= meadowMaterial(wind);
  const shade = ground.userData.skyVisibility;
  // Small strips let the frustum reject the opposite bank and the far
  // end of the chunk before any blade vertices reach the GPU.
  const strip=8, half=(first+end)/2;
  for(let start=0;start<rows;start+=strip) for(const left of [first,half]) {
    yield;
    const grass = new THREE.InstancedMesh(blades,meadow,strip*(half-first));
    let count=0;
    for(let row=start;row<Math.min(rows,start+strip);row++) for(let col=left;col<left+half-first;col++) {
      const i = row * cols + col, w = widths[col] + 1;
      if (Math.abs(w) < net.main.half + net.main.shoulder + 1.45) continue;
      b.fromBufferAttribute(p,i+1); c.fromBufferAttribute(p,i+cols);
      pivot.addVectors(b,c).multiplyScalar(.5);
      if (pivot.y < 3.1 || !clear(net,ctx,w,pivot.z,1.45)) continue;
      a.fromBufferAttribute(p,i); d.fromBufferAttribute(p,i+cols+1);
      // The two edge averages retain road banking and camber on either side.
      a.sub(b); d.sub(c); c.sub(b);
      a.sub(d).multiplyScalar(.5);
      c.sub(a);
      if (Math.abs(a.y) > 1.7 || Math.abs(c.y) > 2.55) continue;
      const moisture = noise2(w*.15,pivot.z*.125,801);
      const variety = noise2(w*.072,pivot.z*.063,817);
      const edge = THREE.MathUtils.smoothstep(Math.abs(w)+moisture*3,30,45);
      const k = (.83 + .45 * moisture + .24 * variety) * (1-edge);
      if (k < .14) continue;
      up.set(0,k,0);
      if ((row + col) % 2) { a.negate(); c.negate(); }
      m.makeBasis(a,up,c).setPosition(pivot);
      grass.setMatrixAt(count,m);
      tint.setRGB(.329-.135*variety,.447+.132*moisture,.126+.044*moisture);
      if (shade) tint.multiplyScalar(.5 * (shade[i+1] + shade[i+cols]));
      grass.setColorAt(count++,tint);
    }
    grass.count=count;
    if (!count) { grass.dispose(); continue; }
    grass.receiveShadow=true;
    grass.computeBoundingSphere();
    grass.name='Meadow';
    objects.push({mesh:grass,key:'meadow',z:grass.boundingSphere.center.z});
  }
}
