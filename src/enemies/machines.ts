// War machines, animated in code (hover bob, lean into movement, recoil, spin):
//   PINWHEEL — armoured mono-wheel mine; rolls at the player, whine rises as it closes, blows (4 m).
//   BULWARK  — heavy hover tank; frontal energy shield blocks bullets; slow dodgeable rockets;
//              weak point: glowing rear reactor vents (x3). Turns slowly, so flank it or frag it.
//   LOBBER   — six-wheeled mortar carrier; stays back, lobs shells with a red landing circle.
// Shapes follow the reference sheets: matte charcoal plates, red sensors, orange-glowing vents.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LoopHandle } from '../audio/audio';
import type { DamageKind, HitPart, ImpactSurface } from '../combat/types';
import { Enemy, type EnemyHost } from './enemy';
import { setFlash, setTell, withGlow } from './soldier-rig';

const DARK = 0x2a2c2f, PLATE = 0x34373a, MECH = 0x46494c, TYRE = 0x1b1b1c;

/** Merged, vertex-coloured geometry with a glow attribute. */
class Kit {
  parts: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, color: number, glow = 0, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    const geo = (g.index ? g.toNonIndexed() : g);
    geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    geo.translate(x, y, z);
    const n = geo.attributes.position.count, c = new THREE.Color(color);
    const col = new Float32Array(n * 3), gl = new Float32Array(n);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; gl[i] = glow; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('glow', new THREE.BufferAttribute(gl, 1));
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'color', 'glow'].includes(k)) geo.deleteAttribute(k);
    this.parts.push(geo);
    return this;
  }
  box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, glow = 0, rx = 0, ry = 0, rz = 0): this { return this.add(new THREE.BoxGeometry(w, h, d), color, glow, x, y, z, rx, ry, rz); }
  build(): THREE.BufferGeometry { const g = mergeGeometries(this.parts, false)!; g.computeBoundingSphere(); return g; }
}

const baseMachineMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.55 });
function machineMat(strength = 3.5): THREE.MeshStandardMaterial { return withGlow(baseMachineMat.clone() as THREE.MeshStandardMaterial, strength); }

let pinwheelGeo: THREE.BufferGeometry | null = null;
let bulwarkGeo: THREE.BufferGeometry | null = null;
let lobberHullGeo: THREE.BufferGeometry | null = null;
let lobberWheelGeo: THREE.BufferGeometry | null = null;
let lobberBarrelGeo: THREE.BufferGeometry | null = null;

// ================================================================== PINWHEEL

export class Pinwheel extends Enemy {
  readonly type = 'pinwheel' as const;
  private wheel: THREE.Mesh;
  private mat = machineMat(4);
  private speed = 0;
  private roll = 0;
  private whine: LoopHandle | null = null;
  private armed = 0;
  private exploded = false;

