// Infantry: TROOPER (cover to cover, aim-up then 3-round bursts, falls back when hurt, throws
// grenades with a warning marker), RUSHER (zig-zag sprint, deadly inside 8 m), GUNNER (slow,
// long suppressing bursts announced by a sweeping laser, helmet takes 3 crits before it breaks).
// Animation: motion-captured clips (walk, fire, kneel, death; see mocap.ts) driven by a small
// state machine with 0.2 s cross-fades:
//   MOVING      walk, playback rate locked to the measured ground speed (no foot sliding);
//               sprinting soldiers (cover dashes, RUSHER charges) use the run cycle
//   SHOOTING    standing fire (recoil cycle while a burst is on, held aim pose between)
//   CROUCH_FIRE kneel drop-down (once, held) with the firing torso on top: in low cover, or
//               when hurt below 60% and standing still
//   DEAD        death fall, once, held on the ground; colliders off; body fades after 6 s
// plus a clamped spine aim offset so a soldier visibly points at what he shoots, and the rifle
// is laid along the aim line. Beyond 30 m the rig animates at half rate.
import type { AimPoints } from '../combat/aim-assist';
import * as THREE from 'three';
import type { CoverPoint } from '../world/layout-types';
import type { DamageKind, HitPart, ImpactSurface } from '../combat/types';
import { Enemy, type EnemyHost } from './enemy';
import { clipsFor, createSoldierRig, mocapFor, setFlash, setTell, SOLDIER_HEIGHT, type SoldierRig, type SoldierType } from './soldier-rig';

type AI = 'approach' | 'toCover' | 'cover' | 'aimUp' | 'burst' | 'rush' | 'blastTell' | 'blast' | 'suppressTell' | 'suppress' | 'reposition' | 'dead';

const STATS: Record<SoldierType, { hp: number; run: number; walk: number }> = {
  trooper: { hp: 80, run: 3.9, walk: 1.7 },
  rusher: { hp: 60, run: 7.2, walk: 2.4 },
  gunner: { hp: 350, run: 2.2, walk: 1.6 },
};


/** Animation states in a fixed order (co-op sends the index) and the clip layers each one plays. */
const ANIMS = ['aim', 'shoot', 'walk', 'run', 'kneel_aim', 'kneel_fire', 'death'] as const;
type AnimState = (typeof ANIMS)[number];
const LAYERS: Record<AnimState, string[]> = {
  aim: ['mo_aim'], shoot: ['mo_fire'], walk: ['mo_walk'], run: ['run'],
  kneel_aim: ['mo_kneel_low', 'mo_upper_aim'], kneel_fire: ['mo_kneel_low', 'mo_upper_fire'],
  death: ['mo_death'],
};
/** Cross-fade time between states (no pose snaps). */
const BLEND = 0.2;

export class Soldier extends Enemy {
  readonly type: SoldierType;
  readonly rig: SoldierRig;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private anim: AnimState | '' = '';
  /** Ground speed of mo_walk at playback rate 1, metres per second. */
  private walkSpeed: number;
  private lastX = 0; private lastZ = 0; private moveSpd = 0; private moveDir = 0;
  private bodyYaw = 0;   // lower body turned toward the direction of travel (strafing / backing up)
  private kick = 0;      // flinch when hit (additive on the spine)
  /** Debug / tests: the soldier keeps thinking and shooting but does not move. */
  holdStill = false;
  private ai: AI = 'approach';
  private t = 0;           // time in the current AI state
  private cd = 1 + Math.random() * 1.5; // attack cooldown
  private shots = 0;
  private shotT = 0;
  private hasToken = false;
  private coverP: CoverPoint | null = null;
  private peekX = 0; private peekZ = 0;
  private fellBack = false;
  private grenadeCd = 6 + Math.random() * 6;
  private zig = Math.random() * 10;
  private helmet = 3;
  private hitT = 0;
  private crouch = false;
  private headCol: { setTranslationWrtParent(t: { x: number; y: number; z: number }): void } | null = null;
  private height: number;
  private aimYaw = 0; private aimPitch = 0;
  private knock = { x: 0, z: 0 };
  private headT = { x: 0, y: 0, z: 0.02 };
  private laserSweep = 0;
  private halfAcc = 0;
  private tmpQ = new THREE.Quaternion(); private tmpQ2 = new THREE.Quaternion(); private tmpE = new THREE.Euler(0, 0, 0, 'YXZ');
  private tmpV = new THREE.Vector3();

