// Drivable vehicles: the supplied Toyota Type 93 (a technical: Dushka HMG on the cab roof and the
// twin rocket pods on the bed turret) and the PzH 2000 tank (turret + cannon). Arcade handling on
// flat ground through a kinematic body and Rapier's character controller (slides along walls).
//
// Visual rig (truck): every wheel spins about its axle (X) with the road speed; the front wheels
// hang from steering knuckles (steer_FL / steer_FR) that turn about Y up to ±32° with auto-centre;
// the body pitches under throttle / braking, rolls in turns and bounces a little with speed.
// Cameras: chase, driver's cockpit (dashboard, windshield frame and a steering wheel that turns
// with the steering), and the gunner's view behind the mounted weapon.
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Physics } from '../world/physics';
import { GROUP_ENEMY, GROUP_WORLD, groups, queryGroups } from '../world/physics';
import type { AudioMixer, LoopHandle } from '../audio/audio';
import { glbVisual, type GlbVisual } from '../enemies/glb-visual';
import { buildM2 } from './m2';

import { VEHICLES, type VehicleClass, type VehicleKind, type VehicleSpec } from './vehicle-catalog';
export type { VehicleKind, VehicleClass } from './vehicle-catalog';
export type Seat = 'driver' | 'passenger';
export type CamMode = 'chase' | 'cockpit' | 'gunner' | 'aim';
type V3 = [number, number, number];
type Spec = VehicleSpec;
const DEG = Math.PI / 180;
export const SPECS = VEHICLES;

/** Each engine its own note, and its start-up. */
const ENGINE = {
  diesel: { loop: 'engine', start: 'ignite_diesel', startTime: 1.5 },
  tank: { loop: 'tank_engine', start: 'ignite_tank', startTime: 2.3 },
  petrol: { loop: 'engine_petrol', start: 'ignite_petrol', startTime: 1.15 },
  heavy: { loop: 'engine_heavy', start: 'ignite_heavy', startTime: 2.0 },
  armored: { loop: 'engine_armored', start: 'ignite_armored', startTime: 1.6 },
} as const;

export interface VehicleState { x: number; z: number; yaw: number; speed: number; steer: number }

let nextId = 1;

