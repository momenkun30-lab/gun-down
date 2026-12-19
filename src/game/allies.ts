// Friendly AI soldiers for the battle modes. Each one is a target the enemy can see and shoot (a
// capsule in the player collision group, listed in ctx.players), drawn with the co-op partner's
// friendly rig and a green ring at the feet. They walk to the goal their commander gives them,
// slide along walls (Rapier character controller), and fight what they can see:
//  - rifleman: rifle bursts          - gunner: long LMG bursts      - sniper: slow, heavy, far
//  - rpg: rockets at armour (and at clusters of soldiers)          - medic: heals players and allies
//  - driver: drives the squad's vehicle (the battle director steers it), the others ride along
// Co-op: the host runs them; the guest gets a snapshot 10 times a second and draws puppets.
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Avatar, type PartnerState } from '../net/avatar';
import type { CombatCtx } from '../combat/context';
import type { Target } from '../combat/target';
import type { Enemy } from '../enemies/enemy';
import type { EnemyManager } from '../director/enemy-manager';
import { GROUP_PLAYER, GROUP_WORLD, groups, queryGroups } from '../world/physics';
import type { Role } from './battle-config';

const ROLE = {
  rifleman: { range: 75, burst: 4, gap: 0.11, rest: 0.9, dmg: 13, hit: 0.62, hp: 100, weapon: 0, sound: 'bot_rifle' },
  gunner: { range: 85, burst: 9, gap: 0.075, rest: 1.3, dmg: 11, hit: 0.5, hp: 120, weapon: 0, sound: 'lmg' },
  sniper: { range: 160, burst: 1, gap: 0.1, rest: 2.4, dmg: 70, hit: 0.8, hp: 90, weapon: 0, sound: 'enemy_rifle' },
  rpg: { range: 70, burst: 2, gap: 0.12, rest: 1.0, dmg: 12, hit: 0.55, hp: 100, weapon: 3, sound: 'bot_rifle' },
  medic: { range: 60, burst: 3, gap: 0.12, rest: 1.2, dmg: 11, hit: 0.55, hp: 100, weapon: 0, sound: 'bot_rifle' },
  driver: { range: 65, burst: 3, gap: 0.11, rest: 1.0, dmg: 12, hit: 0.58, hp: 100, weapon: 0, sound: 'bot_rifle' },
} as const;

let nextAllyId = 100;

