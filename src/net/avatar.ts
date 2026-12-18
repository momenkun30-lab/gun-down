// The co-op partner as seen by the other phone: a rigged soldier in friendly sand-and-olive gear
// marked by a cyan ring, carrying the partner's current weapon, animated from their movement, with
// aim pitch on the spine. On the host it is also a hitbox enemies can shoot (RemoteTarget).
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { clipsFor, createSoldierRig, withGlow, type SoldierRig } from '../enemies/soldier-rig';
import type { Physics } from '../world/physics';
import { GROUP_PLAYER, groups } from '../world/physics';
import type { Target } from '../combat/target';

export interface PartnerState { x: number; y: number; z: number; yaw: number; pitch: number; vx: number; vz: number; crouch: boolean; ads: boolean; downed: boolean; dead: boolean; weapon: number; hp: number; armour: number }

export class Avatar {
  readonly object = new THREE.Group();
  private rig: SoldierRig;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private anim = '';
  private tq = new THREE.Quaternion(); private te = new THREE.Euler(0, 0, 0, 'YXZ'); private tq2 = new THREE.Quaternion();
  private launcher: THREE.Mesh;
  // interpolation
  private from: PartnerState | null = null;
  private to: PartnerState | null = null;
  private lerpT = 1;
  readonly cur: PartnerState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, crouch: false, ads: false, downed: false, dead: false, weapon: 0, hp: 100, armour: 100 };

  constructor(scene: THREE.Scene, shadows: boolean) {
    this.rig = createSoldierRig('trooper', shadows, true); // the partner keeps the code-built body, tinted, so it never reads as an enemy
    // friendly colours: the shared charcoal geometry tinted to sand / olive, visor glows cyan
    this.rig.material = withGlow(this.rig.material.clone() as THREE.MeshStandardMaterial);
    this.rig.material.color.setRGB(2.3, 2.05, 1.5);
    this.rig.mesh.material = this.rig.material;
    this.object.add(this.rig.mesh);
    const clips = clipsFor(this.rig);
    this.mixer = new THREE.AnimationMixer(this.rig.mesh);
    for (const [n, c] of Object.entries(clips)) {
      const a = this.mixer.clipAction(c);
      if (n.startsWith('death') || n === 'hit') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions.set(n, a);
    }
    this.launcher = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.05, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4d5338, roughness: 0.6 }));
    this.launcher.position.set(0, 0.12, 0.1);
    this.launcher.visible = false;
    this.rig.weapon.add(this.launcher);
    // a cyan ring at the feet marks the partner in the chaos
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.55, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.55, depthWrite: false }));
    ring.position.y = 0.05;
    this.object.add(ring);
    this.play('aim_idle');
    this.object.visible = false;
    scene.add(this.object);
  }

  private play(name: string): void {
    if (this.anim === name) return;
    const next = this.actions.get(name), prev = this.actions.get(this.anim);
    if (!next) return;
    next.reset(); next.enabled = true; next.setEffectiveWeight(1); next.play();
    if (prev) prev.crossFadeTo(next, 0.2, false);
    this.anim = name;
  }

  /** New state from the network (20 Hz): interpolated over the next 50 ms. */
  push(s: PartnerState): void {
    this.from = this.to ? { ...this.cur } : s;
    this.to = s;
    this.lerpT = 0;
    this.object.visible = true;
  }

  update(dt: number): void {
    if (!this.to || !this.from) return;
    this.lerpT = Math.min(1, this.lerpT + dt / 0.06);
    const a = this.from, b = this.to, k = this.lerpT;
    let dy = b.yaw - a.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    Object.assign(this.cur, b, { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + dy * k, pitch: a.pitch + (b.pitch - a.pitch) * k });
    const c = this.cur;
    this.object.position.set(c.x, c.y, c.z);
    // the rig faces +Z; the player's yaw 0 faces -Z
    this.object.rotation.y = c.yaw + Math.PI;
    const speed = Math.hypot(c.vx, c.vz);
    if (c.dead || c.downed) this.play('death_a');
    else if (c.crouch) this.play(speed > 0.5 ? 'crouch_move' : 'crouch_idle');
    else if (speed > 5.5) this.play('run');
    else if (speed > 0.6) {
      const fwdX = -Math.sin(c.yaw), fwdZ = -Math.cos(c.yaw);
      const f = (c.vx * fwdX + c.vz * fwdZ) / speed;
      this.play(f > 0.5 ? 'advance_fire' : f < -0.5 ? 'retreat_fire' : (c.vx * fwdZ - c.vz * fwdX) > 0 ? 'strafe_r' : 'strafe_l');
    } else this.play('aim_idle');
    this.mixer.update(dt);
    if (!c.downed && !c.dead) {
      const spine = this.rig.bones.get('Spine1')!;
      this.te.set(-c.pitch * 0.8, 0, 0, 'YXZ');
      this.tq.setFromEuler(this.te);
      spine.quaternion.multiply(this.tq);
      this.object.updateMatrixWorld(true);
      const hand = this.rig.bones.get('RightHand')!;
      hand.getWorldQuaternion(this.tq2).invert();
      spine.getWorldQuaternion(this.tq);
      this.rig.weapon.quaternion.copy(this.tq2.multiply(this.tq));
      this.rig.weapon.position.set(0, -0.06, 0.02);
    }
    this.launcher.visible = c.weapon === 2 || c.weapon === 3;
  }

  /** Muzzle point for remote tracers (world). */
  muzzle(out: THREE.Vector3): THREE.Vector3 { return this.rig.muzzle.getWorldPosition(out); }

  hide(): void { this.object.visible = false; this.to = this.from = null; }
  dispose(scene: THREE.Scene): void { scene.remove(this.object); }
}

/**
 * On the host: the partner as something enemies can see and shoot. A kinematic capsule in the
 * player collision group follows the partner; damage is forwarded to their phone.
 */
export class RemoteTarget implements Target {
  readonly id = 1;
  readonly handles = new Set<number>();
  private body: RAPIER.RigidBody;
  private pos = { x: 0, y: 0, z: 0 };
  constructor(private phys: Physics, private avatar: Avatar, private send: (amount: number, fromX: number, fromZ: number) => void) {
    const { R, world } = phys;
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -50, 0));
    const col = world.createCollider(R.ColliderDesc.capsule(0.5, 0.35).setTranslation(0, 0.85, 0).setCollisionGroups(groups(GROUP_PLAYER)), this.body);
    this.handles.add(col.handle);
  }
  get x(): number { return this.avatar.cur.x; }
  get y(): number { return this.avatar.cur.y; }
  get z(): number { return this.avatar.cur.z; }
  get eye(): number { return this.avatar.cur.crouch ? 1.0 : 1.62; }
  get vx(): number { return this.avatar.cur.vx; }
  get vz(): number { return this.avatar.cur.vz; }
  get crouched(): boolean { return this.avatar.cur.crouch; }
  get dead(): boolean { return this.avatar.cur.dead || this.avatar.cur.downed; }
  damage(amount: number, fromX: number, fromZ: number): void { if (!this.dead) this.send(amount, fromX, fromZ); }
  sync(): void {
    this.pos.x = this.x; this.pos.y = this.y; this.pos.z = this.z;
    this.body.setNextKinematicTranslation(this.pos);
  }
  dispose(): void { this.phys.world.removeRigidBody(this.body); }
}
