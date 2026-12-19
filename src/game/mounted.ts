// Vehicle-mounted weapons: the Dushka (DShK 12.7 mm) on the technical's roof, its twin rocket
// pods, and the tank's cannon with a coax machine gun.
//  - Dushka / coax: hitscan rounds from the muzzle along the gunner's aim (with spread), tracer on
//    every second round, muzzle flash, recoil on the gun, a deep report.
//  - Rockets: real projectiles leaving the pods along the launcher's heading, steered toward the
//    crosshair point they were aimed at, smoke and flame trail, whistling launch, 2.5–3x blasts.
//  - Cannon: a fast shell with a little drop, 3x blast.
// The machine that fires (the gunner's) deals the damage; the partner's copy only replays the
// visuals and sounds (co-op sends a 'vfire' event).
import * as THREE from 'three';
import type { CombatCtx } from '../combat/context';
import { GROUP_ENEMY, GROUP_WORLD, type RayHit } from '../world/physics';
import type { DriveVehicle } from './vehicle';

export type MountedGun = 'mg' | 'rocket' | 'cannon';
/** Fire event for the partner: [vehicle id, gun, from x,y,z, to (mg: end point / rockets: aim point) x,y,z, pod]. */
export type FireEvent = [number, MountedGun, number, number, number, number, number, number, number];

const MG = { rate: 10, damage: 34, range: 420, spread: 0.011 };
/** Each vehicle's machine gun: the technical's DShK, the tank's 7.62 coax, the pickup's M2 .50 cal. */
const MGK = {
  dushka: { rate: 10, damage: 34, spread: 0.011, sound: 'dushka', flash: 1.5 },
  coax: { rate: 12, damage: 24, spread: 0.009, sound: 'coax', flash: 1.0 },
  m2: { rate: 9, damage: 42, spread: 0.009, sound: 'm2', flash: 1.7 },
} as const;
const ROCKET = { cooldown: 0.55, magazine: 8, reload: 5, speed: 85, radius: 7, damage: 190, scale: 2.8, turn: 2.2, direct: 120 };
const SHELL = { cooldown: 3.5, speed: 240, radius: 6.5, damage: 240, scale: 3.0, direct: 300 };

