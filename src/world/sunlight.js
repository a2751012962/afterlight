import * as THREE from 'three';
import { binary } from '../render/binary.js';

export const SUN_DIRECTION = new THREE.Vector3(.241, .193, .969).normalize();
let terraces, harbour;
export async function loadIslandLight() {
  const field = name => binary('props/'+name+'-light.bin').catch(() => null);
  [terraces, harbour] = await Promise.all([field('island'), field('bay')]);
}

// Detect geometry, transform or solar changes before applying an offline bake.
export function islandKey(geometry, yaw) {
  let key = 2166136261;
  const add = x => { key = Math.imul(key ^ Math.round(x * 1000), 16777619); };
  for (const x of [...SUN_DIRECTION.toArray(),yaw]) add(x);
  for (const name of ['position','normal','color']) {
    const data=geometry.attributes[name].array;
    for (let i=0;i<data.length;i++) add(data[i]);
  }
  for (const x of geometry.index.array) key = Math.imul(key ^ x,16777619);
  return key >>> 0;
}

// Bakes contain a directory of {geometry fingerprint, vertex count, byte offset}.
function readField(bytes, geo, yaw, id) {
  const off=id*12, count=geo.attributes.position.count;
  if (!bytes || off+12>bytes.byteLength) return;
  const view=new DataView(bytes), start=view.getUint32(off+8,true);
  if (start<off+12 || start+count*4>bytes.byteLength || view.getUint32(off+4,true)!==count) return;
  if (view.getUint32(off,true)===islandKey(geo,yaw)) return new Uint8Array(bytes,start,count*4);
}

export function bindLighting(geo, yaw, id) {
  let values=readField(terraces,geo,yaw,id);
  if (!values) {
    values=new Uint8Array(geo.attributes.position.count*4);
    for(let i=0;i<values.length;i+=4){values[i]=213;values[i+1]=255;values[i+2]=18;}
  }
  geo.setAttribute('islandLight',new THREE.BufferAttribute(values,4,true));
}

export function lightHarbour(geo) {
  if (!harbour) return;
  geo.computeVertexNormals();
  const field=readField(harbour,geo,0,0);
  geo.deleteAttribute('normal');
  if (!field) return;
  // Bake the result into linear vertex colours once, shared by the water mirror.
  const rgb=geo.attributes.color.array;
  for (let i=0,j=0;i<field.length;i+=4,j+=3) {
    const sky=field[i]/255, sun=field[i+1]/255, bounce=field[i+2]/255, warm=field[i+3]/255;
    const fill=.41+.66*sky+.44*bounce;
    rgb[j]*=fill+.56*sun+.64*warm;
    rgb[j+1]*=fill+.39*sun+.39*warm;
    rgb[j+2]*=fill+.18*sun+.23*warm+.14*(1.-sun);
  }
}