  constructor(host: EnemyHost, x: number, z: number) {
    super(host, 35, x, z);
    this.radius = 0.5;
    if (!pinwheelGeo) {
      const k = new Kit();
      k.add(new THREE.SphereGeometry(0.42, 16, 12), DARK);
      k.add(new THREE.TorusGeometry(0.42, 0.075, 6, 24), TYRE, 0, 0, 0, 0, 0, Math.PI / 2, 0);   // studded tread band
      for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; k.box(0.12, 0.06, 0.07, PLATE, 0, Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0, -a); }
      for (const s of [-1, 1]) {
        k.add(new THREE.CylinderGeometry(0.2, 0.24, 0.1, 12), MECH, 0, s * 0.42, 0, 0, 0, 0, Math.PI / 2);   // hub
        k.box(0.08, 0.26, 0.2, PLATE, s * 0.52, 0, 0);                                                    // side armour plate
        k.add(new THREE.SphereGeometry(0.055, 8, 6), 0xff2020, 1, s * 0.5, 0, 0);                       // hub sensor (weak point)
        for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.4; k.add(new THREE.SphereGeometry(0.03, 6, 4), 0xff2020, 1, s * 0.36, Math.cos(a) * 0.3, Math.sin(a) * 0.3); }
      }
      pinwheelGeo = k.build();
    }
    this.wheel = new THREE.Mesh(pinwheelGeo, this.mat);
    this.wheel.castShadow = host.ctx.shadows;
    this.wheel.position.y = 0.5;
    this.object.add(this.wheel);
    const { R } = host.ctx.physics;
    this.addCollider(R.ColliderDesc.ball(0.45).setTranslation(0, 0.5, 0), 'body');
    this.addCollider(R.ColliderDesc.ball(0.15).setTranslation(0.5, 0.5, 0), 'weak');
    this.addCollider(R.ColliderDesc.ball(0.15).setTranslation(-0.5, 0.5, 0), 'weak');
    this.whine = host.ctx.audio.loop('whine', 'enemies', 0.0);
  }

  get aimHeight(): number { return 1.0; }

  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    if (!this.alive) { this.deadTime += dt; return; }
    const c = this.host.ctx, p = c.player;
    this.perceive(dt, 0.6);
    const f = this.scratch;
    let dx = p.x - this.x, dz = p.z - this.z;
    if (this.dist > 3 && this.host.flowAt(this.x, this.z, f)) { dx = f[0]; dz = f[1]; }
    this.speed = Math.min(8.5, this.speed + dt * 6);
    this.steer(dx * 10, dz * 10, this.speed, dt);
    this.faceTo(this.x + this.vx, this.z + this.vz, 6, dt);
    this.roll += Math.hypot(this.vx, this.vz) * dt / 0.5;
    this.armed = THREE.MathUtils.clamp(1 - (this.dist - 2) / 16, 0, 1);
    if (this.dist < 1.8 && !c.health.dead) this.detonate(false);
    this.syncBody();
    if (this.whine) { this.whine.setPos(this.x, 0.5, this.z); this.whine.setRate(0.7 + this.armed * 1.5); this.whine.setVolume(0.15 + this.armed * 0.6); }
  }

  private detonate(byPlayer: boolean): void {
    if (this.exploded) return;
    this.exploded = true;
    this.alive = false;
    this.hp = 0;
    this.whine?.stop(); this.whine = null;
    this.dropColliders();
    this.object.visible = false;
    this.host.ctx.explode(this.x, 0.5, this.z, 4, 48, byPlayer, 0.9);
  }

  protected partMultiplier(part: HitPart): { mul: number; crit: boolean; blocked: boolean; surface: ImpactSurface } {
    return part === 'weak' ? { mul: 2, crit: true, blocked: false, surface: 'crit' } : { mul: 1, crit: false, blocked: false, surface: 'metal' };
  }

  protected die(_kind: DamageKind): void { this.detonate(true); }

  render(): void {
    this.object.position.set(this.x, this.y, this.z);
    this.object.rotation.y = this.heading;
    this.wheel.rotation.x = this.roll;
    this.wheel.position.y = 0.5 + Math.abs(Math.sin(this.roll * 2)) * 0.02;
    setTell(this.mat, this.alive ? this.armed * (0.5 + 0.5 * Math.sin(performance.now() * (0.006 + this.armed * 0.03))) : 0);
    setFlash(this.mat, this.flash > 0 ? 0.4 : 0);
  }

  aimPoints(out: { x: number; y: number; z: number; weak: boolean }[]): void { out.push({ x: this.x, y: 0.5, z: this.z, weak: false }); }
  get finished(): boolean { return !this.alive && this.deadTime > 0.5; }
  dispose(): void { this.whine?.stop(); super.dispose(); }
}

// ================================================================== BULWARK

export class Bulwark extends Enemy {
  readonly type = 'bulwark' as const;
  private hull: THREE.Mesh;
  private shield: THREE.Mesh;
  private mat = machineMat(3);
  private shieldMat: THREE.MeshBasicMaterial;
  private bob = Math.random() * 6;
  private cd = 3;
  private tell = 0;
  private hasToken = false;
  private shieldHit = 0;
  private lean = 0;
  private recoil = 0;
  private dead = false;
  private hum: LoopHandle | null = null;

