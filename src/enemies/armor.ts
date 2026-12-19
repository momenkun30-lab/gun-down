// Enemy armour on the big online map: battle tanks (PzH hull, turret + cannon) and technicals
// (Toyota with a Dushka and a rocket launcher). They roam the open ground outside the two bases,
// hunt the players, swing their guns onto them and fire:
//   tank      — tracks to a firing position 90–150 m out, traverses the turret and fires shells
//               (the landing point is marked on the ground before impact).
//   technical — circles at 45–90 m, Dushka bursts and the odd rocket.
// Armour: rifle fire barely scratches a tank (the engine deck at the rear is the weak spot);
// explosives are what kill it: the tank cannon, the technical's rockets and the bazooka.
// Damage states: smoke under 55 %, fire and black smoke under 28 %, then a big explosion with
// debris and a shockwave, secondary blasts and a burning wreck. Health bar over each vehicle.
// Co-op: the host simulates; the guest's copy is a puppet fed by the snapshot (turret, gun pitch,
// health) and draws its own smoke.
import * as THREE from 'three';
import type { AimPoints } from '../combat/aim-assist';
import type { DamageKind, DamageResult, HitPart, ImpactSurface } from '../combat/types';
import type { LoopHandle } from '../audio/audio';
import { GROUP_WORLD } from '../world/physics';
import { Enemy, type EnemyHost } from './enemy';
import { glbVisual, setGlbFlash, setGlbTell, type GlbVisual } from './glb-visual';
import { buildDushka } from '../game/vehicle';
import { ENEMY_TANKS, ENEMY_TECHNICALS } from '../game/vehicle-catalog';
import { model } from '../world/models';

export type ArmorKind = 'tank' | 'truck';

/** Where armour may not drive: the two bases and the road between them (with a margin). */
export const ARMOR_KEEP_OUT = { x0: -145, x1: 350, z0: -135, z1: 135 };
/** How far out the outer wall is (inside it). */
export const ARMOR_BOUND = 820;

const SPEC = {
  tank: { hp: 3000, patrol: 4.5, chase: 6.5, turn: 0.55, traverse: 0.75, range: 240, standoff: [90, 150], barHeight: 4.6, radius: 3.4, bulletMul: 0.06, weakBulletMul: 0.25, blastMul: 2.2 },
  truck: { hp: 1100, patrol: 8, chase: 11, turn: 1.1, traverse: 2.2, range: 200, standoff: [45, 90], barHeight: 3.7, radius: 2.4, bulletMul: 0.55, weakBulletMul: 1.25, blastMul: 1.8 },
} as const;

const tmpV = new THREE.Vector3();

function makeBar(): { root: THREE.Group; fill: THREE.Mesh; mat: THREE.MeshBasicMaterial } {
  const root = new THREE.Group();
  const back = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 0.34), new THREE.MeshBasicMaterial({ color: 0x07090c, transparent: true, opacity: 0.75, depthWrite: false }));
  const mat = new THREE.MeshBasicMaterial({ color: 0x35d06a, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false });
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 0.2), mat);
  fill.position.z = 0.01;
  // a small red chevron above: enemy armour
  const mark = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.34, 3), new THREE.MeshBasicMaterial({ color: 0xff2a3c, toneMapped: false }));
  mark.rotation.z = Math.PI; mark.position.y = 0.5;
  root.add(back, fill, mark);
  root.renderOrder = 5;
  for (const m of [back, fill, mark]) m.renderOrder = 5;
  return { root, fill, mat };
}

