// Shared combat context and the small systems everything else talks to:
// hit registry (collider → target), attack tokens, player health/armour, feel (hit-stop,
// camera shake, vibration) — all scaled by the "reduce camera motion" setting.
import type * as THREE from 'three';
import type { Physics } from '../world/physics';
import type { Player } from '../player/player';
import type { Effects } from '../fx/effects';
import type { AudioMixer } from '../audio/audio';
import type { NavGrid } from '../world/nav';
import type { WorldLayout } from '../world/layout-types';
import type { SettingsStore } from '../core/settings';
import type { Damageable, HitPart, HitTarget } from './types';
import type { Target } from './target';
import type { DifficultySpec } from '../game/difficulty';
import type { Projectiles } from './projectiles';

export class HitRegistry {
  private map = new Map<number, HitTarget>();
  add(handle: number, target: Damageable, part: HitPart): void { this.map.set(handle, { target, part }); }
  setPart(handle: number, part: HitPart): void { const h = this.map.get(handle); if (h) h.part = part; }
  remove(handle: number): void { this.map.delete(handle); }
  get(handle: number): HitTarget | undefined { return this.map.get(handle); }
}

/** At most `max` enemies may be in an attack (burst, blast, laser, rocket, lob) at once. */
export class AttackTokens {
  private holders = new Set<object>();
  constructor(public max = 3) {}
  request(who: object): boolean {
    if (this.holders.has(who)) return true;
    if (this.holders.size >= this.max) return false;
    this.holders.add(who);
    return true;
  }
  release(who: object): void { this.holders.delete(who); }
  get count(): number { return this.holders.size; }
  clear(): void { this.holders.clear(); }
}

export interface HealthEvents {
  onDamage(amount: number, fromX: number, fromZ: number, armourBroke: boolean): void;
  onDeath(): void;
  onSecondWind?(): void;
}

export class PlayerHealth {
  health = 100;
  armour = 100;
  maxHealth = 100;
  readonly maxArmour = 100;
  sinceHit = 99;
  dead = false;
  /** Co-op: knocked down, waiting for a revive (counts as out of the fight). */
  downed = false;
  god = false;
  /** Field upgrades: armour soaks more, regen starts sooner. */
  armourAbsorb = 0.75;
  regenDelay = 4;
  /** SECOND WIND: one free revive at 50 health. */
  secondWind = false;
  /** Incoming damage multiplier (difficulty is applied by the enemies). */
  takenMul = 1;
  /** Co-op: when set, death becomes "downed" and this is called instead of onDeath. */
  onDown: (() => boolean) | null = null;
  constructor(private events: HealthEvents) {}

  damage(amount: number, fromX: number, fromZ: number): void {
    if (this.dead || this.downed || amount <= 0) return;
    if (this.god) amount *= 0;
    amount *= this.takenMul;
    this.sinceHit = 0;
    let toHealth = amount;
    let broke = false;
    if (this.armour > 0) {
      const absorb = Math.min(this.armour, amount * this.armourAbsorb);
      this.armour -= absorb;
      toHealth = amount - absorb;
      broke = this.armour <= 0;
    }
    this.health = Math.max(0, this.health - toHealth);
    this.events.onDamage(amount, fromX, fromZ, broke);
    if (this.health <= 0 && !this.god) {
      if (this.secondWind) { this.secondWind = false; this.health = 50; this.events.onSecondWind?.(); return; }
      if (this.onDown && this.onDown()) { this.downed = true; return; }
      this.dead = true; this.events.onDeath();
    }
  }

  heal(h: number, a: number): void {
    this.health = Math.min(this.maxHealth, this.health + h);
    this.armour = Math.min(this.maxArmour, this.armour + a);
  }

  update(dt: number): void {
    if (this.dead) return;
    this.sinceHit += dt;
    if (this.downed) return;
    if (this.sinceHit > this.regenDelay && this.armour < this.maxArmour) this.armour = Math.min(this.maxArmour, this.armour + 28 * dt);
  }