  constructor(host: EnemyHost, type: SoldierType, x: number, z: number) {
    super(host, STATS[type].hp, x, z);
    this.type = type;
    this.height = SOLDIER_HEIGHT[type];
    this.radius = type === 'gunner' ? 0.5 : 0.4;
    this.rig = createSoldierRig(type, host.ctx.shadows);
    this.object.add(this.rig.mesh);
    // one lightweight mixer per soldier; clips are shared per body proportion
    const mo = mocapFor(this.rig);
    this.walkSpeed = mo.walkSpeed * this.rig.mesh.scale.x;
    this.mixer = new THREE.AnimationMixer(this.rig.mesh);
    const clips: Record<string, THREE.AnimationClip> = { ...mo.clips, run: clipsFor(this.rig).run };
    for (const [n, c] of Object.entries(clips)) {
      const a = this.mixer.clipAction(c);
      if (n === 'mo_death' || n === 'mo_kneel_low') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      else a.setLoop(THREE.LoopRepeat, Infinity);
      this.actions.set(n, a);
    }
    this.lastX = x; this.lastZ = z;
    const { R } = host.ctx.physics;
    const r = this.radius, H = this.height;
    this.addCollider(R.ColliderDesc.capsule(H * 0.5 - r - 0.1, r).setTranslation(0, H * 0.45, 0), 'body');
    const head = this.addCollider(R.ColliderDesc.ball(type === 'gunner' ? 0.17 : 0.15).setTranslation(0, H - 0.17, 0.02), type === 'gunner' ? 'helmet' : 'weak');
    this.headCol = head;
    this.play('aim', 0);
    this.heading = Math.atan2(host.ctx.player.x - x, host.ctx.player.z - z);
    this.ai = type === 'rusher' ? 'rush' : 'approach';
  }

  get aimHeight(): number { return this.crouch ? this.height * 0.62 : this.height; }

  /**
   * Switches animation state: layers that stay (the kneeling legs between aim and fire) keep
   * playing, the others fade out over `fade` while the new ones fade in (a cross-fade).
   */
  private play(name: AnimState, fade = BLEND): void {
    if (this.anim === name) return;
    const keep = new Set(LAYERS[name]);
    const prev = this.anim ? LAYERS[this.anim] : [];
    for (const n of prev) if (!keep.has(n)) { const a = this.actions.get(n)!; if (fade > 0) a.fadeOut(fade); else a.stop(); }
    for (const n of keep) {
      if (prev.includes(n)) continue;
      const a = this.actions.get(n);
      if (!a) continue;
      a.reset();
      a.enabled = true;
      a.setEffectiveTimeScale(1);
      a.setEffectiveWeight(1);
      if (fade > 0) a.fadeIn(fade);
      a.play();
    }
    this.anim = name;
  }

  /** Picks the animation state from what the AI is doing this frame (host and solo). */
  private animState(): void {
    const sp = Math.hypot(this.vx, this.vz);
    const ai = this.ai;
    const shooting = ai === 'burst' || ai === 'suppress' || ai === 'blast';
    // a soldier behind a low wall has to stand up to shoot over it
    const overWall = (ai === 'aimUp' || ai === 'burst') && this.coverP?.h === 'low';
    const lowCover = ai === 'cover' && this.coverP?.h === 'low';
    const hurt = this.hp < this.maxHp * 0.6;
    const still = sp < 0.35;
    this.crouch = still && !overWall && (lowCover || hurt);
    if (this.crouch) this.play(shooting ? 'kneel_fire' : 'kneel_aim');
    else if (!still) this.play(sp > this.walkSpeed * 2.4 ? 'run' : 'walk', ai === 'rush' || ai === 'toCover' ? 0.15 : BLEND);
    else this.play(shooting ? 'shoot' : 'aim');
  }

  // ---------------------------------------------------------------- AI