export class DriveVehicle {
  readonly id: number;
  readonly kind: VehicleKind;
  readonly cls: VehicleClass;
  readonly spec: Spec;
  readonly object = new THREE.Group();
  x = 0; z = 0; yaw = 0; speed = 0; steer = 0;
  /** Gunner's aim relative to the hull: yaw (+ = left) and pitch (+ = up). */
  aimYaw = 0; aimPitch = 0.05;
  /** Who sits where: this player, the co-op partner, or nobody. */
  driver: 'local' | 'remote' | null = null;
  passenger: 'local' | 'remote' | null = null;
  private body: RAPIER.RigidBody;
  private col: RAPIER.Collider;
  private cc: RAPIER.KinematicCharacterController;
  private vis: GlbVisual | null;
  private bodyNode: THREE.Object3D | null = null;
  private wheels: THREE.Object3D[] = [];
  private knuckles: THREE.Object3D[] = [];
  private steeringWheel: THREE.Group | null = null;
  private launcher: THREE.Object3D | null = null;
  private turret: THREE.Object3D | null = null;
  private barrel: THREE.Object3D | null = null;
  /** Dushka: yaw ring → pitch cradle → gun (muzzle marker at the flash hider). */
  readonly dushka = { yaw: new THREE.Group(), pitch: new THREE.Group(), muzzle: new THREE.Object3D(), recoil: 0 };
  /** Pickup: the M2 (kicks back on each shot). */
  private m2Gun: THREE.Object3D | null = null;
  private wheelR = 0.43;
  /** Engine start-up left (s): no drive until it has caught. */
  starting = 0;
  /** Battle modes: an AI crew is in it (engine on, it drives). */
  aiCrew = false;
  /** Starts with a cranking sequence (the online motor pool's vehicles; the solo escape truck is already running). */
  ignition = false;
  readonly rocketPods: THREE.Object3D[] = [];
  readonly cannonMuzzle = new THREE.Object3D();
  private spin = 0;
  private steerVis = 0;
  private pitchS = 0; private pitchV = 0; private rollS = 0; private bounce = 0; private lastSpeed = 0;
  private engine: LoopHandle | null = null;
  private tracks: LoopHandle | null = null;
  private cranking = false;
  private bumpCd = 0;
  private launcherYaw = 0;
  private barrelRest = new THREE.Vector3();
  readonly camPos = new THREE.Vector3();
  readonly camLook = new THREE.Vector3();
  private camScratch = new THREE.Vector3();
  private camInit = false;
  private tq = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);

  constructor(private phys: Physics, private audio: AudioMixer, shadows: boolean, x: number, z: number, yaw: number, kind: VehicleKind = 'truck') {
    this.id = nextId++;
    this.kind = kind;
    const S = (this.spec = SPECS[kind]);
    this.cls = S.cls;
    const { R, world } = phys;
    this.vis = glbVisual(S.model, S.scale, 'base', shadows, 0.12);
    if (this.vis) {
      this.object.add(this.vis.root);
      if (kind === 'truck') this.rigTruck(this.vis); else if (kind === 'pickup') this.rigPickup(this.vis, shadows); else if (kind === 'tank') this.rigTank(this.vis);
      else this.rigGeneric(this.vis, shadows);
    } else {
      const m = new THREE.Mesh(new THREE.BoxGeometry(S.half[0] * 2, S.half[1] * 2, S.half[2] * 2), new THREE.MeshStandardMaterial({ color: 0x3d4a33, roughness: 0.8 }));
      m.position.set(0, S.half[1] + 0.2, S.offZ); this.object.add(m);
    }
    this.object.name = kind === 'truck' ? 'vehicle_toyota' : kind === 'pickup' ? 'vehicle_hilux' : kind === 'tank' ? 'vehicle_tank' : `vehicle_${kind}`;
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0, z));
    this.col = world.createCollider(R.ColliderDesc.cuboid(S.half[0], S.half[1], S.half[2]).setTranslation(0, S.half[1] + 0.25, S.offZ).setCollisionGroups(groups(GROUP_WORLD)).setFriction(0.5), this.body);
    phys.worldColliders.set(this.col.handle, { data: null, mat: 'metal', collider: this.col });
    this.cc = world.createCharacterController(0.06);
    this.cc.setSlideEnabled(true);
    this.cc.setApplyImpulsesToDynamicBodies(false);
    this.x = x; this.z = z; this.yaw = yaw;
    this.place(0);
  }

  // ---------------------------------------------------------------- rigs

  private rigTruck(v: GlbVisual): void {
    this.bodyNode = v.part('body') ?? null;
    // steering knuckles: a pivot per front wheel at the hub, the wheel spins inside it
    const names: [string, string | null][] = [['wheel_fl', 'steer_FL'], ['wheel_fr', 'steer_FR'], ['wheel_rl', null], ['wheel_rr', null]];
    for (const [n, k] of names) {
      const w = v.part(n);
      if (!w) continue;
      w.name = n.replace('wheel_fl', 'wheel_FL').replace('wheel_fr', 'wheel_FR').replace('wheel_rl', 'wheel_RL').replace('wheel_rr', 'wheel_RR');
      if (k) {
        const knuckle = new THREE.Group(); knuckle.name = k;
        knuckle.position.copy(w.position);
        w.parent!.add(knuckle);
        knuckle.add(w);
        w.position.set(0, 0, 0);
        this.knuckles.push(knuckle);
      }
      this.wheels.push(w);
    }
    this.launcher = v.part('launcher') ?? null;
    const holder = this.bodyNode ?? v.root;
    // rocket tubes: two pods on the launcher, muzzles at their front faces
    const lp = this.launcher ?? holder;
    for (const sx of [-0.62, 0.62]) { const m = new THREE.Object3D(); m.position.set(sx, 1.0, 0.95); lp.add(m); this.rocketPods.push(m); }
    // Dushka on a ring mount over the cab roof
    const D = this.dushka;
    D.yaw.position.set(...this.spec.mount);
    D.yaw.add(D.pitch);
    D.pitch.position.y = 0.42;
    D.pitch.add(buildDushka(D.muzzle));
    holder.add(D.yaw);
    // cockpit: steering wheel in front of the driver (turns with the steering)
    const sw = (this.steeringWheel = buildSteeringWheel());
    sw.position.set(this.spec.driver[0], 1.38, 1.06);
    sw.rotation.x = -0.55;
    holder.add(sw);
  }

  private rigTank(v: GlbVisual): void {
    this.bodyNode = v.part('body') ?? null;
    this.turret = v.part('turret') ?? null;
    this.barrel = v.part('barrel') ?? null;
    if (this.turret && this.barrel && this.barrel.parent !== this.turret) this.turret.attach(this.barrel);
    if (this.barrel) this.barrelRest.copy(this.barrel.position);
    this.cannonMuzzle.position.set(0, -0.08, 6.9);
    (this.barrel ?? this.turret ?? v.root).add(this.cannonMuzzle);
    // coax MG fires from beside the cannon
    this.dushka.muzzle.position.set(0.5, 0.4, 2.3);
    (this.turret ?? v.root).add(this.dushka.muzzle);
  }

  private rigPickup(v: GlbVisual, shadows: boolean): void {
    this.bodyNode = null;   // one body mesh: the suspension moves the whole group instead
    const names: [string, string | null][] = [['wheel_fl', 'steer_FL'], ['wheel_fr', 'steer_FR'], ['wheel_rl', null], ['wheel_rr', null]];
    for (const [n, k] of names) {
      const w = v.part(n);
      if (!w) continue;
      if (k) {
        const knuckle = new THREE.Group(); knuckle.name = k;
        knuckle.position.copy(w.position);
        w.parent!.add(knuckle);
        knuckle.add(w);
        w.position.set(0, 0, 0);
        this.knuckles.push(knuckle);
      }
      this.wheels.push(w);
    }
    this.wheelR = 0.38;
    // M2 Browning on a pintle in the bed: the Dushka slot drives it (aim, recoil, muzzle)
    const D = this.dushka;
    const rig = buildM2(shadows, false, 0.8);
    rig.root.position.set(this.spec.mount[0], this.spec.mount[1], this.spec.mount[2]);
    v.root.add(rig.root);
    D.yaw = rig.yaw; D.pitch = rig.pitch;
    D.muzzle.position.copy(rig.muzzle.position);
    rig.muzzle.parent!.add(D.muzzle);
    this.m2Gun = rig.gun;
    const sw = (this.steeringWheel = buildSteeringWheel());
    sw.position.set(this.spec.driver[0], 1.12, 0.78);
    sw.rotation.x = -0.6;
    v.root.add(sw);
  }

  /**
   * Phase 2 vehicles: wheels wheel_<axle><l|r> (front axles on steering knuckles), a turret and
   * barrel (tanks), the model's own weapon station (Spartan) or an M2 on a pintle, missile pods.
   */
  private rigGeneric(v: GlbVisual, shadows: boolean): void {
    const S = this.spec;
    this.bodyNode = null;
    v.root.traverse(o => {
      const m = /^wheel_(\d)([lr])$/.exec(o.name);
      if (!m) return;
      if (+m[1] < (S.steerAxles ?? 1) && S.skid === 0) {
        const knuckle = new THREE.Group(); knuckle.name = `steer_${m[1]}${m[2].toUpperCase()}`;
        knuckle.position.copy(o.position);
        this.knuckles.push(knuckle);
        (o as THREE.Object3D & { _k?: THREE.Group })._k = knuckle;
      }
      this.wheels.push(o);
    });
    for (const w of this.wheels) {
      const k = (w as THREE.Object3D & { _k?: THREE.Group })._k;
      if (!k) continue;
      w.parent!.add(k); k.add(w); w.position.set(0, 0, 0);
    }
    this.wheelR = S.wheelR ?? 0.45;
    const D = this.dushka;
    if (S.cls === 'tank') {
      this.turret = v.part('turret') ?? null;
      this.barrel = v.part('barrel') ?? null;
      if (this.turret && this.barrel && this.barrel.parent !== this.turret) this.turret.attach(this.barrel);
      if (this.barrel) this.barrelRest.copy(this.barrel.position);
      this.cannonMuzzle.position.set(...(S.muzzle ?? [0, 0, 4]));
      (this.barrel ?? this.turret ?? v.root).add(this.cannonMuzzle);
      D.muzzle.position.set(...(S.coax ?? [0.5, 0.4, 2]));
      (this.turret ?? v.root).add(D.muzzle);
      return;
    }
    if (S.rws) {
      // the model's remote weapon station turns; its gun is the M2 (rounds leave from its muzzle)
      const t = v.part('turret');
      if (t) { D.yaw = t as THREE.Group; D.pitch = new THREE.Group(); t.add(D.pitch); }
      D.muzzle.position.set(0.05, 0.42, 1.55);
      D.pitch.add(D.muzzle);
    } else {
      const rig = buildM2(shadows, false, S.m2Post ?? 0.8);
      rig.root.position.set(S.mount[0], S.mount[1], S.mount[2]);
      v.root.add(rig.root);
      D.yaw = rig.yaw; D.pitch = rig.pitch;
      D.muzzle.position.copy(rig.muzzle.position);
      rig.muzzle.parent!.add(D.muzzle);
      this.m2Gun = rig.gun;
    }
    if (S.cls === 'truck') {
      const lp = new THREE.Group(); lp.name = 'launcher'; v.root.add(lp); this.launcher = lp;
      for (const p of S.pods ?? []) { const m = new THREE.Object3D(); m.position.set(p[0], p[1], p[2] + 1.2); lp.add(m); this.rocketPods.push(m); }
    }
    if (S.steeringWheel) {
      const [x, y, z, tilt] = S.steeringWheel;
      const sw = (this.steeringWheel = buildSteeringWheel());
      sw.position.set(x, y, z); sw.rotation.x = tilt;
      v.root.add(sw);
    }
  }

  get state(): VehicleState { return { x: this.x, z: this.z, yaw: this.yaw, speed: this.speed, steer: this.steer }; }
  get forwardX(): number { return Math.sin(this.yaw); }
  get forwardZ(): number { return Math.cos(this.yaw); }
  get rigidBody(): RAPIER.RigidBody { return this.body; }

  private toWorld(l: V3 | THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const lx = Array.isArray(l) ? l[0] : l.x, ly = Array.isArray(l) ? l[1] : l.y, lz = Array.isArray(l) ? l[2] : l.z;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return out.set(this.x + c * lx + s * lz, ly, this.z - s * lx + c * lz);
  }

  /** Seat positions (world): where a seated player is placed. */
  seat(which: Seat, out: THREE.Vector3): THREE.Vector3 { return this.toWorld(which === 'driver' ? this.spec.driver : this.spec.gunner, out); }
  /** Where a player steps out: beside the driver's door (or the other side for the gunner). */
  exitPoint(which: Seat): { x: number; z: number } {
    const S = this.spec, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const lx = (which === 'driver' ? 1 : -1) * (S.half[0] + 0.9), lz = S.offZ + 0.6;
    return { x: this.x + c * lx + s * lz, z: this.z - s * lx + c * lz };
  }
  distanceTo(x: number, z: number): number {
    // distance to the hull box (not its centre), so long vehicles are easy to board
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), dx = x - this.x, dz = z - this.z;
    const lx = c * dx - s * dz, lz = s * dx + c * dz - this.spec.offZ;
    const ox = Math.max(0, Math.abs(lx) - this.spec.half[0]), oz = Math.max(0, Math.abs(lz) - this.spec.half[2]);
    return Math.hypot(ox, oz);
  }

  // ---------------------------------------------------------------- driving

  /** Physics step at the wheel: throttle in [-1, 1] (negative = brake, then reverse), steer in [-1, 1] (+ = right). */
  drive(dt: number, throttle: number, steerIn: number): void {
    const S = this.spec;
    if (this.starting > 0) throttle = 0;   // still cranking
    if (throttle > 0.05) {
      if (this.speed < -0.3) this.speed = Math.min(0, this.speed + S.brake * dt);
      else this.speed = Math.min(S.maxFwd, this.speed + S.accel * throttle * (1 - this.speed / (S.maxFwd * 1.15)) * dt);
    } else if (throttle < -0.05) {
      if (this.speed > 0.3) this.speed = Math.max(0, this.speed - S.brake * -throttle * dt);
      else this.speed = Math.max(-S.maxRev, this.speed - 4.5 * -throttle * dt);
    } else {
      const s = Math.sign(this.speed); this.speed -= s * Math.min(Math.abs(this.speed), S.coast * dt);
    }
    this.speed -= this.speed * 0.08 * dt;
    const want = THREE.MathUtils.clamp(steerIn, -1, 1);
    if (S.skid > 0) {
      // tracks: turn on the spot, slower at speed; steering eases back to centre when released
      this.steer += (want - this.steer) * Math.min(1, dt * 5);
      const rate = S.skid * (1 - 0.45 * Math.min(1, Math.abs(this.speed) / S.maxFwd));
      this.yaw -= this.steer * rate * (this.speed < -0.3 ? -1 : 1) * dt;
    } else {
      // wheels: full lock (32°) at low speed, gentler at speed, auto-centre when released
      const lock = THREE.MathUtils.lerp(S.maxLock, S.maxLock * 0.36, Math.min(1, Math.abs(this.speed) / S.maxFwd));
      this.steer += (want * lock - this.steer) * Math.min(1, dt * (want === 0 ? 7 : 5));
      this.yaw -= (this.speed * Math.tan(this.steer) / S.wheelbase) * dt;
    }
    this.move(dt);
  }

  /** Back to a parking spot (mission restart). */
  teleport(x: number, z: number, yaw: number): void {
    this.x = x; this.z = z; this.yaw = yaw; this.speed = 0; this.steer = 0; this.aimYaw = 0; this.aimPitch = 0;
    this.body.setTranslation({ x, y: 0, z }, true);
    this.body.setRotation(this.tq.setFromAxisAngle(this.up, yaw), true);
  }

  /** Coasting with nobody at the wheel. */
  idle(dt: number): void { this.drive(dt, 0, 0); }

  /** Co-op: the driver's machine sends its state; the other player's copy follows it. */
  applyRemote(s: VehicleState, dt: number): void {
    const k = Math.min(1, dt * 12);
    this.x += (s.x - this.x) * k; this.z += (s.z - this.z) * k;
    let dy = s.yaw - this.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += dy * k; this.speed = s.speed; this.steer = s.steer;
    this.body.setNextKinematicTranslation({ x: this.x, y: 0, z: this.z });
    this.body.setNextKinematicRotation(this.tq.setFromAxisAngle(this.up, this.yaw));
  }

  /** Gunner input: aim deltas (radians), clamped to the mount's limits. */
  aim(dYaw: number, dPitch: number): void {
    const S = this.spec;
    this.aimYaw += dYaw;
    if (S.yawLimit < Math.PI) this.aimYaw = THREE.MathUtils.clamp(this.aimYaw, -S.yawLimit, S.yawLimit);
    else { while (this.aimYaw > Math.PI) this.aimYaw -= Math.PI * 2; while (this.aimYaw < -Math.PI) this.aimYaw += Math.PI * 2; }
    this.aimPitch = THREE.MathUtils.clamp(this.aimPitch + dPitch, S.pitchMin, S.pitchMax);
  }

  /** World direction of the gunner's aim. */
  aimDir(out: THREE.Vector3): THREE.Vector3 {
    const a = this.yaw + this.aimYaw, cp = Math.cos(this.aimPitch);
    return out.set(Math.sin(a) * cp, Math.sin(this.aimPitch), Math.cos(a) * cp);
  }

  private move(dt: number): void {
    const want = { x: Math.sin(this.yaw) * this.speed * dt, y: 0, z: Math.cos(this.yaw) * this.speed * dt };
    this.body.setNextKinematicRotation(this.tq.setFromAxisAngle(this.up, this.yaw));
    this.cc.computeColliderMovement(this.col, want, undefined, queryGroups(GROUP_WORLD | GROUP_ENEMY));   // walls, and enemy armour / soldiers
    const got = this.cc.computedMovement();
    const wl = Math.hypot(want.x, want.z), gl = Math.hypot(got.x, got.z);
    if (wl > 1e-4 && gl < wl * 0.6) {
      // hit something: lose most of the speed and thump
      if (this.bumpCd <= 0 && Math.abs(this.speed) > 4) { this.audio.play('vehicle_bump', 'world', Math.min(1, Math.abs(this.speed) / 12), 1, this.x, 1, this.z); this.bumpCd = 0.5; this.pitchV += 2.5 * Math.sign(this.speed); }
      this.speed *= 0.45;
    }
    this.bumpCd -= dt;
    this.x += got.x; this.z += got.z;
    this.body.setNextKinematicTranslation({ x: this.x, y: 0, z: this.z });
  }

  // ---------------------------------------------------------------- visuals

  /** Visual update: wheels, knuckles, suspension, steering wheel, mounted weapons, engine sound. */
  place(dt: number): void {
    this.object.position.set(this.x, 0, this.z);
    this.object.rotation.set(0, this.yaw, 0);
    const S = this.spec;
    if (dt > 0) {
      // suspension: pitch from acceleration (nose up on throttle, dives on braking), roll in turns,
      // and a small speed-dependent bounce; springs settle back
      const acc = (this.speed - this.lastSpeed) / dt;
      this.lastSpeed = this.speed;
      const pitchT = THREE.MathUtils.clamp(-acc * 0.006, -0.05, 0.05);
      // the spring in small fixed steps (stable at any frame rate), and never past ±7°
      for (let rem = Math.min(dt, 0.1); rem > 1e-6; rem -= 1 / 120) {
        const h = Math.min(rem, 1 / 120);
        this.pitchV += ((pitchT - this.pitchS) * 60 - this.pitchV * 9) * h;
        this.pitchS += this.pitchV * h;
      }
      this.pitchS = THREE.MathUtils.clamp(this.pitchS, -0.12, 0.12);
      this.pitchV = THREE.MathUtils.clamp(this.pitchV, -3, 3);
      const lat = this.speed * this.speed * Math.tan(this.steer) / S.wheelbase;
      const rollT = S.skid > 0 ? -this.steer * Math.abs(this.speed) * 0.004 : THREE.MathUtils.clamp(-lat * 0.006, -0.06, 0.06);
      this.rollS += (rollT - this.rollS) * Math.min(1, dt * 6);
      this.bounce = Math.sin(performance.now() * 0.013) * Math.min(1, Math.abs(this.speed) / 10) * 0.018 + Math.sin(performance.now() * 0.031) * Math.min(1, Math.abs(this.speed) / 14) * 0.008;
    }
    if (this.bodyNode) {
      this.bodyNode.rotation.set(this.pitchS, 0, this.rollS);
      this.bodyNode.position.y = this.bounce;
    } else if (this.vis && (this.kind === 'pickup' || this.kind !== 'truck' && this.kind !== 'tank')) {
      this.vis.root.rotation.set(this.pitchS * 0.6, 0, this.rollS * 0.8);
      this.vis.root.position.y = this.bounce * 0.7;
    }
    // wheels: spin about the axle with road speed (radius 0.43 m); fronts steer on their knuckles
    this.spin += (this.speed * dt) / this.wheelR;
    for (const w of this.wheels) w.rotation.x = this.spin;
    this.steerVis += (this.steer - this.steerVis) * Math.min(1, dt * 14 || 1);
    for (const k of this.knuckles) k.rotation.y = -this.steerVis;
    if (this.steeringWheel) {
      this.steeringWheel.children[0].rotation.z = this.steerVis * 8; // ~14:1 box, 1.25 turns lock to lock
      this.steeringWheel.visible = this.driver === 'local';          // only seen from the driver's seat (saves draw calls)
    }
    // mounted weapons follow the gunner's aim
    const D = this.dushka;
    D.recoil = Math.max(0, D.recoil - dt * 9);
    if (this.cls === 'pickup' || this.cls === 'truck' && this.kind !== 'truck') {
      D.yaw.rotation.y = this.aimYaw;
      D.pitch.rotation.x = -this.aimPitch;
      if (this.m2Gun) this.m2Gun.position.z = -D.recoil * 0.07;
      if (this.launcher) { let d = this.aimYaw - this.launcherYaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; this.launcherYaw += THREE.MathUtils.clamp(d, -dt * 1.6, dt * 1.6); }
    } else if (this.kind === 'truck') {
      D.yaw.rotation.y = this.aimYaw;
      D.pitch.rotation.x = -this.aimPitch;
      D.pitch.children[0].position.z = -D.recoil * 0.06;
      // the launcher turret slews toward the aim (slower: a heavy mount)
      let d = this.aimYaw - this.launcherYaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
      this.launcherYaw += THREE.MathUtils.clamp(d, -dt * 1.6, dt * 1.6);
      if (this.launcher) { this.launcher.rotation.y = this.launcherYaw; this.launcher.rotation.x = -THREE.MathUtils.clamp(this.aimPitch, -0.08, 0.45) * 0.85; }
    } else {
      if (this.turret) this.turret.rotation.y = this.aimYaw;
      if (this.barrel) { this.barrel.rotation.x = -this.aimPitch; this.barrel.position.set(this.barrelRest.x, this.barrelRest.y, this.barrelRest.z - D.recoil * 0.3); }
    }
    // engine: idle rumble, revs with speed (tracks clatter on the tank)
    // engine: each type its own note; getting in starts it (starter, then it catches), and only
    // then does the vehicle move
    const E = ENGINE[S.engine];
    const occupied = this.driver !== null || this.aiCrew;
    if (occupied && !this.engine && !this.cranking) {
      this.cranking = true;
      this.starting = this.ignition ? E.startTime : 0;
      if (this.ignition) this.audio.play(E.start, 'world', 0.9, 1, this.x, 1, this.z);
    }
    if (this.cranking && dt > 0) {
      this.starting = Math.max(0, this.starting - dt);
      if (this.starting <= 0 || !occupied) {
        this.cranking = false;
        if (occupied) {
          this.engine = this.audio.loop(E.loop, 'engine', this.cls === 'tank' ? 0.6 : 0.55);
          if (S.skid > 0) this.tracks = this.audio.loop('tank_tracks', 'engine', 0.0);
        }
      }
    }
    if (!occupied && this.engine && Math.abs(this.speed) < 0.2) { this.engine.stop(); this.engine = null; this.tracks?.stop(); this.tracks = null; }
    if (this.engine) { this.engine.setPos(this.x, 1, this.z); this.engine.setRate(0.75 + Math.abs(this.speed) / S.maxFwd * 1.1); }
    // tracks only clatter when the tank rolls
    if (this.tracks) { this.tracks.setPos(this.x, 0.5, this.z); this.tracks.setVolume(Math.min(0.55, Math.abs(this.speed) / S.maxFwd * 0.9)); this.tracks.setRate(0.7 + Math.abs(this.speed) / S.maxFwd * 0.8); }
  }

  /** Launcher yaw as built (vehicle space): rockets leave along it. */
  get rocketYaw(): number { return this.launcherYaw; }

  /** Smoothed camera: chase behind, the driver's eyes in the cab, or behind the gunner's weapon. */
  updateCamera(dt: number, cam: THREE.PerspectiveCamera, mode: CamMode = 'chase'): void {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    if (mode === 'cockpit') {
      this.seat('driver', cam.position);
      cam.position.y += this.bounce + this.pitchS * 0.4;
      const p = cam.position;
      cam.lookAt(p.x + fx * 10, p.y - 0.9 + this.pitchS * 6, p.z + fz * 10);
      cam.rotateZ(this.rollS);
      this.camInit = false;
      return;
    }
    const S = this.spec;
    if (mode === 'gunner') {
      const a = this.yaw + this.aimYaw, cp = Math.cos(this.aimPitch);
      const dx = Math.sin(a) * cp, dy = Math.sin(this.aimPitch), dz = Math.cos(a) * cp;
      const m = this.toWorld(this.spec.mount, cam.position);
      const big = this.cls === 'tank';
      const back = big ? (S.cam ? S.cam[0] * 0.58 : 7.5) : this.spec.rws ? 2.2 : 1.25, up = big ? 2.8 : this.spec.rws ? 1.0 : 0.72;
      m.x -= dx * back; m.z -= dz * back; m.y += up - dy * back * 0.5;
      cam.lookAt(m.x + dx * 40, m.y + dy * 40, m.z + dz * 40);
      this.camInit = false;
      return;
    }
    if (mode === 'aim') {
      // driver with nobody on the gun: the chase camera swings with the turret (aim = crosshair)
      const a = this.yaw + this.aimYaw, cp = Math.cos(this.aimPitch);
      const dx = Math.sin(a) * cp, dy = Math.sin(this.aimPitch), dz = Math.cos(a) * cp;
      const tank = this.cls === 'tank';
      const back = S.cam ? S.cam[0] + 0.5 : tank ? 13 : 9, up = S.cam ? S.cam[1] - 0.6 : tank ? 5.2 : 3.6;
      const tx = this.x - Math.sin(a) * back, ty = up - dy * back * 0.45, tz = this.z - Math.cos(a) * back;
      const m = this.toWorld(this.spec.mount, this.camScratch);
      const lx = m.x + dx * 80, ly = m.y + dy * 80, lz = m.z + dz * 80;
      if (!this.camInit) { this.camPos.set(tx, ty, tz); this.camLook.set(lx, ly, lz); this.camInit = true; }
      const k = 1 - Math.exp(-dt * 9);
      this.camPos.x += (tx - this.camPos.x) * k; this.camPos.y += (Math.max(1.2, ty) - this.camPos.y) * k; this.camPos.z += (tz - this.camPos.z) * k;
      this.camLook.x += (lx - this.camLook.x) * k; this.camLook.y += (ly - this.camLook.y) * k; this.camLook.z += (lz - this.camLook.z) * k;
      cam.position.copy(this.camPos);
      cam.lookAt(this.camLook);
      return;
    }
    const tank = this.cls === 'tank';
    const back = (S.cam ? S.cam[0] : tank ? 12 : 8.5) + Math.abs(this.speed) * 0.12;
    const tx = this.x - fx * back, ty = S.cam ? S.cam[1] : tank ? 6 : 4.2, tz = this.z - fz * back;
    const lx = this.x + fx * 6, ly = 1.6, lz = this.z + fz * 6;
    if (!this.camInit) { this.camPos.set(tx, ty, tz); this.camLook.set(lx, ly, lz); this.camInit = true; }
    const k = 1 - Math.exp(-dt * 5);
    this.camPos.x += (tx - this.camPos.x) * k; this.camPos.y += (ty - this.camPos.y) * k; this.camPos.z += (tz - this.camPos.z) * k;
    this.camLook.x += (lx - this.camLook.x) * k; this.camLook.y += (ly - this.camLook.y) * k; this.camLook.z += (lz - this.camLook.z) * k;
    cam.position.copy(this.camPos);
    cam.lookAt(this.camLook);
  }
  resetCamera(): void { this.camInit = false; }

  /** Debug / tests: the rig's moving parts as they are now. */
  rigState(): Record<string, unknown> {
    const r2 = (v: number) => +v.toFixed(3);
    return {
      kind: this.kind, knuckles: this.knuckles.map(k => k.name), wheels: this.wheels.map(w => w.name),
      steerDeg: r2(this.steerVis / DEG), knuckleY: this.knuckles.map(k => r2(k.rotation.y)), wheelSpin: r2(this.spin % (Math.PI * 2)),
      bodyPitch: r2(this.pitchS), bodyRoll: r2(this.rollS), steeringWheel: this.steeringWheel ? r2(this.steeringWheel.children[0].rotation.z) : null,
      aimYaw: r2(this.aimYaw), aimPitch: r2(this.aimPitch), launcherYaw: r2(this.launcherYaw),
      hullYaw: r2(this.yaw),
      starting: r2(this.starting), engineOn: !!this.engine,
      wheelNode: this.wheels[0] ? r2(this.wheels[0].rotation.x) : null,
      // the nodes as drawn: turret / barrel (tank), Dushka ring / cradle and launcher (technical)
      nodes: {
        turretY: this.turret ? r2(this.turret.rotation.y) : null, barrelX: this.barrel ? r2(this.barrel.rotation.x) : null,
        dushkaY: r2(this.dushka.yaw.rotation.y), dushkaX: r2(this.dushka.pitch.rotation.x),
        launcherY: this.launcher ? r2(this.launcher.rotation.y) : null, launcherX: this.launcher ? r2(this.launcher.rotation.x) : null,
        parts: { turret: !!this.turret, barrel: !!this.barrel, launcher: !!this.launcher, turretParent: this.turret?.parent?.name ?? null, barrelParent: this.barrel?.parent?.name ?? null },
      },
    };
  }

  dispose(): void {
    this.engine?.stop(); this.engine = null;
    this.phys.worldColliders.delete(this.col.handle);
    this.phys.world.removeRigidBody(this.body);
    this.object.removeFromParent();
  }
}