  constructor(host: EnemyHost, x: number, z: number) {
    super(host, 600, x, z);
    this.radius = 1.6;
    this.y = 0;
    if (!bulwarkGeo) {
      const k = new Kit();
      // angular hull (front = +Z)
      k.box(1.7, 0.8, 2.6, DARK, 0, 1.15, 0);
      k.box(1.5, 0.5, 0.8, PLATE, 0, 1.0, 1.45, 0, -0.35);
      k.box(1.9, 0.3, 2.2, PLATE, 0, 0.75, 0);
      for (const s of [-1, 1]) {
        k.box(0.25, 0.7, 2.3, PLATE, s * 0.95, 1.1, 0);
        k.box(0.5, 0.5, 0.6, MECH, s * 1.05, 1.15, -0.2);                                     // side intakes
        // rocket pods on top
        k.box(0.5, 0.45, 1.0, DARK, s * 0.55, 1.85, -0.1);
        for (let i = 0; i < 4; i++) k.add(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 8), 0x111111, 0.3, s * 0.55 + ((i % 2) - 0.5) * 0.22, 1.85 + (Math.floor(i / 2) - 0.5) * 0.2, 0.42, Math.PI / 2);
        k.box(0.12, 0.35, 0.3, MECH, s * 0.55, 1.5, -0.1);
        // rear reactor vents (weak point glow)
        k.add(new THREE.CylinderGeometry(0.28, 0.3, 0.25, 14), MECH, 0, s * 0.5, 1.2, -1.35, Math.PI / 2);
        k.add(new THREE.CircleGeometry(0.22, 14), 0xff6a20, 1, s * 0.5, 1.2, -1.49, 0, Math.PI);
        for (let i = 0; i < 2; i++) k.box(0.1, 0.32, 0.04, 0xff5a1a, 1, s * (0.18 + i * 0.12), 0.85, -1.31);
        // hover pads
        for (const fz of [-0.9, 0.9]) {
          k.add(new THREE.CylinderGeometry(0.32, 0.36, 0.14, 14), MECH, 0, s * 0.75, 0.55, fz);
          k.add(new THREE.CircleGeometry(0.28, 14), 0xff7a30, 0.8, s * 0.75, 0.475, fz, Math.PI / 2);
        }
      }
      k.box(0.35, 0.05, 0.03, 0xff2020, 1, 0.45, 1.42, 1.66, -0.35);                            // front sensor slit
      bulwarkGeo = k.build();
    }
    this.hull = new THREE.Mesh(bulwarkGeo, this.mat);
    this.hull.castShadow = host.ctx.shadows;
    this.object.add(this.hull);
    this.shieldMat = new THREE.MeshBasicMaterial({ map: hexTexture(), color: new THREE.Color(1.6, 0.35, 0.18), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.shield = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 2.0, 20, 1, true, -0.75, 1.5), this.shieldMat);
    this.shield.position.set(0, 1.2, -0.3);
    this.object.add(this.shield);
    const { R } = host.ctx.physics;
    this.addCollider(R.ColliderDesc.cuboid(0.9, 0.55, 1.3).setTranslation(0, 1.1, 0), 'body');
    this.addCollider(R.ColliderDesc.cuboid(1.35, 1.0, 0.12).setTranslation(0, 1.2, 1.85), 'shield');
    this.addCollider(R.ColliderDesc.cuboid(0.85, 0.3, 0.14).setTranslation(0, 1.15, -1.42), 'weak');
    this.hum = host.ctx.audio.loop('whine', 'enemies', 0.12);
    this.hum?.setRate(0.32);
  }

  get aimHeight(): number { return 1.6; }

  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    this.shieldHit = Math.max(0, this.shieldHit - dt * 3);
    if (!this.alive) { this.deadTime += dt; return; }
    const c = this.host.ctx, p = c.player;
    this.perceive(dt, 1.6);
    this.cd -= dt;
    this.bob += dt;
    // hold 16–28 m, turn slowly toward the player (flanking works)
    let moveX = 0, moveZ = 0;
    if (this.dist > 26 || !this.sees) { const f = this.scratch; if (this.host.flowAt(this.x, this.z, f)) { moveX = f[0]; moveZ = f[1]; } }
    else if (this.dist < 14) { moveX = this.x - p.x; moveZ = this.z - p.z; }
    this.steer(moveX * 10, moveZ * 10, 2.2, dt);
    this.faceTo(p.x, p.z, 0.55, dt);
    this.lean += (THREE.MathUtils.clamp((this.vx * Math.cos(this.heading) - this.vz * Math.sin(this.heading)) * 0.08, -0.15, 0.15) - this.lean) * dt * 3;
    // attack: pods glow and beep, then two rockets
    if (this.tell > 0) {
      this.tell += dt;
      if (Math.floor(this.tell / 0.3) !== Math.floor((this.tell - dt) / 0.3)) c.audio.play('beep', 'enemies', 0.5, 0.8, this.x, 1.8, this.z);
      if (this.tell > 0.95) {
        this.tell = 0;
        this.recoil = 1;
        const fx = Math.sin(this.heading), fz = Math.cos(this.heading), rx = Math.cos(this.heading), rz = -Math.sin(this.heading);
        for (const s of [-1, 1]) {
          const ox = this.x + rx * s * 0.55 + fx * 0.5, oz = this.z + rz * s * 0.55 + fz * 0.5;
          const ty = p.y + 1.1 - 1.9, tx = p.x - ox, tz = p.z - oz;
          const d = Math.hypot(tx, ty, tz);
          c.proj.fireRocket(ox, 1.9, oz, tx / d + rx * s * 0.25, ty / d + 0.12, tz / d + rz * s * 0.25, 13);
        }
        c.tokens.release(this); this.hasToken = false;
        this.cd = 4 + Math.random() * 1.5;
      }
    } else if (this.cd <= 0 && this.sees && this.dist < 45) {
      if (c.tokens.request(this)) { this.hasToken = true; this.tell = 0.001; }
      else this.cd = 0.5;
    }
    this.syncBody();
    this.hum?.setPos(this.x, 1, this.z);
  }

  protected partMultiplier(part: HitPart): { mul: number; crit: boolean; blocked: boolean; surface: ImpactSurface } {
    if (part === 'shield') { this.shieldHit = 1; return { mul: 0, crit: false, blocked: true, surface: 'energy' }; }
    if (part === 'weak') return { mul: 3, crit: true, blocked: false, surface: 'crit' };
    return { mul: 0.55, crit: false, blocked: false, surface: 'metal' };
  }

  protected die(): void {
    if (this.dead) return;
    this.dead = true;
    if (this.hasToken) this.host.ctx.tokens.release(this);
    this.dropColliders();
    this.hum?.stop(); this.hum = null;
    const c = this.host.ctx;
    c.explode(this.x, 1.2, this.z, 6, 60, true, 2.2);
    this.object.visible = false;
  }

  render(): void {
    const o = this.object;
    o.position.set(this.x, this.y + Math.sin(this.bob * 1.7) * 0.06, this.z);
    o.rotation.set(this.recoil * -0.06, this.heading, this.lean);
    this.recoil = Math.max(0, this.recoil - 0.05);
    setTell(this.mat, this.tell > 0 ? 0.5 + 0.5 * Math.sin(this.tell * 30) : 0.15);
    setFlash(this.mat, this.flash > 0 ? 0.25 : 0);
    this.shieldMat.opacity = 0.16 + this.shieldHit * 0.5 + Math.sin(performance.now() * 0.004) * 0.03;
    (this.shieldMat.map as THREE.Texture).offset.y = (performance.now() * 0.0001) % 1;
  }

  aimPoints(out: { x: number; y: number; z: number; weak: boolean }[]): void {
    out.push({ x: this.x, y: 1.3, z: this.z, weak: false });
    out.push({ x: this.x - Math.sin(this.heading) * 1.45, y: 1.15, z: this.z - Math.cos(this.heading) * 1.45, weak: true });
  }
  get finished(): boolean { return !this.alive && this.deadTime > 0.5; }
  dispose(): void { this.hum?.stop(); super.dispose(); }
}