  update(dt: number): void {
    const p = this.tgt;
    this.flash = Math.max(0, this.flash - dt);
    if (!this.alive) {
      this.deadTime += dt;
      this.x += this.knock.x * dt; this.z += this.knock.z * dt;
      this.knock.x *= 1 - dt * 3; this.knock.z *= 1 - dt * 3;
      return;
    }
    this.perceive(dt, this.aimHeight - 0.15);
    this.t += dt;
    this.cd -= dt;
    this.grenadeCd -= dt;
    this.hitT -= dt;
    const tgtX = this.sees ? p.x : this.knownX, tgtZ = this.sees ? p.z : this.knownZ;
    if (!this.aware) { this.knownX = p.x; this.knownZ = p.z; this.aware = true; } // spawned to attack: they know where the base is

    switch (this.type) {
      case 'trooper': this.trooper(dt, tgtX, tgtZ); break;
      case 'rusher': this.rusher(dt); break;
      case 'gunner': this.gunner(dt, tgtX, tgtZ); break;
    }
    if (this.holdStill) { this.vx = 0; this.vz = 0; }   // tests: keep the AI, stop the feet
    if (this.alive) this.animState();
    // aim offset toward the player (spine)
    const dx = p.x - this.x, dz = p.z - this.z;
    let yaw = Math.atan2(dx, dz) - this.heading;
    while (yaw > Math.PI) yaw -= Math.PI * 2;
    while (yaw < -Math.PI) yaw += Math.PI * 2;
    const pitch = Math.atan2(p.y + 1.1 - (this.y + this.aimHeight * 0.8), Math.hypot(dx, dz));
    const engaged = this.ai !== 'toCover' && this.ai !== 'rush' || this.dist < 12;
    this.aimYaw += ((engaged ? THREE.MathUtils.clamp(yaw, -0.9, 0.9) : 0) - this.aimYaw) * Math.min(1, dt * 6);
    this.aimPitch += ((engaged ? THREE.MathUtils.clamp(pitch, -0.6, 0.6) : 0) - this.aimPitch) * Math.min(1, dt * 6);
    if (this.headCol) { this.placeHead(); this.headCol.setTranslationWrtParent(this.headT); }
    this.syncBody();
  }

  /** Headshot ball on the animated head (crouch, lean, flinch), in the body's local frame. */
  private placeHead(): void {
    const head = this.rig.bones.get('Head')!;
    if (this.t < 0.15 && this.anim === 'aim' || !head.parent) { this.headT.x = 0; this.headT.y = this.aimHeight - 0.17; this.headT.z = 0.02; return; }
    head.localToWorld(this.tmpV.set(0, 0.085, 0.02)); // skull centre above the head joint (matrices from the last drawn frame)
    const dx = this.tmpV.x - this.x, dy = this.tmpV.y - this.y, dz = this.tmpV.z - this.z;
    const c = Math.cos(this.heading), s = Math.sin(this.heading);
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    // stay sane if a pose ever throws the bone far off (never leave the body capsule's reach)
    if (Math.abs(lx) > 0.8 || Math.abs(lz) > 0.8 || dy < 0.3 || dy > this.height + 0.3) { this.headT.x = 0; this.headT.y = this.aimHeight - 0.17; this.headT.z = 0.02; return; }
    this.headT.x = lx; this.headT.y = dy; this.headT.z = lz;
  }

  private releaseToken(): void { if (this.hasToken) { this.host.ctx.tokens.release(this); this.hasToken = false; } }

  private set(ai: AI): void { this.ai = ai; this.t = 0; }

  /** Movement animation is chosen in animState() from the actual velocity (kept as a hook for the AI states). */
  private moveAnim(_running: boolean): void { /* see animState */ }