// ------------------------------------------------------------------ procedural parts

const gunMetal = new THREE.MeshStandardMaterial({ color: 0x2b2d2f, roughness: 0.45, metalness: 0.7 });
const gunDark = new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.6, metalness: 0.5 });
const rubber = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.85, metalness: 0.05 });

/** DShK 12.7 mm on a pintle: receiver, finned barrel, muzzle brake, spade grips, ammo box, shield. */
export function buildDushka(muzzle: THREE.Object3D): THREE.Group {
  const g = new THREE.Group(); g.name = 'dushka';
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m = gunMetal) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); return b; };
  const cyl = (r: number, len: number, z: number, y = 0, m = gunMetal, seg = 10) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), m); c.rotation.x = Math.PI / 2; c.position.set(0, y, z); g.add(c); return c; };
  box(0.16, 0.15, 0.62, 0, 0, -0.08);                     // receiver
  box(0.12, 0.05, 0.5, 0, 0.1, -0.06, gunDark);           // feed cover
  for (let i = 0; i < 9; i++) cyl(0.052, 0.025, 0.3 + i * 0.045, 0.01, gunDark, 12); // cooling fins
  cyl(0.026, 1.08, 0.8, 0.01);                            // barrel
  cyl(0.045, 0.14, 1.36, 0.01, gunDark, 8);               // muzzle brake
  box(0.03, 0.12, 0.03, 0, 0.12, 1.2, gunDark);            // front sight
  box(0.2, 0.05, 0.05, 0, -0.03, -0.42, gunDark);          // grip bar
  for (const x of [-0.1, 0.1]) { const h = box(0.035, 0.16, 0.035, x, -0.03, -0.46, rubber); h.rotation.x = 0.25; } // spade grips
  box(0.13, 0.17, 0.26, 0.17, -0.06, 0.0, new THREE.MeshStandardMaterial({ color: 0x4a5236, roughness: 0.8 })); // ammo can
  const shield = box(0.7, 0.42, 0.02, 0, 0.08, 0.2, new THREE.MeshStandardMaterial({ color: 0x3b4430, roughness: 0.7, metalness: 0.3 }));
  shield.rotation.x = -0.1;
  // pintle below the cradle
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.42, 8), gunMetal); post.position.set(0, -0.24, 0); g.add(post);
  muzzle.position.set(0, 0.01, 1.45);
  g.add(muzzle);
  g.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return g;
}

/** Steering wheel: rim, three spokes and a hub; the inner group turns. */
function buildSteeringWheel(): THREE.Group {
  const g = new THREE.Group(); g.name = 'steering_wheel_mount';
  const w = new THREE.Group(); w.name = 'steering_wheel';
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.018, 8, 28), rubber); w.add(rim);
  for (const a of [Math.PI / 2, Math.PI * 7 / 6, Math.PI * 11 / 6]) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 0.015), gunDark);
    s.position.set(Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0); s.rotation.z = a; w.add(s);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 12), gunDark); hub.rotation.x = Math.PI / 2; w.add(hub);
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.4, 8), gunDark); col.rotation.x = Math.PI / 2; col.position.z = 0.2; g.add(col);
  g.add(w);
  return g;
}
