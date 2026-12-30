// The engine already caps a frame at 100 ms. Avoid spending all twelve
// 120 Hz simulation steps immediately after a hitch. Do not change STEP.
const FRAME_LIMIT = .1;
const MAX_PENDING = 8 / 120;

export class DriveStepBudget {
  constructor() { this.reset(); }

  reset() {
    this.previous = 0;
    this.pending = 0;
  }

  advance(seconds, auto) {
    const previous = this.previous;
    this.previous = seconds;
    if (auto && previous > 0 && seconds > Math.max(.045, previous * 2)) {
      // Keep at least two normal frames of motion. Sustained low frame
      // rates pass through, and even repeated spikes can only defer 8 ticks.
      const defer = Math.min(MAX_PENDING - this.pending, seconds - Math.max(1/30, previous * 2));
      this.pending += defer;
      return seconds - defer;
    }
    if (!this.pending) return seconds;
    const recover = Math.min(this.pending, seconds * .25, 1/240, FRAME_LIMIT - seconds);
    this.pending -= recover;
    return seconds + recover;
  }
}
