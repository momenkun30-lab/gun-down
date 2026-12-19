// Capsule character controller on rapier's KinematicCharacterController.
// walk 5 m/s, sprint 7.5 m/s, jump, crouch, slide (burst then decay, 1 s cooldown),
// coyote time, jump buffering, step-up over 0.35 m.
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP_PLAYER, groups, type Physics } from '../world/physics';
import { type ActionLayer, Source } from '../input/actions';
import type { SettingsStore } from '../core/settings';

export const PLAYER = {
  radius: 0.35,
  standHeight: 1.8,
  crouchHeight: 1.1,
  eyeStand: 1.62,
  eyeCrouch: 0.98,
  walk: 5.0,
  sprint: 7.5,
  crouch: 2.6,
  groundAccel: 70,
  groundDecel: 45,
  airAccel: 14,
  gravity: 20,
  jumpSpeed: 6.6, // ≈ 1.1 m apex
  coyote: 0.12,
  jumpBuffer: 0.13,
  stepHeight: 0.35,
  slideBoost: 3.6,
  slideMinStart: 5.6,
  slideMaxSpeed: 11.5,
  slideDecay: 1.7, // exponential decay rate (1/s)
  slideEnd: 3.2,
  slideMaxTime: 1.1,
  slideCooldown: 1.0,
} as const;

const STAND_HH = (PLAYER.standHeight - 2 * PLAYER.radius) / 2; // 0.55
const CROUCH_HH = (PLAYER.crouchHeight - 2 * PLAYER.radius) / 2; // 0.2
const STAND_CENTER = PLAYER.standHeight / 2; // body origin height above feet
const CROUCH_OFFSET = PLAYER.crouchHeight / 2 - STAND_CENTER; // -0.35

export class Player {
  // Feet position (current and previous tick for interpolation)
  x = 0; y = 0; z = 0;
  px = 0; py = 0; pz = 0;
  vx = 0; vy = 0; vz = 0;
  yaw = 0;
  pitch = 0;
  grounded = false;
  crouched = false;
  sliding = false;
  sprinting = false;
  eye: number = PLAYER.eyeStand;
  prevEye: number = PLAYER.eyeStand;
  /** Downward speed at the last landing (m/s); the camera rig turns it into a dip. */
  landingImpact = 0;
  landedThisTick = false;
  slideTime = 0;
  slideCooldown = 0;
  private slideDirX = 0;
  private slideDirZ = 0;
  private slideSpeed = 0;
  private coyote = 0;
  private jumpBuffer = 0;
  private crouchLatched = false;
  private airTime = 0;
  /** Seconds since last tick that made horizontal progress (debug: stuck detection). */
  stuckTime = 0;

  readonly body: RAPIER.RigidBody;
  private standCol: RAPIER.Collider;
  private crouchCol: RAPIER.Collider;
  /** Collider handles of the player capsules (enemy fire checks). */
  readonly handles = new Set<number>();
  /** When true (dead, menus) the player cannot move. */
  frozen = false;
  /** Set by the weapons while firing / aiming: no sprinting. */
  noSprint = false;
  /** AFTERBURNER: movement speed and slide recharge multipliers. */
  speedMul = 1;
  slideCooldownMul = 1;
  private cc: RAPIER.KinematicCharacterController;
  private move = new Float32Array(2);
  private desired = { x: 0, y: 0, z: 0 };
  private tv = { x: 0, y: 0, z: 0 };
  /** Grounded with a short grace period: the controller's grounded flag flickers along walls. */
  get groundedStable(): boolean { return this.grounded || this.airTime < 0.12; }
  /** On the ground and not jumping: small height changes may be eased by the camera. */
  get onGroundNotJumping(): boolean { return this.grounded || (this.airTime < 0.12 && this.vy <= 0.5); }

