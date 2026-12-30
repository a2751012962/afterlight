// Tilt steering from the phone's orientation sensor.
// deviceorientation gives Euler angles (beta, gamma) whose meaning flips as the phone goes from flat to upright, so
// instead of reading one angle we rebuild the "up" direction in screen coordinates and use its sideways lean:
// that is the same number whether the phone is held flat, tilted back, or upright like a steering wheel, in portrait or in landscape.
const D2R = Math.PI / 180;

export class Tilt {
  constructor() {
    this.supported = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window; this.on = false; this.ok = false; // a real reading has arrived since enable()
    this.angle = 0; // sideways lean in degrees, + = phone rolled to the left
    this.zero = 0; this.steer = 0; // -1..1, + = left (same convention as the keyboard)
    this.range = 26; // degrees of lean for full lock
    this.lastT = 0; this._needZero = true; this._onOri = (e) => this._read(e);
  }
  async enable() {  // must be called from a user gesture (iOS asks for permission)
    if (!this.supported) return 'unsupported';
    // listen first: most Android browsers deliver readings without any prompt, and a refused or failed
    // permission request (iOS, or a call outside a tap) simply means no readings ever arrive
    if (!this.on) window.addEventListener('deviceorientation', this._onOri);
    this.on = true; this._needZero = true; const DOE = window.DeviceOrientationEvent;
    if (typeof DOE.requestPermission === 'function') { try { const r = await DOE.requestPermission(); if (r !== 'granted') return 'denied'; } catch (_) { return 'denied'; } }
    return 'ok';
  }
  disable() { window.removeEventListener('deviceorientation', this._onOri); this.on = false; this.ok = false; this.steer = 0; }
  // the way the player holds the phone right now becomes "straight ahead"
  calibrate() { this._needZero = true; }
  // sensitivity 0..1 -> degrees for full lock (35 deg relaxed .. 12 deg twitchy)
  setSensitivity(s) { this.range = 35 - Math.max(0, Math.min(1, s)) * 23; }
  _screenAngle() {
    const a = screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : window.orientation || 0;
    return ((a % 360) + 360) % 360;
  }
  _read(e) {
    if (e.beta == null || e.gamma == null) return;
    const b = e.beta * D2R, g = e.gamma * D2R;
    const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b);  // world "up" expressed in device axes (W3C Z-X'-Y'' convention)
    // into screen axes: the screen is rotated by the orientation angle relative to the device's natural portrait
    const a = this._screenAngle() * D2R, sx = ux * Math.cos(a) - uy * Math.sin(a), ang = Math.asin(Math.max(-1, Math.min(1, sx))) / D2R; this.lastT = performance.now();
    if (this._needZero) {
      // the first reading after enable/calibrate sets straight ahead, but only if the phone is not leaning hard
      this.zero = Math.abs(ang) < 20 ? ang : 0; this._needZero = false;
    }
    this.angle += (ang - this.angle) * 0.5; this.ok = true;  // light low-pass: sensors jitter by a degree or so
  }
  update() {  // called once per frame
    if (!this.on || !this.ok || performance.now() - this.lastT > 600) { this.steer = 0; return 0; }
    let d = this.angle - this.zero; const dead = 1.5;
    if (Math.abs(d) < dead) d = 0; else d -= Math.sign(d) * dead;
    const x = Math.max(-1, Math.min(1, d / (this.range - dead)));
    this.steer = Math.sign(x) * Math.pow(Math.abs(x), 1.25);  // gentle curve: fine lane corrections near the centre, full lock still reachable
    return this.steer;
  }
}
