// Aircraft the player flies (large map): the Z-10 attack helicopter (beside the warehouses) and an
// F-15 at the head of the airbase runway. Arcade handling, made for a phone:
//  - helicopter: GAS climbs, BRAKE descends, the steer buttons / A-D turn, a finger drag (or the mouse)
//    tilts the nose: nose down flies forward. FIRE: 30 mm chin gun. ROCKET: unguided rockets.
//  - jet: GAS / BRAKE (W-S) set the throttle; take-off above 62 m/s with the nose up; steer banks and
//    turns; the drag pitches. FIRE: 20 mm cannon. ROCKET: a bomb (falls along the jet's path).
// Hitting the ground or a building too fast is a crash (the pilot dies: respawn in a battle).
// The airspace reaches past the map's wall: ±1300 m, ceiling 900 m.
import * as THREE from 'three';
import type { CombatCtx } from '../combat/context';
import type { EnemyManager } from '../director/enemy-manager';
import type { Enemy } from '../enemies/enemy';
import type { AudioMixer, LoopHandle } from '../audio/audio';
import { cloneModel } from '../world/models';
import { GROUP_WORLD } from '../world/physics';

export type AirKind = 'heli' | 'jet';
export interface AirInput { climb: number; turn: number; fwd: number; fire: boolean; alt: boolean; lookX: number; lookY: number }

const BOUND = 1300, CEIL = 900;
const SPEC = {
  heli: { model: 'p2_z10' as const, gear: 0.1, reach: 7, maxH: 62, accel: 1.1, climb: 11, turn: 1.25, cam: [17, 5.5] as [number, number] },
  jet: { model: 'p2_f15' as const, gear: 0.05, reach: 10, maxSpeed: 260, takeoff: 62, turn: 0.85, cam: [26, 7] as [number, number] },
};

export class Aircraft {
  x: number; y: number; z: number;
  yaw: number; pitch = 0; roll = 0;
  vx = 0; vy = 0; vz = 0;
  /** Jet: speed along the nose and the throttle setting (0..1). */
  speed = 0; throttle = 0;
  readonly obj = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private rotor: THREE.Mesh | null = null;
  alive = true;
  wreckT = 0;
  constructor(readonly kind: AirKind, readonly hx: number, readonly hz: number, readonly hyaw: number) {
    this.x = hx; this.z = hz; this.yaw = hyaw; this.y = SPEC[kind].gear;
    this.model = cloneModel(SPEC[kind].model);
    if (this.model) {
      this.model.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      this.obj.add(this.model);
    } else {
      this.obj.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 9), new THREE.MeshStandardMaterial({ color: 0x6b7560 })));
    }
    if (kind === 'heli') {
      // a blurred rotor disc over the cabin (the model's blades stay still)
      const box = new THREE.Box3().setFromObject(this.obj);
      this.rotor = new THREE.Mesh(new THREE.CircleGeometry(6.6, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide }));
      this.rotor.position.y = box.max.y + 0.15;
      this.obj.add(this.rotor);
    }
    this.obj.name = `air_${kind}`;
    this.place();
  }
  get grounded(): boolean { return this.y <= SPEC[this.kind].gear + 0.3; }
  get groundSpeed(): number { return Math.hypot(this.vx, this.vz); }
  /** Nose direction. */
  fwd(out: THREE.Vector3): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    return out.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }
  place(): void {
    this.obj.position.set(this.x, this.y, this.z);
    this.obj.rotation.set(0, 0, 0);
    this.obj.rotateY(this.yaw);
    this.obj.rotateX(-this.pitch);
    this.obj.rotateZ(this.roll);
  }
  reset(): void {
    this.x = this.hx; this.z = this.hz; this.yaw = this.hyaw; this.y = SPEC[this.kind].gear;
    this.pitch = this.roll = this.vx = this.vy = this.vz = this.speed = this.throttle = 0;
    this.alive = true; this.wreckT = 0; this.obj.visible = true;
    this.place();
  }
  spinRotor(dt: number, on: boolean): void {
    if (!this.rotor) return;
    const m = this.rotor.material as THREE.MeshBasicMaterial;
    m.opacity += ((on ? 0.28 : 0) - m.opacity) * Math.min(1, dt * 2);
    this.rotor.rotation.y += dt * 30;
  }
}

