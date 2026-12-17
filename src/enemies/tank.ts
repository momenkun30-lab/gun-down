// PzH 2000 enemy tank (the supplied model), base 2 only. It rolls in through a gate to the tank
// yard, stops, swings its turret onto a player and lobs 155 mm shells: the impact point is marked
// on the ground before the shell lands. Armour shrugs off most rifle fire; explosives, the Skylance
// and the ammunition bustle at the back of the turret (weak point) are what kill it.
import * as THREE from 'three';
import type { AimPoints } from '../combat/aim-assist';
import type { DamageKind, HitPart, ImpactSurface } from '../combat/types';
import type { LoopHandle } from '../audio/audio';
import { Enemy, type EnemyHost } from './enemy';
import { glbVisual, setGlbFlash, setGlbTell, type GlbVisual } from './glb-visual';
import { BASE2_CENTER, BASE2_HALF, TANK_YARD } from '../world/base2-src';

const S = 0.72;              // game scale of the 11.7 m model
const TURN = 0.55;           // turret traverse, rad/s
const SPEED = 3.2;

export class Tank extends Enemy {
  readonly type = 'tank' as const;
  private vis: GlbVisual | null;
  private turret: THREE.Object3D | null = null;
  private barrel: THREE.Object3D | null = null;
  private turretYaw = 0;          // relative to the hull
  private elev = 0;
  private stopX: number; private stopZ: number;
  private state: 'drive' | 'fight' = 'drive';
  private cd = 3;
  private tell = 0;
  private recoil = 0;
  private tracks: LoopHandle | null = null;
  private smokeT = 0;
  private fallback: THREE.Mesh | null = null;
  private dead = false;

  constructor(host: EnemyHost, x: number, z: number) {
    super(host, 2400 * host.ctx.difficulty.hp, x, z);
    this.radius = 3;
    this.aware = true;
    // tanks always roll in through base 2's east gate, whatever gate the director picked
    this.x = BASE2_CENTER.x + BASE2_HALF.x + 4; this.z = (Math.random() - 0.5) * 8;
    // stop somewhere in the open tank yard
    this.stopX = TANK_YARD.x0 + 3 + Math.random() * (TANK_YARD.x1 - TANK_YARD.x0 - 6);
    this.stopZ = TANK_YARD.z0 + 3 + Math.random() * (TANK_YARD.z1 - TANK_YARD.z0 - 6);
    this.heading = Math.atan2(this.stopX - this.x, this.stopZ - this.z);
    this.vis = glbVisual('pzh', S, 'base', host.ctx.shadows, 0.16);
    if (this.vis) {
      this.object.add(this.vis.root);
      this.turret = this.vis.part('turret') ?? null;
      this.barrel = this.vis.part('barrel') ?? null;
      if (this.turret && this.barrel) this.turret.attach(this.barrel);   // the gun traverses with the turret
    } else {
      this.fallback = new THREE.Mesh(new THREE.BoxGeometry(2.7, 2.2, 5.6), new THREE.MeshStandardMaterial({ color: 0x3e4a36, roughness: 0.8 }));
      this.fallback.position.y = 1.1; this.object.add(this.fallback);
    }
    const { R } = host.ctx.physics;
    this.addCollider(R.ColliderDesc.cuboid(1.35, 0.72, 2.85).setTranslation(0, 0.78, -1.0), 'body');
    this.addCollider(R.ColliderDesc.cuboid(1.0, 0.5, 1.75).setTranslation(0, 1.95, -2.3), 'body');
    this.addCollider(R.ColliderDesc.cuboid(0.75, 0.38, 0.22).setTranslation(0, 2.0, -4.15), 'weak');
    this.tracks = host.ctx.audio.loop('tank_tracks', 'enemies', 0.5);
    this.syncBody();
  }

  get aimHeight(): number { return 1.6; }

  protected partMultiplier(part: HitPart): { mul: number; crit: boolean; blocked: boolean; surface: ImpactSurface } {
    if (part === 'weak') return { mul: 2.5, crit: true, blocked: false, surface: 'crit' };
    return { mul: 1, crit: false, blocked: false, surface: 'metal' };
  }

