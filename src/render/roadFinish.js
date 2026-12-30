// Object-space aggregate, shared by asphalt and the thin thermoplastic above
// it. Both ribbons carry lateral distance and arc length in units of 7 m.
export const aggregateGLSL = /* glsl */ `
  // Evaluate paving joints and scuffs in metres. Filter across each strip
  // so a long grazing pixel still resolves detail in the shorter dimension.
  vec2 roadWear(vec2 metres, float rut) {
    float arc=metres.y, across=metres.x;
    float footprint=max(fwidth(across),.001);
    float paving=floor((across+1.1)/3.5);
    float bend=sin(arc*.21)*.012+sin(arc*.71)*.006;
    float d=abs(across-3.5*paving-.64+bend);
    float repair=smoothstep(-.45,.5,sin(arc*.159+4.7*paving)+.63*sin(arc*.47-paving));
    float width=.013+.024*repair;
    float joint=(1.-smoothstep(width-.52*footprint,width+.52*footprint,d))*
      min(1.,2.*width/footprint)*repair;
    vec2 phase=across*vec2(31.3,67.7)+arc*vec2(.15,-.29)+bend*vec2(12.,32.);
    vec2 visible=1.-smoothstep(vec2(1.2),vec2(3.1),fwidth(phase));
    float streak=dot(sin(phase)*visible,vec2(.58,.42));
    return vec2(joint,streak*(.32+.68*rut));
  }
  vec2 crushedStone(vec2 metres) {
    // Project the pixel before taking the fractional coordinate. A long
    // grazing pixel covers many grains even when its short axis is sharp.
    vec2 p = mat2(.8,.6,-.6,.8) * metres * 69.;
    float pixel = max(length(dFdx(p)),length(dFdy(p)));
    float resolved = 1. - smoothstep(.17,.68,pixel);
    if (resolved <= 0.) return vec2(0.);
    ivec2 cell = ivec2(floor(p));
    vec2 q = fract(p);
    // Four jittered centres. The maximum extent plus jitter is below one
    // cell, so a stone crossing a lattice boundary has the same seed there.
    uint seed = uint(cell.x) * 1664525u + uint(cell.y) * 1013904223u;
    uvec4 h = seed + uvec4(0u,1664525u,1013904223u,1015568748u);
    h = (h ^ (h >> 16u)) * 2246822519u;
    h = (h ^ (h >> 13u)) * 3266489917u;
    h ^= h >> 16u;
    vec4 x = q.x - vec4(0.,1.,0.,1.) - (vec4(h & 255u)/255. - .5)*.71;
    vec4 y = q.y - vec4(0.,0.,1.,1.) - (vec4((h >> 8u) & 255u)/255. - .5)*.71;
    vec4 shade = vec4(h >> 24u)/255.;
    vec4 axis = vec4((h >> 16u) & 255u)/255.;
    vec4 a = abs(x + (axis-.5)*y);
    vec4 b = abs(y - (axis-.5)*x) * (.87+.74*shade);
    vec4 edge = max(max(a,b),.73*(a+b)) - (.212 + .32*axis);
    float aa = max(.046, pixel*.55);
    vec4 cover = 1.-smoothstep(vec4(-aa),vec4(aa),edge);
    // Keep even a wide pixel footprint inside its four-site support.
    // With +/- .355 cell jitter, the fifth site starts at .645 cells.
    cover *= 1.-smoothstep(vec4(.525),vec4(.644),max(abs(x),abs(y)));
    float exposed = min(1.,dot(cover,vec4(1.)));
    float mineral = dot(cover,shade-.44);
    return vec2(exposed-.35, mineral) * resolved;
  }
`;
