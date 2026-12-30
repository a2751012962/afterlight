// Test helpers for the track surfaces / stunt pieces (run in the 127.0.0.1 test tab only):
//   const H = await (await import('/tests/stuntshot.js')).init();
//   H.goStunt('loop', 0.35)  drive onto a piece of that kind up to a fraction of it, freeze the frame on screen
//   H.approach('megaloop', 60)  stop 60 m before one and freeze the frame
//   H.unfreeze()
export async function init() {
  if (location.hostname !== '127.0.0.1') throw new Error('test tab only');
  window.__errs = window.__errs || [];
  if (!window.__errHook) {
    window.__errHook = true;
    window.addEventListener('error', (e) => window.__errs.push(String(e.message)));
  }
  const T = await (await import('/tests/uqsetup.js')).setup();
  const g = T.g;
  const v = g.vehicle;
  const { Bot } = await import('/tests/bot.js');
  const B = new Bot(window.__AL, { style: 'good' });
  const AL = window.__AL;
  AL.input.controls = (dt) => B.controls(dt);
  const toasts = [];
  const orig = g.ev.toast;
  g.ev.toast = (t, k, val) => {
    toasts.push(t + ' | ' + val);
    orig && orig(t, k, val);
  };
  const ensureDrive = () => {
    if (AL.state === 'paused') {
      AL.key('Escape', true);
      AL.tick(1);
      AL.key('Escape', false);
      AL.tick(1);
    }
  };
  const tp = (z, kmh, lat = 0) => {
    const s = {};
    const s2 = {};
    g.net.main.sample(z, s);
    g.net.main.sample(z + 2, s2);
    const psi = Math.atan2(s2.x - s.x, s2.z - s.z);
    v.reset(s.x + s.nx * lat, z + s.nz * lat, psi);
    const sp = kmh / 3.6;
    v.u = sp;
    v.vx = Math.sin(psi) * sp;
    v.vz = Math.cos(psi) * sp;
    g.air.y = 0;
    g.air.vy = 0;
  };
  const freezeShot = (label) => {
    AL.composer.render();
    const url = AL.renderer.domElement.toDataURL('image/jpeg', 0.85);
    let im = document.getElementById('__fz');
    if (!im) {
      im = document.createElement('img');
      im.id = '__fz';
      im.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:cover;z-index:99999;pointer-events:none';
      document.body.appendChild(im);
    }
    im.src = url;
    im.style.display = 'block';
    let t = document.getElementById('__fzt');
    if (!t) {
      t = document.createElement('div');
      t.id = '__fzt';
      t.style.cssText = 'position:fixed;left:10px;top:10px;z-index:100000;color:#fff;font:20px sans-serif;background:#000a;padding:4px 8px';
      document.body.appendChild(t);
    }
    t.textContent = label;
    t.style.display = 'block';
  };
  const unfreeze = () => {
    for (const id of ['__fz', '__fzt']) {
      const e = document.getElementById(id);
      if (e) e.style.display = 'none';
    }
  };
  const find = (kind) => {
    g.net.plan.ensure(g.routeProj.z + 400000);
    for (const s of g.net.plan.list) if (s.pieces) for (const p of s.pieces) if (p.kind === kind) return p;
    return null;
  };
  const driveTo = (z, label) => {
    AL.input.controls = () => ({ throttle: 1, brake: 0, steer: 0 });
    AL.tick(2);
    for (let k = 0; k < 40; k++) AL.world.update(g.routeProj.z, 45, 1);
    let n = 0;
    while (g.routeProj.z < z && n++ < 900) AL.tick(1);
    for (let i = 0; i < 30; i++) AL.tick(1, 0.01);
    freezeShot(label);
    AL.input.controls = (dt) => B.controls(dt);
  };
  const goStunt = (kind, frac, lat = 3.5) => {
    ensureDrive();
    const p = find(kind);
    if (!p) return 'none';
    tp(p.z0 - 80, 230, lat);
    driveTo(p.z0 + p.len * frac, `${kind} ${frac}`);
    const r = g.model.root;
    return { kind, u: +((g.routeProj.z - p.z0) / p.len).toFixed(2), dy: +(r.position.y - g.pos.y).toFixed(1), rx: +r.rotation.x.toFixed(2), rz: +r.rotation.z.toFixed(2), stunt: !!g.stunt };
  };
  const approach = (kind, back = 70) => {
    ensureDrive();
    const p = find(kind);
    if (!p) return 'none';
    tp(p.z0 - back - 60, 180, 3.5);
    driveTo(p.z0 - back, `${kind} approach`);
    return Math.round(p.z0 - g.routeProj.z);
  };
  const H = { T, g, B, AL, toasts, tp, ensureDrive, freezeShot, unfreeze, find, goStunt, approach };
  window.H = H;
  return H;
}
