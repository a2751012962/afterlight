import { Vehicle, BASE_PARAMS } from '../src/car/physics.js';
import assert from 'node:assert/strict';
const dt = 1/120;
const env = { grip: 1, drag: 1, grade: 0 };
function run(v, secs, inp) { for (let i = 0; i < secs/dt; i++) v.step(dt, typeof inp === 'function' ? inp(i*dt, v) : inp, env); }
const I = (o) => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: 0, burst: false, ...o });
// accel
let v = new Vehicle(); let t100 = null;
for (let i = 0; i < 60/dt; i++) { v.step(dt, I({throttle:1}), env); if (t100===null && v.speed > 27.78) t100 = i*dt; }
assert.ok(t100 > 2 && t100 < 5);
const topSpeed = v.speed;
console.log('0-100', t100.toFixed(2), 's  top', (v.speed*3.6).toFixed(0), 'km/h');
// nitro top
run(v, 20, I({throttle:1, nitro:1})); console.log('nitro top', (v.speed*3.6).toFixed(0));
assert.ok(v.speed > topSpeed);
run(v, 4, I({throttle:1, burst:true})); console.log('burst 4s', (v.speed*3.6).toFixed(0));
// braking 100->0
v = new Vehicle(); v.vz = 27.78; let d0=v.z; let tb=0; while (v.speed > 0.2 && tb < 10) { v.step(dt, I({brake:1}), env); tb+=dt; } console.log('brake 100-0', (v.z-d0).toFixed(1),'m', tb.toFixed(2),'s');
assert.ok(tb < 4 && v.z-d0 > 15 && v.z-d0 < 55);
// steady corner at various speeds
for (const spd of [15, 30, 50, 65]) {
  v = new Vehicle(); v.vz = spd;
  run(v, 3, (t, vv) => I({ steer: 1, throttle: vv.speed < spd ? 0.6 : 0.0 }));
  console.log(`corner ${spd}m/s: speed ${v.speed.toFixed(1)} yawrate ${v.w.toFixed(2)} latacc ${(v.speed*v.w/9.81).toFixed(2)}g beta ${(v.beta*57.3).toFixed(1)}deg`);
}
// handbrake drift at 25 m/s
v = new Vehicle(); v.vz = 25;
let maxB = 0;
run(v, 0.4, (t) => I({ steer: 1, handbrake: true, throttle: 0.5 }));
for (let i=0;i<1.5/dt;i++){ v.step(dt, I({ steer: 0.3, throttle: 1 }), env); maxB = Math.max(maxB, Math.abs(v.beta)); }
console.log('handbrake drift: maxBeta', (maxB*57.3).toFixed(1), 'speed', v.speed.toFixed(1), 'beta now', (v.beta*57.3).toFixed(1), 'drifting', v.drifting);
assert.ok(v.drifting && maxB > Math.PI/9);
run(v, 2.5, I({ steer: 0, throttle: 0.5 }));
assert.ok(Math.abs(v.beta) < 0.05 && Math.abs(v.w) < 0.05);
console.log("after release 2.5s: beta", (v.beta*57.3).toFixed(1), "w", v.w.toFixed(2), "speed", v.speed.toFixed(1), "u", v.u.toFixed(1));
// sustained drift: handbrake flick then throttle + steer into turn
v = new Vehicle(); v.vz = 28;
run(v, 0.45, I({ steer: 1, handbrake: true, throttle: 0.3 }));
let bs = [];
for (let i=0;i<3/dt;i++){ v.step(dt, I({ steer: 0.6, throttle: 1 }), env); if (i%60==0) bs.push((v.beta*57.3).toFixed(0)); }
console.log('sustain drift betas', bs.join(','), 'speed', v.speed.toFixed(1));
// high speed lane change stability
v = new Vehicle(); v.vz = 65; let mb=0;
run(v, 0.5, I({ steer: 1, throttle: 1 })); for (let i=0;i<1/dt;i++){ v.step(dt, I({ steer: -1, throttle: 1 }), env); mb=Math.max(mb,Math.abs(v.beta)); }
run(v, 2, I({ throttle: 1 })); console.log('lane change 65: max beta', (mb*57.3).toFixed(1), 'final w', v.w.toFixed(3), 'beta', (v.beta*57.3).toFixed(2));
// Back out promptly, with revs still climbing past the forward first-gear limit.
v = new Vehicle();
run(v, 1, I({ brake: 1 }));
console.log('reverse after 1s', (-v.u * 3.6).toFixed(1), 'km/h');
assert.ok(v.reversing && v.u < -5.5 && v.z < -2.7);
run(v, 1.5, I({ brake: 1 }));
const midRpm = v.rpm;
run(v, 4, I({ brake: 1 }));
console.log('reverse top', (-v.u * 3.6).toFixed(1), 'km/h');
assert.ok(v.u < -18 && -v.u <= v.p.maxReverse + .01);
assert.ok(v.rpm > midRpm + 500 && v.gear === 1);
const topReverseRpm = v.rpm;
run(v, .4, I({}));
assert.ok(v.reversing && v.gear === 1 && Math.abs(v.rpm - topReverseRpm) < 150);
run(v, 1.5, I({ throttle: 1 }));
assert.ok(v.u > 0 && !v.reversing);
// donut attempt at low speed
v = new Vehicle(); run(v, 6, I({ throttle:1, steer:1, handbrake:true })); console.log('donut speed', v.speed.toFixed(1), 'beta', (v.beta*57.3).toFixed(0));