export class AllySoldier implements Target {
  readonly id = nextAllyId++;
  readonly handles = new Set<number>();
  readonly avatar: Avatar;
  readonly s: PartnerState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, crouch: false, ads: true, downed: false, dead: false, weapon: 0, hp: 100, armour: 0 };
  hp: number;
  maxHp: number;
  alive = true;
  deadT = 0;
  /** Where the commander wants this soldier (and a personal offset so squads spread out). */
  goalX = 0; goalZ = 0; spread = 6;
  private offX = (Math.random() - 0.5) * 2; private offZ = (Math.random() - 0.5) * 2;
  target: Enemy | null = null;
  /** Riding a vehicle (the vehicle carries them; seen in an open bed or at the gun, hidden in a cab or armour). */
  riding: number | null = null;
  /** In the vehicle where it can be seen (seat set by the battle each tick). */
  rideVisible = false;
  kills = 0;
  private body: RAPIER.RigidBody | null = null;
  private col: RAPIER.Collider | null = null;
  private scanT = Math.random() * 0.4; private shotT = 0; private left = 0; private rpgT = 4 + Math.random() * 4; private healT = 0;
  private stuckT = 0; private sideStep = 0;
  private pos = { x: 0, y: 0, z: 0 };

  constructor(private force: AllyForce, public role: Role, x: number, z: number, yaw: number, readonly squad: number, puppet = false) {
    const ctx = force.ctx;
    this.avatar = new Avatar(ctx.scene, false);
    // allies: a green ring (the partner's is cyan)
    this.avatar.object.traverse(o => { const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined; if ((o as THREE.Mesh).isMesh && m?.isMeshBasicMaterial) { const c = m.clone(); c.color.setHex(0x5dff6a); c.opacity = 0.4; (o as THREE.Mesh).material = c; (o as THREE.Mesh).scale.setScalar(0.8); } });
    this.hp = this.maxHp = ROLE[role].hp;
    Object.assign(this.s, { x, z, yaw, weapon: ROLE[role].weapon });
    this.goalX = x; this.goalZ = z;
    if (!puppet) {
      const { R, world } = ctx.physics;
      this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0, z));
      this.col = world.createCollider(R.ColliderDesc.capsule(0.5, 0.35).setTranslation(0, 0.85, 0).setCollisionGroups(groups(GROUP_PLAYER)), this.body);
      this.handles.add(this.col.handle);
    }
    this.avatar.push({ ...this.s });
  }

  // ---- Target
  get x(): number { return this.s.x; }
  get y(): number { return this.s.y; }
  get z(): number { return this.s.z; }
  get eye(): number { return 1.62; }
  get vx(): number { return this.s.vx; }
  get vz(): number { return this.s.vz; }
  get crouched(): boolean { return false; }
  get dead(): boolean { return !this.alive || this.riding !== null; }
  damage(amount: number): void {
    if (!this.alive || this.riding !== null) return;
    this.hp -= amount * this.force.damageMul;
    if (this.hp <= 0) this.die();
  }
  heal(n: number): void { if (this.alive) this.hp = Math.min(this.maxHp, this.hp + n); }

  die(): void {
    if (!this.alive) return;
    this.alive = false; this.hp = 0; this.s.dead = true; this.s.vx = this.s.vz = 0;
    this.force.onDeath(this);
    if (this.col) { this.force.ctx.physics.world.removeCollider(this.col, false); this.col = null; }
  }

  dispose(): void {
    this.avatar.hide();
    this.avatar.dispose(this.force.ctx.scene);
    if (this.body) this.force.ctx.physics.world.removeRigidBody(this.body);
    this.body = null; this.col = null;
  }

  /** Brain and legs (host / solo). */
  tick(dt: number): void {
    const s = this.s;
    if (!this.alive) { this.deadT += dt; return; }
    if (this.riding !== null) { this.force.seat?.(this); this.place(); return; }
    const R = ROLE[this.role];
    const f = this.force;
    // ---- what to shoot
    this.scanT -= dt;
    if (this.scanT <= 0) {
      this.scanT = 0.35 + Math.random() * 0.15;
      if (!this.target || !this.target.alive || Math.hypot(this.target.x - s.x, this.target.z - s.z) > R.range * 1.15 || !f.lineOfSight(this, this.target)) this.target = f.pickEnemy(this, R.range, this.role === 'rpg');
    }
    const e = this.target && this.target.alive ? this.target : null;
    // ---- where to go: the goal (spread out), but hold position while shooting at something close
    const gx = this.goalX + this.offX * this.spread, gz = this.goalZ + this.offZ * this.spread;
    let mx = gx - s.x, mz = gz - s.z;
    const gd = Math.hypot(mx, mz);
    // walled compounds: in and out through their gates
    const via = f.via?.(s.x, s.z, gx, gz);
    if (via) { mx = via[0] - s.x; mz = via[1] - s.z; }
    let speed = 0;
    if (e) {
      const ed = Math.hypot(e.x - s.x, e.z - s.z);
      // advance while far, stop and shoot in range (snipers and gunners hold back)
      speed = gd > 40 && ed > R.range * 0.6 ? 4.2 : 0;
      if (speed === 0 && ed < 9) { mx = s.x - e.x; mz = s.z - e.z; speed = 2.5; }   // too close: back off
    } else speed = gd > 2.5 ? (gd > 25 ? 5.6 : 3.8) : 0;
    // medic: walks to a hurt friend nearby
    if (this.role === 'medic') {
      this.healT -= dt;
      const hurt = f.hurtFriend(this, 25);
      if (hurt) {
        const hd = Math.hypot(hurt.x - s.x, hurt.z - s.z);
        if (hd > 3) { mx = hurt.x - s.x; mz = hurt.z - s.z; speed = Math.max(speed, 4.5); }
        else if (this.healT <= 0) { this.healT = 0.5; f.healTarget(hurt, 6); }
      }
    }
    this.move(dt, mx, mz, speed);
    // ---- face and fire
    if (e) {
      const want = Math.atan2(-(e.x - s.x), -(e.z - s.z));
      let dy = want - s.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
      s.yaw += dy * Math.min(1, dt * 7);
      s.pitch = Math.atan2(e.y + e.aimHeight * 0.6 - (s.y + 1.5), Math.hypot(e.x - s.x, e.z - s.z)) * 0.8;
      this.shotT -= dt;
      if (this.role === 'rpg') this.rpgT -= dt;
      if (Math.abs(dy) < 0.35) {
        if (this.role === 'rpg' && this.rpgT <= 0 && (e.type === 'atank' || e.type === 'atruck' || e.type === 'tank' || Math.random() < 0.25)) { this.rpgT = 7 + Math.random() * 4; f.fireRocket(this, e); }
        else if (this.shotT <= 0) {
          if (this.left <= 0) this.left = R.burst;
          f.fireBullet(this, e, R.dmg, R.hit, R.sound);
          this.left--;
          this.shotT = this.left > 0 ? R.gap : R.rest + Math.random() * 0.6;
        }
      }
    } else if (speed > 0.5) {
      const want = Math.atan2(-mx, -mz);
      let dy = want - s.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
      s.yaw += dy * Math.min(1, dt * 5); s.pitch *= 0.9;
    }
  }

  private move(dt: number, mx: number, mz: number, speed: number): void {
    const s = this.s, f = this.force;
    const l = Math.hypot(mx, mz);
    if (speed <= 0 || l < 0.01) { s.vx *= 0.7; s.vz *= 0.7; this.place(); return; }
    let dx = mx / l, dz = mz / l;
    if (this.sideStep > 0) { this.sideStep -= dt; const t = dx; dx = dx * 0.3 - dz; dz = dz * 0.3 + t; }
    const want = { x: dx * speed * dt, y: 0, z: dz * speed * dt };
    let gx = want.x, gz = want.z;
    if (this.col) {
      f.cc.computeColliderMovement(this.col, want, undefined, queryGroups(GROUP_WORLD));
      const got = f.cc.computedMovement(); gx = got.x; gz = got.z;
    }
    // walking into a wall: step sideways for a moment
    if (Math.hypot(gx, gz) < Math.hypot(want.x, want.z) * 0.3) { this.stuckT += dt; if (this.stuckT > 0.6) { this.sideStep = 1.2; this.stuckT = 0; } } else this.stuckT = 0;
    s.x += gx; s.z += gz;
    s.vx = gx / Math.max(dt, 1e-3); s.vz = gz / Math.max(dt, 1e-3);
    this.place();
  }

  private place(): void {
    if (!this.body) return;
    this.pos.x = this.s.x; this.pos.y = this.s.y; this.pos.z = this.s.z;
    this.body.setNextKinematicTranslation(this.pos);
  }

  /** Teleports (into / out of a vehicle). */
  setPos(x: number, z: number, y = 0): void { this.s.x = x; this.s.z = z; this.s.y = y; this.s.vx = this.s.vz = 0; this.s.crouch = false; this.place(); }
  /** A new role from the command screen: its weapon and its numbers change, its health keeps its share. */
  setRole(r: Role): void {
    if (r === this.role) return;
    const frac = this.hp / this.maxHp;
    this.role = r;
    this.maxHp = ROLE[r].hp;
    this.hp = Math.max(1, Math.round(this.maxHp * frac));
    this.s.weapon = ROLE[r].weapon;
  }

  muzzle(out: THREE.Vector3): THREE.Vector3 { return this.avatar.muzzle(out); }
}

