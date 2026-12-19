// Quality tiers chosen automatically on first run, plus dynamic resolution scaling.

export type Tier = 'LOW' | 'MEDIUM' | 'HIGH' | 'ULTRA';
/** HIGH and ULTRA share the soft shadows, full particles and best texture filtering. */
export const isHigh = (t: Tier): boolean => t === 'HIGH' || t === 'ULTRA';
/** Particle density per tier (ULTRA adds extra sparks, smoke and fire). */
export const particleDensity = (t: Tier): number => (t === 'ULTRA' ? 1.35 : t === 'HIGH' ? 1 : t === 'MEDIUM' ? 0.7 : 0.45);

export interface TierSpec {
  tier: Tier;
  /** Device pixel ratio cap before dynamic scaling. */
  maxDpr: number;
  antialias: boolean;
  /** 0 disables shadows. */
  shadowMapSize: number;
  /** Half-size of the sun's shadow frustum around the player (m). */
  shadowExtent: number;
  textureSize: 1024 | 2048;
  dustCount: number;
  /** Searchlights cast light (cones are always drawn at night). */
  spotLights: boolean;
  /** Use LOD1 for dressing models beyond this distance (m). */
  lodDistance: number;
  /** Far plane / fog-hidden distance (m). */
  farDistance: number;
  hdri: boolean;
  /** ULTRA: volumetric dust layers and open-air sun shafts. */
  haze: boolean;
}

const KEY = 'gd.tier.v2';

export function isTouchDevice(): boolean {
  return matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1;
}

export function tierSpec(tier: Tier, mobile: boolean): TierSpec {
  const mobileDprCap = 1.5;
  switch (tier) {
    case 'LOW':
      return { tier, maxDpr: 1.0, antialias: false, shadowMapSize: 0, shadowExtent: 0, textureSize: 1024, dustCount: 250, spotLights: false, lodDistance: 25, farDistance: 420, hdri: false, haze: false };
    case 'MEDIUM':
      return { tier, maxDpr: mobile ? 1.25 : 1.5, antialias: false, shadowMapSize: 1024, shadowExtent: 34, textureSize: 1024, dustCount: 600, spotLights: true, lodDistance: 45, farDistance: 700, hdri: true, haze: false };
    case 'HIGH':
      return { tier, maxDpr: mobile ? mobileDprCap : 2.0, antialias: true, shadowMapSize: mobile ? 1024 : 2048, shadowExtent: 42, textureSize: mobile ? 1024 : 2048, dustCount: mobile ? 900 : 1500, spotLights: true, lodDistance: 80, farDistance: 1000, hdri: true, haze: !mobile };
    case 'ULTRA':
      // crisp 4096 soft shadows (2048 on phones) over a wider area, 2048 textures, dense dust, far view, haze
      return { tier, maxDpr: mobile ? 2.0 : 2.0, antialias: true, shadowMapSize: mobile ? 2048 : 4096, shadowExtent: 60, textureSize: 2048, dustCount: mobile ? 1800 : 2800, spotLights: true, lodDistance: 140, farDistance: 1600, hdri: true, haze: true };
  }
}

/** Picks a tier from the URL (?tier=), a stored first-run choice, or device heuristics. */
export function chooseTier(params: URLSearchParams): { tier: Tier; reason: string } {
  const forced = params.get('tier')?.toUpperCase();
  if (forced === 'LOW' || forced === 'MEDIUM' || forced === 'HIGH' || forced === 'ULTRA') return { tier: forced, reason: 'url' };
  try {
    const stored = localStorage.getItem(KEY);
    if (stored === 'LOW' || stored === 'MEDIUM' || stored === 'HIGH' || stored === 'ULTRA') return { tier: stored, reason: 'stored' };
  } catch { /* ignore */ }
  const tier = detectTier();
  try { localStorage.setItem(KEY, tier); } catch { /* ignore */ }
  return { tier, reason: 'auto' };
}

export function storeTier(tier: Tier): void {
  try { localStorage.setItem(KEY, tier); } catch { /* ignore */ }
}

function detectTier(): Tier {
  const mobile = isTouchDevice();
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { /* ignore */ }
  if (/SwiftShader|llvmpipe|Software|Microsoft Basic/i.test(gpu)) return 'LOW';
  if (mobile) {
    if (mem <= 3 || cores <= 4) return 'LOW';
    if (/Mali-(4|T)|Adreno \(TM\) [3-5]\d\d|PowerVR|Adreno.*6[01]\d/i.test(gpu)) return 'LOW';
    if (/Apple GPU/i.test(gpu) || /Adreno \(TM\) (7[3-9]\d|8\d\d)|Immortalis|Mali-G7[1-9]/i.test(gpu)) return 'HIGH';
    // phase 4: phones with plenty of memory and cores get the HIGH look
    return mem >= 6 && cores >= 8 ? 'HIGH' : 'MEDIUM';
  }
  if (/Intel/i.test(gpu) && !/Arc/i.test(gpu)) return 'MEDIUM';
  if (cores <= 2) return 'LOW';
  return 'HIGH';
}

/**
 * Dynamic resolution: lowers the render scale when frames run long, raises it slowly
 * after sustained headroom. Hysteresis and a raise lock-out prevent oscillation.
 */
export class DynamicResolution {
  scale = 1;
  readonly min = 0.55;
  private sum = 0;
  private n = 0;
  private timer = 0;
  private goodTime = 0;
  private lockout = 0;
  private lastRaise = -100;
  private clock = 0;
  enabled = true;

  /** @param targetMs frame time we must hold (e.g. 1000/60 on desktop, 1000/30 floor on phones). */
  constructor(private targetMs: number) {}

  /** Feed a frame time; returns true when the scale changed. */
  update(frameMs: number, dt: number): boolean {
    if (!this.enabled) return false;
    this.clock += dt;
    this.sum += frameMs; this.n++;
    this.timer += dt;
    if (this.lockout > 0) this.lockout -= dt;
    if (this.timer < 0.5) return false;
    const avg = this.sum / this.n;
    this.sum = 0; this.n = 0; this.timer = 0;
    if (avg > this.targetMs * 1.12 && this.scale > this.min) {
      this.scale = Math.max(this.min, this.scale - (avg > this.targetMs * 1.5 ? 0.15 : 0.08));
      this.goodTime = 0;
      if (this.clock - this.lastRaise < 3) this.lockout = 20; // raising just caused a drop
      return true;
    }
    if (avg < this.targetMs * 1.03) this.goodTime += 0.5; else this.goodTime = 0;
    if (this.goodTime >= 4 && this.lockout <= 0 && this.scale < 1) {
      this.scale = Math.min(1, this.scale + 0.05);
      this.goodTime = 0;
      this.lastRaise = this.clock;
      return true;
    }
    return false;
  }
}