export class Armor extends Enemy {
  readonly type: 'atank' | 'atruck';
  readonly kind: ArmorKind;
  readonly roaming = true;
  /** Practice ground: waits until it is shot at or a player comes close. */
  passive = false;
  /** Tests: stands still and holds fire (the gun still tracks). */
  hold = false;
  /** Stationed at a base (battles): stays where it is parked, but its gun fights. */
  guard = false;
  /** Battles: drive toward (x, z) while not fighting (an enemy battalion following its commander). */
  goTo(x: number, z: number): void { this.wx = x; this.wz = z; }
  private S: (typeof SPEC)[ArmorKind];
  private vis: GlbVisual | null;
  private turret: THREE.Object3D | null = null;
  private barrel: THREE.Object3D | null = null;
  private launcher: THREE.Object3D | null = null;
  private wheels: THREE.Object3D[] = [];
  private readonly gun = { yaw: new THREE.Group(), pitch: new THREE.Group(), muzzle: new THREE.Object3D() };
  private readonly cannonMuzzle = new THREE.Object3D();
  /** Gun traverse relative to the hull and its elevation. */
  gunYaw = 0; gunPitch = 0.05;
  private speed = 0;
  private state: 'patrol' | 'engage' = 'patrol';
  private wx = 0; private wz = 0;
  private cd = 3; private rocketCd = 8; private burst = 0; private burstT = 0;
  private los = false; private losT = 0;
  private stuckT = 0; private reverseT = 0; private lastX = 0; private lastZ = 0;
  private recoil = 0; private spin = 0; private wheelR = 0.43;
  private smokeT = 0;
  private engine: LoopHandle | null = null;
  private bar = makeBar();
  private dead = false;
  private wreckT = 0;
  private secondary = 0;
  private orbit = Math.random() < 0.5 ? 1 : -1;
  /** Share of health left (the puppet gets it from the host). */
  hpFrac = 1;
  /** Rounds / shells fired (tests). */
  shotsFired = 0;
  private shotCount = 0;