/** All the friendly AI on the field. */
export class AllyForce {
  readonly list: AllySoldier[] = [];
  readonly cc: RAPIER.KinematicCharacterController;
  /** Difficulty: how much enemy fire hurts them. */
  damageMul = 0.75;
  /** Guest: puppets only. */
  puppets = false;
  /** Battles: places a riding soldier on its seat (sets rideVisible and its position). */
  seat: ((a: AllySoldier) => void) | null = null;
  /** Battles: a waypoint on the way from (x, z) to (gx, gz) (a compound's gate), or null to go straight. */
  via: ((x: number, z: number, gx: number, gz: number) => [number, number] | null) | null = null;
  killed = 0;
  onKill: (e: Enemy, by: AllySoldier) => void = () => {};
  private losBudget = 0;
  private tmp = new THREE.Vector3();
  private sendT = 0;
  private puppetMap = new Map<number, AllySoldier>();

  constructor(readonly ctx: CombatCtx, private enemies: EnemyManager) {
    this.cc = ctx.physics.world.createCharacterController(0.05);
    this.cc.setSlideEnabled(true);
    this.cc.setApplyImpulsesToDynamicBodies(false);
  }

  get alive(): number { let n = 0; for (const a of this.list) if (a.alive) n++; return n; }

  spawn(role: Role, x: number, z: number, yaw: number, squad: number): AllySoldier {
    const a = new AllySoldier(this, role, x, z, yaw, squad);
    this.list.push(a);
    this.ctx.players.push(a);
    return a;
  }

