// Scene screenshots for the look-dev loop (127.0.0.1 test tab only):
//   const S = await (await import('/tests/sceneshot.js')).init();
//   S.scene('coast')          drive into a stretch of that biome / fantasy theme and freeze the frame
//   S.stunt('helix', 0.2)     the same on a stunt piece
// biomes: coast forest desert city; themes: neon skyway rings stunt
export async function init() {
  for (let i = 0; i < 60 && !(window.__AL && window.__AL.state === 'menu'); i++) await new Promise((r) => setTimeout(r, 500));
  const H = window.H || (await (await import('/tests/stuntshot.js')).init());
  const g = H.g;
  const AL = H.AL;
  // the game's own instance of roads.js (vite may serve it with a cache-busting query)
  const url = performance
    .getEntriesByType('resource')
    .map((e) => e.name)
    .filter((n) => /\/src\/world\/roads\.js(\?|$)/.test(n))
    .pop();
  const R = await import(url);
  const hideLabel = () => {
    const t = document.getElementById('__fzt');
    if (t) t.style.display = 'none';
  };
  const scene = (name, frac = 0.4) => {
    H.unfreeze();
    H.ensureDrive();
    g.net.plan.ensure(g.routeProj.z + 200000);
    let z = null;
    if (R.BIOMES.includes(name)) {
      for (let zz = g.routeProj.z + 500; zz < g.routeProj.z + 300000; zz += 100) {
        const sec = g.net.sectionAt(zz);
        if (R.biomeAt(zz) === name && !(sec.theme && R.THEMES[sec.theme] && R.THEMES[sec.theme].fantasy) && Math.max(...R.biomeWeights(zz)) > 0.97) {
          z = zz;
          break;
        }
      }
    } else {
      for (const s of g.net.plan.list)
        if (s.theme === name && s.z0 > g.routeProj.z + 300) {
          z = s.z0 + Math.min(500, (s.z1 - s.z0) * frac);
          break;
        }
    }
    if (z == null) return 'none';
    return at(z, name);
  };
  // drive into exactly z (re-shoot the same spot for a 1:1 comparison)
  const at = (z, name = 'at', mps = 41.4) => {
    H.unfreeze();
    H.ensureDrive();
    H.tp(z - 120, 130, 1.5);
    // cruise in without boost: the comparison targets are static, sharp frames
    AL.input.controls = () => ({ throttle: 0.4, brake: 0, steer: 0 });
    g.padT = g.burstT = g.overdriveT = 0;
    AL.tick(2);
    for (let k = 0; k < 40; k++) AL.world.update(g.routeProj.z, 45, 1);
    let n = 0;
    // cruise control: the same speed into every shot, so FOV and follow distance match run to run
    const v = g.vehicle;
    const cruise = () => {
      const k = mps / Math.max(0.1, Math.hypot(v.vx, v.vz));
      v.vx *= k;
      v.vz *= k;
      v.u = mps;
      g.padT = g.burstT = g.overdriveT = 0;
    };
    while (g.routeProj.z < z && n++ < 900) {
      cruise();
      AL.tick(1);
    }
    cruise();
    g.padT = g.burstT = g.overdriveT = 0;
    for (let i = 0; i < 30; i++) AL.tick(1, 0.01);
    H.freezeShot(name);
    hideLabel();
    return { name, z: Math.round(z), sec: g.net.sectionAt(g.routeProj.z).theme, biome: R.biomeAt(g.routeProj.z), errs: window.__errs };
  };
  window.__photo = true;
  const stunt = (kind, frac, lat = 3) => {
    H.unfreeze();
    const r = H.goStunt(kind, frac, lat);
    hideLabel();
    return r;
  };
  // lay a fixed road (same sections at the same z every load) so a spot can be re-shot 1:1
  const seed = (n) => {
    if (AL.world.net.seed !== n) {
      AL.world.net.reseed(n);
      AL.world.clear();
    }
    return AL.world.net.seed;
  };
  const S = { H, g, AL, R, scene, stunt, at, seed };
  window.S = S;
  return S;
}
