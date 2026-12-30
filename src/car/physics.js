// Arcade-leaning vehicle dynamics: planar bicycle model with load transfer, saturating tyres,
// friction-circle power oversteer, handbrake drifts and stabilising assists.
// Frame: world (x, z), heading psi (0 = +z, increasing turns toward +x which is the driver's LEFT).
// Local: u = forward speed, vy = leftward speed, yaw rate w (+ = turning left).

import { clamp, lerp, sign } from '../util.js';

export const BASE_PARAMS = {
  mass: 1420, inertia: 2150,
  a: 1.3, // cg -> front axle
  b: 1.4, // cg -> rear axle
  cgH: 0.46,
  power: 380000, // W
  maxDrive: 12800, // N traction-limited
  dragC: 0.85, // N per (m/s)^2
  roll: 140, brake: 19500, reversePower: 9000, maxReverse: 20, muF: 1.05, muR: 1.08, stiffF: 9.5, stiffR: 10.5, steerLow: 0.58,
  latTarget: 28, // lateral accel used to scale high-speed steering lock
  cornerGrip: 1.7, // arcade lateral grip multiplier (both axles): ~1.4g sustained cornering
  handbrakeGrip: 0.58, nitroForce: 7600, nitroPower: 170000,
  nitroSteer: 0.6, // rad: how far nitro thrust leans toward the steering input
  burstForce: 12000, burstPower: 300000,
  driftBias: 0, // + makes rear looser (tyre config)
  stability: 1, // yaw damping multiplier
};

