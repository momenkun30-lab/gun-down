// Aim assist for touch and gamepad only: look slows while the crosshair is near a target, and a
// mild rotational pull helps track while the player moves. It never snaps.
import type { Player } from '../player/player';
import type { Physics } from '../world/physics';
import { GROUP_WORLD } from '../world/physics';

export interface AimPointLite { x: number; y: number; z: number; weak: boolean }

/** Reused list of aim points: refilled every frame without allocating. */
export class AimPoints {
  readonly items: AimPointLite[] = [];
  count = 0;
  reset(): void { this.count = 0; }
  add(x: number, y: number, z: number, weak: boolean): void {
    let p = this.items[this.count];
    if (!p) { p = { x: 0, y: 0, z: 0, weak: false }; this.items.push(p); }
    p.x = x; p.y = y; p.z = z; p.weak = weak;
    this.count++;
  }
}

export class AimAssist {
  readonly points = new AimPoints();
  /** 0..1 strength of the current lock (for the HUD). */
  closeness = 0;
  private losT = 0;
  private losOk = false;
  private bestIdx = -1;

  constructor(private physics: Physics) {}

  /**
   * Scales the assisted look deltas (already in radians) and applies a gentle pull.
   * Returns the multiplier used on the assisted look.
   */
  apply(p: Player, assistedYaw: number, assistedPitch: number, dt: number, enabled: boolean, ads: boolean): void {
    let slow = 1;
    this.closeness = 0;
    if (enabled && this.points.count) {
      const eyeX = p.x, eyeY = p.y + p.eye, eyeZ = p.z;
      const cp = Math.cos(p.pitch);
      const fx = -Math.sin(p.yaw) * cp, fy = Math.sin(p.pitch), fz = -Math.cos(p.yaw) * cp;
      let best = 0, bi = -1, bx = 0, by = 0, bz = 0;
      for (let i = 0; i < this.points.count; i++) {
        const t = this.points.items[i];
        const dx = t.x - eyeX, dy = t.y - eyeY, dz = t.z - eyeZ;
        const d = Math.hypot(dx, dy, dz);
        if (d < 1.5 || d > 70) continue;
        const cos = (dx * fx + dy * fy + dz * fz) / d;
        const ang = Math.acos(Math.min(1, cos));
        const cone = Math.min(0.13, Math.atan(1.1 / d) + 0.02) * (ads ? 1.2 : 1);
        const c = 1 - ang / cone;
        if (c > best) { best = c; bi = i; bx = dx; by = dy; bz = dz; }
      }
      // line of sight for the chosen target, refreshed 5x per second
      this.losT -= dt;
      if (bi !== this.bestIdx || this.losT <= 0) {
        this.bestIdx = bi; this.losT = 0.2;
        if (bi >= 0) {
          const d = Math.hypot(bx, by, bz);
          this.losOk = this.physics.rayDistance(eyeX, eyeY, eyeZ, bx / d, by / d, bz / d, d - 0.6, p.body, GROUP_WORLD) < 0;
        }
      }
      if (bi >= 0 && best > 0 && this.losOk) {
        this.closeness = best;
        slow = 1 - 0.55 * best;
        // rotational pull while moving (or while the player is turning), capped, never a snap
        const moving = Math.hypot(p.vx, p.vz) > 1 || Math.abs(assistedYaw) > 1e-4;
        if (moving) {
          const wantYaw = Math.atan2(-bx, -bz);
          const wantPitch = Math.atan2(by, Math.hypot(bx, bz));
          let dyaw = wantYaw - p.yaw;
          while (dyaw > Math.PI) dyaw -= Math.PI * 2;
          while (dyaw < -Math.PI) dyaw += Math.PI * 2;
          const rate = 0.55 * best * dt;
          p.yaw += Math.sign(dyaw) * Math.min(Math.abs(dyaw), rate);
          const dp = wantPitch - p.pitch;
          p.pitch += Math.sign(dp) * Math.min(Math.abs(dp), rate * 0.6);
        }
      }
    }
    p.applyLook(assistedYaw * slow, assistedPitch * slow);
  }
}
