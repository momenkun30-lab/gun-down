// What enemies aim at: the local player, or (in co-op, on the host) the other player's avatar.
import type { Player } from '../player/player';
import type { PlayerHealth } from './context';

export interface Target {
  readonly id: number;
  readonly x: number; readonly y: number; readonly z: number;
  readonly eye: number;
  readonly vx: number; readonly vz: number;
  readonly crouched: boolean;
  /** Collider handles of this player's capsule (bullets that hit these hit the player). */
  readonly handles: Set<number>;
  readonly dead: boolean;
  /** Damage from an enemy at (fromX, fromZ); difficulty scaling is applied by the caller. */
  damage(amount: number, fromX: number, fromZ: number): void;
}

/** The player on this device. */
export class LocalTarget implements Target {
  readonly id = 0;
  constructor(private p: Player, private h: PlayerHealth) {}
  get x(): number { return this.p.x; }
  get y(): number { return this.p.y; }
  get z(): number { return this.p.z; }
  get eye(): number { return this.p.eye; }
  get vx(): number { return this.p.vx; }
  get vz(): number { return this.p.vz; }
  get crouched(): boolean { return this.p.crouched; }
  get handles(): Set<number> { return this.p.handles; }
  get dead(): boolean { return this.h.dead || this.h.downed; }
  damage(amount: number, fromX: number, fromZ: number): void { this.h.damage(amount, fromX, fromZ); }
}
