import { fbm2, noise2, smoothstep } from '../util.js';

// Independent of the camera. The worker runs with the default world seed,
// matching the initial RoadNetwork used to construct the atmosphere.
export function buildRanges() {
  return Array.from({length:3},(_,layer)=>{
    const count=1440,rows=36;
    const pos=new Float32Array(count*(rows+1)*3);
    const indices=new Uint16Array(count*rows*6);
    const grain=new Float32Array(count*(rows+1));
    let vertex=0, index=0;
    const radius=[4580,3570,2680][layer];
    const peak=[845,574,362][layer];
    const seed=layer*37+71;
    const profile=Array.from({length:rows+1},(_,j)=>Math.pow(Math.sin(Math.PI*j/rows),1.45));
    for(let i=0;i<count;i++){
      const angle=i/count*2*Math.PI,x=Math.sin(angle),z=Math.cos(angle);
      const a=x*radius,b=z*radius;
      const pass=smoothstep(0.03,0.71, Math.hypot(x-0.19,z-0.98));
      const ridges=fbm2(a/970,b/970,4,seed);
      const relief=(0.26+pass*0.84)*(0.94+ridges*0.49);
      const drift=noise2(a/210,b/210,seed+10)*112;
      for(let j=0;j<=rows;j++){
        const t=j/rows;
        const radial=radius+920*(t-0.55)+drift;
        const u=x*radial,v=z*radial;
        const fold=fbm2(u/345,v/345,5,seed+20);
        const spur=Math.abs(noise2(u/90,v/124,seed+21));
        const crest=0.85+fold*0.23+0.039*spur+.017*noise2(u/51,v/41,seed+24);
        const h=peak*relief*crest*profile[j]-29;
        grain[vertex/3]=noise2(u/50,v/50,16);
        pos[vertex++]=u; pos[vertex++]=h; pos[vertex++]=v;
        const k=i*(rows+1)+j,next=((i+1)%count)*(rows+1)+j;
        if(j!==rows){
          indices[index++]=k; indices[index++]=k+1; indices[index++]=next;
          indices[index++]=next; indices[index++]=k+1; indices[index++]=next+1;
        }
      }
    }
    return {pos,indices,grain,radius,peak,count,rows};
  });
}