  onDeath(a: AllySoldier): void {
    this.killed++;
    const i = this.ctx.players.indexOf(a); if (i >= 0) this.ctx.players.splice(i, 1);
    this.ctx.audio.play('hurt', 'world', 0.6, 0.8, a.x, 1, a.z);
  }

  clear(): void {
    for (const a of this.list) { const i = this.ctx.players.indexOf(a); if (i >= 0) this.ctx.players.splice(i, 1); a.dispose(); }
    this.list.length = 0; this.killed = 0;
    for (const a of this.puppetMap.values()) a.dispose();
    this.puppetMap.clear();
  }

  /** Nearest visible enemy in range (rpg: armour first). LOS checks are rationed per frame. */
  pickEnemy(a: AllySoldier, range: number, armourFirst: boolean): Enemy | null {
    let best: Enemy | null = null, bd = range;
    for (const e of this.enemies.enemies) {
      if (!e.alive || e.puppet && !this.puppets) continue;
      if (e.air && !armourFirst) continue;
      let d = Math.hypot(e.x - a.x, e.z - a.z);
      if (armourFirst && (e.type === 'atank' || e.type === 'atruck' || e.type === 'tank')) d *= 0.5;
      if (d >= bd) continue;
      best = e; bd = d;
    }
    if (best && !this.lineOfSight(a, best)) return null;
    return best;
  }

  lineOfSight(a: AllySoldier, e: Enemy): boolean {
    if (this.losBudget <= 0) return true;   // out of budget this frame: assume (checked again soon)
    this.losBudget--;
    const ox = a.x, oy = a.y + 1.5, oz = a.z;
    const tx = e.x - ox, ty = e.y + e.aimHeight * 0.6 - oy, tz = e.z - oz, l = Math.hypot(tx, ty, tz) || 1;
    const hit = this.ctx.physics.rayDistance(ox, oy, oz, tx / l, ty / l, tz / l, l, undefined, GROUP_WORLD);
    return hit < 0 || hit > l - 1.5;
  }

  /** A friend (player or ally) under 70 % health within r of the medic. */
  hurtFriend(m: AllySoldier, r: number): { x: number; z: number; heal: (n: number) => void } | null {
    const h = this.ctx.health;
    const p = this.ctx.players[0];
    if (p && !h.dead && h.health < 70 && Math.hypot(p.x - m.x, p.z - m.z) < r) return { x: p.x, z: p.z, heal: n => h.heal(n, 0) };
    for (const a of this.list) if (a !== m && a.alive && a.riding === null && a.hp < a.maxHp * 0.7 && Math.hypot(a.x - m.x, a.z - m.z) < r) return { x: a.x, z: a.z, heal: n => a.heal(n) };
    return null;
  }
  healTarget(t: { heal: (n: number) => void; x: number; z: number }, n: number): void {
    t.heal(n);
    this.ctx.fx.pulse(t.x, 1, t.z, 2, 0.2);
  }

  fireBullet(a: AllySoldier, e: Enemy, dmg: number, hitChance: number, sound: string): void {
    const m = a.muzzle(this.tmp);
    const d = Math.hypot(e.x - a.x, e.z - a.z);
    const miss = Math.random() > hitChance * (d > 60 ? 0.75 : 1);
    const ey = e.y + e.aimHeight * (0.5 + Math.random() * 0.3);
    const ex = e.x + (miss ? (Math.random() - 0.5) * 3 : 0), ez = e.z + (miss ? (Math.random() - 0.5) * 3 : 0);
    if (Math.random() < 0.5) this.ctx.fx.tracer(m.x, m.y, m.z, ex, ey + (miss ? Math.random() : 0), ez);
    if (Math.hypot(a.x - this.ctx.camera.position.x, a.z - this.ctx.camera.position.z) < 140) this.ctx.audio.play(sound as never, 'world', 0.45, 1, m.x, m.y, m.z);
    if (miss) return;
    const r = e.damage(dmg, Math.random() < 0.12 ? 'weak' : 'body', 'bullet', (e.x - a.x) / (d || 1), 0, (e.z - a.z) / (d || 1), false);
    if (r.killed) { a.kills++; this.onKill(e, a); this.enemies.checkDeaths(); }
  }