  private trooper(dt: number, tx: number, tz: number): void {
    const c = this.host.ctx;
    switch (this.ai) {
      case 'approach': {
        if (this.t > 0.4 || !this.coverP) {
          const idx = this.pickCover(tx, tz, this.fellBack ? 22 : 12, this.fellBack ? 36 : 28);
          if (idx >= 0) { this.takeCover(idx); this.set('toCover'); break; }
        }
        // no cover: advance while firing
        this.crouch = false;
        if (this.dist > 16) this.navTo(tx, tz, STATS.trooper.walk + 0.6, dt); else this.steer(0, 0, 0, dt);
        this.faceTo(tx, tz, 4, dt);
        this.moveAnim(false);
        if (this.cd <= 0 && this.sees) this.tryAttack('aimUp');
        break;
      }
      case 'toCover': {
        const cp = this.coverP!;
        this.crouch = false;
        const arrived = this.navTo(cp.x, cp.z, STATS.trooper.run, dt);
        this.faceTo(this.x + this.vx, this.z + this.vz, 6, dt);
        this.moveAnim(true);
        if (arrived || Math.hypot(cp.x - this.x, cp.z - this.z) < 0.8) { this.set('cover'); }
        if (this.t > 12) this.set('approach');
        break;
      }
      case 'cover': {
        const cp = this.coverP!;
        this.steer(cp.x - this.x, cp.z - this.z, 1, dt);
        this.crouch = cp.h === 'low';
        this.faceTo(this.x + cp.fx, this.z + cp.fz, 5, dt);
        this.moveAnim(false);
        // the player flanked this cover: find another
        const tpx = this.tgt.x - cp.x, tpz = this.tgt.z - cp.z;
        const dp = (tpx * cp.fx + tpz * cp.fz) / (Math.hypot(tpx, tpz) || 1);
        if (dp < 0.1 || this.dist < 5) { this.set('approach'); this.host.releaseCover(this); break; }
        if (this.cd <= 0) this.tryAttack('aimUp');
        if (!this.sees && this.grenadeCd <= 0 && this.dist > 8 && this.dist < 26 && c.time - this.lastSeen > 2.5 && c.time - this.lastSeen < 12) this.throwGrenade();
        break;
      }
      case 'aimUp': {
        // tell: stand up / lean out and raise the rifle, visor flares
        this.crouch = false;
        if (this.coverP?.h === 'high') this.steer(this.peekX - this.x, this.peekZ - this.z, 2.5, dt); else this.steer(0, 0, 0, dt);
        this.faceTo(this.tgt.x, this.tgt.z, 8, dt);
        if (this.t > 0.6) { this.shots = 3; this.shotT = 0; this.set('burst'); }
        break;
      }
      case 'burst': {
        this.faceTo(this.tgt.x, this.tgt.z, 8, dt);
        this.steer(0, 0, 0, dt);
        this.shotT -= dt;
        if (this.shotT <= 0 && this.shots > 0) {
          this.shotT = 0.1;
          this.shots--;
          this.fire(0.035 + this.dist * 0.0012, 7, 'enemy_rifle');
        }
        if (this.shots === 0 && this.t > 0.45) {
          this.releaseToken();
          this.cd = 1.8 + Math.random() * 1.6;
          this.set(this.coverP ? 'cover' : 'approach');
        }
        break;
      }
      default: this.set('approach');
    }
  }

  private rusher(dt: number): void {
    const c = this.host.ctx, p = this.tgt;
    switch (this.ai) {
      case 'rush': {
        this.crouch = false;
        this.zig += dt * 2.6;
        // flow field toward the player, bent left/right in a zig-zag
        const f = this.scratch;
        let dx = p.x - this.x, dz = p.z - this.z;
        if (this.dist > 4 && this.host.flowAt(this.x, this.z, f)) { dx = f[0]; dz = f[1]; }
        const l = Math.hypot(dx, dz) || 1;
        const a = Math.sin(this.zig) * (this.dist > 9 ? 0.75 : 0.25);
        const ca = Math.cos(a), sa = Math.sin(a);
        const zx = (dx * ca - dz * sa) / l, zz = (dx * sa + dz * ca) / l;
        if (this.dist > 3.5) this.steer(zx * 10, zz * 10, STATS.rusher.run, dt); else this.steer(0, 0, 0, dt);
        this.faceTo(this.x + this.vx, this.z + this.vz, 9, dt);
        this.moveAnim(true);
        if (this.dist < 8 && this.sees && this.cd <= 0) this.tryAttack('blastTell');
        break;
      }
      case 'blastTell': {
        this.steer(0, 0, 0, dt);
        this.faceTo(p.x, p.z, 10, dt);
        if (this.t > 0.38) this.set('blast');
        break;
      }
      case 'blast': {
        // 6 pellets: deadly inside 8 m, weak beyond
        const m = this.rig.muzzle.getWorldPosition(this.tmpV);
        const fall = this.dist <= 6 ? 1 : this.dist >= 13 ? 0.2 : 1 - ((this.dist - 6) / 7) * 0.8;
        for (let i = 0; i < 6; i++) this.shootAtPlayer(m.x, m.y, m.z, 0.09, 7 * fall, i < 2);
        c.fx.muzzle(m.x, m.y, m.z, Math.sin(this.heading), 0, Math.cos(this.heading), 1.4);
        c.audio.play('enemy_shotgun', 'enemies', 1, 1, m.x, m.y, m.z);
        this.releaseToken();
        this.cd = 1.3 + Math.random() * 0.8;
        this.set('reposition');
        break;
      }
      case 'reposition': {
        // back off and circle before the next pass
        const side = Math.sin(this.zig) > 0 ? 1 : -1;
        const dx = this.x - p.x, dz = this.z - p.z, l = Math.hypot(dx, dz) || 1;
        this.steer((dx / l) * 0.6 + (-dz / l) * side, (dz / l) * 0.6 + (dx / l) * side, 4.5, dt);
        this.faceTo(p.x, p.z, 6, dt);
        this.moveAnim(false);
        if (this.t > 1.1) this.set('rush');
        break;
      }
      default: this.set('rush');
    }
  }