export class AirWing {
  readonly root = new THREE.Group();
  readonly list: Aircraft[] = [];
  mine: Aircraft | null = null;
  /** Counters for tests. */
  stats = { shots: 0, hits: 0, rockets: 0, bombs: 0, crashes: 0, maxAlt: 0, flown: 0 };
  onCrash: () => void = () => {};
  private loop: LoopHandle | null = null;
  private cd = 0; private altCd = 0;
  private pend: { x: number; y: number; z: number; t: number; r: number; d: number }[] = [];
  private v = new THREE.Vector3(); private w = new THREE.Vector3();
  private camPos = new THREE.Vector3(); private camInit = false;

  constructor(private ctx: CombatCtx, private enemies: EnemyManager, private audio: AudioMixer) {
    this.root.name = 'air_wing';
    ctx.scene.add(this.root);
  }

  get built(): boolean { return this.list.length > 0; }

  /** The two flyable aircraft (after the large map's models have loaded). */
  build(): void {
    if (this.list.length) return;
    for (const [k, x, z, yaw] of [['heli', -303, 0, Math.PI / 2], ['jet', -705, -520, Math.PI / 2]] as const) {
      const a = new Aircraft(k, x, z, yaw);
      this.list.push(a);
      this.root.add(a.obj);
    }
  }
  setActive(on: boolean): void { this.root.visible = on; if (!on) this.leaveNow(); }

  nearest(px: number, pz: number): Aircraft | null {
    let best: Aircraft | null = null, bd = Infinity;
    for (const a of this.list) {
      if (!a.alive || !a.grounded) continue;
      const d = Math.hypot(a.x - px, a.z - pz);
      if (d < SPEC[a.kind].reach && d < bd) { bd = d; best = a; }
    }
    return best;
  }

  enter(a: Aircraft): void {
    this.mine = a; this.camInit = false;
    this.loop?.stop();
    this.loop = this.audio.loop(a.kind === 'heli' ? 'rotor' : 'jet_idle', 'engine', 0.6);
  }
  /** Out of the aircraft: only on the ground and nearly stopped. Returns where the pilot stands, or null. */
  exit(): { x: number; z: number; yaw: number } | null {
    const a = this.mine;
    if (!a) return null;
    if (!a.grounded || a.groundSpeed > 3 || a.speed > 3) return null;
    this.leaveNow();
    const side = a.yaw + Math.PI / 2;
    return { x: a.x + Math.sin(side) * (a.kind === 'jet' ? 5 : 4), z: a.z + Math.cos(side) * (a.kind === 'jet' ? 5 : 4), yaw: a.yaw };
  }
  leaveNow(): void { this.mine = null; this.loop?.stop(); this.loop = null; }

  /** Every aircraft back where it was parked (mission restart). */
  reset(): void { this.leaveNow(); for (const a of this.list) a.reset(); this.pend = []; }

  /** Per tick. */
  update(dt: number, inp: AirInput | null): void {
    for (const a of this.list) {
      if (!a.alive) {
        a.wreckT += dt;
        if (a.wreckT > 8) a.reset();
        continue;
      }
      if (a === this.mine && inp) this.fly(a, dt, inp);
      else if (!a.grounded) this.fly(a, dt, { climb: -0.6, turn: 0, fwd: 0, fire: false, alt: false, lookX: 0, lookY: 0 });   // pilotless: it sinks
      a.spinRotor(dt, a === this.mine || !a.grounded);
      a.place();
    }
    // rockets and bombs in flight
    for (let i = this.pend.length - 1; i >= 0; i--) {
      const p = this.pend[i];
      p.t -= dt;
      if (p.t > 0) continue;
      this.pend.splice(i, 1);
      this.ctx.fx.explosion(p.x, p.y + 0.5, p.z, p.r / 4);
      this.audio.play('explosion_big', 'world', 1, 1, p.x, p.y, p.z);
      this.ctx.explode(p.x, p.y + 0.5, p.z, p.r, p.d, true, p.r / 4);
    }
  }

