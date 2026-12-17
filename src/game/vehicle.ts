// The drivable combat vehicle (the supplied Toyota Type 93 model): arcade handling on flat ground,
// a kinematic body that slides along walls through Rapier's character controller, spinning and
// steering wheels, an engine sound that follows the revs, and a chase camera.
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Physics } from '../world/physics';
import { GROUP_WORLD, groups, queryGroups } from '../world/physics';
import type { AudioMixer, LoopHandle } from '../audio/audio';
import { glbVisual, type GlbVisual } from '../enemies/glb-visual';

const H = { x: 1.2, y: 1.15, z: 2.45 };        // collider half extents (body without the antennas)
const WHEELBASE = 3.44;
const MAX_FWD = 17, MAX_REV = 6, ACCEL = 7.5, BRAKE = 18, COAST = 2.8;

export interface VehicleState { x: number; z: number; yaw: number; speed: number; steer: number }

export class DriveVehicle {
  readonly object = new THREE.Group();
  x = 0; z = 0; yaw = 0; speed = 0; steer = 0;
  /** Who is at the wheel: this player, the co-op partner, or nobody. */
  driver: 'local' | 'remote' | null = null;
  passenger: 'local' | 'remote' | null = null;
  private body: RAPIER.RigidBody;
  private col: RAPIER.Collider;
  private cc: RAPIER.KinematicCharacterController;
  private vis: GlbVisual | null;
  private wheels: THREE.Object3D[] = [];
  private spin = 0;
  private engine: LoopHandle | null = null;
  private bumpCd = 0;
  readonly camPos = new THREE.Vector3();
  readonly camLook = new THREE.Vector3();
  private camInit = false;