  private gunner(dt: number, tx: number, tz: number): void {
    const p = this.tgt;
    switch (this.ai) {
      case 'approach': {
        this.crouch = false;
        if (this.dist > 18 || !this.sees) this.navTo(tx, tz, STATS.gunner.walk, dt);
        else if (this.dist < 10) this.steer(this.x - p.x, this.z - p.z, STATS.gunner.walk, dt);
        else this.steer(0, 0, 0, dt);
        this.faceTo(tx, tz, 2.2, dt);
        this.moveAnim(false);
        if (this.cd <= 0 && this.sees && this.dist < 40) this.tryAttack('suppressTell');
        break;
      }
      case 'suppressTell': {
        // sweeping laser converging on the player
        this.steer(0, 0, 0, dt);
        this.faceTo(p.x, p.z, 2.5, dt);
        this.laserSweep = 1 - this.t / 1.0;
        this.drawLaser(this.laserSweep);
        if (this.t > 1.0) { this.shotT = 0; this.set('suppress'); }
        break;
      }
      case 'suppress': {
        this.steer(0, 0, 0, dt);
        this.faceTo(p.x, p.z, 1.6, dt);
        this.drawLaser(0);
        this.shotT -= dt;
        if (this.shotT <= 0) { this.shotT = 1 / 11; this.fire(0.05 + this.dist * 0.001, 5, 'lmg'); }
        if (this.t > 2.6) { this.releaseToken(); this.cd = 2.6 + Math.random() * 1.5; this.set('approach'); }
        break;
      }
      default: this.set('approach');
    }
  }

  private drawLaser(sweep: number): void {
    const c = this.host.ctx, p = this.tgt;
    const m = this.rig.muzzle.getWorldPosition(this.tmpV);
    const side = Math.sin(this.t * 7) * sweep * 4;
    const rx = Math.cos(this.heading), rz = -Math.sin(this.heading);
    const ex = p.x + rx * side, ey = p.y + 1.1 + sweep * 0.6, ez = p.z + rz * side;
    const dx = ex - m.x, dy = ey - m.y, dz = ez - m.z, l = Math.hypot(dx, dy, dz);
    const hit = c.physics.rayDistance(m.x, m.y, m.z, dx / l, dy / l, dz / l, l + 20, this.body, 0x0001 | 0x0004);
    const len = hit >= 0 ? hit : l + 20;
    c.fx.laser(this.slot(), m.x, m.y, m.z, m.x + (dx / l) * len, m.y + (dy / l) * len, m.z + (dz / l) * len, 1 - sweep * 0.6);
  }
  private slot(): number { return Math.max(0, this.host.enemies.indexOf(this)) % 6; }