  private fly(a: Aircraft, dt: number, inp: AirInput): void {
    const S = SPEC[a.kind];
    const mine = a === this.mine;
    if (a.kind === 'heli') {
      const H = SPEC.heli;
      // look left / right turns it (like looking around), the steer buttons / A-D too
      a.yaw += inp.lookX - inp.turn * H.turn * dt * (a.grounded ? 0.6 : 1);
      // the nose follows the look (up / down) and W / S: nose down flies forward; it stays where it is put
      a.pitch = THREE.MathUtils.clamp(a.pitch + inp.lookY * 0.8 - inp.fwd * dt * 0.8, -0.42, 0.26);
      if (a.grounded && inp.climb <= 0) a.pitch *= 0.9;
      // horizontal: nose down = forward
      const push = -a.pitch * 70 * H.accel;
      const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
      if (!a.grounded) { a.vx += fx * push * dt; a.vz += fz * push * dt; }
      a.vx *= Math.max(0, 1 - dt * 0.55); a.vz *= Math.max(0, 1 - dt * 0.55);
      const hs = Math.hypot(a.vx, a.vz); if (hs > H.maxH) { a.vx *= H.maxH / hs; a.vz *= H.maxH / hs; }
      a.vy += ((inp.climb * H.climb) - a.vy) * Math.min(1, dt * 2.2);
      // landing assist: the descent slows near the ground (a crash needs a real dive)
      if (a.y < 10 && a.vy < -3.5 && a.pitch > -0.3) a.vy = Math.max(a.vy, -3.5 - (a.y / 10) * 4);
      a.roll += ((-inp.turn * 0.25) - a.roll) * Math.min(1, dt * 3);
    } else {
      const J = SPEC.jet;
      a.throttle = THREE.MathUtils.clamp(a.throttle + inp.climb * dt * 0.45, 0, 1);
      const want = a.throttle * J.maxSpeed;
      a.speed += (want - a.speed) * Math.min(1, dt * (want > a.speed ? 0.22 : 0.35));
      const flying = !a.grounded || a.speed > J.takeoff;
      // roll from the steer input; the bank turns the jet
      a.roll += ((-inp.turn * 1.0 + THREE.MathUtils.clamp(inp.lookX * 25, -1, 1)) - a.roll) * Math.min(1, dt * 2.5);
      if (flying) {
        a.yaw += inp.lookX * 0.4;
        a.pitch = THREE.MathUtils.clamp(a.pitch + inp.lookY * 0.9, -0.9, 0.9);
        a.yaw += Math.sin(-a.roll) * J.turn * dt * Math.min(1, a.speed / 120) * -1;
      } else {
        a.pitch = Math.max(0, a.pitch - dt * 0.5);
        a.yaw -= inp.turn * 0.35 * dt * Math.min(1, a.speed / 15);
        a.roll *= 0.8;
      }
      // below take-off speed in the air the nose drops and it sinks
      if (!a.grounded && a.speed < J.takeoff) { a.pitch -= dt * 0.25; a.vy = Math.min(a.vy, -((J.takeoff - a.speed) * 0.25)); }
      // on the ground with the nose pushed into it at speed: a crash
      if (a.grounded && a.pitch < -0.25 && a.speed > 40) { this.crash(a); return; }
      const f = a.fwd(this.v);
      a.vx = f.x * a.speed; a.vz = f.z * a.speed;
      if (a.grounded && a.pitch <= 0.02) a.vy = 0; else a.vy = f.y * a.speed + (a.speed < J.takeoff && !a.grounded ? -6 : 0);
    }
    // move, with a crash check along the way
    const wasUp = a.y > S.gear + 0.01;
    const len = Math.hypot(a.vx, a.vy, a.vz) * dt;
    if (len > 0.001) {
      let hit = this.ctx.physics.rayDistance(a.x, a.y + 1.2, a.z, a.vx * dt / len, a.vy * dt / len, a.vz * dt / len, len + 2.5, undefined, GROUP_WORLD);
      // the ground itself is handled below (landing or crash); this is for buildings, walls, towers
      if (hit >= 0 && a.y + 1.2 + (a.vy * dt / len) * hit < 0.8) hit = -1;
      if (hit >= 0 && Math.hypot(a.vx, a.vy, a.vz) > 14) { this.crash(a); return; }
      if (hit >= 0) { a.vx = a.vz = 0; a.vy = Math.max(0, a.vy); a.speed = Math.min(a.speed, 2); }
    }
    a.x += a.vx * dt; a.y += a.vy * dt; a.z += a.vz * dt;
    // the ground: a soft landing or a crash
    if (a.y <= S.gear) {
      // well below the ground and fast, or a jet meeting the ground nose-down / far too fast: a crash
      if (a.y < S.gear - 0.05 && (a.vy < -9 || Math.hypot(a.vx, a.vz) > 40)) { this.crash(a); return; }
      if (a.kind === 'jet' && a.speed > 40 && (a.pitch < -0.2 || (wasUp && a.speed > 110))) { this.crash(a); return; }
      const hard = a.kind === 'heli' ? a.vy < -7 || a.groundSpeed > 16 : a.vy < -9 || Math.abs(a.pitch) > 0.35 || Math.abs(a.roll) > 0.5;
      if (hard && wasUp) { this.crash(a); return; }
      a.y = S.gear; a.vy = Math.max(0, a.vy);
      if (a.kind === 'heli') { a.vx *= 0.8; a.vz *= 0.8; }
    }
    // the airspace: turned back at the edge, capped at the ceiling
    if (Math.abs(a.x) > BOUND || Math.abs(a.z) > BOUND) {
      a.x = THREE.MathUtils.clamp(a.x, -BOUND, BOUND); a.z = THREE.MathUtils.clamp(a.z, -BOUND, BOUND);
      const back = Math.atan2(-a.x, -a.z); let d = back - a.yaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
      a.yaw += d * Math.min(1, dt * 1.5);
    }
    if (a.y > CEIL) { a.y = CEIL; a.vy = Math.min(0, a.vy); if (a.kind === 'jet') a.pitch = Math.min(a.pitch, 0); }
    if (mine) {
      this.stats.maxAlt = Math.max(this.stats.maxAlt, a.y);
      this.stats.flown += Math.hypot(a.vx, a.vz) * dt;
      this.loop?.setPos(a.x, a.y, a.z);
      this.loop?.setRate(a.kind === 'heli' ? 0.85 + Math.min(0.4, Math.abs(a.vy) / 25 + a.groundSpeed / 200) : 0.7 + a.throttle * 0.8);
      this.weapons(a, dt, inp);
    }
  }

