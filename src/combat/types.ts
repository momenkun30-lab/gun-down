// Shared combat types (no three.js / rapier imports so they stay light).

export type HitPart = 'body' | 'weak' | 'shield' | 'helmet' | `pod${number}`;
export type DamageKind = 'bullet' | 'pellet' | 'explosion' | 'burn' | 'melee';
export type ImpactSurface = 'dust' | 'sand' | 'metal' | 'glass' | 'armour' | 'energy' | 'crit';

export interface DamageResult { dealt: number; crit: boolean; killed: boolean; blocked: boolean; surface: ImpactSurface }

export interface Damageable {
  readonly alive: boolean;
  readonly team: 'enemy' | 'prop';
  /** World position used for explosions and aim assist (centre mass). */
  readonly px: number; readonly py: number; readonly pz: number;
  /** Rough radius for explosion falloff. */
  readonly radius: number;
  damage(amount: number, part: HitPart, kind: DamageKind, dirX: number, dirY: number, dirZ: number, fromPlayer: boolean): DamageResult;
}

export interface HitTarget { target: Damageable; part: HitPart }

export interface AimPoint { x: number; y: number; z: number; weak: boolean; target: Damageable }