  private tryAttack(next: AI): void {
    if (!this.host.ctx.tokens.request(this)) { this.cd = 0.4 + Math.random() * 0.5; return; }
    this.hasToken = true;
    if (next === 'aimUp' && this.coverP?.h === 'high') {
      // lean out to the side that has a line of fire
      const cp = this.coverP;
      for (const s of [1, -1]) {
        const lx = cp.x + -cp.fz * 0.9 * s, lz = cp.z + cp.fx * 0.9 * s;
        if (this.host.ctx.nav.isWalkable(lx, lz) && this.clearShot(lx, this.height - 0.2, lz)) { this.peekX = lx; this.peekZ = lz; break; }
        this.peekX = cp.x; this.peekZ = cp.z;
      }
    }
    if (next === 'aimUp' && !this.clearShot(this.coverP?.h === 'high' ? this.peekX : this.x, this.height - 0.2, this.coverP?.h === 'high' ? this.peekZ : this.z)) {
      this.releaseToken(); this.cd = 1 + Math.random(); return;
    }
    this.host.ctx.audio.play('beep', 'enemies', 0.35, this.type === 'rusher' ? 1.3 : 1, this.x, this.aimHeight, this.z);
    if (this.type === 'gunner') this.host.ctx.audio.play('laser', 'enemies', 0.5, 1, this.x, this.aimHeight, this.z);
    this.set(next);
  }

  private fire(spread: number, dmg: number, sound: 'enemy_rifle' | 'lmg'): void {
    const c = this.host.ctx;
    const m = this.rig.muzzle.getWorldPosition(this.tmpV);
    this.shootAtPlayer(m.x, m.y, m.z, spread, dmg, true);
    c.fx.muzzle(m.x, m.y, m.z, Math.sin(this.heading), 0, Math.cos(this.heading), 0.8);
    c.audio.play(sound, 'enemies', 0.85, 1, m.x, m.y, m.z);
  }

  private throwGrenade(): void {
    const c = this.host.ctx;
    this.grenadeCd = 14 + Math.random() * 8;
    const tx = this.knownX + (Math.random() - 0.5) * 2, tz = this.knownZ + (Math.random() - 0.5) * 2;
    const ox = this.x, oy = this.y + this.height, oz = this.z;
    const T = 1.25, g = 20;
    const vx = (tx - ox) / T, vz = (tz - oz) / T, vy = (0.2 - oy + 0.5 * g * T * T) / T;
    c.proj.throwGrenade(ox, oy, oz, vx, vy, vz, false, 2.3);
    this.kick = 0.6; // throwing jerk
  }

  /** Scores cover points: in range of the target, facing it, free, not too far to walk. */
  private pickCover(tx: number, tz: number, minD: number, maxD: number): number {
    const pts = this.host.ctx.layout.coverPoints;
    let best = -1, bestS = -Infinity;
    const n = pts.length;
    const start = Math.floor(Math.random() * n);
    for (let k = 0; k < n; k += 2) {
      const i = (start + k) % n;
      const cp = pts[i];
      const dx = tx - cp.x, dz = tz - cp.z, d = Math.hypot(dx, dz);
      if (d < minD || d > maxD) continue;
      const face = (dx * cp.fx + dz * cp.fz) / d;
      if (face < 0.55) continue;
      if (this.host.coverTaken(i, this)) continue;
      const walk = Math.hypot(cp.x - this.x, cp.z - this.z);
      const s = face * 6 - walk * 0.25 - Math.abs(d - (minD + maxD) / 2) * 0.15 + (cp.h === 'low' ? 0.5 : 0);
      if (s > bestS) { bestS = s; best = i; }
    }
    return best;
  }

  private takeCover(idx: number): void {
    this.host.releaseCover(this);
    if (this.host.claimCover(this, idx)) { this.coverP = this.host.ctx.layout.coverPoints[idx]; }
  }

  // ---------------------------------------------------------------- damage

  protected partMultiplier(part: HitPart): { mul: number; crit: boolean; blocked: boolean; surface: ImpactSurface } {
    if (part === 'helmet') {
      // GUNNER helmet: three critical hits ping off before it breaks
      this.helmet--;
      this.host.ctx.audio.play('helmet_ping', 'enemies', 0.8, 1, this.x, this.aimHeight, this.z);
      if (this.helmet <= 0) {
        this.host.ctx.hits.setPart(this.colliders[1].handle, 'weak');
        this.host.ctx.fx.shatter(this.x, this.y + this.aimHeight - 0.1, this.z);
        this.host.ctx.audio.play('armour_break', 'enemies', 0.9, 1, this.x, this.aimHeight, this.z);
      }
      return { mul: 1, crit: false, blocked: false, surface: 'metal' };
    }
    if (part === 'weak') return { mul: 2, crit: true, blocked: false, surface: 'crit' };
    return { mul: this.type === 'gunner' ? 0.8 : 1, crit: false, blocked: false, surface: 'armour' };
  }

