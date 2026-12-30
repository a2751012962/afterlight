import { Matrix4, Vector3 } from 'three';

// Bound both convex volumes in screen UVs before the full-screen fog pass.
// The near and far rectangles contain all six clipping planes in scattering.js.
// The rear box encloses both three-metre lamp spheres, including their falloff.
const projection=new Matrix4(),up=new Vector3();

function project(box,origin,side,axis,z0,z1,tail) {
  const m=projection.elements;
  let x0=1,y0=1,x1=0,y1=0,behind=0;
  for(let k=0;k<8;k++) {
    const z=k&4?z1:z0;
    const x=(k&1?1:-1)*(tail?tail.z+3:origin.w+.6+.46*z);
    const y=tail?tail.y+(k&2?3:-3):(k&2?.06+.043*z:-.35-.39*z);
    const X=origin.x+x*side.x+y*up.x+z*axis.x;
    const Y=origin.y+x*side.y+y*up.y+z*axis.y;
    const Z=origin.z+x*side.z+y*up.z+z*axis.z;
    const w=m[3]*X+m[7]*Y+m[11]*Z+m[15];
    if(w<=0){behind++;continue;}
    const u=.5+.5*(m[0]*X+m[4]*Y+m[8]*Z+m[12])/w;
    const v=.5+.5*(m[1]*X+m[5]*Y+m[9]*Z+m[13])/w;
    x0=Math.min(x0,u);y0=Math.min(y0,v);
    x1=Math.max(x1,u);y1=Math.max(y1,v);
  }
  // If a volume crosses the eye plane its projected corners alone do not
  // bound it. Let the original per-ray clipping handle this case.
  if(behind===8)return box.set(1,1,0,0);
  if(behind)return box.set(0,0,1,1);
  return box.set(x0-.004,y0-.004,x1+.004,y1+.004);
}

export function projectLampBounds(camera,uniforms) {
  projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  for(let i=0;i<uniforms.lampCount.value;i++){
    const origin=uniforms.lampCentre.value[i],axis=uniforms.lampAxis.value[i];
    const side=uniforms.lampRight.value[i],tail=uniforms.lampRear.value[i];
    up.crossVectors(axis,side);
    project(uniforms.beamUV.value[i],origin,side,axis,.06,46,null);
    project(uniforms.tailUV.value[i],origin,side,axis,-tail.x-3,-tail.x+3,tail);
  }
}