  /** Which model this unit drives (index into ENEMY_TANKS / ENEMY_TECHNICALS; sent to the guest). */
  readonly variant: number;
  constructor(host: EnemyHost, kind: ArmorKind, x: number, z: number, heading = 0, variant = 0) {
    super(host, SPEC[kind].hp, x, z);
    this.kind = kind;
    const vl = kind === 'tank' ? ENEMY_TANKS : ENEMY_TECHNICALS;
    let vi = ((variant % vl.length) + vl.length) % vl.length;
    if (!model(vl[vi].model)) vi = 0;          // that model not parsed yet: the first one
    this.variant = vi;
    const V = vl[vi];
    this.type = kind === 'tank' ? 'atank' : 'atruck';
    this.S = SPEC[kind];
    this.radius = this.S.radius;
    this.aware = true;
    this.heading = heading;
    this.lastX = x; this.lastZ = z;
    this.pickWaypoint();
    const { R } = host.ctx.physics;
    if (kind === 'tank') {
      this.vis = glbVisual(V.model, V.scale, 'base', host.ctx.shadows, 0.14);
      if (this.vis) {
        this.object.add(this.vis.root);
        this.turret = this.vis.part('turret') ?? null;
        this.barrel = this.vis.part('barrel') ?? null;
        if (this.turret && this.barrel && this.barrel.parent !== this.turret) this.turret.attach(this.barrel);
        this.cannonMuzzle.position.set(...(V.muzzle ?? [0, -0.08, 6.9]));
        // wheeled 8x8: its wheels roll
        this.vis.root.traverse(o => { if (/^wheel_\d[lr]$/.test(o.name)) this.wheels.push(o); });
        (this.barrel ?? this.turret ?? this.vis.root).add(this.cannonMuzzle);
      }
      this.addCollider(R.ColliderDesc.cuboid(1.6, 0.95, 3.45).setTranslation(0, 1.2, -1.36), 'body');
      this.addCollider(R.ColliderDesc.cuboid(1.15, 0.55, 1.7).setTranslation(0, 2.6, -1.6), 'body');
      this.addCollider(R.ColliderDesc.cuboid(1.1, 0.35, 0.35).setTranslation(0, 2.0, -4.75), 'weak');   // engine deck
    } else {
      this.vis = glbVisual(V.model, V.scale, 'base', host.ctx.shadows, 0.14);
      if (this.vis) {
        this.object.add(this.vis.root);
        for (const n of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) { const w = this.vis.part(n); if (w) this.wheels.push(w); }
        this.vis.root.traverse(o => { if (/^wheel_\d[lr]$/.test(o.name)) this.wheels.push(o); });
        this.wheelR = V.wheelR ?? 0.43;
        this.launcher = this.vis.part('launcher') ?? null;
        const holder = vi === 0 ? this.vis.part('body') ?? this.vis.root : this.vis.root;
        this.gun.yaw.position.set(...(V.gunMount ?? [0, 2.12, 0.28]));
        this.gun.yaw.add(this.gun.pitch);
        this.gun.pitch.position.y = 0.42;
        this.gun.pitch.add(buildDushka(this.gun.muzzle));
        holder.add(this.gun.yaw);
      }
      this.addCollider(R.ColliderDesc.cuboid(1.2, 1.15, 2.45).setTranslation(0, 1.4, 0), 'body');
      this.addCollider(R.ColliderDesc.cuboid(0.75, 0.3, 0.35).setTranslation(0, 1.25, 2.2), 'weak');   // engine block
    }
    if (!this.vis) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(kind === 'tank' ? 3.2 : 2.4, kind === 'tank' ? 2.4 : 2.2, kind === 'tank' ? 7 : 4.9), new THREE.MeshStandardMaterial({ color: 0x4a4434, roughness: 0.8 }));
      m.position.y = 1.2; this.object.add(m);
    }
    // enemy paint: darker, dusty
    if (this.vis) for (const m of this.vis.mats) m.color.multiply(new THREE.Color(0.66, 0.6, 0.52));
    this.object.name = kind === 'tank' ? 'enemy_tank' : 'enemy_technical';
    this.bar.root.position.y = this.S.barHeight;
    this.object.add(this.bar.root);
    this.engine = host.ctx.audio.loop(kind === 'tank' ? 'tank_tracks' : 'engine', 'enemies', 0.4);
    this.syncBody();
  }

  get aimHeight(): number { return this.kind === 'tank' ? 2.2 : 1.8; }
  get engaged(): boolean { return this.state === 'engage'; }

  // ---------------------------------------------------------------- damage
  protected partMultiplier(part: HitPart): { mul: number; crit: boolean; blocked: boolean; surface: ImpactSurface } {
    if (part === 'weak') return { mul: this.S.weakBulletMul, crit: true, blocked: false, surface: 'crit' };
    return { mul: this.S.bulletMul, crit: false, blocked: false, surface: 'metal' };
  }

  damage(amount: number, part: HitPart, kind: DamageKind, dx: number, dy: number, dz: number, fromPlayer: boolean): DamageResult {
    // explosives are what armour fears; fire barely matters
    const a = kind === 'explosion' ? amount * this.S.blastMul : kind === 'burn' ? amount * 0.2 : amount;
    if (fromPlayer) this.passive = false;
    const r = super.damage(a, part, kind, dx, dy, dz, fromPlayer);
    if (!this.puppet) this.hpFrac = Math.max(0, this.hp / this.maxHp);
    return r;
  }

  // ---------------------------------------------------------------- driving
  private keepOut(x: number, z: number): [number, number] {
    const K = ARMOR_KEEP_OUT, B = ARMOR_BOUND - 20;
    x = THREE.MathUtils.clamp(x, -B, B); z = THREE.MathUtils.clamp(z, -B, B);
    if (x > K.x0 && x < K.x1 && z > K.z0 && z < K.z1) {
      // push to the nearest edge of the keep-out box
      const d = [x - K.x0, K.x1 - x, z - K.z0, K.z1 - z];
      const i = d.indexOf(Math.min(...d));
      if (i === 0) x = K.x0; else if (i === 1) x = K.x1; else if (i === 2) z = K.z0; else z = K.z1;
    }
    return [x, z];
  }

  private pickWaypoint(): void {
    for (let i = 0; i < 12; i++) {
      // stay in the same broad area: a point 120–320 m away
      const a = Math.random() * Math.PI * 2, d = 120 + Math.random() * 200;
      const [x, z] = this.keepOut(this.x + Math.sin(a) * d, this.z + Math.cos(a) * d);
      if (Math.hypot(x - this.x, z - this.z) > 60) { this.wx = x; this.wz = z; return; }
    }
    [this.wx, this.wz] = this.keepOut(-this.x * 0.5, -this.z * 0.5);
  }

  /** Free distance ahead along a heading (world rays at hull height). */
  private clear(h: number, len: number): number {
    const c = this.host.ctx;
    const d = c.physics.rayDistance(this.x + Math.sin(h) * (this.radius * 0.6), 1.2, this.z + Math.cos(h) * (this.radius * 0.6), Math.sin(h), 0, Math.cos(h), len, this.body, GROUP_WORLD);
    return d < 0 ? len : d;
  }

  private driveTo(gx: number, gz: number, dt: number, top: number, stopAt: number): void {
    const dx = gx - this.x, dz = gz - this.z, dist = Math.hypot(dx, dz);
    let want = Math.atan2(dx, dz);
    if (this.reverseT > 0) {
      this.reverseT -= dt;
      this.speed += (-top * 0.4 - this.speed) * Math.min(1, dt * 2);
      this.heading += this.orbit * this.S.turn * 0.8 * dt;
    } else {
      // whiskers: forward and ±35°; steer to the freer side when something is in the way
      const look = 10 + Math.abs(this.speed) * 1.6;
      const f = this.clear(this.heading, look);
      if (f < look) {
        const l = this.clear(this.heading + 0.6, look), r = this.clear(this.heading - 0.6, look);
        want = this.heading + (l >= r ? 1 : -1) * 1.2;
      }
      // never cut across the bases: when the way ahead leads into the keep-out box, run along
      // its nearest edge instead (whichever way is closer to where it wants to go)
      const K = ARMOR_KEEP_OUT;
      const inside = (x: number, z: number) => x > K.x0 && x < K.x1 && z > K.z0 && z < K.z1;
      if (!inside(this.x, this.z) && inside(this.x + Math.sin(want) * 18, this.z + Math.cos(want) * 18)) {
        const out = [K.x0 - this.x, this.x - K.x1, K.z0 - this.z, this.z - K.z1];
        const m = Math.max(...out);
        const opts = m === out[0] || m === out[1] ? [0, Math.PI] : [Math.PI / 2, -Math.PI / 2];
        let best = opts[0], bd = 9;
        for (const o of opts) { let d = o - want; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; if (Math.abs(d) < bd) { bd = Math.abs(d); best = o; } }
        want = best;
      }
      // keep apart from other armour
      for (const e of this.host.enemies) {
        if (e === this || !e.alive || !(e instanceof Armor)) continue;
        const ox = this.x - e.x, oz = this.z - e.z, od = Math.hypot(ox, oz);
        if (od < 16 && od > 0.01) want = Math.atan2(Math.sin(want) + (ox / od) * 0.8, Math.cos(want) + (oz / od) * 0.8);
      }
      let dh = want - this.heading; while (dh > Math.PI) dh -= Math.PI * 2; while (dh < -Math.PI) dh += Math.PI * 2;
      this.heading += THREE.MathUtils.clamp(dh, -this.S.turn * dt, this.S.turn * dt);
      const target = dist < stopAt ? 0 : top * Math.max(0.25, 1 - Math.abs(dh) / 1.6) * (f < 6 ? 0.2 : 1);
      this.speed += (target - this.speed) * Math.min(1, dt * (target < this.speed ? 2.2 : 0.9));
    }
    // never into a wall: the step only happens when the way is open
    const step = this.speed * dt;
    if (Math.abs(step) > 1e-4) {
      const hh = step >= 0 ? this.heading : this.heading + Math.PI;
      const free = this.clear(hh, Math.abs(step) + this.radius * 0.6);
      if (free > Math.abs(step) + 0.3) {
        const nx = this.x + Math.sin(this.heading) * step, nz = this.z + Math.cos(this.heading) * step;
        const B = ARMOR_BOUND;
        this.x = THREE.MathUtils.clamp(nx, -B, B); this.z = THREE.MathUtils.clamp(nz, -B, B);
      } else this.speed *= 0.3;
    }
    this.vx = Math.sin(this.heading) * this.speed; this.vz = Math.cos(this.heading) * this.speed;
    // stuck: back up and turn
    this.stuckT += dt;
    if (this.stuckT > 3) {
      if (Math.hypot(this.x - this.lastX, this.z - this.lastZ) < 1 && dist > stopAt + 2 && this.reverseT <= 0) { this.reverseT = 1.8; this.orbit = -this.orbit; }
      this.stuckT = 0; this.lastX = this.x; this.lastZ = this.z;
    }
  }

  // ---------------------------------------------------------------- AI
  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    if (!this.alive) { this.wreck(dt); return; }
    if (this.puppet) return;
    this.pickTarget();
    const c = this.host.ctx, p = this.tgt;
    this.dist = Math.hypot(p.x - this.x, p.z - this.z);
    if (this.passive && this.dist < 90) this.passive = false;
    // line of sight to the target, a few times a second
    this.losT -= dt;
    const gunY = this.kind === 'tank' ? 2.6 : 2.6;
    if (this.losT <= 0) {
      this.losT = 0.35;
      const tx = p.x - this.x, ty = p.y + 1.2 - gunY, tz = p.z - this.z, td = Math.hypot(tx, ty, tz) || 1;
      this.los = c.physics.rayDistance(this.x, gunY, this.z, tx / td, ty / td, tz / td, Math.max(0, td - 2.5), this.body, GROUP_WORLD) < 0;
    }
    const hunting = !p.dead && !this.passive && this.dist < this.S.range;
    this.state = hunting ? 'engage' : 'patrol';
    // a stationed vehicle comes out to fight once someone gets close (or it was hit)
    if (this.guard && !p.dead && (this.dist < 115 || this.hp < this.maxHp)) this.guard = false;
    if (this.hold || this.guard) { this.speed = 0; this.vx = this.vz = 0; }
    else if (this.state === 'patrol') {
      if (Math.hypot(this.wx - this.x, this.wz - this.z) < 12) this.pickWaypoint();
      this.driveTo(this.wx, this.wz, dt, this.S.patrol, 6);
    } else {
      // firing position: tank holds a stand-off ring, the technical circles its prey
      const [lo, hi] = this.S.standoff;
      const away = Math.atan2(this.x - p.x, this.z - p.z) + (this.kind === 'truck' ? this.orbit * 0.9 : 0);
      const ring = this.dist < lo ? hi : this.dist > hi ? (lo + hi) / 2 : this.dist;
      const [gx, gz] = this.keepOut(p.x + Math.sin(away) * ring, p.z + Math.cos(away) * ring);
      const settle = this.kind === 'tank' && this.dist >= lo && this.dist <= hi && this.los;
      this.driveTo(gx, gz, dt, settle ? 0 : this.S.chase, this.kind === 'tank' ? 8 : 2);
    }
    // the gun follows the target (or looks ahead on patrol)
    const aimH = this.state === 'engage' ? Math.atan2(p.x - this.x, p.z - this.z) - this.heading : 0;
    let dy = aimH - this.gunYaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    this.gunYaw += THREE.MathUtils.clamp(dy, -this.S.traverse * dt, this.S.traverse * dt);
    const wantPitch = this.state === 'engage' ? Math.atan2(p.y + 1 - gunY, Math.max(1, this.dist)) + (this.kind === 'tank' ? Math.min(0.08, this.dist / 2600) : 0) : 0.03;
    this.gunPitch += (wantPitch - this.gunPitch) * Math.min(1, dt * 3);
    if (this.state === 'engage' && !this.hold) this.fire(dt, Math.abs(dy));
    this.shotsFired = this.shotCount;
    this.engine?.setPos(this.x, 1, this.z);
    this.engine?.setRate(0.75 + Math.abs(this.speed) / this.S.chase * 0.9);
    this.syncBody();
  }

  private fire(dt: number, off: number): void {
    const c = this.host.ctx, p = this.tgt;
    this.cd -= dt; this.rocketCd -= dt;
    if (!this.los) return;
    if (this.kind === 'tank') {
      if (this.cd > 0 || off > 0.07 || this.dist > this.S.range) return;
      this.cd = 5.5 + Math.random() * 2;
      this.recoil = 1;
      const m = this.cannonMuzzle.getWorldPosition(tmpV);
      const a = this.heading + this.gunYaw;
      const spread = 2 + this.dist * 0.03;
      const tx = p.x + p.vx * 0.6 + (Math.random() - 0.5) * spread, tz = p.z + p.vz * 0.6 + (Math.random() - 0.5) * spread;
      c.proj.lobShell(m.x, Math.max(1.5, m.y), m.z, tx, tz, THREE.MathUtils.clamp(this.dist / 115, 0.7, 2.2), true);
      this.shotCount++;
      c.audio.play('tank_fire', 'enemies', 1, 0.95, m.x, m.y, m.z);
      c.fx.muzzle(m.x, m.y, m.z, Math.sin(a), 0.05, Math.cos(a), 3.5);
      for (let i = 0; i < 6; i++) c.fx.smokePuff(m.x + Math.sin(a) * i * 0.6, m.y, m.z + Math.cos(a) * i * 0.6, 1.1);
      if (this.dist < 60) c.feel.addShake(0.3 * (1 - this.dist / 60));
      return;
    }
    // technical: Dushka bursts, a rocket now and then
    if (off > 0.18) return;
    if (this.burst > 0) {
      this.burstT -= dt;
      if (this.burstT <= 0) {
        this.burstT = 1 / 9; this.burst--;
        const m = this.gun.muzzle.getWorldPosition(tmpV);
        this.shootAtPlayer(m.x, m.y, m.z, 0.03 + this.dist * 0.0005, 6, this.burst % 2 === 0, this.S.range);
        this.shotCount++;
        const a = this.heading + this.gunYaw;
        c.fx.muzzle(m.x, m.y, m.z, Math.sin(a), Math.sin(this.gunPitch), Math.cos(a), 1.3);
        c.audio.play('dushka', 'enemies', 0.8, 0.97 + Math.random() * 0.06, m.x, m.y, m.z);
        this.recoil = 1;
      }
    } else if (this.cd <= 0) { this.burst = 7 + Math.floor(Math.random() * 5); this.cd = 2.2 + Math.random() * 1.5; }
    if (this.rocketCd <= 0 && this.dist < 160) {
      this.rocketCd = 9 + Math.random() * 5;
      const a = this.heading + this.gunYaw;
      const ox = this.x - Math.sin(this.heading) * 1.2, oz = this.z - Math.cos(this.heading) * 1.2, oy = 2.6;
      const tx = p.x - ox, ty = p.y + 1.2 - oy, tz = p.z - oz, td = Math.hypot(tx, ty, tz) || 1;
      c.proj.fireRocket(ox, oy, oz, tx / td, ty / td, tz / td, 26);
      c.fx.muzzle(ox, oy, oz, Math.sin(a), 0.1, Math.cos(a), 1.6);
    }
  }

  // ---------------------------------------------------------------- damage states, death, wreck
  private smokeFx(dt: number): void {
    const f = this.alive ? this.hpFrac : 0;
    if (this.alive && f > 0.55) return;
    this.smokeT -= dt;
    if (this.smokeT > 0) return;
    const rx = this.x - Math.sin(this.heading) * (this.kind === 'tank' ? 4.2 : -1.6), rz = this.z - Math.cos(this.heading) * (this.kind === 'tank' ? 4.2 : -1.6);
    const fx = this.host.ctx.fx;
    if (!this.alive) {
      if (this.wreckT > 14) return;
      this.smokeT = 0.1;
      fx.smokePuff(this.x + (Math.random() - 0.5) * 2, 2.4, this.z + (Math.random() - 0.5) * 2, 1.6);
      if (this.wreckT < 9 && Math.random() < 0.6) fx.firePuff(this.x + (Math.random() - 0.5) * 1.8, 1.9, this.z + (Math.random() - 0.5) * 1.8, 0.9);
      return;
    }
    this.smokeT = f < 0.28 ? 0.07 : 0.16;
    fx.smokePuff(rx, 2.3, rz, f < 0.28 ? 1.3 : 0.8);
    if (f < 0.28 && Math.random() < 0.55) fx.firePuff(rx, 2.0, rz, 0.6);
  }

  private wreck(dt: number): void {
    this.deadTime += dt;
    // secondary blasts: ammunition and fuel cooking off
    if (!this.puppet && this.secondary < 2 && this.wreckT > (this.secondary === 0 ? 0.35 : 0.85)) {
      this.secondary++;
      const c = this.host.ctx;
      c.fx.explosion(this.x + (Math.random() - 0.5) * 3, 1.6, this.z + (Math.random() - 0.5) * 3, this.kind === 'tank' ? 1.8 : 1.3);
      c.audio.play('explosion_big', 'world', 0.8, 1.1, this.x, 1.5, this.z);
    }
  }

  protected die(): void {
    if (this.dead) return;
    this.dead = true;
    this.hpFrac = 0;
    this.engine?.stop(); this.engine = null;
    this.dropColliders();
    this.bar.root.visible = false;
    this.speed = 0; this.vx = this.vz = 0;
    // the host's blast (damage + effects) reaches the guest through the effect stream
    if (!this.puppet) {
      const c = this.host.ctx;
      c.explode(this.x, 1.4, this.z, this.kind === 'tank' ? 9 : 7, this.kind === 'tank' ? 90 : 60, true, this.kind === 'tank' ? 3.6 : 2.7);
      c.fx.shatter(this.x, 2, this.z, 0x2a2620);
      c.feel.addShake(Math.max(0, 0.6 - this.dist / 200));
    }
    if (this.vis) for (const m of this.vis.mats) m.color.multiplyScalar(0.22);
    if (this.turret && this.kind === 'tank') { this.turret.rotation.z = 0.12; this.turret.position.y += 0.15; }
  }

  // ---------------------------------------------------------------- visuals
  render(dt: number): void {
    const o = this.object;
    // smoke and the wreck's fire are drawn on each phone (smoke puffs are not streamed)
    this.recoil = Math.max(0, this.recoil - dt * 2.2);
    if (!this.alive) this.wreckT += dt;
    this.smokeFx(dt);
    o.position.set(this.x, 0, this.z);
    o.rotation.set(-this.recoil * (this.kind === 'tank' ? 0.025 : 0.01), this.heading, 0);
    if (this.kind === 'tank') {
      if (this.turret) this.turret.rotation.y = this.gunYaw;
      if (this.barrel) this.barrel.rotation.x = -this.gunPitch;
      if (this.wheels.length) { this.spin += ((this.puppet ? Math.hypot(this.vx, this.vz) : this.speed) / 0.63) * dt; for (const w of this.wheels) w.rotation.x = this.spin; }
    } else {
      this.gun.yaw.rotation.y = this.gunYaw;
      this.gun.pitch.rotation.x = -this.gunPitch;
      this.gun.pitch.children[0].position.z = -this.recoil * 0.05;
      if (this.launcher) this.launcher.rotation.y = this.gunYaw * 0.8;
      // wheels roll with the speed (puppets: from their snapshot velocity)
      const sp = this.puppet ? Math.hypot(this.vx, this.vz) : this.speed;
      this.spin += (sp / this.wheelR) * dt;
      for (const w of this.wheels) w.rotation.x = this.spin;
    }
    // health bar: faces the camera, shown when it matters (hurt, hunting, or close)
    const bar = this.bar;
    if (this.alive) {
      const cam = this.host.ctx.camera;
      const near = Math.hypot(cam.position.x - this.x, cam.position.z - this.z);
      bar.root.visible = near < 260 && (this.hpFrac < 0.999 || this.state === 'engage' || near < 120);
      if (bar.root.visible) {
        bar.root.quaternion.copy(o.quaternion).invert().multiply(cam.quaternion);
        const f = Math.max(0.001, this.hpFrac);
        bar.fill.scale.x = f; bar.fill.position.x = -1.55 * (1 - f);
        bar.mat.color.setHex(f > 0.6 ? 0x35d06a : f > 0.3 ? 0xf0b429 : 0xff3b30);
        const s = THREE.MathUtils.clamp(near / 45, 1, 3.2);
        bar.root.scale.setScalar(s);
      }
    }
    setGlbTell(this.vis, this.kind === 'tank' && this.state === 'engage' && this.cd < 0.8 && this.alive && !this.puppet ? 0.5 + 0.5 * Math.sin(this.cd * 30) : 0);
    setGlbFlash(this.vis, this.flash > 0 ? 0.35 : 0);
  }

  aimPoints(out: AimPoints): void {
    if (!this.alive) return;
    out.add(this.x, this.kind === 'tank' ? 1.6 : 1.4, this.z, false);
    const back = this.kind === 'tank' ? -4.6 : 2.2;
    out.add(this.x + Math.sin(this.heading) * back, this.kind === 'tank' ? 2.0 : 1.3, this.z + Math.cos(this.heading) * back, true);
  }

  // ---------------------------------------------------------------- co-op
  netState(): number[] { return [this.kind === 'tank' ? 1 : 0, Math.round(this.gunYaw * 1000) / 1000, Math.round(this.gunPitch * 1000) / 1000, Math.round(this.hpFrac * 1000) / 1000, this.state === 'engage' ? 1 : 0, this.recoil > 0.9 ? 1 : 0, this.variant]; }
  applyNetState(s: number[]): void {
    this.gunYaw = s[1] ?? 0; this.gunPitch = s[2] ?? 0; this.hpFrac = s[3] ?? 1;
    this.state = s[4] ? 'engage' : 'patrol';
    if (s[5]) this.recoil = 1;
  }

  get finished(): boolean { return !this.alive && this.deadTime > 16; }
  dispose(): void { this.engine?.stop(); this.engine = null; super.dispose(); }
}