  constructor(private phys: Physics, private audio: AudioMixer, shadows: boolean, x: number, z: number, yaw: number) {
    const { R, world } = phys;
    this.vis = glbVisual('toyota', 1, 'base', shadows, 0.12);
    if (this.vis) {
      this.object.add(this.vis.root);
      for (const n of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) { const w = this.vis.part(n); if (w) { w.rotation.order = 'YXZ'; this.wheels.push(w); } }
    } else {
      const m = new THREE.Mesh(new THREE.BoxGeometry(H.x * 2, H.y * 2, H.z * 2), new THREE.MeshStandardMaterial({ color: 0x3d4a33, roughness: 0.8 }));
      m.position.y = H.y + 0.2; this.object.add(m);
    }
    this.object.name = 'vehicle_toyota';
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0, z));
    this.col = world.createCollider(R.ColliderDesc.cuboid(H.x, H.y, H.z).setTranslation(0, H.y + 0.25, 0).setCollisionGroups(groups(GROUP_WORLD)).setFriction(0.5), this.body);
    phys.worldColliders.set(this.col.handle, { data: null, mat: 'metal', collider: this.col });
    this.cc = world.createCharacterController(0.06);
    this.cc.setSlideEnabled(true);
    this.cc.setApplyImpulsesToDynamicBodies(false);
    this.x = x; this.z = z; this.yaw = yaw;
    this.place(0);
  }

  get state(): VehicleState { return { x: this.x, z: this.z, yaw: this.yaw, speed: this.speed, steer: this.steer }; }
  get forwardX(): number { return Math.sin(this.yaw); }
  get forwardZ(): number { return Math.cos(this.yaw); }

  /** Seat positions (world): where the camera / a seated player sits. */
  seat(which: 'driver' | 'passenger', out: THREE.Vector3): THREE.Vector3 {
    const lx = which === 'driver' ? 0.5 : -0.5, ly = 1.75, lz = 1.0;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return out.set(this.x + c * lx + s * lz, ly, this.z - s * lx + c * lz);
  }
  /** Where a player steps out: beside the driver's door, or the other side if that is blocked. */
  exitPoint(which: 'driver' | 'passenger'): { x: number; z: number } {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const lx = (which === 'driver' ? 1 : -1) * (H.x + 0.9);
    return { x: this.x + c * lx + s * 0.6, z: this.z - s * lx + c * 0.6 };
  }
  distanceTo(x: number, z: number): number { return Math.max(0, Math.hypot(x - this.x, z - this.z) - 1.6); }

  /** Physics step at the wheel: throttle in [-1, 1] (negative = brake, then reverse), steer in [-1, 1] (+ = right). */
  drive(dt: number, throttle: number, steerIn: number): void {
    if (throttle > 0.05) {
      if (this.speed < -0.3) this.speed = Math.min(0, this.speed + BRAKE * dt);
      else this.speed = Math.min(MAX_FWD, this.speed + ACCEL * throttle * (1 - this.speed / (MAX_FWD * 1.15)) * dt);
    } else if (throttle < -0.05) {
      if (this.speed > 0.3) this.speed = Math.max(0, this.speed - BRAKE * -throttle * dt);
      else this.speed = Math.max(-MAX_REV, this.speed - 4.5 * -throttle * dt);
    } else {
      const s = Math.sign(this.speed); this.speed -= s * Math.min(Math.abs(this.speed), COAST * dt);
    }
    this.speed -= this.speed * 0.08 * dt;
    // steering: full lock at low speed, gentler at speed
    const maxLock = THREE.MathUtils.lerp(0.55, 0.2, Math.min(1, Math.abs(this.speed) / MAX_FWD));
    this.steer += (THREE.MathUtils.clamp(steerIn, -1, 1) * maxLock - this.steer) * Math.min(1, dt * 6);
    this.yaw -= (this.speed * Math.tan(this.steer) / WHEELBASE) * dt;
    this.move(dt);
  }

  /** Coasting with nobody at the wheel (or the remote driver's state applied). */
  idle(dt: number): void { this.drive(dt, 0, 0); }

  /** Co-op: the driver's machine sends its state; the other player's copy follows it. */
  applyRemote(s: VehicleState, dt: number): void {
    const k = Math.min(1, dt * 12);
    this.x += (s.x - this.x) * k; this.z += (s.z - this.z) * k;
    let dy = s.yaw - this.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += dy * k; this.speed = s.speed; this.steer = s.steer;
    this.body.setNextKinematicTranslation({ x: this.x, y: 0, z: this.z });
    this.body.setNextKinematicRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw));
  }

  private move(dt: number): void {
    const want = { x: Math.sin(this.yaw) * this.speed * dt, y: 0, z: Math.cos(this.yaw) * this.speed * dt };
    this.body.setNextKinematicRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw));
    this.cc.computeColliderMovement(this.col, want, undefined, queryGroups(GROUP_WORLD));
    const got = this.cc.computedMovement();
    const wl = Math.hypot(want.x, want.z), gl = Math.hypot(got.x, got.z);
    if (wl > 1e-4 && gl < wl * 0.6) {
      // hit something: lose most of the speed and thump
      if (this.bumpCd <= 0 && Math.abs(this.speed) > 4) { this.audio.play('vehicle_bump', 'world', Math.min(1, Math.abs(this.speed) / 12), 1, this.x, 1, this.z); this.bumpCd = 0.5; }
      this.speed *= 0.45;
    }
    this.bumpCd -= dt;
    this.x += got.x; this.z += got.z;
    this.body.setNextKinematicTranslation({ x: this.x, y: 0, z: this.z });
  }

  /** Visual update (wheels, body roll, engine sound). */
  place(dt: number): void {
    this.object.position.set(this.x, 0, this.z);
    // a little body roll in turns and pitch under throttle
    const roll = THREE.MathUtils.clamp(-this.steer * this.speed * 0.012, -0.06, 0.06);
    this.object.rotation.set(0, this.yaw, 0);
    if (this.vis) this.vis.root.rotation.set(0, 0, roll);
    this.spin += (this.speed * dt) / 0.43;
    this.wheels.forEach((w, i) => { w.rotation.x = this.spin; w.rotation.y = i < 2 ? this.steer : 0; });
    // engine: idle rumble, revs with speed
    const occupied = this.driver !== null;
    if (occupied && !this.engine) this.engine = this.audio.loop('engine', 'world', 0.55);
    if (!occupied && this.engine && Math.abs(this.speed) < 0.2) { this.engine.stop(); this.engine = null; }
    if (this.engine) { this.engine.setPos(this.x, 1, this.z); this.engine.setRate(0.75 + Math.abs(this.speed) / MAX_FWD * 1.1); }
  }

  /** Smoothed chase camera behind and above the vehicle. */
  updateCamera(dt: number, cam: THREE.PerspectiveCamera): void {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const back = 8.5 + Math.abs(this.speed) * 0.12;
    const tx = this.x - fx * back, ty = 4.2, tz = this.z - fz * back;
    const lx = this.x + fx * 6, ly = 1.6, lz = this.z + fz * 6;
    if (!this.camInit) { this.camPos.set(tx, ty, tz); this.camLook.set(lx, ly, lz); this.camInit = true; }
    const k = 1 - Math.exp(-dt * 5);
    this.camPos.x += (tx - this.camPos.x) * k; this.camPos.y += (ty - this.camPos.y) * k; this.camPos.z += (tz - this.camPos.z) * k;
    this.camLook.x += (lx - this.camLook.x) * k; this.camLook.y += (ly - this.camLook.y) * k; this.camLook.z += (lz - this.camLook.z) * k;
    cam.position.copy(this.camPos);
    cam.lookAt(this.camLook);
  }
  resetCamera(): void { this.camInit = false; }

  dispose(): void {
    this.engine?.stop(); this.engine = null;
    this.phys.worldColliders.delete(this.col.handle);
    this.phys.world.removeRigidBody(this.body);
    this.object.removeFromParent();
  }
}