  private weapons(a: Aircraft, dt: number, inp: AirInput): void {
    this.cd -= dt; this.altCd -= dt;
    const nose = a.fwd(this.v);
    const mx = a.x + nose.x * 6, my = a.y + 1 + nose.y * 6, mz = a.z + nose.z * 6;
    if (inp.fire && this.cd <= 0) {
      this.cd = a.kind === 'heli' ? 0.11 : 0.06;
      this.stats.shots++;
      // the gun hits what is in a narrow cone along the nose (and in sight)
      const t = this.coneTarget(mx, my, mz, nose, a.kind === 'heli' ? 0.08 : 0.06, 900);
      let ex: number, ey: number, ez: number;
      if (t) {
        ex = t.x; ey = t.y + t.aimHeight * 0.5; ez = t.z;
        const d = Math.hypot(ex - mx, ey - my, ez - mz) || 1;
        const r = t.damage(a.kind === 'heli' ? 55 : 45, 'body', 'bullet', (ex - mx) / d, (ey - my) / d, (ez - mz) / d, true);
        if (r.dealt > 0) this.stats.hits++;
      } else {
        const g = this.groundHit(mx, my, mz, nose, 900);
        ex = g[0]; ey = g[1]; ez = g[2];
        this.ctx.fx.impact(ex, ey, ez, 0, 1, 0, 'dust', false);
      }
      this.ctx.fx.tracer(mx, my, mz, ex, ey, ez, 900);
      this.audio.play(a.kind === 'heli' ? 'm2' : 'coax', 'weapons', 0.7, a.kind === 'heli' ? 0.8 : 1.3, mx, my, mz);
    }
    if (inp.alt && this.altCd <= 0) {
      if (a.kind === 'heli') {
        // rocket: straight along the nose to whatever it meets
        this.altCd = 0.45;
        const g = this.groundHit(mx, my, mz, nose, 1200);
        const d = Math.hypot(g[0] - mx, g[1] - my, g[2] - mz);
        this.ctx.fx.tracer(mx, my, mz, g[0], g[1], g[2], 260);
        this.pend.push({ x: g[0], y: g[1], z: g[2], t: d / 260, r: 8, d: 260 });
        this.stats.rockets++;
        this.audio.play('rocket_whistle', 'weapons', 0.9, 1, mx, my, mz);
      } else {
        // bomb: falls along the jet's path
        this.altCd = 0.8;
        const h = Math.max(1, a.y), t = Math.sqrt((2 * h) / 9.8);
        this.pend.push({ x: a.x + a.vx * t, y: 0, z: a.z + a.vz * t, t, r: 14, d: 420 });
        this.stats.bombs++;
        this.audio.play('missile', 'weapons', 0.8, 0.7, a.x, a.y, a.z);
      }
    }
  }

