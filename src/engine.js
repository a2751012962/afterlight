import { Game as PhaserGame, HEADLESS, Core } from 'phaser/dist/phaser.esm.js';

// Phaser owns scheduling, scene lifetimes and input. Three.js owns the only
// visible canvas, including its drawing buffer, reflections and postprocessing.
export class RoadGame extends PhaserGame {
  constructor({ input, boot, beforeStep, scenes }) {
    super({
      type: HEADLESS, parent: null, width: 1, height: 1,
      banner: false, autoFocus: false, audio: { noAudio: true },
      input: { keyboard: true, mouse: false, touch: false },
      // Preserve wall time for the driving simulation's 120 Hz accumulator.
      fps: { smoothStep: false },
      scene: [
        { key: 'controls', create() { input.bindKeyboard(this.input.keyboard); } },
        { key: 'loading', active: true, input: { keyboard: false } },
        ...Object.entries(scenes).map(([key, { create, update }]) => ({
          key, create, input: { keyboard: false },
          update(_now, delta) { update(frameSeconds(delta)); },
        })),
      ],
      callbacks: { postBoot: boot },
    });
    this.mode = 'loading';
    this.events.on(Core.Events.STEP, (_now, delta) => beforeStep(frameSeconds(delta)));
    this.events.on(Core.Events.POST_STEP, () => input.endFrame());
  }

  // Use the manager directly so DOM actions (including tab blur) take effect
  // even when the browser has suspended animation frames.
  show(key) {
    if (key === this.mode) return;
    if (this.mode === 'paused') this.scene.stop('driving');
    this.scene.stop(this.mode);
    this.mode = key;
    this.scene.start(key);
  }

  pauseRace() {
    this.scene.pause('driving');
    this.mode = 'paused';
    this.scene.start('paused');
  }

  resumeRace() {
    this.scene.stop('paused');
    this.mode = 'driving';
    this.scene.resume('driving');
  }
}

function frameSeconds(delta) {
  return delta > 0 ? Math.min(delta / 1000, 0.1) : 0.016;
}
