// Keyboard + touch input. Cleared on blur so nothing stays pressed.
export class Input {
  constructor() {
    this.keys = new Set(); this.pressed = new Set(); // edge-triggered this frame
    this.touch = { steer: 0, throttle: false, brake: false, handbrake: false, nitro: false }; this.steerSmooth = 0; this.lastShiftDown = -1; this.doubleTapNitro = false;
    // tap-to-toggle nitro: a tap latches it on (another tap turns it off); a long hold still works as hold-to-boost
    this.nitroTap = false; this.nitroRelease = false; this.nitroDownT = 0; this.enabled = true;
    this.tiltSteer = null; this.autoGas = false;  // phone extras: steer from the tilt sensor (null = off) and auto throttle (gas on unless braking)
    window.addEventListener('blur', () => this.clear()); document.addEventListener('visibilitychange', () => { if (document.hidden) this.clear(); });
  }
  bindKeyboard(keyboard) {
    // Phaser can replay earlier events in the same frame when another key arrives.
    const seen = new WeakSet();
    keyboard.on('keydown', (e) => {
      if (seen.has(e) || this._typing(e)) return;
      seen.add(e);
      if (this._gameKey(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code); this.pressed.add(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        const now = performance.now(); if (now - this.lastShiftDown < 320) this.doubleTapNitro = true;
        this.lastShiftDown = now; this.nitroTap = true; this.nitroDownT = now;
      }
    });
    keyboard.on('keyup', (e) => {
      if (seen.has(e)) return;
      seen.add(e);
      this.keys.delete(e.code); if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) this.nitroUp();
    });
  }
  _typing(e) { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA'); }
  _gameKey(c) { return ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(c); }
  // a long press was a hold: letting go ends the boost; a short tap leaves it latched
  nitroUp() { if (performance.now() - this.nitroDownT > 380) this.nitroRelease = true; }
  clear() {
    this.keys.clear(); this.pressed.clear(); this.touch.steer = 0; this.touch.throttle = this.touch.brake = this.touch.handbrake = this.touch.nitro = false;
    this.steerSmooth = 0; this.doubleTapNitro = false; this.nitroTap = false; this.nitroRelease = true;
    if (this.onClear) this.onClear();
  }
  down(...codes) { return codes.some((c) => this.keys.has(c)); }
  hit(code) { return this.pressed.has(code); }
  endFrame() { this.pressed.clear(); this.doubleTapNitro = false; this.nitroTap = false; this.nitroRelease = false; }
  controls(dt) {  // driving controls snapshot. steer: +1 = left
    const k = this.keys, left = k.has('KeyA') || k.has('ArrowLeft'), right = k.has('KeyD') || k.has('ArrowRight'); let steerTarget = (left ? 1 : 0) - (right ? 1 : 0);
    const touchSteer = this.touch.steer; if (touchSteer !== 0) steerTarget = touchSteer;
    // keyboard ramp: quick but not instant (smoother inputs for the physics)
    const rate = steerTarget === 0 ? 9 : Math.sign(steerTarget) !== Math.sign(this.steerSmooth) ? 9 : 4.5, d = steerTarget - this.steerSmooth;
    this.steerSmooth += Math.max(-rate * dt, Math.min(rate * dt, d));
    if (touchSteer !== 0) this.steerSmooth = touchSteer;
    else if (this.tiltSteer !== null && !left && !right) this.steerSmooth = this.tiltSteer;  // the sensor is already smoothed; buttons and keys still win when pressed
    const brake = k.has('KeyS') || k.has('ArrowDown') || this.touch.brake, gas = k.has('KeyW') || k.has('ArrowUp') || this.touch.throttle;
    return {
      steerTarget: this.tiltSteer !== null && !left && !right && !touchSteer ? this.steerSmooth : steerTarget,
      throttle: gas || (this.autoGas && !brake) ? 1 : 0,
      // gas that comes only from auto throttle (the grid launch timing ignores it)
      gasAuto: !gas && this.autoGas && !brake, brake: brake ? 1 : 0, steer: this.steerSmooth, handbrake: k.has('Space') || this.touch.handbrake,
      nitroHeld: k.has('ShiftLeft') || k.has('ShiftRight') || this.touch.nitro, nitroDouble: this.doubleTapNitro, nitroTap: this.nitroTap, nitroRelease: this.nitroRelease,
      // skills (edge-triggered): Q missile, E jump, 1/2/3 pick a card
      fire: this.pressed.has('KeyQ'), jump: this.pressed.has('KeyE'), pick: [1, 2, 3, 4, 5].find((n) => this.pressed.has('Digit' + n) || this.pressed.has('Numpad' + n)) || 0,
    };
  }
}
