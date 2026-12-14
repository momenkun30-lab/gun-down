// Fixed 60 Hz simulation with render interpolation.

export const SIM_HZ = 60;
export const SIM_DT = 1 / SIM_HZ;
const MAX_STEPS = 5;

export interface LoopHooks {
  /** Once per rendered frame before simulation (device polling, look). */
  frameStart(dt: number): void;
  /** Fixed simulation tick. `first` is true for the first tick of this frame. */
  tick(dt: number, first: boolean): void;
  /** After simulation, before render: called even when no tick ran. */
  afterTicks(ticks: number): void;
  /** Render with interpolation factor alpha in [0,1). */
  render(alpha: number, frameDt: number): void;
}

export class GameLoop {
  private acc = 0;
  private last = -1;
  private raf = 0;
  running = false;
  /** When paused, ticks stop but rendering continues. */
  paused = false;
  simTime = 0;
  frameCount = 0;
  /** Frame-rate cap (30 or 60): frames are skipped so render cadence never exceeds it. */
  maxFps = 60;
  /** Global slow motion (1 = normal); the fixed step stays 1/60 s, time just accrues slower. */
  timeScale = 1;
  private lastRender = -1;

  constructor(private hooks: LoopHooks) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = -1;
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private frame = (t: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    // 30 FPS cap: skip display frames that come sooner than 1/30 s (with a little slack for vsync jitter)
    if (this.maxFps < 60 && this.lastRender >= 0 && t - this.lastRender < 1000 / this.maxFps - 4) return;
    this.lastRender = t;
    const dt = this.last < 0 ? SIM_DT : Math.min(0.25, (t - this.last) / 1000);
    this.last = t;
    this.frameCount++;
    this.hooks.frameStart(dt);
    let ticks = 0;
    if (!this.paused) {
      this.acc += dt * this.timeScale;
      while (this.acc >= SIM_DT && ticks < MAX_STEPS) {
        this.hooks.tick(SIM_DT, ticks === 0);
        this.acc -= SIM_DT;
        this.simTime += SIM_DT;
        ticks++;
      }
      if (ticks === MAX_STEPS) this.acc = 0; // spiral-of-death guard
    } else {
      this.acc = 0;
    }
    this.hooks.afterTicks(ticks);
    this.hooks.render(this.paused ? 1 : this.acc / SIM_DT, dt);
  };
}
