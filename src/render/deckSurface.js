// The mesh spans 18.4 metres across the road. Its second UV coordinate
// increments once per nine metres of arc length, even on loops and banks.
// Use the projected pixel footprint before tiling any of the small features.
export const deckSurface = /* glsl */ `
  {
    vec2 metres = vec2((vMapUv.x-.5)*18.4, vMapUv.y*9.);
    vec2 footprint = max(fwidth(metres),vec2(.0001));
    float row = mod(metres.y+1.125,2.25)-1.125;
    float gap = clamp((min(row+footprint.y*.5,.008)-max(row-footprint.y*.5,-.008))/footprint.y,0.,1.);
    float bevel = clamp((min(row+footprint.y*.5,.015)-max(row-footprint.y*.5,.008))/footprint.y,0.,1.);
    float visible = 1.-smoothstep(.045,.21,footprint.y);
    // Two rows of recessed hex fasteners on either side of a plate joint.
    vec2 q = vec2(mod(metres.x,.575)-.2875, abs(row)-.064);
    float radius=length(q);
    float aa=max(.0005,.55*dot(abs(q)/max(.0001,radius),footprint));
    float rim=(1.-smoothstep(.029-aa,.029+aa,radius))*visible;
    float head=(1.-smoothstep(.022-aa,.022+aa,radius))*visible;
    float hexDist=max(abs(q.x),dot(abs(q),vec2(.5,.866)));
    float socket=(1.-smoothstep(.008-aa,.008+aa,hexDist))*visible;
    float lip=clamp(dot(q,vec2(-.47,.88))/.022,-1.,1.);
    diffuseColor.rgb*=1.-.86*gap+.66*bevel;
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.004),rim);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.155,.177,.205)*(.82+.57*lip),head);
    diffuseColor.rgb*=1.-.96*socket;
    roughnessFactor=mix(roughnessFactor,.81,clamp(gap+rim,0.,1.));
    roughnessFactor=mix(roughnessFactor,.33,head);
    metalnessFactor=mix(metalnessFactor,.86,head);
    // Fine mill marks on the plate, with two different lengths of run.
    vec2 phase=metres.x*vec2(212.,359.)+metres.y*vec2(1.3962634,-2.0943951);
    phase+=1.4*sin(metres.x*vec2(41.,-62.)+metres.y*vec2(4.1887902,2.7925268));
    vec2 weight=1.-smoothstep(vec2(.84),vec2(3.),fwidth(phase));
    float cut=dot(sin(phase)*weight,vec2(.55,.45));
    float finish=(1.-rim)*(1.-gap);
    diffuseColor.rgb*=1.+cut*.069*finish;
    roughnessFactor=clamp(roughnessFactor+cut*.021*finish,.12,1.);
    #ifdef TWILL_INSERT
      float band=abs(abs(metres.x)-2.3);
      float edge=.5*footprint.x;
      float insert=1.-smoothstep(.934-edge,.934+edge,band);
      float trim=clamp((min(band+edge,.952)-max(band-edge,.934))/footprint.x,0.,1.);
      vec2 fibre=vec2(metres.x+metres.y,metres.x-metres.y)*314.159265;
      vec2 fade=1.-smoothstep(vec2(.95),vec2(3.),fwidth(fibre));
      float weave=dot(cos(fibre)*fade,vec2(.64,.36));
      diffuseColor.rgb*=1.+insert*weave*.25;
      roughnessFactor+=insert*.055*weave;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.135,.163,.205),trim*finish);
      metalnessFactor=mix(metalnessFactor,.77,trim);
    #endif
  }
`;

export function detailDeck(material, twill=false) {
  const previous=material.onBeforeCompile;
  const previousKey=material.customProgramCacheKey();
  if (twill) material.defines={...material.defines,TWILL_INSERT:1};
  material.onBeforeCompile=function(shader,renderer) {
    previous.call(this,shader,renderer);
    shader.fragmentShader=shader.fragmentShader.replace('#include <metalnessmap_fragment>',
      '#include <metalnessmap_fragment>\n'+deckSurface);
  };
  material.customProgramCacheKey=()=>previousKey+'|machined2';
}

