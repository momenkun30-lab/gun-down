// Thrown and fired projectiles: frag grenades (player and TROOPER), BULWARK rockets
// (slow, dodgeable, can be shot down) and LOBBER mortar shells (ballistic, red landing circle
// 1.2 s before impact). Pooled meshes; collision by short rapier ray segments each tick.
import * as THREE from 'three';
import { GROUP_PLAYER, GROUP_WORLD, type RayHit } from '../world/physics';
import { BAZOOKA, GRENADE, SKYLANCE } from './weapon-defs';
import { GROUP_ENEMY } from '../world/physics';
import { buildGrenadeMesh } from './vm-models';
import { grenadeProjectile } from './vm-glb';
import type { CombatCtx } from './context';

type Kind = 'grenade' | 'rocket' | 'shell' | 'missile' | 'rpg';

interface Proj {
  kind: Kind; active: boolean; mesh: THREE.Object3D;
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  t: number; fuse: number; fromPlayer: boolean; hp: number;
  marker: number; markerShownAt: number; tx: number; tz: number; flight: number;
  homing: number; bounced: number;
  /** Skylance: the locked aircraft (or null = straight shot). */
  lock: Lockable | null;
}

/** Something a Skylance missile can home on. */
export interface Lockable { readonly alive: boolean; readonly x: number; readonly y: number; readonly z: number; lockHit: boolean }

export class Projectiles {
  readonly root = new THREE.Group();
  private list: Proj[] = [];
  private hit: RayHit = { toi: 0, nx: 0, ny: 0, nz: 0, handle: 0 };
  private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private zAxis = new THREE.Vector3(0, 0, 1);
  /** An enemy grenade is close to the player (called once per grenade). */
  onDanger: () => void = () => {};

