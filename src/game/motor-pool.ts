// Motor pool for the online base: the technical (Dushka + rocket pods) and the tank stand outside
// KESTREL's east gate. Either player can take either vehicle and either seat:
//  - Driver: throttle / brake / steering, chase or cockpit camera (C, or the camera button).
//  - Gunner: aims the mount with the look controls, fires the machine gun (fire) and the rockets /
//    cannon (aim button or right mouse), sees from behind the gun.
// E (or the car button) gets in (driver seat first) and out; F (or the seat button) swaps seats.
// Co-op: the driver's machine owns the vehicle's motion, the gunner's machine owns the aim and the
// shots; both stream over the data channel and the other side follows.
import * as THREE from 'three';
import type { Physics } from '../world/physics';
import type { AudioMixer } from '../audio/audio';
import type { ActionLayer } from '../input/actions';
import { DriveVehicle, type CamMode, type Seat, type VehicleKind, type VehicleClass, type VehicleState } from './vehicle';
import { MountedWeapons, type FireEvent } from './mounted';
import type { CombatCtx } from '../combat/context';

export interface Occupancy { id: number; seat: Seat }
export interface PoolNet {
  /** Seat change of this player (null = got out). */
  seat(o: Occupancy | null): void;
  /** Driver's vehicle state (unreliable, every tick). */
  drive(id: number, s: VehicleState): void;
  /** Gunner's aim (unreliable). */
  aim(id: number, yaw: number, pitch: number): void;
  fire(ev: FireEvent): void;
}

const ENTER_RANGE = 3.0;

export class MotorPool {
  readonly group = new THREE.Group();
  readonly vehicles: DriveVehicle[] = [];
  readonly weapons: MountedWeapons;
  /** This player's seat. */
  mine: Occupancy | null = null;
  /** The partner's seat (from the network). */
  partner: Occupancy | null = null;
  cam: Exclude<CamMode, 'gunner'> = 'chase';
  net: PoolNet | null = null;
  private remoteDrive = new Map<number, VehicleState>();
  /** AI crews (battle modes): the driver's throttle / steering and the gunner's target, per vehicle id. */
  readonly ai = new Map<number, { throttle: number; steer: number; aim: THREE.Vector3 | null; heavy: boolean }>();
  private aimPt = new THREE.Vector3();
  private mv = new Float32Array(2);
  private tmp = new THREE.Vector3();

  constructor(private phys: Physics, private audio: AudioMixer, private shadows: boolean, private ctx: CombatCtx, private input: ActionLayer) {
    this.group.name = 'motor_pool';
    this.weapons = new MountedWeapons(ctx, this.group);
  }

  get active(): boolean { return this.vehicles.length > 0; }

  private spots = new Map<number, [number, number, number]>();

  spawn(kind: VehicleKind, x: number, z: number, yaw: number): DriveVehicle {
    const v = new DriveVehicle(this.phys, this.audio, this.shadows, x, z, yaw, kind);
    v.ignition = true;
    this.vehicles.push(v);
    this.spots.set(v.id, [x, z, yaw]);
    this.group.add(v.object);
    return v;
  }

  byId(id: number): DriveVehicle | undefined { return this.vehicles.find(v => v.id === id); }
  get myVehicle(): DriveVehicle | null { return this.mine ? this.byId(this.mine.id) ?? null : null; }

  private taken(v: DriveVehicle, seat: Seat): boolean { return !!this.partner && this.partner.id === v.id && this.partner.seat === seat; }

  /** Closest vehicle in reach of (x, z) that has a free seat. */
  nearest(x: number, z: number): DriveVehicle | null {
    let best: DriveVehicle | null = null, bd = ENTER_RANGE;
    for (const v of this.vehicles) {
      const d = v.distanceTo(x, z);
      if (d < bd && !this.ai.has(v.id) && (!this.taken(v, 'driver') || !this.taken(v, 'passenger'))) { bd = d; best = v; }
    }
    return best;
  }
  canEnter(x: number, z: number): boolean { return !this.mine && !!this.nearest(x, z); }

  /** Gets in (the driver's seat if it is free). Returns the seat, or null. */
  enter(x: number, z: number): Occupancy | null {
    const v = this.nearest(x, z);
    if (!v) return null;
    const seat: Seat = this.taken(v, 'driver') ? 'passenger' : 'driver';
    this.mine = { id: v.id, seat };
    this.sync();
    this.net?.seat(this.mine);
    v.resetCamera();
    return this.mine;
  }

