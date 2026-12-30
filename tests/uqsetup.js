// In-page test helper for the unique passives (run on the 127.0.0.1 origin only, muted).
export async function setup() {
  const A = window.__AL;
  A.progress.data.settings.muted = true;
  A.progress.data.run = null;
  A.progress.save();
  document.getElementById('btnStart').click();
  await new Promise((r) => setTimeout(r, 800));
  const y = document.getElementById('cYes');
  if (y && y.offsetParent) y.click();
  await new Promise((r) => setTimeout(r, 400));
  const g = A.game;
  const sk = g.skills;
  const T = {
    A,
    g,
    sk,
    L: g.race.list,
    U: () => sk.U,
    c: { throttle: 1, brake: 0, steer: 0, handbrake: false, nitroHeld: false, nitroDouble: false },
    put(r, d, lat) {
      const pz = g.routeProj.z;
      Object.assign(r, { s: pz + d, lat, targetLat: lat, v: g.vehicle.speed, mode: 'race', out: false, ghostT: 0, empT: 0, active: true });
    },
    live() {
      return g.race.list.filter((r) => !r.out && r.mode === 'race');
    },
    reset() {
      for (const k in sk.lv) sk.lv[k] = 0;
      g.run.durability = g.stats.durability;
      g.run.shield = false;
      Object.assign(sk.U, { plates: 0, trophy: 0, stacks: 0, hype: 0 });
    },
    tick(n) {
      for (let i = 0; i < n; i++) {
        g.choice = null;
        g.hitStop = 0;
        A.tick(1);
      }
    },
    // move a live traffic car beside / ahead of the player on the current route
    car(ahead, latOff) {
      const c = g.traffic.cars.find((c) => !c.taken && !c.crashed && !c.free && c.route === g.route);
      if (!c) return null;
      c.zr = g.routeProj.z + ahead;
      c.l = g.routeProj.lateral + latOff;
      c.dir = 1;
      c.v = g.vehicle.speed * 0.5;
      g.traffic._place(c);
      return c;
    },
  };
  A.input.controls = () => T.c;
  window.T = T;
  T.tick(90);
  return T;
}