  protected onHurt(_a: number, kind: DamageKind): void {
    this.knownX = this.tgt.x; this.knownZ = this.tgt.z;
    if (this.hitT <= 0 && this.ai !== 'burst' && this.ai !== 'suppress' && this.ai !== 'blast') {
      this.hitT = 0.8;
      this.kick = 1; // flinch: an additive spine jerk over whatever is playing
    }
    if (kind === 'explosion') this.vx *= 0.2;
    // TROOPER takes cover when hit in the open, and ducks back down when hit while peeking
    if (this.type === 'trooper' && this.hp > 0) {
      if (this.ai === 'approach') {
        const idx = this.pickCover(this.tgt.x, this.tgt.z, 10, 26);
        if (idx >= 0) { this.releaseToken(); this.takeCover(idx); this.set('toCover'); }
      } else if (this.ai === 'aimUp' && this.coverP) {
        this.releaseToken(); this.cd = 0.8 + Math.random() * 0.8; this.set('cover');
      }
    }
    // TROOPER falls back once when badly hurt
    if (this.type === 'trooper' && !this.fellBack && this.hp < this.maxHp * 0.4 && this.hp > 0) {
      this.fellBack = true;
      this.releaseToken();
      const idx = this.pickCover(this.tgt.x, this.tgt.z, 20, 36);
      if (idx >= 0) { this.takeCover(idx); this.set('toCover'); }
    }
  }

  protected die(kind: DamageKind, dx: number, dz: number): void {
    this.releaseToken();
    this.host.releaseCover(this);
    this.set('dead');
    this.dropColliders();                 // no more hits, no more blocking
    this.vx = 0; this.vz = 0;             // stop where he stands (a blast still throws him, below)
    this.crouch = false;
    this.play('death', 0.15);             // every other layer fades out under the fall
    // fall away from the shot / blast
    this.heading = Math.atan2(-dx, -dz);
    if (kind === 'explosion') { this.knock.x = dx * 7; this.knock.z = dz * 7; }
    setTell(this.rig.material, 0);
    this.host.ctx.fx.shatter(this.x, this.y + this.height * 0.6, this.z);
  }

  // ---------------------------------------------------------------- visuals