  constructor(private phys: Physics, private input: ActionLayer, private settings: SettingsStore, spawn: { x: number; y: number; z: number }, yaw: number) {
    const { R, world } = phys;
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + STAND_CENTER, spawn.z));
    this.standCol = world.createCollider(R.ColliderDesc.capsule(STAND_HH, PLAYER.radius).setCollisionGroups(groups(GROUP_PLAYER)), this.body);
    this.crouchCol = world.createCollider(R.ColliderDesc.capsule(CROUCH_HH, PLAYER.radius).setTranslation(0, CROUCH_OFFSET, 0).setCollisionGroups(groups(GROUP_PLAYER)), this.body);
    this.handles.add(this.standCol.handle); this.handles.add(this.crouchCol.handle);
    this.crouchCol.setEnabled(false);
    this.cc = world.createCharacterController(0.02);
    this.cc.setUp({ x: 0, y: 1, z: 0 });
    this.cc.enableAutostep(PLAYER.stepHeight, 0.2, false);
    this.cc.enableSnapToGround(0.3);
    this.cc.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.cc.setMinSlopeSlideAngle((55 * Math.PI) / 180);
    this.cc.setSlideEnabled(true);
    this.cc.setApplyImpulsesToDynamicBodies(false);
    // keep sliding along walls and round pillars smooth (no normal flip-flop at contact)
    const ccx = this.cc as unknown as { setNormalNudgeFactor?: (v: number) => void };
    ccx.setNormalNudgeFactor?.(1e-4);
    this.teleport(spawn.x, spawn.y, spawn.z, yaw);
  }

  /** Riding a vehicle: the body follows the seat with its capsule switched off (no physics step). */
  riding = false;
  ride(x: number, y: number, z: number): void {
    if (!this.riding) { this.riding = true; this.standCol.setEnabled(false); this.crouchCol.setEnabled(false); }
    this.px = this.x; this.py = this.y; this.pz = this.z;
    this.x = x; this.y = y; this.z = z;
    this.vx = this.vy = this.vz = 0;
    this.body.setNextKinematicTranslation({ x, y: y + STAND_CENTER, z });
  }
  /** Steps out of the vehicle at (x, z) on the ground. */
  unride(x: number, z: number, yaw?: number, y = 0.05): void {
    this.riding = false;
    this.standCol.setEnabled(true);
    this.teleport(x, y, z, yaw);
  }

  teleport(x: number, y: number, z: number, yaw?: number): void {
    this.x = this.px = x; this.y = this.py = y; this.z = this.pz = z;
    this.vx = this.vy = this.vz = 0;
    if (yaw !== undefined) this.yaw = yaw;
    this.body.setTranslation({ x, y: y + STAND_CENTER, z }, true);
    this.phys.world.step();
  }

  /** Applies look in radians; called per rendered frame for low latency. */
  applyLook(dYaw: number, dPitch: number): void {
    this.yaw += dYaw;
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2; else if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
    this.pitch = Math.max(-1.53, Math.min(1.53, this.pitch + dPitch));
  }

  private toggleCrouchMode(): boolean {
    const s = this.settings.value.crouchToggle;
    return s === null ? this.input.lastSource === Source.Touch : s;
  }

  private hasHeadroom(): boolean {
    // rays from just above the crouch capsule to standing head height
    const fromY = this.y + PLAYER.crouchHeight - 0.05;
    const len = PLAYER.standHeight - PLAYER.crouchHeight + 0.08;
    const r = PLAYER.radius * 0.7;
    const offs = [0, 0, r, 0, -r, 0, 0, r, 0, -r];
    for (let i = 0; i < offs.length; i += 2) {
      if (this.phys.rayDistance(this.x + offs[i], fromY, this.z + offs[i + 1], 0, 1, 0, len, this.body) >= 0) return false;
    }
    return true;
  }

  private setCrouched(on: boolean): boolean {
    if (on === this.crouched) return true;
    if (!on && !this.hasHeadroom()) return false;
    this.crouched = on;
    this.standCol.setEnabled(!on);
    this.crouchCol.setEnabled(on);
    return true;
  }

  tick(dt: number): void {
    const P = PLAYER;
    const inp = this.input;
    this.px = this.x; this.py = this.y; this.pz = this.z;
    this.prevEye = this.eye;
    this.landedThisTick = false;

    inp.readMove(this.move);
    if (this.frozen) { this.move[0] = 0; this.move[1] = 0; }
    const mx = this.move[0], my = this.move[1];
    // camera looks down -Z at yaw 0
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const fwdX = -sy, fwdZ = -cy, rightX = cy, rightZ = -sy;
    let wishX = rightX * mx + fwdX * my;
    let wishZ = rightZ * mx + fwdZ * my;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1) { wishX /= wishLen; wishZ /= wishLen; }

    if (this.slideCooldown > 0) this.slideCooldown -= dt;
    if (inp.wasPressed('jump') && !this.frozen) this.jumpBuffer = P.jumpBuffer; else if (this.jumpBuffer > 0) this.jumpBuffer -= dt;
    this.coyote = this.grounded ? P.coyote : this.coyote - dt;

    const hSpeed = Math.hypot(this.vx, this.vz);
    const slidePressed = inp.wasPressed('slide');
    const toggleMode = this.toggleCrouchMode();

    // --- slide start
    let startedSlide = false;
    if (slidePressed && this.grounded && !this.sliding && this.slideCooldown <= 0 && hSpeed >= P.slideMinStart) {
      this.sliding = true; startedSlide = true;
      this.slideTime = 0;
      this.slideDirX = this.vx / hSpeed; this.slideDirZ = this.vz / hSpeed;
      this.slideSpeed = Math.min(P.slideMaxSpeed, hSpeed + P.slideBoost);
      this.setCrouched(true);
      if (toggleMode) this.crouchLatched = false;
    }

    // --- crouch intent
    if (toggleMode) {
      if (slidePressed && !startedSlide && !this.sliding) this.crouchLatched = !this.crouchLatched;
    } else {
      this.crouchLatched = inp.isDown('slide');
    }

    // --- sprint (forward-ish, not crouched); sprinting cancels a toggled crouch
    const wantsSprint = inp.isDown('sprint') && my > 0.3 && !this.noSprint;
    if (wantsSprint && this.crouchLatched && toggleMode && !this.sliding) this.crouchLatched = false;

    if (this.sliding) {
      this.slideTime += dt;
      this.slideSpeed *= Math.exp(-P.slideDecay * dt);
      // light steering
      if (wishLen > 0.1) {
        const steer = 2.2 * dt;
        this.slideDirX += wishX * steer; this.slideDirZ += wishZ * steer;
        const l = Math.hypot(this.slideDirX, this.slideDirZ);
        this.slideDirX /= l; this.slideDirZ /= l;
      }
      this.vx = this.slideDirX * this.slideSpeed;
      this.vz = this.slideDirZ * this.slideSpeed;
      const jumpOut = this.jumpBuffer > 0;
      if (this.slideSpeed < P.slideEnd || this.slideTime > P.slideMaxTime || !this.grounded || jumpOut) {
        this.sliding = false;
        this.slideCooldown = P.slideCooldown * this.slideCooldownMul;
      }
    }

    if (!this.sliding) {
      const wantCrouch = this.crouchLatched;
      if (wantCrouch !== this.crouched) this.setCrouched(wantCrouch); // fails silently without headroom
      this.sprinting = wantsSprint && !this.crouched && this.grounded;
      const target = (this.crouched ? P.crouch : (wantsSprint && !this.crouched) ? P.sprint : P.walk) * this.speedMul;
      const tx = wishX * target, tz = wishZ * target;
      if (this.grounded) {
        const accel = wishLen > 0.05 ? P.groundAccel : P.groundDecel;
        approach(this, tx, tz, accel * dt);
      } else {
        // air control: steer toward the wish without bleeding existing momentum
        if (wishLen > 0.05) {
          const cur = Math.hypot(this.vx, this.vz);
          approach(this, tx, tz, P.airAccel * dt);
          const now = Math.hypot(this.vx, this.vz);
          const cap = Math.max(cur, target);
          if (now > cap) { this.vx *= cap / now; this.vz *= cap / now; }
        }
      }
    } else {
      this.sprinting = false;
    }

    // --- jump
    if (this.jumpBuffer > 0 && (this.grounded || this.coyote > 0)) {
      if (this.crouched && !this.sliding) this.setCrouched(false);
      if (!this.crouched || this.sliding) {
        if (this.sliding) { this.sliding = false; this.slideCooldown = P.slideCooldown * this.slideCooldownMul; this.setCrouched(false); }
        this.vy = P.jumpSpeed;
        this.jumpBuffer = 0; this.coyote = 0;
        this.grounded = false;
      }
    }

    // --- gravity
    if (!this.grounded || this.vy > 0) this.vy -= P.gravity * dt;
    else this.vy = -2; // keep contact so snap-to-ground works on slopes and steps
    if (this.vy < -40) this.vy = -40;

    // --- move with collision
    const col = this.crouched ? this.crouchCol : this.standCol;
    this.desired.x = this.vx * dt; this.desired.y = this.vy * dt; this.desired.z = this.vz * dt;
    this.cc.computeColliderMovement(col, this.desired);
    const m = this.cc.computedMovement();
    const wasGrounded = this.grounded;
    this.grounded = this.cc.computedGrounded();
    this.x += m.x; this.y += m.y; this.z += m.z;
    this.tv.x = this.x; this.tv.y = this.y + STAND_CENTER; this.tv.z = this.z;
    this.body.setNextKinematicTranslation(this.tv);

    // velocity follows what actually happened (no speed piling into walls)
    if (dt > 0) {
      this.vx = m.x / dt; this.vz = m.z / dt;
      if (this.desired.y > 0 && m.y < this.desired.y - 1e-4) this.vy = 0; // bonked head
    }
    if (this.grounded) {
      if (!wasGrounded && this.airTime > 0.08) {
        this.landingImpact = Math.max(0, -this.vy);
        this.landedThisTick = true;
      }
      if (this.vy < 0) this.vy = 0;
      this.airTime = 0;
    } else {
      this.airTime += dt;
    }

    // stuck detection for automated play-tests
    if (wishLen > 0.5 && Math.hypot(m.x, m.z) / dt < 0.25) this.stuckTime += dt; else this.stuckTime = 0;

    // eye height eases between stand and crouch
    const targetEye = this.crouched ? P.eyeCrouch : P.eyeStand;
    this.eye += (targetEye - this.eye) * Math.min(1, dt * 14);

    // fell out of the world (should never happen): put back at spawn height
    if (this.y < -10) this.teleport(this.x, 2, this.z);
  }
}

function approach(p: { vx: number; vz: number }, tx: number, tz: number, maxDelta: number): void {
  const dx = tx - p.vx, dz = tz - p.vz;
  const d = Math.hypot(dx, dz);
  if (d <= maxDelta || d < 1e-6) { p.vx = tx; p.vz = tz; return; }
  p.vx += (dx / d) * maxDelta;
  p.vz += (dz / d) * maxDelta;
}