  /** Gets out; returns where to stand. */
  exit(): { x: number; z: number } | null {
    const v = this.myVehicle;
    if (!v || !this.mine) return null;
    const p = v.exitPoint(this.mine.seat);
    this.mine = null;
    this.sync();
    this.net?.seat(null);
    return p;
  }

  /** Driver ↔ gunner, when the other seat is free. */
  switchSeat(): boolean {
    const v = this.myVehicle;
    if (!v || !this.mine) return false;
    const other: Seat = this.mine.seat === 'driver' ? 'passenger' : 'driver';
    if (this.taken(v, other)) return false;
    this.mine = { id: v.id, seat: other };
    this.sync();
    this.net?.seat(this.mine);
    return true;
  }

  toggleCam(): void { this.cam = this.cam === 'chase' ? 'cockpit' : 'chase'; this.myVehicle?.resetCamera(); }
  get camMode(): CamMode { return this.mine?.seat === 'passenger' ? 'gunner' : this.crew && this.cam === 'chase' ? 'aim' : this.cam; }
  /**
   * This player drives and nobody is on the gun: the driver works the turret too (look controls aim
   * it, fire = machine gun, the aim button = rockets / cannon), parked or on the move.
   */
  get crew(): boolean {
    const v = this.myVehicle;
    return !!v && this.mine?.seat === 'driver' && v.passenger === null;
  }

  /** Partner's seat from the network. */
  setPartner(o: Occupancy | null): void { this.partner = o; this.sync(); }
  remoteState(id: number, s: VehicleState): void { this.remoteDrive.set(id, s); if (!this.partner || this.partner.id !== id) { this.aiRemote.add(id); const v = this.byId(id); if (v) v.aiCrew = true; } }
  /** Guest: vehicles the host's AI is driving. */
  private aiRemote = new Set<number>();
  remoteAim(id: number, yaw: number, pitch: number): void {
    const v = this.byId(id);
    if (!v || (this.mine?.id === id && this.mine.seat === 'passenger')) return;
    v.aimYaw = yaw; v.aimPitch = pitch;
  }
  remoteFire(ev: FireEvent): void { const v = this.byId(ev[0]); if (v) this.weapons.remote(v, ev); }

  private sync(): void {
    for (const v of this.vehicles) {
      v.driver = this.mine?.id === v.id && this.mine.seat === 'driver' ? 'local' : this.partner?.id === v.id && this.partner.seat === 'driver' ? 'remote' : null;
      v.passenger = this.mine?.id === v.id && this.mine.seat === 'passenger' ? 'local' : this.partner?.id === v.id && this.partner.seat === 'passenger' ? 'remote' : null;
    }
  }

  /** Gunner look input (radians, from the same look deltas that turn the player's head). */
  look(dYaw: number, dPitch: number): void {
    const v = this.myVehicle;
    if (v && (this.mine?.seat === 'passenger' || this.crew)) v.aim(dYaw, dPitch);
  }

