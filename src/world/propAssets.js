// Blender-built scenery (tools/blender/props.py): named meshes with per-vertex colour.
// Geometry is converted to the layout the prop batcher expects (non-indexed, rgb colour, uv).
import * as THREE from 'three';
import { binary, model } from '../render/binary.js';

const store = new Map();

export async function loadPropAssets() {
  const kits = Promise.all(['desert', 'city', 'coast'].map(loadKit));
  const optional = key => binary('props/coast-'+key+'.bin').catch(() => null);
  const [, data, light, skyline] = await Promise.all([kits, optional('lod'), optional('light'),
    binary('props/skyline.bin').catch(()=>null)]);
  if (!store.has('coastTree0')) return;
  if (light) {
    const view = new DataView(light);
    let offset = 0;
    for (let i=0; i<8; i++) {
      const g = store.get('coastTree'+i), count = g?.attributes.position.count;
      if (!count || offset+8+4*count>light.byteLength || count!==view.getUint32(offset,true)
          || g.index.count!==view.getUint32(offset+4,true)) break;
      g.setAttribute('treeLight',new THREE.BufferAttribute(new Uint8Array(light,offset+8,count*4),4,true));
      offset += 8+4*count;
    }
  }
  if (skyline) {
    // A stale optional index file must never invalidate the full model.
    const names=['acBank','acUnit','roofTank','stairHut','antenna',
      ...Array.from({length:8},(_,i)=>'coastTree'+i)];
    const view=new DataView(skyline);
    let offset=0;
    for(const key of names){
      if(offset+8>view.byteLength)break;
      const vertices=view.getUint32(offset,true),size=view.getUint32(offset+4,true);
      offset+=8;
      if(!size || size%3 || offset+size*2>view.byteLength)break;
      const source=store.get(key),ids=new Uint16Array(skyline,offset,size);
      offset+=size*2;
      if(vertices!==source?.attributes.position.count || ids.some(i=>i>=vertices))continue;
      const geo=new THREE.BufferGeometry();
      for(const [name,attr] of Object.entries(source.attributes))geo.setAttribute(name,attr);
      geo.setIndex(new THREE.BufferAttribute(ids,1));
      geo.boundingSphere=source.boundingSphere;
      geo.name=key+'Skyline';
      store.set(geo.name,geo);
    }
  }
  if (!data) return;
  try {
    const view=new DataView(data);
    let cursor=0;
    for(let i=0;i<16 && cursor<data.byteLength;i++) {
      const name='coastTree'+(i%8), source=store.get(name);
      const size=view.getUint32(cursor+8,true);
      if(source.attributes.position.count!==view.getUint32(cursor,true) ||
         source.index.count!==view.getUint32(cursor+4,true)) throw Error('Rebuild tree LOD');
      cursor+=12;
      const g=new THREE.BufferGeometry();
      for(const [key,attrib] of Object.entries(source.attributes)) g.setAttribute(key,attrib);
      g.setIndex(new THREE.BufferAttribute(new Uint16Array(data,cursor,size),1));
      g.boundingSphere=source.boundingSphere;
      g.name=name+(i<8 ? 'LOD':'Far');
      store.set(g.name,g);
      cursor+=size*2;
    }
  } catch(e) {console.warn('Using full tree silhouettes',e);}
}

async function loadKit(kit) {
  try {
    const gltf = await model('props/'+kit+'.glb'); gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
      if (kit === 'coast') {
        g.name=o.name;
        g.computeBoundingSphere();
        store.set(o.name,g);
        return;
      }
      if (g.index) g = g.toNonIndexed();
      const c = g.attributes.color;
      if (c) {
        const n = c.count, rgb = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { rgb[i * 3] = c.getX(i); rgb[i * 3 + 1] = c.getY(i); rgb[i * 3 + 2] = c.getZ(i); }
        g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
      }
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.computeBoundingSphere(); store.set(o.name, g);
    });
  } catch (e) { console.warn('prop assets unavailable, using procedural props', e); }
}

export function propAsset(name) { return store.get(name) || null; }