  constructor(private ctx: CombatCtx) {
    const rocketGeo = new THREE.CylinderGeometry(0.07, 0.09, 0.6, 8).rotateX(Math.PI / 2);
    const rocketMat = new THREE.MeshStandardMaterial({ color: 0x2b2d2f, roughness: 0.5, metalness: 0.5, emissive: new THREE.Color(0xff3a1a), emissiveIntensity: 0.6 });
    const shellGeo = new THREE.SphereGeometry(0.12, 8, 6).scale(1, 1, 1.6);
    const shellMat = new THREE.MeshStandardMaterial({ color: 0x3a3a34, roughness: 0.6, metalness: 0.4 });
    const make = (kind: Kind, n: number) => {
      for (let i = 0; i < n; i++) {
        const mesh = kind === 'grenade' ? (grenadeProjectile() ?? buildGrenadeMesh()) : kind === 'missile' ? new THREE.Mesh(missileGeo, missileMat) : kind === 'rpg' ? rpgMesh() : new THREE.Mesh(kind === 'rocket' ? rocketGeo : shellGeo, kind === 'rocket' ? rocketMat : shellMat);
        if (kind === 'grenade') mesh.scale.setScalar(1.25);
        mesh.visible = false;
        this.root.add(mesh);
        this.list.push({ kind, active: false, mesh, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, fuse: 0, fromPlayer: false, hp: 0, marker: -1, markerShownAt: 0, tx: 0, tz: 0, flight: 0, homing: 0, bounced: 0, lock: null });
      }
    };
    const missileGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.55, 10).rotateX(Math.PI / 2);
    const missileMat = new THREE.MeshStandardMaterial({ color: 0x5b6146, roughness: 0.5, metalness: 0.4, emissive: new THREE.Color(0xff6a20), emissiveIntensity: 0.4 });
    // bazooka warhead: bulb, cone and fins, with a hot exhaust
    const rpgMat = new THREE.MeshStandardMaterial({ color: 0x56603f, roughness: 0.55, metalness: 0.35 });
    const rpgFlame = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.7, 0.6), toneMapped: false });
    const rpgMesh = () => {
      const g = new THREE.Group();
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 8).scale(1, 1, 1.3), rpgMat); bulb.position.z = 0.12; g.add(bulb);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.2, 12).rotateX(Math.PI / 2), rpgMat); cone.position.z = 0.3; g.add(cone);
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.45, 8).rotateX(Math.PI / 2), rpgMat); tail.position.z = -0.18; g.add(tail);
      for (let i = 0; i < 4; i++) { const f = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.09, 0.1), rpgMat); f.position.set(Math.cos(i * Math.PI / 2) * 0.05, Math.sin(i * Math.PI / 2) * 0.05, -0.36); f.rotation.z = i * Math.PI / 2; g.add(f); }
      const fl = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.45, 8).rotateX(-Math.PI / 2), rpgFlame); fl.position.z = -0.62; g.add(fl);
      return g;
    };
    make('grenade', 8); make('rocket', 10); make('shell', 26); make('missile', 6); make('rpg', 8);
  }

  private take(kind: Kind): Proj | null {
    return this.list.find(p => p.kind === kind && !p.active) ?? null;
  }

  throwGrenade(x: number, y: number, z: number, vx: number, vy: number, vz: number, fromPlayer: boolean, fuse = GRENADE.fuse): void {
    const p = this.take('grenade');
    if (!p) return;
    Object.assign(p, { active: true, x, y, z, vx, vy, vz, t: 0, fuse, fromPlayer, bounced: 0, marker: -1, hp: 0 });
    p.mesh.visible = true;
    if (!fromPlayer) p.marker = this.ctx.fx.marker(x, z, GRENADE.radius * 0.85, fuse);
  }

  /** Skylance missile from the player: homes on `lock` if given, else flies straight. */
  fireMissile(x: number, y: number, z: number, dx: number, dy: number, dz: number, lock: Lockable | null): void {
    const p = this.take('missile');
    if (!p) return;
    const s = SKYLANCE.speed * 0.55;
    Object.assign(p, { active: true, x, y, z, vx: dx * s, vy: dy * s, vz: dz * s, t: 0, fuse: 5, fromPlayer: true, hp: 1, homing: 0, lock });
    p.mesh.visible = true;
  }

  fireRocket(x: number, y: number, z: number, dx: number, dy: number, dz: number, speed = 13): void {
    const p = this.take('rocket');
    if (!p) return;
    Object.assign(p, { active: true, x, y, z, vx: dx * speed, vy: dy * speed, vz: dz * speed, t: 0, fuse: 6, fromPlayer: false, hp: 1, homing: 0.6 });
    p.mesh.visible = true;
    this.ctx.audio.play('rocket', 'enemies', 0.8, 1, x, y, z);
  }

  /** Ballistic shell from (x,y,z) landing on (tx,tz) after `flight` seconds. */
  lobShell(x: number, y: number, z: number, tx: number, tz: number, flight = 1.8, heavy = false): void {
    const p = this.take('shell');
    if (!p) return;
    (p as { heavy?: boolean }).heavy = heavy;   // 155 mm tank shell: bigger blast
    const g = 20;
    Object.assign(p, {
      active: true, x, y, z, t: 0, fuse: flight + 0.3, fromPlayer: false, tx, tz, flight, marker: -1, markerShownAt: flight - 1.2,
      vx: (tx - x) / flight, vz: (tz - z) / flight, vy: (0 - y + 0.5 * g * flight * flight) / flight,
    });
    p.mesh.visible = true;
  }

  /** Bullets can shoot rockets down: returns distance along the ray or -1. */
  rayRocket(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number {
    let best = -1;
    for (const p of this.list) {
      if (!p.active || p.kind !== 'rocket') continue;
      const lx = p.x - ox, ly = p.y - oy, lz = p.z - oz;
      const t = lx * dx + ly * dy + lz * dz;
      if (t < 0 || t > max) continue;
      const cx = ox + dx * t - p.x, cy = oy + dy * t - p.y, cz = oz + dz * t - p.z;
      if (cx * cx + cy * cy + cz * cz < 0.5 * 0.5 && (best < 0 || t < best)) best = t;
    }
    return best;
  }

  /** Destroys the rocket nearest to a point (after rayRocket hit). */
  shootRocketAt(x: number, y: number, z: number): void {
    for (const p of this.list) {
      if (p.active && p.kind === 'rocket' && Math.hypot(p.x - x, p.y - y, p.z - z) < 0.8) { this.detonate(p, true); return; }
    }
  }

  /** Bazooka rocket from the player (co-op guest: a visual copy, the host flies the real one). */
  fireRpg(x: number, y: number, z: number, dx: number, dy: number, dz: number): void {
    const p = this.take('rpg');
    if (!p) return;
    const s = BAZOOKA.speed;
    Object.assign(p, { active: true, x, y, z, vx: dx * s, vy: dy * s, vz: dz * s, t: 0, fuse: BAZOOKA.fuse, fromPlayer: true, hp: 1, homing: 0, lock: null });
    p.mesh.visible = true;
    this.rpgFired++;
  }
  /** Bazooka rockets fired and the ones that hit something (tests). */
  rpgFired = 0; rpgHits = 0;

  private updateRpg(p: Proj, dt: number): void {
    const c = this.ctx;
    p.vy -= BAZOOKA.drop * dt;
    const sp = Math.hypot(p.vx, p.vy, p.vz) || 1;
    const dx = p.vx / sp, dy = p.vy / sp, dz = p.vz / sp;
    // thick grey trail with a hot core
    c.fx.smokePuff(p.x - dx * 0.5, p.y - dy * 0.5, p.z - dz * 0.5, 0.42);
    if (Math.random() < 0.6) c.fx.smokePuff(p.x - dx * 1.1, p.y - dy * 1.1, p.z - dz * 1.1, 0.55);
    c.fx.firePuff(p.x - dx * 0.55, p.y - dy * 0.55, p.z - dz * 0.55, 0.16);
    const len = sp * dt;
    if (c.physics.rayHit(p.x, p.y, p.z, dx, dy, dz, len + 0.2, GROUP_WORLD | GROUP_ENEMY, this.hit, c.player.body)) {
      p.x += dx * this.hit.toi; p.y += dy * this.hit.toi; p.z += dz * this.hit.toi;
      const t = c.hits.get(this.hit.handle);
      this.rpgHits++;
      if (t && t.target.alive && !c.visualOnly) {
        // direct hit: the shaped charge on the part that was struck, then the blast
        const r = t.target.damage(BAZOOKA.direct * c.mods.explosionDamage, t.part, 'explosion', dx, dy, dz, true);
        if (r.killed && t.target.team === 'enemy') c.onKill(t.target, r.crit, 'explosion');
      }
      this.detonateRpg(p);
      return;
    }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (p.y < 0.05 || p.t > p.fuse) this.detonateRpg(p);
  }

  private detonateRpg(p: Proj): void {
    p.active = false; p.mesh.visible = false;
    this.ctx.explode(p.x, Math.max(0.15, p.y), p.z, BAZOOKA.blastRadius * this.ctx.mods.explosionRadius, BAZOOKA.blastDamage * this.ctx.mods.explosionDamage, true, 2.2);
  }

  update(dt: number): void {
    const c = this.ctx;
    const pl = c.player;
    for (const p of this.list) {
      if (!p.active) continue;
      p.t += dt;
      if (p.kind === 'grenade') {
        p.vy -= 20 * dt;
        this.moveWithBounce(p, dt);
        p.mesh.rotation.x += dt * 8; p.mesh.rotation.z += dt * 5;
        if (p.marker >= 0) c.fx.moveMarker(p.marker, p.x, p.z);
        if (!p.fromPlayer && p.hp !== -1 && Math.hypot(p.x - pl.x, p.z - pl.z) < GRENADE.radius + 1.5) { p.hp = -1; this.onDanger(); }
        if (p.t >= p.fuse) this.detonate(p, false);
      } else if (p.kind === 'missile') {
        this.updateMissile(p, dt);
      } else if (p.kind === 'rpg') {
        this.updateRpg(p, dt);
      } else if (p.kind === 'rocket') {
        // gentle homing toward the nearest player's chest
        let tgt = c.players[0], bd = Infinity;
        for (const t of c.players) { if (t.dead) continue; const d = Math.hypot(t.x - p.x, t.z - p.z); if (d < bd) { bd = d; tgt = t; } }
        const tx = tgt.x - p.x, ty = tgt.y + 1.2 - p.y, tz = tgt.z - p.z;
        const d = Math.hypot(tx, ty, tz) || 1;
        const sp = Math.hypot(p.vx, p.vy, p.vz);
        const k = p.homing * dt;
        p.vx += (tx / d * sp - p.vx) * k; p.vy += (ty / d * sp - p.vy) * k; p.vz += (tz / d * sp - p.vz) * k;
        if (this.segment(p, dt, GROUP_WORLD | GROUP_PLAYER) || p.t > p.fuse) this.detonate(p, false);
        else if (Math.random() < 0.7) c.fx.impact(p.x, p.y, p.z, -p.vx / sp, -p.vy / sp, -p.vz / sp, 'energy', false);
      } else {
        p.vy -= 20 * dt;
        if (p.marker < 0 && p.t >= p.markerShownAt) {
          p.marker = c.fx.marker(p.tx, p.tz, 4, 1.2);
          c.audio.play('incoming', 'enemies', 0.9, 1, p.tx, 1, p.tz);
        }
        if (this.segment(p, dt, GROUP_WORLD | GROUP_PLAYER) || p.t > p.fuse) this.detonate(p, false);
      }
      if (p.active) {
        p.mesh.position.set(p.x, p.y, p.z);
        if (p.kind !== 'grenade') {
          this.v.set(p.vx, p.vy, p.vz).normalize();
          this.q.setFromUnitVectors(this.zAxis, this.v);
          p.mesh.quaternion.copy(this.q);
        }
      }
    }
  }

  private updateMissile(p: Proj, dt: number): void {
    const c = this.ctx;
    // boost to full speed, then steer toward the lock (if it is still flying)
    let sp = Math.hypot(p.vx, p.vy, p.vz);
    sp = Math.min(SKYLANCE.speed, sp + dt * 60);
    let dx = p.vx / sp, dy = p.vy / sp, dz = p.vz / sp;
    const L = p.lock;
    if (L && L.alive) {
      const tx = L.x - p.x, ty = L.y - p.y, tz = L.z - p.z, td = Math.hypot(tx, ty, tz) || 1;
      const k = Math.min(1, SKYLANCE.turnRate * dt);
      dx += (tx / td - dx) * k; dy += (ty / td - dy) * k; dz += (tz / td - dz) * k;
      const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
      if (td < 2.4) { this.detonateMissile(p, L); return; }
    }
    p.vx = dx * sp; p.vy = dy * sp; p.vz = dz * sp;
    if (Math.random() < 0.8) c.fx.smokePuff(p.x - dx * 0.4, p.y - dy * 0.4, p.z - dz * 0.4, 0.18);
    c.fx.firePuff(p.x - dx * 0.35, p.y - dy * 0.35, p.z - dz * 0.35, 0.12);
    const len = sp * dt;
    if (c.physics.rayHit(p.x, p.y, p.z, dx, dy, dz, len + 0.2, GROUP_WORLD | GROUP_ENEMY, this.hit, c.player.body)) {
      p.x += dx * this.hit.toi; p.y += dy * this.hit.toi; p.z += dz * this.hit.toi;
      const t = c.hits.get(this.hit.handle);
      if (t && t.target.alive && !c.visualOnly) {
        // direct hit: full warhead on the part that was struck, then the blast
        if (L && (t.target as unknown) === L) L.lockHit = true;
        const r = t.target.damage(SKYLANCE.blastDamage * 1.4, t.part, 'explosion', dx, dy, dz, true);
        if (r.killed) c.onKill(t.target, r.crit, 'explosion');
        if (L) L.lockHit = false;
      }
      this.detonateMissile(p, null);
      return;
    }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (p.y < 0 || p.t > p.fuse) this.detonateMissile(p, null);
  }

  private detonateMissile(p: Proj, proximity: Lockable | null): void {
    const c = this.ctx;
    p.active = false; p.mesh.visible = false;
    if (proximity) proximity.lockHit = true;
    c.explode(p.x, p.y, p.z, SKYLANCE.blastRadius * c.mods.explosionRadius, SKYLANCE.blastDamage * c.mods.explosionDamage * (proximity ? 1.5 : 1), true, 1.8); // missile: large fireball
    if (proximity) proximity.lockHit = false;
  }

  /** Moves along velocity; returns true on contact. */
  private segment(p: Proj, dt: number, see: number): boolean {
    const sp = Math.hypot(p.vx, p.vy, p.vz);
    const len = sp * dt;
    if (len <= 0) return false;
    const hit = this.ctx.physics.rayHit(p.x, p.y, p.z, p.vx / sp, p.vy / sp, p.vz / sp, len + 0.15, see, this.hit);
    if (hit) { p.x += (p.vx / sp) * this.hit.toi; p.y += (p.vy / sp) * this.hit.toi; p.z += (p.vz / sp) * this.hit.toi; return true; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    return p.y < 0;
  }

  private moveWithBounce(p: Proj, dt: number): void {
    const sp = Math.hypot(p.vx, p.vy, p.vz);
    if (sp < 0.05) return;
    const len = sp * dt;
    const dx = p.vx / sp, dy = p.vy / sp, dz = p.vz / sp;
    if (this.ctx.physics.rayHit(p.x, p.y, p.z, dx, dy, dz, len + 0.08, GROUP_WORLD, this.hit)) {
      const h = this.hit;
      p.x += dx * Math.max(0, h.toi - 0.06); p.y += dy * Math.max(0, h.toi - 0.06); p.z += dz * Math.max(0, h.toi - 0.06);
      const dot = p.vx * h.nx + p.vy * h.ny + p.vz * h.nz;
      p.vx = (p.vx - 2 * dot * h.nx) * 0.42; p.vy = (p.vy - 2 * dot * h.ny) * 0.42; p.vz = (p.vz - 2 * dot * h.nz) * 0.42;
      if (Math.abs(dot) > 2 && p.bounced < 4) { this.ctx.audio.play('grenade_bounce', 'world', 0.7, 1, p.x, p.y, p.z); p.bounced++; }
    } else {
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    }
    if (p.y < 0.08) { p.y = 0.08; if (p.vy < 0) { p.vy *= -0.35; p.vx *= 0.7; p.vz *= 0.7; } }
  }

  private detonate(p: Proj, shotDown: boolean): void {
    p.active = false;
    p.mesh.visible = false;
    if (p.marker >= 0) { this.ctx.fx.endMarker(p.marker); p.marker = -1; }
    if (p.kind === 'grenade') this.ctx.explode(p.x, p.y, p.z, GRENADE.radius, p.fromPlayer ? GRENADE.damage : 75, p.fromPlayer, 1);
    else if (p.kind === 'rocket') this.ctx.explode(p.x, p.y, p.z, shotDown ? 2.2 : 3.2, shotDown ? 10 : 34, shotDown, 0.6);
    else if ((p as { heavy?: boolean }).heavy) this.ctx.explode(p.x, Math.max(0.1, p.y), p.z, 5.5, 46, false, 2.2);
    else this.ctx.explode(p.x, Math.max(0.1, p.y), p.z, 4, 38, false, 0.85);
  }

  clear(): void {
    for (const p of this.list) { if (p.active) { p.active = false; p.mesh.visible = false; if (p.marker >= 0) this.ctx.fx.endMarker(p.marker); p.marker = -1; } }
  }
}
