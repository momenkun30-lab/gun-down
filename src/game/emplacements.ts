// Fixed M2 Browning positions: on every watchtower of the online map's perimeter, inside every base
// gate (KESTREL and NILE) behind a sandbag ring, and on KESTREL's strong points (control tower,
// tower annex roof, fuel canopy roof, hangar B mezzanine).
// Walk up and press E (the car button on a phone) to man one; towers you cannot climb are reached
// from the ground at their foot (a ladder). While manned, the look controls (finger drag, mouse,
// gamepad stick) turn the gun all the way round and up / down, FIRE shoots .50 cal rounds with
// tracers, flash, recoil and the M2's own report.
// Co-op: the gunner's machine does the damage (the guest's through its puppets); the partner sees
// the gun turn (an 'emp' message) and the shots through the effect stream.
import * as THREE from 'three';
import type { CombatCtx } from '../combat/context';
import { GROUP_ENEMY, GROUP_WORLD, type RayHit } from '../world/physics';
import { buildM2, buildM63, sandbagRing, type M2Rig } from './m2';

export type EmpGroup = 'kestrel' | 'nile' | 'expanse';
export interface EmpSite {
  id: string; group: EmpGroup;
  /** Where the tripod stands (y: the floor it stands on). */
  x: number; y: number; z: number;
  /** The way it faces at rest (world yaw, forward = (sin, cos)). */
  yaw: number;
  /** Reached from the ground at its foot (towers). */
  ladder: boolean;
  sandbags: boolean;
}
export interface Emp extends EmpSite {
  index: number;
  rig: M2Rig;
  aimYaw: number; aimPitch: number;
  manned: 'local' | 'remote' | null;
  recoil: number;
}

const GUN = { rate: 9, damage: 42, range: 520, spread: 0.008 };
const PITCH_MIN = -35 * Math.PI / 180, PITCH_MAX = 60 * Math.PI / 180;

export class Emplacements {
  readonly root = new THREE.Group();
  readonly list: Emp[] = [];
  mine: Emp | null = null;
  /** Counters for tests. */
  stats = { shots: 0, hits: 0 };
  lastShot: { dx: number; dy: number; dz: number; yaw: number; pitch: number } | null = null;
  private active = new Set<EmpGroup>();
  private cd = 0;
  private lodT = 0;
  private hit: RayHit = { toi: 0, nx: 0, ny: 0, nz: 0, handle: -1 };
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private d = new THREE.Vector3();
  private camPos = new THREE.Vector3(); private camLook = new THREE.Vector3(); private camInit = false;
  private sendT = 0;
  /** Co-op: my gun's aim to the partner [index, yaw, pitch, manned]. */
  onSend: ((i: number, yaw: number, pitch: number, manned: number) => void) | null = null;

  constructor(private ctx: CombatCtx, private shadows: boolean) {
    this.root.name = 'm2_emplacements';
  }

  /** Adds positions (once the models are loaded, so the M2 model is used). */
  add(sites: EmpSite[]): void {
    for (const s of sites) {
      // gates on the ground: the M63 pedestal mount (standing gunner); roofs and towers: the tripod
      const rig = (s.sandbags && s.y < 0.5 ? buildM63(this.shadows) : null) ?? buildM2(this.shadows, true);
      rig.root.position.set(s.x, s.y, s.z);
      rig.root.rotation.y = s.yaw;
      if (s.sandbags) rig.root.add(sandbagRing(this.shadows, 1.5, Math.PI));
      rig.root.visible = false;
      this.root.add(rig.root);
      this.list.push({ ...s, index: this.list.length, rig, aimYaw: 0, aimPitch: 0.02, manned: null, recoil: 0 });
    }
  }

  setGroup(g: EmpGroup, on: boolean): void {
    if (on) this.active.add(g); else this.active.delete(g);
    if (!on && this.mine?.group === g) this.mine = null;
    this.lodT = 0;
  }
  isActive(e: Emp): boolean { return this.active.has(e.group); }