  /** Simulation step. Returns the seat position for the local player, if seated. */
  tick(dt: number, out: THREE.Vector3): THREE.Vector3 | null {
    const inp = this.input;
    for (const v of this.vehicles) {
      if (v.driver === 'local') {
        inp.readMove(this.mv);
        const throttle = THREE.MathUtils.clamp(this.mv[1] + (inp.isDown('gas') ? 1 : 0) - (inp.isDown('brake') ? 1 : 0), -1, 1);
        const steer = THREE.MathUtils.clamp(this.mv[0] + (inp.isDown('steerR') ? 1 : 0) - (inp.isDown('steerL') ? 1 : 0), -1, 1);
        v.drive(dt, throttle, steer);
        this.net?.drive(v.id, v.state);
      } else if (v.driver === 'remote') {
        const s = this.remoteDrive.get(v.id);
        if (s) v.applyRemote(s, dt); else v.idle(dt);
      } else if (this.ai.has(v.id)) {
        // battle: an AI driver, and an AI gunner on the mount
        const c = this.ai.get(v.id)!;
        v.aiCrew = true;
        v.drive(dt, c.throttle, c.steer);
        this.net?.drive(v.id, v.state);
        if (c.aim) {
          const m = v.dushka.muzzle.getWorldPosition(this.tmp);
          const dx = c.aim.x - m.x, dy = c.aim.y - m.y, dz = c.aim.z - m.z;
          let ay = Math.atan2(dx, dz) - v.yaw; while (ay > Math.PI) ay -= Math.PI * 2; while (ay < -Math.PI) ay += Math.PI * 2;
          const S = v.spec;
          if (S.yawLimit < Math.PI) ay = THREE.MathUtils.clamp(ay, -S.yawLimit, S.yawLimit);
          v.aimYaw += THREE.MathUtils.clamp(ay - v.aimYaw, -dt * 2.5, dt * 2.5);
          v.aimPitch = THREE.MathUtils.clamp(Math.atan2(dy, Math.hypot(dx, dz)), S.pitchMin, S.pitchMax);
          this.net?.aim(v.id, v.aimYaw, v.aimPitch);
          if (Math.abs(ay - v.aimYaw) < 0.08) {
            this.weapons.trigger(v, 'mg', c.aim);
            if (c.heavy && v.cls !== 'pickup') this.weapons.trigger(v, v.cls === 'tank' ? 'cannon' : 'rocket', c.aim);
          }
        }
      } else if (this.remoteDrive.has(v.id) && this.aiRemote.has(v.id)) {
        // guest: the host's AI drives it
        v.applyRemote(this.remoteDrive.get(v.id)!, dt);
      } else { v.aiCrew = false; v.idle(dt); }
      if (v.passenger === 'local' || (v.driver === 'local' && v.passenger === null)) {
        this.net?.aim(v.id, v.aimYaw, v.aimPitch);
        // crosshair point: the first thing along the aim (or 400 m out)
        const m = v.dushka.muzzle.getWorldPosition(this.tmp);
        const d = v.aimDir(new THREE.Vector3());
        const hit = this.ctx.physics.rayDistance(m.x, m.y, m.z, d.x, d.y, d.z, 400, v.rigidBody as never, 0x0001 | 0x0004);
        const dist = hit >= 0 ? hit : 400;
        this.aimPt.set(m.x + d.x * dist, m.y + d.y * dist, m.z + d.z * dist);
        if (inp.isDown('fire')) this.weapons.trigger(v, 'mg', this.aimPt);
        if (inp.isDown('ads') && v.cls !== 'pickup') this.weapons.trigger(v, v.cls === 'tank' ? 'cannon' : 'rocket', this.aimPt);
      }
    }
    // a solo player in the gunner's seat: nobody drives
    this.weapons.update(dt);
    if (this.net) for (const ev of this.weapons.outbox.splice(0)) this.net.fire(ev);
    else this.weapons.outbox.length = 0;
    const v = this.myVehicle;
    return v && this.mine ? v.seat(this.mine.seat, out) : null;
  }

  render(dt: number, camera: THREE.PerspectiveCamera): void {
    for (const v of this.vehicles) v.place(dt);
    const v = this.myVehicle;
    if (v) v.updateCamera(dt, camera, this.camMode);
  }

  /** HUD line for the seated player. */
  status(): { seat: Seat; kind: VehicleKind; cls: VehicleClass; rockets: number; reload: number; speed: number } | null {
    const v = this.myVehicle;
    if (!v || !this.mine) return null;
    const a = this.weapons.ammo(v);
    return { seat: this.mine.seat, kind: v.kind, cls: v.cls, rockets: a.rockets, reload: a.reload, speed: Math.abs(v.speed) * 3.6 };
  }

  /** Everybody out (restart); the network is told this player got out. */
  exitAll(): void {
    if (this.mine) this.net?.seat(null);
    this.mine = null; this.partner = null; this.remoteDrive.clear(); this.ai.clear(); this.aiRemote.clear();
    this.sync();
  }

  /** Drops every vehicle after the first `n` (the warehouse bays' replacements, at a restart). */
  trim(n: number): void {
    while (this.vehicles.length > n) {
      const v = this.vehicles.pop()!;
      if (this.mine?.id === v.id) { this.net?.seat(null); this.mine = null; }
      if (this.partner?.id === v.id) this.partner = null;
      this.spots.delete(v.id); this.ai.delete(v.id); this.remoteDrive.delete(v.id); this.aiRemote.delete(v.id);
      this.group.remove(v.object);
      v.dispose();
    }
  }

  /** Every vehicle back to where it was parked, rockets reloaded. */
  home(): void {
    for (const v of this.vehicles) { const p = this.spots.get(v.id); if (p) v.teleport(p[0], p[1], p[2]); }
    this.weapons.clear();
  }

  clear(): void {
    this.spots.clear();
    for (const v of this.vehicles) v.dispose();
    this.vehicles.length = 0;
    this.mine = null; this.partner = null; this.remoteDrive.clear(); this.ai.clear(); this.aiRemote.clear();
    this.weapons.clear();
  }
}
