// Solo AI teammate ("Solo with AI Bot"): a friendly soldier that keeps a few metres off the
// player's shoulder and fires short rifle bursts at the nearest ground enemy it can see.
// Simple on purpose: it does not take damage, does not ride vehicles (it waits and catches up),
// and its kills do not give the player HEAT.
import * as THREE from 'three';
import { Avatar, type PartnerState } from '../net/avatar';
import type { EnemyManager } from '../director/enemy-manager';
import type { Enemy } from '../enemies/enemy';
import type { CombatCtx } from '../combat/context';

const RANGE = 60, BURST = 3, SHOT_GAP = 0.11, BURST_GAP = 0.9, DAMAGE = 16, HIT_CHANCE = 0.7;

export class BotTeammate {
  readonly avatar: Avatar;
  enabled = false;
  private s: PartnerState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, crouch: false, ads: true, downed: false, dead: false, weapon: 0, hp: 100, armour: 100 };
  private target: Enemy | null = null;
  private scanT = 0; private shotT = 0; private left = 0; private side = 1; private sideT = 0;
  private m = new THREE.Vector3();
  /** Kills (debug / CI). */
  kills = 0; shots = 0;

  constructor(scene: THREE.Scene, shadows: boolean, private ctx: CombatCtx, private enemies: EnemyManager) {
    this.avatar = new Avatar(scene, shadows);
  }

  /** At the player's side at the start of a mission. */
  spawn(x: number, y: number, z: number, yaw: number): void {
    Object.assign(this.s, { x: x + Math.cos(yaw) * 2.5, y, z: z - Math.sin(yaw) * 2.5, yaw, vx: 0, vz: 0 });
    this.target = null; this.left = 0;
    this.avatar.push({ ...this.s });
  }

  hide(): void { this.enabled = false; this.avatar.hide(); }

  update(dt: number, px: number, py: number, pz: number, pyaw: number, riding: boolean): void {
    if (!this.enabled) return;
    const s = this.s;
    // where to stand: beside and a little behind the player, swapping sides now and then
    this.sideT -= dt;
    if (this.sideT <= 0) { this.sideT = 6 + Math.random() * 6; this.side = Math.random() < 0.5 ? -1 : 1; }
    const fx = -Math.sin(pyaw), fz = -Math.cos(pyaw), rx = Math.cos(pyaw), rz = -Math.sin(pyaw);
    const gx = px + rx * 2.6 * this.side - fx * 1.8, gz = pz + rz * 2.6 * this.side - fz * 1.8;
    const dx = gx - s.x, dz = gz - s.z, d = Math.hypot(dx, dz);
    if (d > 45 || riding && d > 20) { s.x = gx; s.z = gz; s.vx = s.vz = 0; }   // left far behind: catch up
    else if (d > 0.6) {
      const sp = d > 8 ? 6.2 : d > 3 ? 4.2 : 2.2;
      s.vx = dx / d * sp; s.vz = dz / d * sp;
      s.x += s.vx * dt; s.z += s.vz * dt;
    } else { s.vx *= 0.8; s.vz *= 0.8; }
    s.y += (py - s.y) * Math.min(1, dt * 8);

    // pick a target a few times a second
    this.scanT -= dt;
    if (this.scanT <= 0) {
      this.scanT = 0.35;
      this.target = null;
      let best = RANGE;
      for (const e of this.enemies.enemies) {
        if (!e.alive || e.air) continue;
        const ed = Math.hypot(e.x - s.x, e.z - s.z);
        if (ed >= best) continue;
        if (!this.canSee(e, ed)) continue;
        best = ed; this.target = e;
      }
    }
    const e = this.target && this.target.alive ? this.target : null;
    if (e) {
      // face it (the rig's yaw 0 looks down -Z like the player)
      const want = Math.atan2(-(e.x - s.x), -(e.z - s.z));
      let dy = want - s.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
      s.yaw += dy * Math.min(1, dt * 8);
      s.pitch = Math.atan2(e.y + 1.2 - (s.y + 1.5), Math.hypot(e.x - s.x, e.z - s.z)) * 0.8;
      this.shotT -= dt;
      if (this.shotT <= 0 && Math.abs(dy) < 0.3) {
        if (this.left <= 0) this.left = BURST;
        this.fire(e);
        this.left--;
        this.shotT = this.left > 0 ? SHOT_GAP : BURST_GAP + Math.random() * 0.5;
      }
    } else {
      // no enemy: look where the player looks
      let dy = pyaw - s.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
      s.yaw += dy * Math.min(1, dt * 3); s.pitch *= 0.9;
    }
    this.avatar.push({ ...s });
  }

  render(dt: number): void { if (this.enabled) this.avatar.update(dt); }

  private canSee(e: Enemy, d: number): boolean {
    const s = this.s;
    const ox = s.x, oy = s.y + 1.5, oz = s.z;
    const tx = e.x - ox, ty = e.y + 1.2 - oy, tz = e.z - oz, l = Math.hypot(tx, ty, tz) || 1;
    const hit = this.ctx.physics.rayDistance(ox, oy, oz, tx / l, ty / l, tz / l, d, undefined, 0x0001);
    return hit < 0 || hit > l - 1.2;
  }

  private fire(e: Enemy): void {
    const s = this.s;
    this.avatar.muzzle(this.m);
    const miss = Math.random() > HIT_CHANCE;
    const ex = e.x + (miss ? (Math.random() - 0.5) * 2.4 : 0), ey = e.y + 1.1 + (miss ? Math.random() * 0.8 : 0), ez = e.z + (miss ? (Math.random() - 0.5) * 2.4 : 0);
    this.ctx.fx.tracer(this.m.x, this.m.y, this.m.z, ex, ey, ez);
    this.ctx.audio.play('carbine', 'world', 0.55, 1.04, this.m.x, this.m.y, this.m.z);
    this.shots++;
    if (miss) return;
    const l = Math.hypot(e.x - s.x, e.z - s.z) || 1;
    const r = e.damage(DAMAGE, 'body', 'bullet', (e.x - s.x) / l, 0, (e.z - s.z) / l, false);
    if (r.killed) { this.kills++; this.enemies.checkDeaths(); }
  }
}