  /** The position a player at (x, y, z) can man, if any. */
  nearest(x: number, y: number, z: number): Emp | null {
    let best: Emp | null = null, bd = 1e9;
    for (const e of this.list) {
      if (!this.active.has(e.group) || e.manned) continue;
      const d = Math.hypot(x - e.x, z - e.z);
      // on its floor within reach, or at the foot of a tower
      const ok = e.ladder ? (d < 5.5 && y < e.y - 2) || (d < 2.6 && Math.abs(y - e.y) < 1.6) : d < 2.6 && Math.abs(y - e.y) < 1.6;
      if (ok && d < bd) { bd = d; best = e; }
    }
    return best;
  }

  /** Takes a position. Returns where the gunner stands (eye height above `y`). */
  man(e: Emp): void {
    this.mine = e;
    e.manned = 'local';
    this.camInit = false;
    this.send(true);
  }

  /** Lets go: where the player steps off (on the gun's floor, or down at the tower's foot). */
  leave(): { x: number; y: number; z: number; yaw: number } | null {
    const e = this.mine;
    if (!e) return null;
    this.mine = null;
    e.manned = null;
    this.send(true);
    const a = e.yaw + e.aimYaw;
    if (e.ladder) {
      // down the ladder: beside the tower's foot, on the side away from the field of fire
      const bx = e.x - Math.sin(e.yaw) * 4.2, bz = e.z - Math.cos(e.yaw) * 4.2;
      return { x: bx, y: 0.05, z: bz, yaw: a };
    }
    return { x: e.x - Math.sin(a) * 1.25, y: e.y + 0.05, z: e.z - Math.cos(a) * 1.25, yaw: a };
  }

  /** Where the gunner's body is while manning (behind the grips). */
  seat(out: THREE.Vector3): THREE.Vector3 {
    const e = this.mine!;
    const a = e.yaw + e.aimYaw;
    return out.set(e.x - Math.sin(a) * 0.95, e.y, e.z - Math.cos(a) * 0.95);
  }

  /** Look input (radians): the gun turns all the way round, −35°…+60° up / down. */
  look(dYaw: number, dPitch: number): void {
    const e = this.mine;
    if (!e) return;
    e.aimYaw += dYaw;
    while (e.aimYaw > Math.PI) e.aimYaw -= Math.PI * 2;
    while (e.aimYaw < -Math.PI) e.aimYaw += Math.PI * 2;
    e.aimPitch = THREE.MathUtils.clamp(e.aimPitch + dPitch, PITCH_MIN, PITCH_MAX);
  }

  aimDir(e: Emp, out: THREE.Vector3): THREE.Vector3 {
    const a = e.yaw + e.aimYaw, cp = Math.cos(e.aimPitch);
    return out.set(Math.sin(a) * cp, Math.sin(e.aimPitch), Math.cos(a) * cp);
  }

  /** Co-op: the partner's gun. */
  remote(i: number, yaw: number, pitch: number, manned: boolean): void {
    const e = this.list[i];
    if (!e || e === this.mine) return;
    e.aimYaw = yaw; e.aimPitch = pitch; e.manned = manned ? 'remote' : null;
  }

  private lastIndex = -1;
  private send(force = false): void {
    if (!this.onSend) return;
    const e = this.mine;
    if (e) { this.onSend(e.index, Math.round(e.aimYaw * 1000) / 1000, Math.round(e.aimPitch * 1000) / 1000, 1); this.lastIndex = e.index; return; }
    if (force && this.lastIndex >= 0) { const l = this.list[this.lastIndex]; this.onSend(l.index, l.aimYaw, l.aimPitch, 0); this.lastIndex = -1; }
  }

  /** Per tick: firing for the manned gun, the guns' poses, distance culling. */
  tick(dt: number, firing: boolean, camX: number, camZ: number): void {
    const e = this.mine;
    if (e) {
      this.cd -= dt;
      if (firing && this.cd <= 0) { this.cd = 1 / GUN.rate; this.fire(e); }
      this.sendT -= dt;
      if (this.sendT <= 0) { this.sendT = 0.1; this.send(); }
    }
    // only the guns near the camera are drawn (dozens stand on the perimeter towers)
    this.lodT -= dt;
    if (this.lodT <= 0) {
      this.lodT = 0.4;
      for (const x of this.list) x.rig.root.visible = this.active.has(x.group) && (x === this.mine || Math.hypot(x.x - camX, x.z - camZ) < 140);
    }
    for (const x of this.list) {
      if (!x.rig.root.visible) continue;
      x.recoil = Math.max(0, x.recoil - dt * 9);
      x.rig.yaw.rotation.y = x.aimYaw;
      x.rig.pitch.rotation.x = -x.aimPitch;
      x.rig.gun.position.z = -x.recoil * 0.07;
    }
  }