  reset(): void {
    this.health = this.maxHealth = 100; this.armour = 100; this.dead = false; this.downed = false; this.sinceHit = 99;
    this.armourAbsorb = 0.75; this.regenDelay = 4; this.secondWind = false; this.takenMul = 1;
  }
  revive(h = 40): void { this.downed = false; this.dead = false; this.health = h; this.sinceHit = 0; }
}

export class Feel {
  hitStop = 0;
  shake = 0;
  constructor(private settings: SettingsStore) {}
  private get calm(): boolean { return this.settings.value.reduceCameraMotion; }
  /** Freeze-frame on kills, at most 60 ms (off with reduced camera motion). */
  stop(ms: number): void { if (!this.calm) this.hitStop = Math.max(this.hitStop, Math.min(60, ms) / 1000); }
  addShake(v: number): void { this.shake = Math.min(1, this.shake + v * (this.calm ? 0.25 : 1)); }
  vibrate(ms: number, strength = 0.6): void {
    const k = this.calm ? 0.5 : 1;
    try { navigator.vibrate?.(Math.round(ms * k)); } catch { /* ignore */ }
    try {
      for (const p of navigator.getGamepads ? navigator.getGamepads() : []) {
        const act = (p as (Gamepad & { vibrationActuator?: { playEffect(t: string, o: object): Promise<unknown> } }) | null)?.vibrationActuator;
        act?.playEffect('dual-rumble', { duration: ms, strongMagnitude: strength * k, weakMagnitude: strength * 0.6 * k }).catch(() => {});
      }
    } catch { /* ignore */ }
  }
  update(dt: number): void { this.shake = Math.max(0, this.shake - dt * 2.5); }
}

export interface CombatCtx {
  physics: Physics;
  player: Player;
  health: PlayerHealth;
  fx: Effects;
  audio: AudioMixer;
  nav: NavGrid;
  layout: WorldLayout;
  settings: SettingsStore;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  hits: HitRegistry;
  tokens: AttackTokens;
  feel: Feel;
  proj: Projectiles;
  /** Every damageable thing (enemies and explosive props). */
  targets: Set<Damageable>;
  /** Explosions: damage, chain, effects. */
  explode(x: number, y: number, z: number, radius: number, damage: number, fromPlayer: boolean, scale?: number): void;
  /** Player position helpers (eye and chest). */
  time: number;
  /** Raised when the player's shot / explosion kills a target. */
  onKill(target: Damageable, crit: boolean, kind: 'bullet' | 'explosion'): void;
  /** Enemies hear gunfire within this radius of (x, z). */
  noise(x: number, z: number, radius: number): void;
  shadows: boolean;
  tierSoldierCap: number;
  /** Enemy health / damage / spawn pacing multipliers. */
  difficulty: DifficultySpec;
  /** Players enemies can target (the local player; plus the co-op partner on the host). */
  players: Target[];
  /** Enemy simulation speed (FURY slows enemies to 0.4). */
  enemyTimeScale: number;
  /** Player damage multiplier (upgrades) and whether bullets set targets burning, etc. */
  mods: PlayerMods;
  /** Co-op client: a hit on a host-owned enemy, sent to the host. */
  netHit?: (e: Damageable & { netId: number }, amount: number, part: HitPart, kind: string, dx: number, dy: number, dz: number) => void;
  /** Co-op client: projectiles and explosions here are visual only (the host deals the damage). */
  visualOnly: boolean;
}

/** Player-side combat modifiers set by field upgrades and FURY. */
export interface PlayerMods {
  damage: number;        // HOLLOW POINTS
  critMul: number;       // DEADEYE
  fireRate: number;      // RAPID MAG / FURY
  reloadSpeed: number;   // RAPID MAG
  explosionRadius: number; // OVERPRESSURE
  explosionDamage: number;
  thermite: boolean;     // THERMITE: hits burn
  airDamage: number;     // SKY HUNTER
  infiniteMag: boolean;  // FURY
  magnetRange: number;   // MAGNET
}