  damage(amount: number, part: HitPart, kind: DamageKind, dx: number, dy: number, dz: number, fromPlayer: boolean) {
    // armour: small arms do a third of their damage except on the weak point
    const a = (kind === 'bullet' || kind === 'pellet' || kind === 'melee') && part !== 'weak' ? amount * 0.33 : amount;
    return super.damage(a, part, kind, dx, dy, dz, fromPlayer);
  }

  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    if (!this.alive) {
      this.deadTime += dt;
      this.smokeT -= dt;
      if (this.smokeT <= 0 && this.deadTime < 9) { this.smokeT = 0.12; this.host.ctx.fx.smokePuff(this.x, 2.2, this.z, 1.4); if (Math.random() < 0.5) this.host.ctx.fx.firePuff(this.x, 1.8, this.z, 0.8); }
      return;
    }
    if (this.puppet) return;
    this.pickTarget();
    const c = this.host.ctx, p = this.tgt;
    if (this.state === 'drive') {
      const dx = this.stopX - this.x, dz = this.stopZ - this.z, d = Math.hypot(dx, dz);
      if (d < 1.2) { this.state = 'fight'; this.vx = this.vz = 0; this.tracks?.setVolume(0.15); }
      else {
        const want = Math.atan2(dx, dz);
        let dh = want - this.heading; while (dh > Math.PI) dh -= Math.PI * 2; while (dh < -Math.PI) dh += Math.PI * 2;
        this.heading += THREE.MathUtils.clamp(dh, -0.5 * dt, 0.5 * dt);
        const sp = SPEED * Math.max(0.2, 1 - Math.abs(dh));
        this.vx = Math.sin(this.heading) * sp; this.vz = Math.cos(this.heading) * sp;
        this.x += this.vx * dt; this.z += this.vz * dt;
      }
    }
    // turret onto the target
    const aim = Math.atan2(p.x - this.x, p.z - this.z) - this.heading;
    let dy = aim - this.turretYaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    this.turretYaw += THREE.MathUtils.clamp(dy, -TURN * dt, TURN * dt);
    this.dist = Math.hypot(p.x - this.x, p.z - this.z);
    this.elev += ((0.18 + Math.min(0.35, this.dist / 260)) - this.elev) * Math.min(1, dt * 2);
    this.cd -= dt;
    if (this.tell > 0) {
      this.tell += dt;
      if (this.tell > 1.2) {
        this.tell = 0;
        this.recoil = 1;
        const lead = 0.8, flight = 1.7;
        const tx = p.x + p.vx * lead + (Math.random() - 0.5) * 4, tz = p.z + p.vz * lead + (Math.random() - 0.5) * 4;
        const a = this.heading + this.turretYaw;
        const mx = this.x + Math.sin(a) * 6.2 - Math.sin(this.heading) * 1.1, mz = this.z + Math.cos(a) * 6.2 - Math.cos(this.heading) * 1.1;
        c.proj.lobShell(mx, 2.4, mz, tx, tz, flight, true);
        c.audio.play('tank_fire', 'enemies', 1, 1, mx, 2.4, mz);
        c.fx.muzzle(mx, 2.4, mz, Math.sin(a), 0.2, Math.cos(a), 3);
        c.fx.smokePuff(mx, 2.4, mz, 2);
        if (this.dist < 40) c.feel.shake = Math.max(c.feel.shake, 0.35 * (1 - this.dist / 40));
        this.cd = 6 + Math.random() * 2;
      }
    } else if (this.state === 'fight' && this.cd <= 0 && Math.abs(dy) < 0.1 && this.dist < 110) {
      this.tell = 0.001;
      c.audio.play('beep', 'enemies', 0.6, 0.55, this.x, 2, this.z);
    }
    this.tracks?.setPos(this.x, 1, this.z);
    this.syncBody();
  }

  protected die(): void {
    if (this.dead) return;
    this.dead = true;
    this.tracks?.stop(); this.tracks = null;
    this.dropColliders();
    this.host.ctx.explode(this.x, 1.2, this.z, 8, 70, true, 2.8);
    // burnt-out hull stays for a while
    if (this.vis) for (const m of this.vis.mats) m.color.multiplyScalar(0.25);
  }

  render(dt: number): void {
    const o = this.object;
    o.position.set(this.x, 0, this.z);
    o.rotation.set(-this.recoil * 0.03, this.heading, 0);
    this.recoil = Math.max(0, this.recoil - dt * 2.5);
    if (this.turret) this.turret.rotation.y = this.turretYaw;
    if (this.barrel) { this.barrel.rotation.x = -this.elev; this.barrel.position.z += 0; }
    const tell = this.tell > 0 ? 0.6 + 0.4 * Math.sin(this.tell * 26) : 0;
    setGlbTell(this.vis, tell);
    setGlbFlash(this.vis, this.flash > 0 ? 0.3 : 0);
  }

  aimPoints(out: AimPoints): void {
    out.add(this.x, 1.3, this.z, false);
    const a = this.heading + this.turretYaw;
    out.add(this.x - Math.sin(a) * 2.9 - Math.sin(this.heading) * 1.2, 2.0, this.z - Math.cos(a) * 2.9 - Math.cos(this.heading) * 1.2, true);
  }

  netState(): number[] { return [this.turretYaw, this.state === 'fight' ? 1 : 0, this.tell]; }
  applyNetState(s: number[]): void { this.turretYaw = s[0] ?? 0; this.tell = s[2] ?? 0; }

  get finished(): boolean { return !this.alive && this.deadTime > 10; }
  dispose(): void { this.tracks?.stop(); this.tracks = null; super.dispose(); }
}
