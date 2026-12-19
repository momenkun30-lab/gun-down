// Shared enemy base: hitboxes on a kinematic rapier body (body + separate weak-point
// colliders), perception (line of sight + hearing), navigation on the stage 1 grid, separation,
// damage routing with crits, death and clean-up.
import type { AimPoints } from '../combat/aim-assist';
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { GROUP_ENEMY, GROUP_WORLD, groups } from '../world/physics';
import type { CombatCtx } from '../combat/context';
import type { Damageable, DamageKind, DamageResult, HitPart, ImpactSurface } from '../combat/types';
import type { Target } from '../combat/target';

export type EnemyType = 'trooper' | 'rusher' | 'gunner' | 'pinwheel' | 'bulwark' | 'lobber' | 'gnat' | 'vulture' | 'javelin' | 'mule' | 'skybreaker' | 'tank' | 'atank' | 'atruck';

export interface EnemyHost {
  ctx: CombatCtx;
  enemies: Enemy[];
  /** Flow field toward the player is fresh; sample it. */
  flowAt(x: number, z: number, out: number[]): boolean;
  claimCover(who: Enemy, idx: number): boolean;
  releaseCover(who: Enemy): void;
  coverTaken(idx: number, who: Enemy): boolean;
}

const RESULT: DamageResult = { dealt: 0, crit: false, killed: false, blocked: false, surface: 'armour' };

export abstract class Enemy implements Damageable {
  readonly team = 'enemy' as const;
  abstract readonly type: EnemyType;
  alive = true;
  removed = false;
  hp: number;
  readonly maxHp: number;
  x = 0; y = 0; z = 0;
  heading = 0;
  vx = 0; vz = 0;
  radius = 0.5;
  /** Seconds since death (bodies fade after 6 s). */
  deadTime = 0;
  // perception
  aware = false;
  sees = false;
  lastSeen = -99;
  knownX = 0; knownZ = 0;
  private percT = Math.random() * 0.25;
  // nav
  protected path: number[] = [];
  protected pathI = 0;
  protected pathT = 0;
  protected goalX = 0; protected goalZ = 0;
  readonly body: RAPIER.RigidBody;
  protected colliders: RAPIER.Collider[] = [];
  readonly object = new THREE.Group();
  /** Hit flash timer. */
  protected flash = 0;
  /** Distance to the player (updated each tick). */
  dist = 99;
  protected scratch = [0, 0];

  /** The player this enemy is fighting (nearest one still standing). */
  tgt: Target;
  /** Network id (co-op) and puppet mode: driven by host snapshots, no AI. */
  netId = 0;
  puppet = false;
  /** Marked on the HUD (last enemies of a wave). */
  marked = false;
  /** THERMITE burn: damage per second and time left. */
  burn = 0; burnT = 0;
  /** Air units are skipped by ground-only logic (cover, flow field). */
  readonly air: boolean = false;
  /** Online map armour: roams on its own, outside the director's waves (not counted for wave clears). */
  readonly roaming: boolean = false;