  /** RPG: a smoke-trailed rocket that lands where it was aimed a moment later. */
  fireRocket(a: AllySoldier, e: Enemy): void {
    const m = a.muzzle(this.tmp).clone();
    const tx = e.x, ty = e.y + 1.2, tz = e.z;
    this.ctx.audio.play('rpg_launch', 'world', 0.8, 1, m.x, m.y, m.z);
    const d = Math.hypot(tx - m.x, tz - m.z), flight = Math.min(1.6, d / 70);
    const steps = 6;
    for (let i = 1; i <= steps; i++) setTimeout(() => this.ctx.fx.smokePuff(m.x + (tx - m.x) * i / steps, m.y + (ty - m.y) * i / steps, m.z + (tz - m.z) * i / steps, 0.5), flight * 1000 * i / steps);
    setTimeout(() => {
      if (!e.alive) { this.ctx.fx.explosion(tx, ty, tz, 1.2); return; }
      const r = e.damage(e.type === 'atank' || e.type === 'tank' ? 420 : e.type === 'atruck' ? 300 : 150, 'body', 'explosion', 0, 0, 0, false);
      this.ctx.fx.explosion(e.x, e.y + 1, e.z, 1.3);
      this.ctx.audio.play('explosion', 'world', 0.9, 1, e.x, 1, e.z);
      if (r.killed) { a.kills++; this.onKill(e, a); }
      // splash on soldiers next to it
      for (const o of this.enemies.enemies) if (o !== e && o.alive && !o.air && Math.hypot(o.x - e.x, o.z - e.z) < 4) { const q = o.damage(70, 'body', 'explosion', 0, 0, 0, false); if (q.killed) this.onKill(o, a); }
      this.enemies.checkDeaths();
    }, flight * 1000);
  }

  /** Per tick (host / solo). */
  update(dt: number): void {
    if (this.puppets) return;
    this.losBudget = 10;
    for (const a of this.list) a.tick(dt);
    // the dead fade after 8 s
    for (let i = this.list.length - 1; i >= 0; i--) {
      const a = this.list[i];
      if (!a.alive && a.deadT > 8) { a.dispose(); this.list.splice(i, 1); }
    }
  }

  /** Per frame: animation, far ones not drawn. */
  render(dt: number): void {
    const cx = this.ctx.camera.position.x, cz = this.ctx.camera.position.z;
    const list = this.puppets ? this.puppetMap.values() : this.list.values();
    for (const a of list) {
      const far = Math.hypot(a.x - cx, a.z - cz) > 180;
      const show = !far && (a.riding === null || a.rideVisible);
      if (!show) { a.avatar.object.visible = false; continue; }
      if (!this.puppets) a.avatar.push({ ...a.s });
      a.avatar.update(dt);
    }
  }

  // ---- co-op
  /** Host: the snapshot to send (10 Hz): [id, x, z, yaw, pitch, vx, vz, flags, weapon] per ally on the field. */
  snapshot(dt: number): number[][] | null {
    this.sendT -= dt;
    if (this.sendT > 0) return null;
    this.sendT = 0.1;
    const r = (v: number) => Math.round(v * 100) / 100;
    return this.list.filter(a => (a.riding === null || a.rideVisible) && (a.alive || a.deadT < 6)).map(a => [a.id, r(a.x), r(a.z), r(a.s.yaw), r(a.s.pitch), r(a.s.vx), r(a.s.vz), a.alive ? 0 : 1, a.s.weapon, r(a.s.y), a.s.crouch ? 1 : 0]);
  }
  /** Guest: the host's allies. */
  applySnapshot(list: number[][]): void {
    const seen = new Set<number>();
    for (const [id, x, z, yaw, pitch, vx, vz, dead, weapon, y = 0, crouch = 0] of list) {
      seen.add(id);
      let a = this.puppetMap.get(id);
      if (!a) { a = new AllySoldier(this, 'rifleman', x, z, yaw, 0, true); this.puppetMap.set(id, a); }
      Object.assign(a.s, { x, y, z, yaw, pitch, vx, vz, dead: !!dead, weapon, crouch: !!crouch });
      a.alive = !dead;
      a.avatar.push({ ...a.s });
    }
    for (const [id, a] of this.puppetMap) if (!seen.has(id)) { a.dispose(); this.puppetMap.delete(id); }
  }
  get puppetCount(): number { return this.puppetMap.size; }
}
