import * as THREE from 'three';

// A grove or rooftop batch spans 96 m and can have models on both sides of the road.
// Source transforms are immutable. A shadow, the road mirror and the paint
// probe can all see trees outside the player's view in the same frame.
const batches=new WeakMap();
const matrix=new THREE.Matrix4();
const sphere=new THREE.Sphere();
const identity=new THREE.Matrix4();

function intersectsBatch(frustum) {
  if(!frustum.intersectsObject(this)) return false;
  const batch=batches.get(this), geometry=this.geometry;
  const {transforms,colors,indices}=batch;
  let bounds=batch.shapes.get(geometry);
  if(!bounds) {
    if(!geometry.boundingSphere) geometry.computeBoundingSphere();
    // Store compact bounds for dense strips instead of retaining a sphere
    // and a vector object per grass clump.
    bounds=new Float32Array(batch.size*4);
    for(let i=0;i<batch.size;i++){
      matrix.fromArray(transforms.array,i*16);
      sphere.copy(geometry.boundingSphere).applyMatrix4(matrix);
      sphere.center.toArray(bounds,i*4);
      bounds[i*4+3]=sphere.radius+batch.margin;
    }
    batch.shapes.set(geometry,bounds);
  }
  const fixed=this.matrixWorld.equals(identity);
  let count=0, changed=false;
  for(let i=0;i<batch.size;i++){
    sphere.center.fromArray(bounds,i*4);
    sphere.radius=bounds[i*4+3];
    if(!fixed) sphere.applyMatrix4(this.matrixWorld);
    if(!frustum.intersectsSphere(sphere)) continue;
    if(!indices) return true;
    if(indices[count]!==i) {
      this.instanceMatrix.copyAt(count,transforms,i);
      if(colors) this.instanceColor.copyAt(count,colors,i);
      indices[count]=i;
      changed=true;
    }
    count++;
  }
  if(!indices) return false;
  this.count=count;
  if(changed) {
    this.instanceMatrix.needsUpdate=true;
    if(colors) this.instanceColor.needsUpdate=true;
  }
  return count>0;
}

export function refineStaticBatch(mesh,primary=false,windMargin=0) {
  const size=mesh.count;
  // This sphere must always describe the complete, unfiltered batch.
  if(!mesh.boundingSphere) mesh.computeBoundingSphere();
  if(windMargin) mesh.boundingSphere.radius+=windMargin;
  if(size<2) return;
  const transforms=mesh.instanceMatrix, colors=mesh.instanceColor;
  // Only the main-view batch may have a compact draw list. Keep the original
  // buffers for the sprigs and all passes sharing the silhouette.
  let indices=null;
  if(primary){
    mesh.instanceMatrix=transforms.clone().setUsage(THREE.DynamicDrawUsage);
    if(colors) mesh.instanceColor=colors.clone().setUsage(THREE.DynamicDrawUsage);
    indices=Uint32Array.from({length:size},(_,i)=>i);
  }
  batches.set(mesh,{transforms,colors,indices,size,margin:.04+windMargin,shapes:new WeakMap()});
  mesh.intersectsFrustum=intersectsBatch;
}