  private fire(e: Emp): void {
    const c = this.ctx;
    e.rig.root.updateMatrixWorld(true);
    const m = e.rig.muzzle.getWorldPosition(this.a);
    this.aimDir(e, this.d);
    this.d.x += (Math.random() - 0.5) * GUN.spread * 2; this.d.y += (Math.random() - 0.5) * GUN.spread * 2; this.d.z += (Math.random() - 0.5) * GUN.spread * 2;
    this.d.normalize();
    this.lastShot = { dx: this.d.x, dy: this.d.y, dz: this.d.z, yaw: e.yaw + e.aimYaw, pitch: e.aimPitch };
    const hit = c.physics.rayHit(m.x, m.y, m.z, this.d.x, this.d.y, this.d.z, GUN.range, GROUP_WORLD | GROUP_ENEMY, this.hit);
    const dist = hit ? this.hit.toi : GUN.range;
    const end = this.b.set(m.x + this.d.x * dist, m.y + this.d.y * dist, m.z + this.d.z * dist);
    this.stats.shots++;
    if (this.stats.shots % 2 === 0) c.fx.tracer(m.x, m.y, m.z, end.x, end.y, end.z, 560);
    c.fx.muzzle(m.x, m.y, m.z, this.d.x, this.d.y, this.d.z, 1.7);
    c.audio.play('m2', 'weapons', 1, 0.97 + Math.random() * 0.06, m.x, m.y, m.z);
    e.recoil = 1;
    c.feel.addShake(0.07);
    c.feel.vibrate(18, 0.5);
    if (!hit) return;
    const t = c.hits.get(this.hit.handle);
    if (t) {
      if (!t.target.alive) return;
      const r = t.target.damage(GUN.damage, t.part, 'bullet', this.d.x, this.d.y, this.d.z, true);
      c.fx.impact(end.x, end.y, end.z, this.hit.nx, this.hit.ny, this.hit.nz, r.surface, false);
      this.stats.hits++;
      if (r.killed && t.target.team === 'enemy') c.onKill(t.target, r.crit, 'bullet');
      return;
    }
    c.fx.impact(end.x, end.y, end.z, this.hit.nx, this.hit.ny, this.hit.nz, 'dust', true);
  }

  /** Camera behind the gun, looking where it points (the crosshair is where the rounds go). */
  updateCamera(dt: number, cam: THREE.PerspectiveCamera): void {
    const e = this.mine;
    if (!e) return;
    const a = e.yaw + e.aimYaw;
    this.aimDir(e, this.d);
    const pin = e.y + e.rig.pinHeight;
    const tx = e.x - Math.sin(a) * 1.9, ty = pin + 0.85 - this.d.y * 1.1, tz = e.z - Math.cos(a) * 1.9;
    const lx = e.x + this.d.x * 60, ly = pin + 0.1 + this.d.y * 60, lz = e.z + this.d.z * 60;
    if (!this.camInit) { this.camPos.set(tx, ty, tz); this.camLook.set(lx, ly, lz); this.camInit = true; }
    const k = 1 - Math.exp(-dt * 16);
    this.camPos.x += (tx - this.camPos.x) * k; this.camPos.y += (ty - this.camPos.y) * k; this.camPos.z += (tz - this.camPos.z) * k;
    this.camLook.x += (lx - this.camLook.x) * k; this.camLook.y += (ly - this.camLook.y) * k; this.camLook.z += (lz - this.camLook.z) * k;
    cam.position.copy(this.camPos);
    cam.lookAt(this.camLook);
  }

  /** Leaves everything unmanned (mission end / menu). */
  reset(): void {
    this.mine = null;
    for (const e of this.list) { e.manned = null; e.aimYaw = 0; e.aimPitch = 0.02; e.recoil = 0; }
  }
}

// ------------------------------------------------------------------------- the sites

