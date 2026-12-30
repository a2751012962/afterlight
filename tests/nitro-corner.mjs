// Does nitro help through a corner? Same entry (64 m/s, ~230 km/h), 1.6 s, four strategies.
// course = how far the velocity vector has turned (deg): the thing that gets you round a bend.
import { Vehicle } from '../src/car/physics.js';
const dt = 1 / 120;
const env = { grip: 1, drag: 1, grade: 0 };
const I = (o) => ({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: 0, burst: false, ...o });
const course = (v) => Math.atan2(v.vx, v.vz);

function trial(name, inp, secs = 1.6, v0 = 64) {
  const v = new Vehicle();
  v.vz = v0;
  if ('u' in v) v.u = v0;
  const c0 = course(v);
  let t = 0;
  for (let i = 0; i < secs / dt; i++, t += dt) v.step(dt, inp(t, v), env);
  return { name, courseDeg: +((course(v) - c0) * 57.3).toFixed(1), kmh: Math.round(v.speed * 3.6), betaDeg: +(v.beta * 57.3).toFixed(1) };
}
const flick = (n) => (t) => (t < 0.3 ? I({ steer: 1, handbrake: true, throttle: 0.4 }) : I({ steer: 0.8, nitro: n }));
const R = [
  trial('grip', () => I({ steer: 1 })),
  trial('grip+nitro', () => I({ steer: 1, nitro: 1 })),
  trial('drift', flick(0)),
  trial('drift+nitro', flick(1)),
];
for (const r of R) console.log(JSON.stringify(r));