  render(dt: number, far: boolean, frame: number): void {
    const o = this.object;
    o.position.set(this.x, this.y, this.z);
    o.rotation.y = this.heading;
    // half-rate animation beyond 30 m
    // measured ground speed and direction (works for co-op puppets too, which have no velocity)
    if (dt > 0) {
      const mx = (this.x - this.lastX) / dt, mz = (this.z - this.lastZ) / dt;
      const k = Math.min(1, dt * 8);
      this.moveSpd += (Math.min(12, Math.hypot(mx, mz)) - this.moveSpd) * k;
      if (Math.hypot(mx, mz) > 0.2) this.moveDir = Math.atan2(mx, mz);
    }
    this.lastX = this.x; this.lastZ = this.z;
    // walking / running: playback rate follows the real speed so the feet stay planted; the
    // legs turn toward the direction of travel (up to ~60 deg) and walk backwards when backing up
    let yawTarget = 0;
    const moving = this.anim === 'walk' || this.anim === 'run';
    if (moving && this.alive) {
      let rel = this.moveDir - this.heading;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      const back = Math.abs(rel) > 1.9;
      if (back) { rel += rel > 0 ? -Math.PI : Math.PI; }
      yawTarget = THREE.MathUtils.clamp(rel, -1.05, 1.05);
      const a = this.actions.get(this.anim === 'walk' ? 'mo_walk' : 'run')!;
      const rate = this.anim === 'walk' ? THREE.MathUtils.clamp(this.moveSpd / this.walkSpeed, 0.35, 2.6) : THREE.MathUtils.clamp(this.moveSpd / 5, 0.7, 1.5);
      a.setEffectiveTimeScale(back ? -rate : rate);
    }
    this.bodyYaw += (yawTarget - this.bodyYaw) * Math.min(1, dt * 8);
    this.rig.mesh.rotation.y = this.bodyYaw;
    this.kick = Math.max(0, this.kick - dt * 4);
    this.halfAcc += dt;
    if (far && (frame & 1) === 1 && this.alive) return;
    this.mixer.update(this.halfAcc);
    this.halfAcc = 0;
    if (this.alive) {
      // aim offset on the chest (minus the legs' turn), plus the hit flinch
      const spine = this.rig.bones.get('Spine1')!;
      this.tmpE.set(-this.aimPitch - this.kick * 0.3, (this.aimYaw - this.bodyYaw) * 0.8, this.kick * 0.12, 'YXZ');
      this.tmpQ.setFromEuler(this.tmpE);
      spine.quaternion.multiply(this.tmpQ);
      // the rifle stays in the right hand and lies along the aim line (heading + aim offset)
      o.updateMatrixWorld(true);
      const hand = this.rig.bones.get('RightHand')!;
      hand.getWorldQuaternion(this.tmpQ2).invert();
      this.tmpE.set(-this.aimPitch, this.heading + this.aimYaw, 0, 'YXZ');
      this.tmpQ.setFromEuler(this.tmpE);
      this.rig.weapon.quaternion.copy(this.tmpQ2.multiply(this.tmpQ));
      this.rig.weapon.position.set(0, -0.03, 0.02);
    }
    // tells and hit flash
    const tell = this.ai === 'aimUp' || this.ai === 'blastTell' || this.ai === 'suppressTell' ? 0.6 + 0.4 * Math.sin(performance.now() * 0.03) : (this.type === 'gunner' && this.helmet <= 0 ? 0.4 : 0);
    setTell(this.rig.material, this.alive ? tell : 0);
    setFlash(this.rig.material, this.flash > 0 ? 0.35 : 0);
    // bodies fade after 6 s
    if (!this.alive && this.deadTime > 6) {
      const m = this.rig.material;
      if (!m.transparent) { m.transparent = true; m.needsUpdate = true; }
      m.opacity = Math.max(0, 1 - (this.deadTime - 6));
      this.rig.weapon.visible = m.opacity > 0.3;
    }
  }

  netState(): number[] {
    return [this.anim ? ANIMS.indexOf(this.anim) : 0, +this.aimYaw.toFixed(2), +this.aimPitch.toFixed(2), this.crouch ? 1 : 0];
  }
  applyNetState(s: number[]): void {
    const a = ANIMS[s[0]];
    if (a && this.alive) this.play(a);
    this.aimYaw = s[1] ?? 0; this.aimPitch = s[2] ?? 0; this.crouch = s[3] === 1;
  }

  aimPoints(out: AimPoints): void {
    out.add(this.x, this.y + this.aimHeight * 0.62, this.z, false);
    out.add(this.x, this.y + this.aimHeight - 0.17, this.z, true);
  }

  /** Debug / tests: animation state, walk playback rate vs. speed, grounding, colliders. */
  debugAnim(): Record<string, unknown> {
    const fl = this.rig.bones.get('LeftFoot')!.getWorldPosition(this.tmpV).y, fr = this.rig.bones.get('RightFoot')!.getWorldPosition(this.tmpV).y;
    const hips = this.rig.bones.get('Hips')!.getWorldPosition(this.tmpV).y;
    return {
      type: this.type, held: this.holdStill, ai: this.ai, state: this.anim, crouch: this.crouch, alive: this.alive, hp: Math.round(this.hp),
      speed: +this.moveSpd.toFixed(2), walkRate: +this.actions.get('mo_walk')!.getEffectiveTimeScale().toFixed(2), walkSpeed: +this.walkSpeed.toFixed(2),
      feet: +(Math.min(fl, fr) - this.y).toFixed(3), hips: +(hips - this.y).toFixed(3), colliders: this.colliders.length, deadTime: +this.deadTime.toFixed(1),
    };
  }

  get finished(): boolean { return !this.alive && this.deadTime > 7.1; }
}