interface GateLike { id: string; pos: { x: number; z: number }; facing: { x: number; z: number } }

/**
 * A free spot near (x, z): nothing solid within 1.6 m at knee height and the ground clear above.
 * Tries the given point, then rings around it.
 */
export function clearSpot(ctx: CombatCtx, x: number, z: number, around: [number, number][], avoid: { x: number; z: number; r: number }[] = []): [number, number] | null {
  const ph = ctx.physics;
  const free = (px: number, pz: number) => {
    for (let j = 0; j < 8; j++) {
      const b = (j / 8) * Math.PI * 2;
      if (ph.rayDistance(px, 0.6, pz, Math.cos(b), 0, Math.sin(b), 1.7, undefined, GROUP_WORLD) >= 0) return false;
    }
    return ph.rayDistance(px, 6, pz, 0, -1, 0, 5.9, undefined, GROUP_WORLD) < 0;
  };
  const clear = (px: number, pz: number) => avoid.every(a => Math.hypot(px - a.x, pz - a.z) >= a.r);
  for (const [ox, oz] of [[0, 0], ...around]) if (clear(x + ox, z + oz) && free(x + ox, z + oz)) return [x + ox, z + oz];
  return null;
}

/**
 * Inside each gate, at the edge of the road where it can fire out through the gap (the fence on
 * either side stops rounds), facing out.
 */
/** `avoid`: parked vehicles' spots (a gun beside a vehicle would steal its "get in"). */
export function gateSites(ctx: CombatCtx, gates: GateLike[], group: EmpGroup, avoid: { x: number; z: number; r: number }[] = []): EmpSite[] {
  const out: EmpSite[] = [];
  for (const g of gates) {
    const fx = g.facing.x, fz = g.facing.z;          // points into the base
    const px = -fz, pz = fx;                          // along the fence
    const yaw = Math.atan2(-fx, -fz);                 // the gun faces out
    const tries: [number, number][] = [];
    for (const inward of [10, 12, 8, 14]) for (const side of [3.4, -3.4, 2.6, -2.6, 4.2, -4.2]) tries.push([fx * inward + px * side, fz * inward + pz * side]);
    const base = tries.shift()!;
    const spot = clearSpot(ctx, g.pos.x + base[0], g.pos.z + base[1], tries.map(([a, b]) => [a - base[0], b - base[1]]), avoid);
    if (spot) out.push({ id: `m2_${g.id}`, group, x: spot[0], y: 0, z: spot[1], yaw, ladder: false, sandbags: true });
  }
  return out;
}

/** KESTREL's strong points: the control tower top and the raised roofs you can climb to. */
export function kestrelPoints(): EmpSite[] {
  return [
    { id: 'm2_tower', group: 'kestrel', x: 13, y: 11.4, z: -37, yaw: Math.PI, ladder: true, sandbags: false },
    { id: 'm2_annex', group: 'kestrel', x: 21, y: 3.6, z: -36.5, yaw: Math.PI, ladder: false, sandbags: true },
    { id: 'm2_fuel', group: 'kestrel', x: -8.5, y: 3.6, z: -37, yaw: Math.PI, ladder: false, sandbags: true },
    { id: 'm2_mezz', group: 'kestrel', x: 51.8, y: 3, z: 27, yaw: Math.PI / 2, ladder: false, sandbags: false },
  ];
}

/** The online map's perimeter watchtowers (one M2 on each roof, facing out). */
export function towerSites(half: number, step: number, height: number): EmpSite[] {
  const out: EmpSite[] = [];
  const seen = new Set<string>();
  for (let t = -half; t <= half; t += step) {
    for (const [x, z] of [[t, -half], [t, half], [-half, t], [half, t]]) {
      const key = `${Math.round(x)},${Math.round(z)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // outward: away from the centre (corners face diagonally)
      const yaw = Math.atan2(Math.abs(x) >= half - 0.5 ? Math.sign(x) : 0, Math.abs(z) >= half - 0.5 ? Math.sign(z) : 0);
      out.push({ id: `m2_wt_${key}`, group: 'expanse', x, y: height + 2.65, z, yaw, ladder: true, sandbags: false });
    }
  }
  return out;
}
