// Persisted player settings. Read once at boot; panels write through `update`.

export interface Settings {
  /** Mouse look multiplier (1 = 0.0022 rad per mouse count). */
  mouseSensitivity: number;
  /** Touch look multiplier (1 = 0.004 rad per CSS pixel). */
  touchSensitivity: number;
  /** Gamepad look multiplier (1 = 3.2 rad/s at full stick). */
  padSensitivity: number;
  invertY: boolean;
  /** Touch button size multiplier, 0.8 – 1.4. */
  buttonScale: number;
  /** Touch button opacity, 0.25 – 1. */
  buttonOpacity: number;
  /** Disables head bob, landing dip, slide roll and FOV kicks. */
  reduceCameraMotion: boolean;
  /** SLIDE/crouch acts as a toggle instead of hold (default on for touch). */
  crouchToggle: boolean | null;
  /** UI language; null = follow the device. */
  lang: 'ar' | 'en' | null;
  /** Touch / gamepad only: look slows near targets with a mild pull while moving. */
  aimAssist: boolean;
  /** Touch / gamepad only: fire automatically while the crosshair is on an enemy. */
  autoFire: boolean;
  /** Vertical field of view in degrees (horizontal is capped at 106° on wide screens). */
  fov: number;
  difficulty: 'easy' | 'medium' | 'hard';
  /** Frame-rate cap: 30 or 60 frames per second. */
  fpsCap: 30 | 60;
  /** Background music volume 0 – 1. */
  musicVolume: number;
  musicMuted: boolean;
}

const KEY = 'gd.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  mouseSensitivity: 1,
  touchSensitivity: 1,
  padSensitivity: 1,
  invertY: false,
  buttonScale: 1,
  buttonOpacity: 0.7,
  reduceCameraMotion: false,
  crouchToggle: null,
  lang: null,
  aimAssist: true,
  autoFire: false,
  fov: 68,
  difficulty: 'medium',
  fpsCap: 60,
  musicVolume: 0.6,
  musicMuted: false,
};

type Listener = (s: Settings) => void;

export class SettingsStore {
  readonly value: Settings;
  private listeners: Listener[] = [];

  constructor() {
    this.value = { ...DEFAULT_SETTINGS };
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) Object.assign(this.value, sanitize(JSON.parse(raw)));
    } catch {
      /* storage unavailable (private mode, embedded view): run with defaults */
    }
  }

  update(patch: Partial<Settings>): void {
    Object.assign(this.value, sanitize(patch));
    try { localStorage.setItem(KEY, JSON.stringify(this.value)); } catch { /* ignore */ }
    for (const l of this.listeners) l(this.value);
  }

  onChange(l: Listener): void { this.listeners.push(l); }
}

function clamp(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(hi, Math.max(lo, n));
}

function sanitize(p: Partial<Settings>): Partial<Settings> {
  const out: Partial<Settings> = {};
  if ('mouseSensitivity' in p) out.mouseSensitivity = clamp(p.mouseSensitivity, 0.1, 4, 1);
  if ('touchSensitivity' in p) out.touchSensitivity = clamp(p.touchSensitivity, 0.2, 3, 1);
  if ('padSensitivity' in p) out.padSensitivity = clamp(p.padSensitivity, 0.2, 3, 1);
  if ('invertY' in p) out.invertY = !!p.invertY;
  if ('buttonScale' in p) out.buttonScale = clamp(p.buttonScale, 0.8, 1.4, 1);
  if ('buttonOpacity' in p) out.buttonOpacity = clamp(p.buttonOpacity, 0.25, 1, 0.7);
  if ('reduceCameraMotion' in p) out.reduceCameraMotion = !!p.reduceCameraMotion;
  if ('difficulty' in p) out.difficulty = p.difficulty === 'easy' || p.difficulty === 'hard' ? p.difficulty : 'medium';
  if ('fpsCap' in p) out.fpsCap = p.fpsCap === 30 ? 30 : 60;
  if ('lang' in p) out.lang = p.lang === 'ar' || p.lang === 'en' ? p.lang : null;
  if ('crouchToggle' in p) out.crouchToggle = p.crouchToggle === null ? null : !!p.crouchToggle;
  if ('aimAssist' in p) out.aimAssist = !!p.aimAssist;
  if ('autoFire' in p) out.autoFire = !!p.autoFire;
  if ('fov' in p) out.fov = clamp(p.fov, 55, 90, 68);
  if ('musicVolume' in p) out.musicVolume = clamp(p.musicVolume, 0, 1, 0.6);
  if ('musicMuted' in p) out.musicMuted = !!p.musicMuted;
  return out;
}