// ================================================================== LOBBER

export class Lobber extends Enemy {
  readonly type = 'lobber' as const;
  private hull: THREE.Mesh;
  private wheels: THREE.Mesh[] = [];
  private barrel: THREE.Group;
  private mat = machineMat(4);
  private cd = 2.5;
  private tell = 0;
  private hasToken = false;
  private spin = 0;
  private recoil = 0;
  private dead = false;

  constructor(host: EnemyHost, x: number, z: number) {
    super(host, 180, x, z);
    this.radius = 1.3;
    if (!lobberHullGeo) {
      const k = new Kit();
      k.box(1.6, 0.6, 2.9, DARK, 0, 0.95, 0);
      k.box(1.3, 0.45, 0.7, PLATE, 0, 1.15, 1.25, 0, -0.45);
      k.box(1.75, 0.2, 2.6, PLATE, 0, 0.7, 0);
      k.box(0.9, 0.35, 0.9, MECH, 0.35, 1.4, -0.9);                                               // ammo boxes
      k.box(0.5, 0.25, 0.6, DARK, -0.45, 1.35, -1.0);
      k.box(0.36, 0.26, 0.2, MECH, 0, 1.08, 1.55);                                                // sensor housing
      k.add(new THREE.SphereGeometry(0.09, 10, 8), 0xff2020, 1, 0, 1.08, 1.66);                  // red sensor (weak point)
      k.add(new THREE.CylinderGeometry(0.35, 0.4, 0.2, 12), MECH, 0, 0, 1.3, 0.05);               // turret ring
      lobberHullGeo = k.build();
      const w = new Kit();
      w.add(new THREE.CylinderGeometry(0.42, 0.42, 0.32, 14), TYRE, 0, 0, 0, 0, 0, 0, Math.PI / 2);
      w.add(new THREE.CylinderGeometry(0.22, 0.22, 0.34, 8), MECH, 0, 0, 0, 0, 0, 0, Math.PI / 2);
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; w.box(0.34, 0.06, 0.12, 0x232323, 0, Math.cos(a) * 0.42, Math.sin(a) * 0.42, 0, a); }
      lobberWheelGeo = w.build();
      const b = new Kit();
      b.add(new THREE.CylinderGeometry(0.15, 0.17, 1.5, 12), DARK, 0, 0, 0.75, 0, Math.PI / 2);
      b.add(new THREE.CylinderGeometry(0.19, 0.19, 0.12, 12), MECH, 0, 0, 1.45, 0, Math.PI / 2);
      for (const s of [-1, 1]) b.add(new THREE.CylinderGeometry(0.06, 0.06, 0.9, 8), MECH, 0, s * 0.22, 0.4, -0.05, Math.PI / 2);
      b.box(0.5, 0.35, 0.45, PLATE, 0, 0, 0);
      lobberBarrelGeo = b.build();
    }
    this.hull = new THREE.Mesh(lobberHullGeo, this.mat);
    this.hull.castShadow = host.ctx.shadows;
    this.object.add(this.hull);
    for (const s of [-1, 1]) for (const fz of [-0.95, 0.05, 1.0]) {
      const wm = new THREE.Mesh(lobberWheelGeo!, this.mat);
      wm.position.set(s * 0.95, 0.42, fz);
      this.object.add(wm);
      this.wheels.push(wm);
    }
    this.barrel = new THREE.Group();
    this.barrel.position.set(0, 1.45, 0.05);
    this.barrel.add(new THREE.Mesh(lobberBarrelGeo!, this.mat));
    this.object.add(this.barrel);
    const { R } = host.ctx.physics;
    this.addCollider(R.ColliderDesc.cuboid(0.95, 0.6, 1.5).setTranslation(0, 0.9, 0), 'body');
    this.addCollider(R.ColliderDesc.cuboid(0.2, 0.15, 0.1).setTranslation(0, 1.08, 1.62), 'weak');
  }

  get aimHeight(): number { return 1.6; }

  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    if (!this.alive) { this.deadTime += dt; return; }
    const c = this.host.ctx, p = c.player;
    this.perceive(dt, 1.4);
    this.cd -= dt;
    // keep 30–45 m away; back off if the player closes in
    let mx = 0, mz = 0;
    if (this.dist > 45) { const f = this.scratch; if (this.host.flowAt(this.x, this.z, f)) { mx = f[0]; mz = f[1]; } }
    else if (this.dist < 24) { mx = this.x - p.x; mz = this.z - p.z; }
    this.steer(mx * 10, mz * 10, 2.6, dt);
    this.faceTo(p.x, p.z, 1.2, dt);
    this.spin += Math.hypot(this.vx, this.vz) * dt / 0.42;
    if (this.tell > 0) {
      this.tell += dt;
      if (this.tell > 0.8) {
        this.tell = 0;
        this.recoil = 1;
        // lead the target a little; the landing circle shows 1.2 s before impact
        const lead = 0.6;
        const tx = p.x + p.vx * lead + (Math.random() - 0.5) * 3, tz = p.z + p.vz * lead + (Math.random() - 0.5) * 3;
        const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
        c.proj.lobShell(this.x + fx * 1.2, 2.6, this.z + fz * 1.2, tx, tz, 1.9);
        c.audio.play('mortar', 'enemies', 1, 1, this.x, 2, this.z);
        c.fx.muzzle(this.x + fx * 1.2, 2.6, this.z + fz * 1.2, fx * 0.3, 1, fz * 0.3, 1.6);
        c.tokens.release(this); this.hasToken = false;
        this.cd = 3.4 + Math.random() * 1.2;
      }
    } else if (this.cd <= 0 && this.aware && this.dist < 60) {
      if (c.tokens.request(this)) { this.hasToken = true; this.tell = 0.001; c.audio.play('beep', 'enemies', 0.4, 0.7, this.x, 1.5, this.z); }
      else this.cd = 0.6;
    }
    this.syncBody();
  }

  protected die(): void {
    if (this.dead) return;
    this.dead = true;
    if (this.hasToken) this.host.ctx.tokens.release(this);
    this.dropColliders();
    this.host.ctx.explode(this.x, 1, this.z, 5, 50, true, 1.6);
    this.object.visible = false;
  }

  render(): void {
    const o = this.object;
    o.position.set(this.x, this.y, this.z);
    o.rotation.set(this.recoil * -0.08, this.heading, 0);
    this.recoil = Math.max(0, this.recoil - 0.04);
    for (const w of this.wheels) w.rotation.x = this.spin;
    const raise = this.tell > 0 ? Math.min(1, this.tell / 0.5) : 0;
    this.barrel.rotation.x = -(0.55 + raise * 0.4) + this.recoil * 0.2;
    setTell(this.mat, this.tell > 0 ? 0.6 + 0.4 * Math.sin(this.tell * 25) : 0.1);
    setFlash(this.mat, this.flash > 0 ? 0.3 : 0);
  }

  aimPoints(out: { x: number; y: number; z: number; weak: boolean }[]): void {
    out.push({ x: this.x, y: 1.1, z: this.z, weak: false });
    out.push({ x: this.x + Math.sin(this.heading) * 1.62, y: 1.08, z: this.z + Math.cos(this.heading) * 1.62, weak: true });
  }
  get finished(): boolean { return !this.alive && this.deadTime > 0.5; }
}

function hexTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 2;
  const r = 12, h = Math.sqrt(3) * r;
  for (let y = -1; y < 8; y++) for (let x = -1; x < 8; x++) {
    const cx = x * 1.5 * r * 1.15, cy = y * h + (x % 2 ? h / 2 : 0);
    g.beginPath();
    for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI * 2; g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  return t;
}