export class Vehicle {
  constructor(params = BASE_PARAMS) { this.p = { ...params }; this.reset(0, 0, 0); }
  reset(x, z, psi) {
    this.x = x; this.z = z; this.psi = psi; this.vx = 0;
    this.vz = 0; this.w = 0; this.steer = 0; // actual front wheel angle
    this.wheelAngle = 0; this.u = 0; this.vy = 0; this.slipR = 0;
    this.slipF = 0; this.beta = 0; this.ax = 0; // longitudinal accel (for pitch)
    this.ay = 0; // lateral accel (for roll)
    this.drifting = false; this.driftTime = 0; this.gear = 1; this.rpm = 900;
    this.load = 0; this.braking = false; this.reversing = false; this.wheelSpin = 0;
    this.driftMode = false; this.alignT = 0; this.driftDir = 0;
  }
  get speed() { return Math.hypot(this.vx, this.vz); }
  // input: throttle 0..1, brake 0..1, steer -1..1 (+ = left), handbrake bool, nitro 0..1, burst bool
  // env: grip mult (surface), drag mult, grade (rise per metre along heading), powerMul
  step(dt, input, env) {
    const p = this.p, sp = Math.sin(this.psi), cp = Math.cos(this.psi);
    // local velocities
    let u = this.vx * sp + this.vz * cp, vy = this.vx * cp - this.vz * sp; // left = (cos psi, -sin psi)
    const spd = Math.hypot(u, vy), absU = Math.abs(u);
    const boosting = input.nitro > 0 || input.burst;
    const exitSlide = boosting && (this.drifting || this.driftMode);
    if (boosting) {
      this.driftMode = false;
      this.driftDir = this.alignT = 0;
    }
    // ---------------- steering ----------------
    const vref = Math.max(absU, 1); let maxLock = Math.min(p.steerLow, ((p.a + p.b) * p.latTarget) / (vref * vref) + 0.05); const betaNow = spd > 3 ? Math.atan2(vy, absU) : 0;
    const slideAmt = !boosting && spd > 8 ? clamp((Math.abs(betaNow) - 0.14) / 0.22, 0, 1) : 0;  // while sliding, allow more lock for counter-steer
    // extra lock only for counter-steering (steering toward the slide)
    if (this.driftMode) maxLock = Math.max(maxLock, 0.27); if (input.steer * betaNow > 0) maxLock = lerp(maxLock, Math.max(maxLock, 0.36), slideAmt);
    let target = input.steer * maxLock;
    if (spd > 6 && u > 0) target += clamp(betaNow, -0.5, 0.5) * 0.5 * slideAmt;  // counter-steer assist: bias front wheels toward the velocity vector while sliding
    target = clamp(target, -0.62, 0.62); const rate = input.steer === 0 ? 5.5 : 3.6 + 2.5 / (1 + absU / 10); this.steer += clamp(target - this.steer, -rate * dt, rate * dt);
    if (exitSlide) {
      // Re-engage the front axle on this tick. Redirect yaw, not the
      // world velocity, so the tyres still have to arrest lateral slip.
      this.steer = target;
      this.w = input.steer * Math.min(.85, p.latTarget / vref);
    }
    const delta = this.steer;
    // ---------------- longitudinal ----------------
    const g = 9.81, m = p.mass, L = p.a + p.b, powerMul = env.powerMul ?? 1;
    let drive = 0, jet = 0, brakeF = 0; this.braking = false;
    // Keep reverse engaged while coasting so lifting off doesn't trigger an upshift.
    if (u >= -0.5) this.reversing = false;
    if (input.throttle > 0) {
      if (u > -0.5 || input.brake === 0) {
        let pw = p.power * powerMul, fmax = p.maxDrive;
        if (input.burst) { pw += p.burstPower; fmax += p.burstForce; } else if (input.nitro > 0) { pw += p.nitroPower * input.nitro; fmax += p.nitroForce * input.nitro; }
        drive = input.throttle * Math.min(fmax, pw / Math.max(absU, 4));
        // the share of that push that comes from nitro/burst: a jet, not the tyres (see the thrust below)
        jet = Math.max(0, drive - input.throttle * Math.min(p.maxDrive, (p.power * powerMul) / Math.max(absU, 4)));
        if (u < -0.5) brakeF += p.brake * 0.6; // throttle while rolling back brakes first
      }
    }
    if (input.nitro > 0 && input.throttle === 0) {
      drive += p.nitroForce * 0.6 * input.nitro; jet += p.nitroForce * 0.6 * input.nitro;  // nitro alone still pushes (so it is never "dead")
    }
    if (input.brake > 0) {
      if (u > 1.0) { brakeF += p.brake * input.brake; this.braking = true; } else {
        this.reversing = true;
        // Ease off near the limit without clamping velocity from slopes or impacts.
        drive -= p.reversePower * input.brake * clamp((p.maxReverse + u) / 1.5, 0, 1);
        if (u > 0) brakeF += p.brake * 0.5;
      }
    }
    const W = m * g, transfer = (m * this.ax * p.cgH) / L; let FzF = clamp((W * p.b) / L - transfer, W * 0.15, W * 0.85); let FzR = W - FzF;  // weight transfer
    // ---------------- lateral tyre forces ----------------
    // arcade downforce: grip builds with speed so the car still turns in at 250 km/h
    const aero = 1 + 0.3 * clamp((spd - 20) / 45, 0, 1);
    // fades in above town speeds so low-speed handbrake play (donuts) is unchanged
    const cg = lerp(1, p.cornerGrip ?? 1, clamp((spd - 8) / 12, 0, 1)), grip = (env.grip ?? 1) * aero * cg; let muF = p.muF * grip;
    let muR = (p.muR * grip * (1 - p.driftBias * 0.08)) / cg; // arcade grip added below, outside drifts
    if (input.handbrake) muR *= p.handbrakeGrip;
    const betaPrev = this.beta;  // drift mode: entered with the handbrake or a hard brake + steer flick; exits once aligned
    if (!boosting && spd > 9 && u > 0 && (input.handbrake || (input.brake > 0.5 && Math.abs(input.steer) > 0.5 && spd > 18))) { this.driftMode = true; this.alignT = 0; }
    if (this.driftMode) {
      if (Math.abs(betaPrev) < 0.07 && !input.handbrake && input.brake < 0.5) this.alignT += dt; else this.alignT = 0;
      if (this.alignT > 0.35 || spd < 6) this.driftMode = false;
    }
    if (!this.driftMode && !input.handbrake) muR *= cg;  // arcade cornering grip on the rear only while not drifting, so slides and donuts keep their feel
    if (!this.driftMode && spd > 15) muR *= 1 + 0.25 * clamp((Math.abs(betaPrev) - 0.05) / 0.1, 0, 1);  // outside drift mode the rear is planted (arcade stability)
    if (input.brake > 0.5 && this.driftMode && !input.handbrake && absU > 12) muR *= 0.82; // brake-flick rotation
    // drift latch: an established slide stays a little looser while the driver keeps the throttle in
    if (this.driftMode && !input.handbrake && spd > 12 && Math.abs(betaPrev) > 0.16 && input.throttle > 0.5) muR *= 0.86 - p.driftBias * 0.05;
    // friction circle at the driven rear axle: drive force eats lateral capacity
    const longUse = clamp(Math.abs(drive - jet) / (muR * FzR + 1), 0, 1.4), circle = Math.sqrt(Math.max(0.2, 1 - 0.5 * longUse * longUse)); muR *= circle;

    let Fyf = 0, Fyr = 0, slipF = 0, slipR = 0;
    const lowBlend = clamp((spd - 1.5) / 4, 0, 1); // 0 = kinematic regime
    if (spd > 0.3) {
      const denom = Math.max(absU, 3.0); slipF = Math.atan2(vy + p.a * this.w, denom) - delta * sign(u); slipR = Math.atan2(vy - p.b * this.w, denom);
      Fyf = -muF * FzF * Math.tanh((p.stiffF * slipF) / muF); Fyr = -muR * FzR * Math.tanh((p.stiffR * slipR) / Math.max(muR, 0.2));
    }
    this.slipF = slipF; this.slipR = slipR;
    // rolling + drag + grade + brakes (opposing motion)
    const dragMul = env.drag ?? 1, resist = (p.roll * dragMul + p.dragC * absU * absU) * sign(u), gradeF = m * g * (env.grade || 0); let brakeSigned = 0;
    if (absU > 0.05) brakeSigned = brakeF * sign(u); else brakeSigned = 0;
    if (input.handbrake && absU > 0.5) brakeSigned += 1500 * sign(u);
    // nitro thrust pushes along the nose, tilted toward where the driver is steering: boosting through a
    // bend (or out of a drift, nose already pointing in) pulls the car round instead of just straight on
    const tilt = jet > 0 && u > 3 ? clamp(input.steer, -1, 1) * p.nitroSteer : 0;
    let Fx = drive - jet + jet * Math.cos(tilt) - resist - brakeSigned - gradeF - Fyf * Math.sin(delta);
    // the sideways part of the jet is sized by the nitro itself, not by how much power is left at top speed
    const nit = input.burst ? 1.3 : clamp(input.nitro || 0, 0, 2); let Fy = Fyf * Math.cos(delta) + Fyr + (jet > 0 ? Math.max(jet, p.nitroForce * nit) * Math.sin(tilt) : 0);
    let Mz = p.a * Fyf * Math.cos(delta) - p.b * Fyr;
    // ---------------- arcade assists ----------------
    const beta = spd > 4 ? Math.atan2(vy, Math.max(absU, 0.1)) : 0; this.beta = beta; const sliding = spd > 10 && u > 0 && Math.abs(beta) > 0.12;
    if (sliding) {
      Fx += input.throttle * Math.abs(Fyr) * Math.sin(Math.abs(beta)) * 0.5;  // drift thrust: keep speed while sliding with throttle (scrub compensation)
    }
    if (this.driftMode && spd > 8) {
      if (Math.abs(beta) > 0.05) this.driftDir = -sign(beta);  // arcade drift controller: steering into the slide asks for more angle, counter-steer for less
      const D = this.driftDir || sign(this.w) || 1, mag = -beta * D; // > 0 while sliding the "right" way
      const into = input.steer * D; // +1 steering into the corner
      let want = into > 0 ? 0.2 + 0.34 * into + 0.1 * input.throttle : 0; if (input.throttle < 0.1) want *= 0.6; if (input.handbrake) want = Math.max(want, 0.3);
      want = clamp(want, 0.06, 0.72); const e = want - mag; Mz += D * e * 26000;
      if (mag > 0.85) Mz -= D * (mag - 0.85) * 120000;  // never spin: hard limit on angle and yaw rate
      const wLim = 0.35 + 9 / Math.max(spd, 8); if (Math.abs(this.w) > wLim) Mz -= sign(this.w) * (Math.abs(this.w) - wLim) * 40000;
    } else if (sliding) { const over = Math.abs(beta) - 0.72; if (over > 0) Mz -= sign(beta) * over * 90000; }
    if (!this.driftMode && absU > 5) {  // stability control outside drift mode: cap yaw rate to what grip can support
      const wMax = (1.0 * p.muF * grip * g) / absU + 0.03, ex = Math.abs(this.w) - wMax; if (ex > 0) Mz -= sign(this.w) * ex * 30000 * p.stability;
    }
    // yaw damping (stability), stronger at speed when not handbraking
    const damp = p.stability * (input.handbrake ? 1500 : 1900 + absU * 60) * (sliding ? 0.7 : 1); Mz -= this.w * damp;
    // ---------------- integrate (semi-implicit) ----------------
    let du = Fx / m + vy * this.w, dvy = Fy / m - u * this.w;
    u += du * dt; vy += dvy * dt; let w = this.w + (Mz / p.inertia) * dt;  // low speed: blend toward kinematic bicycle (no lateral slip, yaw from steering)
    if (lowBlend < 1) { const wKin = (u * Math.tan(delta)) / L; w = lerp(wKin, w, lowBlend); vy = lerp(vy * Math.max(0, 1 - 8 * dt), vy, lowBlend); }
    // standstill: prevent creeping
    if (Math.abs(u) < 0.08 && input.throttle === 0 && input.brake === 0 && !input.nitro) { u *= 0.9; vy *= 0.9; }
    if (this.braking && u < 0 && input.throttle === 0) u = 0;  // stop exactly when braking through zero
    this.w = clamp(w, -3.2, 3.2); this.psi += this.w * dt; const s2 = Math.sin(this.psi); const c2 = Math.cos(this.psi);
    this.vx = u * s2 + vy * c2; this.vz = u * c2 - vy * s2; this.x += this.vx * dt; this.z += this.vz * dt;
    this.ax = lerp(this.ax, du - vy * this.w, 1 - Math.exp(-8 * dt)); this.ay = lerp(this.ay, dvy + u * this.w, 1 - Math.exp(-8 * dt)); this.u = u; this.vy = vy;

    this.drifting = !boosting && spd > 12 && u > 0 && Math.abs(beta) > 0.17; this.driftTime = this.drifting ? this.driftTime + dt : 0;  // drift flag (for scoring / audio)
    this.wheelAngle += (u / 0.345) * dt;  // wheel spin visual
    const top = Math.sqrt(Math.cbrt((p.power * powerMul) / p.dragC) ** 2), ratios = [0, 0.16, 0.3, 0.45, 0.6, 0.78, 1.0], v = absU; let gear = 1;  // fake gearbox for audio
    while (gear < 6 && v > ratios[gear] * top * 0.97) gear++;
    if (this.reversing && u < 0) gear = 1;
    this.gear = gear; const lo = ratios[gear - 1] * top * 0.9; const hi = ratios[gear] * top; let rpmT = 1000 + 6600 * clamp((v - lo) / Math.max(1, hi - lo), 0, 1.05);
    if (gear === 1) rpmT = 900 + 6600 * clamp(v / (this.reversing ? p.maxReverse : hi), 0, 1.05);
    if (input.throttle > 0 && v < 2) rpmT = Math.max(rpmT, 2600 + 900 * input.throttle);
    if (sliding && input.throttle > 0) rpmT += 700;
    this.rpm = lerp(this.rpm, rpmT, 1 - Math.exp(-10 * dt)); this.load = lerp(this.load, input.throttle > 0 ? 1 : input.brake > 0 ? 0.15 : 0.25, 1 - Math.exp(-6 * dt));
  }
  applyImpulse(rx, rz, jx, jz) {  // impulse at world point (px,pz) relative to centre, impulse (jx,jz)
    const p = this.p; this.vx += jx / p.mass; this.vz += jz / p.mass;
    // torque about vertical: r x J (2D cross) with yaw positive turning toward +x... psi increases toward +x
    // rotation from +z toward +x is clockwise in (x,z) math coords => w = -(rx*jz - rz*jx)/I ... derive:
    // velocity of point due to yaw: dv = w * (rz, -rx)?? f=(sin,cos) rotating toward +x: d/dpsi f = (cos, -sin)
    // for point r, d/dpsi r = (rz, -rx). Impulse effect: dw = (J . (rz,-rx)) / I
    this.w += (jx * rz - jz * rx) / p.inertia; this.w = clamp(this.w, -4, 4);
  }
}