  /** The nearest enemy inside the cone along `dir`, in sight. */
  private coneTarget(x: number, y: number, z: number, dir: THREE.Vector3, cone: number, range: number): Enemy | null {
    let best: Enemy | null = null, bd = range;
    for (const e of this.enemies.enemies) {
      if (!e.alive) continue;
      const dx = e.x - x, dy = e.y + e.aimHeight * 0.5 - y, dz = e.z - z, d = Math.hypot(dx, dy, dz);
      if (d > bd || d < 1) continue;
      const cos = (dx * dir.x + dy * dir.y + dz * dir.z) / d;
      if (cos < Math.cos(cone + 2 / d)) continue;
      if (this.ctx.physics.rayDistance(x, y, z, dx / d, dy / d, dz / d, d - 2, undefined, GROUP_WORLD) >= 0) continue;
      bd = d; best = e;
    }
    return best;
  }
  /** Where a line along `dir` meets the world or the ground. */
  private groundHit(x: number, y: number, z: number, dir: THREE.Vector3, range: number): [number, number, number] {
    let t = this.ctx.physics.rayDistance(x, y, z, dir.x, dir.y, dir.z, range, undefined, GROUP_WORLD);
    if (t < 0) t = dir.y < -0.01 ? Math.min(range, y / -dir.y) : range;
    return [x + dir.x * t, Math.max(0, y + dir.y * t), z + dir.z * t];
  }

  private crash(a: Aircraft): void {
    a.alive = false; a.wreckT = 0;
    this.stats.crashes++;
    this.ctx.fx.explosion(a.x, Math.max(1, a.y), a.z, 3);
    for (let i = 0; i < 8; i++) this.ctx.fx.smokePuff(a.x + (Math.random() - 0.5) * 6, Math.max(1, a.y) + Math.random() * 3, a.z + (Math.random() - 0.5) * 6, 2);
    this.audio.play('explosion_big', 'world', 1, 0.8, a.x, a.y, a.z);
    a.obj.visible = false;
    a.y = SPEC[a.kind].gear;
    if (a === this.mine) { this.leaveNow(); this.onCrash(); }
  }

  /** Chase camera behind and above the aircraft. */
  updateCamera(dt: number, cam: THREE.PerspectiveCamera): void {
    const a = this.mine;
    if (!a) return;
    const [back, up] = SPEC[a.kind].cam;
    const f = a.fwd(this.v);
    this.w.set(a.x - Math.sin(a.yaw) * back, a.y + up - f.y * back * 0.5, a.z - Math.cos(a.yaw) * back);
    this.w.y = Math.max(this.w.y, 1.2);
    if (!this.camInit) { this.camPos.copy(this.w); this.camInit = true; }
    this.camPos.lerp(this.w, Math.min(1, dt * 6));
    cam.position.copy(this.camPos);
    cam.lookAt(a.x + f.x * 30, a.y + 2 + f.y * 30, a.z + f.z * 30);
    if (cam.far < 1600) { cam.far = 1600; cam.updateProjectionMatrix(); }
  }

  state(): { mine: string | null; x: number; y: number; z: number; yaw: number; pitch: number; speed: number; throttle: number; grounded: boolean; alive: boolean[] } {
    const a = this.mine;
    return { mine: a?.kind ?? null, x: a ? Math.round(a.x) : 0, y: a ? +a.y.toFixed(1) : 0, z: a ? Math.round(a.z) : 0, yaw: a ? +a.yaw.toFixed(2) : 0, pitch: a ? +a.pitch.toFixed(2) : 0, speed: a ? +(a.kind === 'jet' ? a.speed : a.groundSpeed).toFixed(1) : 0, throttle: a ? +a.throttle.toFixed(2) : 0, grounded: a ? a.grounded : true, alive: this.list.map(q => q.alive) };
  }
}