interface Round {
  active: boolean; kind: 'rocket' | 'shell'; auth: boolean;
  p: THREE.Vector3; v: THREE.Vector3; aim: THREE.Vector3; t: number;
  mesh: THREE.Object3D; exclude: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export class MountedWeapons {
  private rounds: Round[] = [];
  private cd = new Map<string, number>();
  private mag = new Map<number, number>();
  private reload = new Map<number, number>();
  private podFlip = new Map<number, number>();
  private hit: RayHit = { toi: 0, nx: 0, ny: 0, nz: 0, handle: -1 };
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private d = new THREE.Vector3();
  private bodies = new Map<number, unknown>();
  /** Local fire events to send to the partner (drained by the co-op layer). */
  readonly outbox: FireEvent[] = [];
  /** Counters for tests. */
  stats = { mg: 0, rockets: 0, shells: 0, hits: 0, blasts: 0 };
  /** Direction the last local shot left in (tests: it must follow the turret, not the hull). */
  lastShot: { gun: MountedGun; dx: number; dy: number; dz: number; hullYaw: number; aimYaw: number; aimPitch: number; launcherYaw: number } | null = null;
  /**
   * Co-op: every effect and sound already reaches the partner through the effect stream, so a
   * replayed shot only moves the gun and flies the rocket body (no second tracer, flash, sound or
   * blast).
   */
  mirrored = false;
  /** Co-op guest: its own rockets' blasts, for the host to apply (the guest's world is visual only). */
  onBlast: ((x: number, y: number, z: number, radius: number, damage: number, scale: number) => void) | null = null;

  constructor(private ctx: CombatCtx, root: THREE.Object3D) {
    const rocketMat = new THREE.MeshStandardMaterial({ color: 0x5a5f55, roughness: 0.6, metalness: 0.4 });
    const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.6, 0.5), toneMapped: false });
    for (let i = 0; i < 16; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.0, 8), rocketMat); body.rotation.x = Math.PI / 2; g.add(body);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 8), rocketMat); nose.rotation.x = Math.PI / 2; nose.position.z = 0.61; g.add(nose);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.5, 6), flameMat); flame.rotation.x = -Math.PI / 2; flame.position.z = -0.72; g.add(flame);
      g.visible = false; root.add(g);
      this.rounds.push({ active: false, kind: 'rocket', auth: false, p: new THREE.Vector3(), v: new THREE.Vector3(), aim: new THREE.Vector3(), t: 0, mesh: g, exclude: 0 });
    }
  }

  /** Rockets left in the pods (and seconds of reload left). */
  ammo(v: DriveVehicle): { rockets: number; reload: number } {
    return { rockets: this.mag.get(v.id) ?? ROCKET.magazine, reload: Math.max(0, this.reload.get(v.id) ?? 0) };
  }

  /**
   * Gunner trigger for one gun, called every frame the trigger is held. Returns true when a shot left.
   * `aimPoint`: where the crosshair points (rockets steer toward it).
   */
  trigger(v: DriveVehicle, gun: MountedGun, aimPoint: THREE.Vector3): boolean {
    const key = `${v.id}:${gun}`;
    const now = this.ctx.time;
    if ((this.cd.get(key) ?? -1) > now) return false;
    if (gun === 'mg') {
      this.cd.set(key, now + 1 / MGK[v.spec.mg].rate);
      this.fireMg(v, true);
      return true;
    }
    if (gun === 'rocket') {
      if (!v.rocketPods.length) return false;   // the pickup has only its M2
      if ((this.reload.get(v.id) ?? 0) > 0) return false;
      const left = this.mag.get(v.id) ?? ROCKET.magazine;
      if (left <= 0) return false;
      this.cd.set(key, now + ROCKET.cooldown);
      const pod = (this.podFlip.get(v.id) ?? 0) ^ 1; this.podFlip.set(v.id, pod);
      this.launch(v, 'rocket', true, aimPoint, pod);
      this.mag.set(v.id, left - 1);
      if (left - 1 <= 0) { this.reload.set(v.id, ROCKET.reload); }
      return true;
    }
    this.cd.set(key, now + SHELL.cooldown);
    this.launch(v, 'shell', true, aimPoint, 0);
    return true;
  }

  /** The partner fired: replay it here without damage. */
  remote(v: DriveVehicle, ev: FireEvent): void {
    const [, gun, ox, oy, oz, tx, ty, tz, pod] = ev;
    if (gun === 'mg') {
      if (this.mirrored) { v.dushka.recoil = 1; return; }
      this.ctx.fx.tracer(ox, oy, oz, tx, ty, tz);
      this.d.set(tx - ox, ty - oy, tz - oz).normalize();
      this.ctx.fx.muzzle(ox, oy, oz, this.d.x, this.d.y, this.d.z, 1.3);
      this.ctx.audio.play(MGK[v.spec.mg].sound, 'weapons', 0.9, 1, ox, oy, oz);
      v.dushka.recoil = 1;
      return;
    }
    this.launch(v, gun === 'rocket' ? 'rocket' : 'shell', false, this.a.set(tx, ty, tz), pod);
  }

  private fireMg(v: DriveVehicle, auth: boolean): void {
    const c = this.ctx;
    const m = v.dushka.muzzle.getWorldPosition(this.a);
    v.aimDir(this.d);
    // spread
    const K = MGK[v.spec.mg];
    this.d.x += (Math.random() - 0.5) * K.spread * 2; this.d.y += (Math.random() - 0.5) * K.spread * 2; this.d.z += (Math.random() - 0.5) * K.spread * 2;
    this.d.normalize();
    if (auth) this.lastShot = { gun: 'mg', dx: this.d.x, dy: this.d.y, dz: this.d.z, hullYaw: v.yaw, aimYaw: v.aimYaw, aimPitch: v.aimPitch, launcherYaw: v.rocketYaw };
    const hit = c.physics.rayHit(m.x, m.y, m.z, this.d.x, this.d.y, this.d.z, MG.range, GROUP_WORLD | GROUP_ENEMY, this.hit, v.rigidBody as never);
    const dist = hit ? this.hit.toi : MG.range;
    const e = this.b.set(m.x + this.d.x * dist, m.y + this.d.y * dist, m.z + this.d.z * dist);
    this.stats.mg++;
    if (this.stats.mg % 2 === 0) c.fx.tracer(m.x, m.y, m.z, e.x, e.y, e.z, 520);
    c.fx.muzzle(m.x, m.y, m.z, this.d.x, this.d.y, this.d.z, K.flash);
    c.audio.play(K.sound, 'weapons', 1, 0.97 + Math.random() * 0.06, m.x, m.y, m.z);
    v.dushka.recoil = 1;
    c.feel.addShake(v.spec.mg === 'm2' ? 0.08 : 0.05);
    if (auth) this.outbox.push([v.id, 'mg', r2(m.x), r2(m.y), r2(m.z), r2(e.x), r2(e.y), r2(e.z), 0]);
    if (!hit) return;
    const t = c.hits.get(this.hit.handle);
    if (t) {
      if (!t.target.alive) return;
      const r = t.target.damage(K.damage, t.part, 'bullet', this.d.x, this.d.y, this.d.z, true);
      c.fx.impact(e.x, e.y, e.z, this.hit.nx, this.hit.ny, this.hit.nz, r.surface, false);
      this.stats.hits++;
      if (r.killed) c.onKill(t.target, r.crit, 'bullet');
      return;
    }
    c.fx.impact(e.x, e.y, e.z, this.hit.nx, this.hit.ny, this.hit.nz, 'dust', true);
  }

  private launch(v: DriveVehicle, kind: 'rocket' | 'shell', auth: boolean, aimPoint: THREE.Vector3, pod: number): void {
    const c = this.ctx;
    const r = this.rounds.find(x => !x.active);
    if (!r) return;
    const from = kind === 'rocket' ? (v.rocketPods[pod] ?? v.dushka.muzzle) : v.cannonMuzzle;
    from.getWorldPosition(r.p);
    // rockets leave along the launcher's heading at the gunner's elevation; shells along the barrel
    const yaw = v.yaw + (kind === 'rocket' ? v.rocketYaw : v.aimYaw);
    const pitch = v.aimPitch + (kind === 'rocket' ? 0.04 : 0);
    const sp = kind === 'rocket' ? ROCKET.speed * 0.55 : SHELL.speed;
    r.v.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(sp);
    if (auth) { const l = r.v.length() || 1; this.lastShot = { gun: kind === 'rocket' ? 'rocket' : 'cannon', dx: r.v.x / l, dy: r.v.y / l, dz: r.v.z / l, hullYaw: v.yaw, aimYaw: v.aimYaw, aimPitch: v.aimPitch, launcherYaw: v.rocketYaw }; }
    r.aim.copy(aimPoint);
    Object.assign(r, { active: true, kind, auth, t: 0 });
    r.exclude = v.id;
    this.bodies.set(v.id, v.rigidBody);
    r.mesh.visible = kind === 'rocket';
    r.mesh.position.copy(r.p);
    r.mesh.lookAt(this.b.copy(r.p).add(r.v));
    this.d.copy(r.v).normalize();
    const quiet = !auth && this.mirrored;
    if (kind === 'rocket' && quiet) { this.stats.rockets++; }
    else if (kind === 'shell' && quiet) { this.stats.shells++; v.dushka.recoil = 1; }
    else if (kind === 'rocket') {
      this.stats.rockets++;
      c.audio.play('rocket_whistle', 'weapons', 1, 0.95 + Math.random() * 0.1, r.p.x, r.p.y, r.p.z);
      for (let i = 0; i < 6; i++) c.fx.smokePuff(r.p.x - this.d.x * i * 0.4, r.p.y - this.d.y * i * 0.4, r.p.z - this.d.z * i * 0.4, 0.45);
      c.fx.muzzle(r.p.x, r.p.y, r.p.z, -this.d.x, -this.d.y, -this.d.z, 1.6);
    } else {
      this.stats.shells++;
      c.audio.play('tank_fire', 'weapons', 1, 1, r.p.x, r.p.y, r.p.z);
      c.fx.muzzle(r.p.x, r.p.y, r.p.z, this.d.x, this.d.y, this.d.z, 3.5);
      for (let i = 0; i < 10; i++) c.fx.smokePuff(r.p.x + this.d.x * i * 0.5, r.p.y + this.d.y * i * 0.5, r.p.z + this.d.z * i * 0.5, 0.9);
      v.dushka.recoil = 1;
      c.feel.addShake(auth ? 0.45 : 0.15);
    }
    if (auth) this.outbox.push([v.id, kind === 'rocket' ? 'rocket' : 'cannon', r2(r.p.x), r2(r.p.y), r2(r.p.z), r2(aimPoint.x), r2(aimPoint.y), r2(aimPoint.z), pod]);
  }

  update(dt: number): void {
    const c = this.ctx;
    for (const [id, t] of this.reload) if (t > 0) { const n = t - dt; this.reload.set(id, n); if (n <= 0) this.mag.set(id, ROCKET.magazine); }
    for (const r of this.rounds) {
      if (!r.active) continue;
      r.t += dt;
      if (r.kind === 'rocket') {
        // boost, then steer toward the crosshair point (turn-rate limited)
        const sp = Math.min(ROCKET.speed, r.v.length() + 120 * dt);
        this.d.copy(r.aim).sub(r.p);
        if (r.t > 0.12 && this.d.lengthSq() > 4) {
          this.d.normalize();
          this.b.copy(r.v).normalize();
          const k = Math.min(1, ROCKET.turn * dt);
          this.b.lerp(this.d, k).normalize();
          r.v.copy(this.b).multiplyScalar(sp);
        } else r.v.setLength(sp);
        r.v.y -= 2.5 * dt;
        // the trail is drawn on each phone (smoke puffs are not in the effect stream)
        if (Math.random() < 0.9) c.fx.smokePuff(r.p.x, r.p.y, r.p.z, 0.32);
        c.fx.firePuff(r.p.x, r.p.y, r.p.z, 0.14);
      } else {
        r.v.y -= 9.81 * dt * 0.6;
      }
      // swept collision against the world and enemies
      const step = r.v.length() * dt;
      this.d.copy(r.v).normalize();
      const hit = c.physics.rayHit(r.p.x, r.p.y, r.p.z, this.d.x, this.d.y, this.d.z, step, GROUP_WORLD | GROUP_ENEMY, this.hit, this.bodies.get(r.exclude) as never);
      const ground = r.p.y + r.v.y * dt <= 0.05;
      if (hit || ground || r.t > 6) {
        const t = hit ? this.hit.toi : step;
        const x = r.p.x + this.d.x * t, y = Math.max(0.2, r.p.y + this.d.y * t), z = r.p.z + this.d.z * t;
        // a direct hit on a target: the warhead / shell on the part it struck, then the blast
        if (hit && r.auth && !c.visualOnly) {
          const tg = c.hits.get(this.hit.handle);
          if (tg && tg.target.alive) {
            const res = tg.target.damage(r.kind === 'rocket' ? ROCKET.direct : SHELL.direct, tg.part, 'explosion', this.d.x, this.d.y, this.d.z, true);
            this.stats.hits++;
            if (res.killed && tg.target.team === 'enemy') c.onKill(tg.target, res.crit, 'explosion');
          }
        }
        this.blast(r, x, y, z);
        continue;
      }
      r.p.addScaledVector(r.v, dt);
      r.mesh.position.copy(r.p);
      r.mesh.lookAt(this.b.copy(r.p).add(r.v));
    }
  }

  private blast(r: Round, x: number, y: number, z: number): void {
    const c = this.ctx;
    const S = r.kind === 'rocket' ? ROCKET : SHELL;
    r.active = false; r.mesh.visible = false;
    this.stats.blasts++;
    if (r.auth) {
      // the host (or a solo player) applies the blast; a guest hands it to the host, whose
      // explosion comes back through the effect stream
      if (c.visualOnly && this.onBlast) this.onBlast(x, y, z, S.radius, S.damage, S.scale);
      else c.explode(x, y, z, S.radius, S.damage, true, S.scale);
    } else if (!this.mirrored) { c.fx.explosion(x, y, z, S.scale); c.audio.play('explosion_big', 'world', 1, 1, x, y, z); }
  }

  clear(): void {
    for (const r of this.rounds) { r.active = false; r.mesh.visible = false; }
    this.cd.clear(); this.mag.clear(); this.reload.clear(); this.outbox.length = 0;
  }
}