  constructor(protected host: EnemyHost, hp: number, x: number, z: number) {
    hp *= host.ctx.difficulty.hp;
    this.hp = this.maxHp = hp;
    this.tgt = host.ctx.players[0];
    this.x = x; this.z = z;
    const { R, world } = host.ctx.physics;
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0, z));
    host.ctx.scene.add(this.object);
  }

  get px(): number { return this.x; }
  get py(): number { return this.y + this.aimHeight * 0.6; }
  get pz(): number { return this.z; }
  abstract get aimHeight(): number;

  /** Adds a hitbox collider to the body; part decides crits/blocks. */
  protected addCollider(desc: RAPIER.ColliderDesc, part: HitPart): RAPIER.Collider {
    const { world } = this.host.ctx.physics;
    desc.setCollisionGroups(groups(GROUP_ENEMY));
    const c = world.createCollider(desc, this.body);
    this.colliders.push(c);
    this.host.ctx.hits.add(c.handle, this, part);
    return c;
  }

  private sbT = { x: 0, y: 0, z: 0 };
  private sbR = { x: 0, y: 0, z: 0, w: 1 };
  protected syncBody(): void {
    this.sbT.x = this.x; this.sbT.y = this.y; this.sbT.z = this.z;
    this.body.setNextKinematicTranslation(this.sbT);
    const h = this.heading / 2;
    this.sbR.y = Math.sin(h); this.sbR.w = Math.cos(h);
    this.body.setNextKinematicRotation(this.sbR);
  }

  /** Picks the nearest player still standing (co-op: either player). */
  protected pickTarget(): void {
    const ps = this.host.ctx.players;
    if (ps.length === 1) { this.tgt = ps[0]; return; }
    let best = ps[0], bd = Infinity;
    for (const t of ps) {
      if (t.dead) continue;
      const d = Math.hypot(t.x - this.x, t.z - this.z);
      if (d < bd) { bd = d; best = t; }
    }
    this.tgt = best;
  }

  /** Line-of-sight / hearing, 4x per second. */
  protected perceive(dt: number, eyeY: number): void {
    const c = this.host.ctx;
    this.pickTarget();
    const p = this.tgt;
    this.dist = Math.hypot(p.x - this.x, p.z - this.z);
    this.percT -= dt;
    if (this.percT > 0) return;
    this.percT = 0.25;
    const ex = this.x, ey = this.y + eyeY, ez = this.z;
    const tx = p.x - ex, ty = p.y + p.eye - 0.1 - ey, tz = p.z - ez;
    const d = Math.hypot(tx, ty, tz);
    this.sees = false;
    if (d < 70 && !p.dead) {
      const blocked = c.physics.rayDistance(ex, ey, ez, tx / d, ty / d, tz / d, d - 0.4, undefined, GROUP_WORLD) >= 0;
      if (!blocked) {
        // field of view 150°, or already aware
        const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
        const dot = (tx * fx + tz * fz) / Math.hypot(tx, tz);
        if (this.aware || dot > -0.25 || d < 8) { this.sees = true; this.aware = true; this.lastSeen = c.time; this.knownX = p.x; this.knownZ = p.z; }
      }
    }
  }

  hear(x: number, z: number): void { this.aware = true; this.knownX = x; this.knownZ = z; }

  /** Steers along an A* path toward (gx,gz); re-plans every 1.2 s or when the goal moves. */
  protected navTo(gx: number, gz: number, speed: number, dt: number): boolean {
    const nav = this.host.ctx.nav;
    this.pathT -= dt;
    if (this.pathT <= 0 || Math.hypot(gx - this.goalX, gz - this.goalZ) > 2) {
      this.goalX = gx; this.goalZ = gz;
      this.pathT = 1.2 + Math.random() * 0.4;
      const n = nav.findPath(this.x, this.z, gx, gz, this.path);
      this.pathI = n > 1 ? 1 : 0;
      if (n === 0) this.path.length = 0;
    }
    if (this.path.length === 0) return this.steer(gx - this.x, gz - this.z, speed, dt);
    while (this.pathI < this.path.length / 2) {
      const px = this.path[this.pathI * 2], pz = this.path[this.pathI * 2 + 1];
      if (Math.hypot(px - this.x, pz - this.z) < 0.6 && this.pathI < this.path.length / 2 - 1) { this.pathI++; continue; }
      return this.steer(px - this.x, pz - this.z, speed, dt);
    }
    return true;
  }

  /** Moves toward a direction with separation from other enemies; returns true when close. */
  protected steer(dx: number, dz: number, speed: number, dt: number): boolean {
    const d = Math.hypot(dx, dz);
    let tx = d > 0.01 ? (dx / d) * Math.min(speed, d / Math.max(dt, 1e-3)) : 0;
    let tz = d > 0.01 ? (dz / d) * Math.min(speed, d / Math.max(dt, 1e-3)) : 0;
    for (const o of this.host.enemies) {
      if (o === this || !o.alive) continue;
      const ox = this.x - o.x, oz = this.z - o.z;
      const r = this.radius + o.radius + 0.3;
      const dd = ox * ox + oz * oz;
      if (dd < r * r && dd > 1e-4) { const k = (r - Math.sqrt(dd)) * 4; tx += (ox / Math.sqrt(dd)) * k; tz += (oz / Math.sqrt(dd)) * k; }
    }
    // keep off the player
    const p = this.tgt;
    const px = this.x - p.x, pz = this.z - p.z, pd = Math.hypot(px, pz);
    if (pd < this.radius + 0.6 && pd > 1e-3) { tx += (px / pd) * 3; tz += (pz / pd) * 3; }
    const a = Math.min(1, dt * 8);
    this.vx += (tx - this.vx) * a; this.vz += (tz - this.vz) * a;
    const nx = this.x + this.vx * dt, nz = this.z + this.vz * dt;
    // stay on walkable ground
    const nav = this.host.ctx.nav;
    if (nav.isWalkable(nx, nz)) { this.x = nx; this.z = nz; }
    else if (nav.isWalkable(nx, this.z)) { this.x = nx; this.vz = 0; }
    else if (nav.isWalkable(this.x, nz)) { this.z = nz; this.vx = 0; }
    else { this.vx = 0; this.vz = 0; }
    return d < 0.7;
  }

  protected faceTo(tx: number, tz: number, rate: number, dt: number): void {
    const want = Math.atan2(tx - this.x, tz - this.z);
    let d = want - this.heading;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const step = rate * dt;
    this.heading += Math.abs(d) < step ? d : Math.sign(d) * step;
  }

  /** Line of fire from a point to the player's chest (world only). */
  protected clearShot(ox: number, oy: number, oz: number): boolean {
    const p = this.tgt;
    const tx = p.x - ox, ty = p.y + 1.1 - oy, tz = p.z - oz;
    const d = Math.hypot(tx, ty, tz);
    return this.host.ctx.physics.rayDistance(ox, oy, oz, tx / d, ty / d, tz / d, d - 0.5, undefined, GROUP_WORLD) < 0;
  }

  /** Hitscan bullet at the player with spread; returns true if it hit. */
  protected shootAtPlayer(ox: number, oy: number, oz: number, spread: number, damage: number, tracer: boolean, range = 90): boolean {
    const c = this.host.ctx, p = this.tgt;
    let dx = p.x - ox, dy = p.y + 0.9 + Math.random() * 0.6 - oy, dz = p.z - oz;
    const d = Math.hypot(dx, dy, dz);
    dx /= d; dy /= d; dz /= d;
    const sp = spread * (1 + Math.min(1.5, Math.hypot(p.vx, p.vz) / 6)) * (p.crouched ? 0.85 : 1);
    dx += (Math.random() - 0.5) * 2 * sp; dy += (Math.random() - 0.5) * 2 * sp; dz += (Math.random() - 0.5) * 2 * sp;
    const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    const hit = this.rayHit;
    let hitPlayer: Target | null = null, end = range;
    if (c.physics.rayHit(ox, oy, oz, dx, dy, dz, range, 0x0001 | 0x0004, hit, this.body)) {
      end = hit.toi;
      for (const t of c.players) if (t.handles.has(hit.handle)) hitPlayer = t;
      if (hitPlayer) { /* player hit */ }
      else {
        const info = c.physics.worldColliders.get(hit.handle);
        c.fx.impact(ox + dx * end, oy + dy * end, oz + dz * end, hit.nx, hit.ny, hit.nz, info?.mat === 'sand' || info?.mat === 'sandbag' ? 'sand' : info?.mat === 'metal' || info?.mat === 'hangar' || info?.mat === 'wreck' ? 'metal' : 'dust', true);
      }
    }
    if (tracer) c.fx.tracer(ox, oy, oz, ox + dx * end, oy + dy * end, oz + dz * end, 260);
    if (hitPlayer) hitPlayer.damage(damage * c.difficulty.dmg, ox, oz);
    return !!hitPlayer;
  }
  private rayHit = { toi: 0, nx: 0, ny: 0, nz: 0, handle: 0 };

  /** Per-type damage rules; default: weak point = crit ×2. */
  protected partMultiplier(part: HitPart): { mul: number; crit: boolean; blocked: boolean; surface: ImpactSurface } {
    if (part === 'weak') return { mul: 2, crit: true, blocked: false, surface: 'crit' };
    return { mul: 1, crit: false, blocked: false, surface: 'armour' };
  }

  /** Realistic mode: every hit on an enemy does this much more. */
  static lethality = 1;
  damage(amount: number, part: HitPart, kind: DamageKind, dx: number, dy: number, dz: number, fromPlayer: boolean): DamageResult {
    amount *= Enemy.lethality;
    const r = RESULT;
    r.dealt = 0; r.crit = false; r.killed = false; r.blocked = false; r.surface = 'armour';
    if (!this.alive) return r;
    if (this.puppet) {
      // co-op client: the host owns this enemy; report the hit and show the local feedback only
      const m = this.partMultiplier(part);
      r.surface = m.surface; r.crit = m.crit; r.blocked = m.blocked;
      if (!m.blocked && fromPlayer) { r.dealt = amount * m.mul; this.flash = 0.08; this.host.ctx.netHit?.(this, amount, part, kind, dx, dy, dz); }
      return r;
    }
    const m = kind === 'explosion' ? { mul: 1, crit: false, blocked: false, surface: 'armour' as ImpactSurface } : this.partMultiplier(part);
    r.surface = m.surface; r.crit = m.crit; r.blocked = m.blocked;
    if (m.blocked) return r;
    const dealt = amount * m.mul * (fromPlayer ? this.host.ctx.mods.damage * (m.crit ? this.host.ctx.mods.critMul : 1) : 1) * (fromPlayer && this.air ? this.host.ctx.mods.airDamage : 1);
    if (fromPlayer && this.host.ctx.mods.thermite && kind === 'bullet') { this.burn = 6; this.burnT = 2; }
    this.hp -= dealt;
    r.dealt = dealt;
    this.flash = 0.08;
    this.aware = true;
    this.onHurt(dealt, kind, fromPlayer);
    if (this.hp <= 0) {
      this.alive = false;
      r.killed = true;
      this.die(kind, dx, dz);
    }
    void dy;
    return r;
  }

  protected onHurt(_amount: number, _kind: DamageKind, _fromPlayer: boolean): void { /* per type */ }
  protected abstract die(kind: DamageKind, dx: number, dz: number): void;
  abstract update(dt: number): void;
  /** Animation / visuals; `far` = beyond 30 m (half-rate animation). */
  abstract render(dt: number, far: boolean, frame: number): void;
  /** Aim-assist targets: centre mass and weak point (world). */
  abstract aimPoints(out: AimPoints): void;

  // ---------------------------------------------------------------- co-op replication
  /** Type-specific state for the client's puppet (animation, phase…). */
  netState(): number[] { return []; }
  applyNetState(_s: number[]): void { /* per type */ }
  /** Puppet: placed by the host's snapshot. */
  netPlace(x: number, y: number, z: number, heading: number, dt: number): void {
    if (dt > 0) { this.vx = (x - this.x) / dt; this.vz = (z - this.z) / dt; }
    this.x = x; this.y = y; this.z = z; this.heading = heading;
    const p = this.host.ctx.player;
    this.dist = Math.hypot(p.x - x, p.z - z);
    this.syncBody();
  }
  /** Puppet: the host says it died. */
  netDie(): void {
    if (!this.alive) return;
    this.alive = false; this.hp = 0;
    this.die('bullet', 0, 1);
  }

  /** Removes hitboxes (on death) — the body no longer blocks shots or the player. */
  protected dropColliders(): void {
    const { world } = this.host.ctx.physics;
    for (const c of this.colliders) { this.host.ctx.hits.remove(c.handle); world.removeCollider(c, false); }
    this.colliders.length = 0;
  }

  dispose(): void {
    this.dropColliders();
    this.host.ctx.physics.world.removeRigidBody(this.body);
    this.host.ctx.scene.remove(this.object);
    this.removed = true;
  }
}
