// Background soundtrack: one looping track, started when the main menu first opens (after the
// SD GENESIS intro). Browsers only allow sound after a tap, so a refused start waits for the next
// tap or key press. Volume and mute come from the settings and apply at once; during a mission the
// music sits lower under the gunfire.
import type { SettingsStore } from '../core/settings';

export class Music {
  private el: HTMLAudioElement | null = null;
  private wanted = false;
  private duck = 1;
  private fade = 0;
  private raf = 0;
  /** True once playback has really started (tests). */
  playing = false;

  constructor(private settings: SettingsStore, src: string | null) {
    if (src) {
      const a = new Audio();
      a.src = src;
      a.loop = true;
      a.preload = 'auto';
      a.volume = 0;
      a.addEventListener('playing', () => { this.playing = true; });
      a.addEventListener('pause', () => { this.playing = false; });
      this.el = a;
    }
    settings.onChange(() => this.apply());
    const retry = () => { if (this.wanted && this.el?.paused) void this.tryPlay(); };
    window.addEventListener('pointerdown', retry, { capture: true });
    window.addEventListener('keydown', retry, { capture: true });
    document.addEventListener('visibilitychange', () => {
      if (!this.el) return;
      if (document.hidden) this.el.pause(); else if (this.wanted && !this.muted) void this.tryPlay();
    });
  }

  get available(): boolean { return !!this.el; }
  private get muted(): boolean { return this.settings.value.musicMuted || this.settings.value.musicVolume <= 0; }

  /** Starts the soundtrack (fades in over 2.5 s). */
  start(): void {
    this.wanted = true;
    if (!this.muted) void this.tryPlay();
    this.fadeTo(1, 2.5);
  }

  /** Lower under a mission (0.45), full in the menus (1). */
  setDuck(level: number): void { this.duck = level; this.apply(); }

  private async tryPlay(): Promise<void> {
    if (!this.el || this.muted) return;
    try { await this.el.play(); } catch { /* not allowed yet: the next tap retries */ }
  }

  private fadeTo(target: number, seconds: number): void {
    cancelAnimationFrame(this.raf);
    const from = this.fade, t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / (seconds * 1000));
      this.fade = from + (target - from) * k;
      this.apply();
      if (k < 1) this.raf = requestAnimationFrame(step);
    };
    step();
  }

  /** Volume from the settings, applied immediately. */
  private apply(): void {
    const a = this.el;
    if (!a) return;
    const s = this.settings.value;
    a.volume = Math.max(0, Math.min(1, s.musicVolume * this.duck * this.fade));
    if (this.muted) { if (!a.paused) a.pause(); }
    else if (this.wanted && a.paused && !document.hidden) void this.tryPlay();
  }

  /** Current output level 0 – 1 (tests). */
  get level(): number { return this.el && !this.el.paused ? this.el.volume : 0; }
}
