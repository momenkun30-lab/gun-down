// Air combat layer. Aircraft fly the layout's air lanes above Airbase KESTREL:
//   GNAT    — 25 hp quad drone in swarms of 4-6; orbits, flares red, dives and fires a burst.
//   VULTURE — 900 hp ducted-fan gunship; paints a strafing line on the ground 1 s ahead, then rakes
//             it. Weak points: two fan nacelles; losing one sends it spinning into the ground,
//             and the crash hurts enemies nearby.
//   JAVELIN — strike jet on bombing runs: a red corridor and a rising siren 2 s before it crosses.
//             Shooting one down with a locked Skylance is worth a big HEAT bonus.
//   MULE    — 700 hp VTOL dropship; hovers 4 s at a drop point and unloads infantry, unless it is
//             shot down on the way in (the squad dies with it).
// Every aircraft carries a thin dark outline so it reads against the sky, and is tracked by the
// HUD's off-screen arrows. Damage, crits and kills go through the shared Enemy base.
import * as THREE from 'three';
import type { AimPoints } from '../combat/aim-assist';
import type { LoopHandle } from '../audio/audio';
import type { DamageKind, HitPart, ImpactSurface } from '../combat/types';
import type { AirLane } from '../world/layout-types';
import { Enemy, type EnemyHost, type EnemyType } from './enemy';
import { Kit, machineMat } from './machines';
import { setFlash, setTell } from './soldier-rig';
import { glbVisual, setGlbFlash, setGlbTell, type GlbVisual } from './glb-visual';

const DARK = 0x26282b, PLATE = 0x3a3d41, MECH = 0x4a4e52, GUN = 0x1d1e20;

// ------------------------------------------------------------------ shared

/** Dark silhouette edge: the mesh drawn again, pushed out along its normals, back faces only. */
const outlineMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: true, fog: false,
  uniforms: { uWidth: { value: 0.06 } },
  vertexShader: `uniform float uWidth; void main(){ vec3 p = position + normal * uWidth; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
  fragmentShader: `void main(){ gl_FragColor = vec4(0.03, 0.035, 0.04, 1.0); }`,
});
function outlined(geo: THREE.BufferGeometry, mat: THREE.Material, width: number, shadows: boolean): THREE.Group {
  const g = new THREE.Group();
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadows;
  const o = new THREE.Mesh(geo, outlineMat.clone());
  (o.material as THREE.ShaderMaterial).uniforms.uWidth.value = width;
  g.add(o, m);
  return g;
}

/** Where aircraft circle: the middle of the base. */
const ARENA = { x: 0, z: 0 };
/** Moves the airspace centre (the second base after the drive). */
export function setArena(x: number, z: number): void { ARENA.x = x; ARENA.z = z; }
/** Centre of the base being fought over (base 1 at the origin, base 2 east along the road). */
export function arena(): { readonly x: number; readonly z: number } { return ARENA; }

export interface AirHost extends EnemyHost {
  /** MULE unload: infantry appears at (x, z). */
  dropInfantry(types: EnemyType[], x: number, z: number): void;
  /** Number of GNATs currently diving (at most two at a time). */
  divers: number;
  /** An aircraft went down (HEAT, stats); `locked` = killed by a locked Skylance missile. */
  onAirDown(e: AirUnit, locked: boolean): void;
}

/** AH-64 at game scale (17.7 m real -> ~12.7 m) and its engine nacelles (weak points), object space. */
const AH64_SCALE = 0.72;
const AH64_POD = { x: 1.15 * AH64_SCALE, y: (2.95 - 3.1) * AH64_SCALE, z: -0.1 * AH64_SCALE, r: 0.85 * AH64_SCALE };
const F15_SCALE = 0.8;
const engineGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.3, 0.4), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
/** Hot exhaust discs at the back of both AH-64 engines: shows the player where to shoot. */
function addEngineGlow(o: THREE.Object3D, k = 1): void {
  for (const sx of [-1, 1]) {
    const g = new THREE.Mesh(new THREE.CircleGeometry(0.34 * k, 14), engineGlowMat);
    g.position.set(sx * (AH64_POD.x + 0.1) * k, AH64_POD.y * k + 0.05, (AH64_POD.z - 0.5) * k);
    g.rotation.y = Math.PI;
    o.add(g);
  }
}

/** Base for everything that flies: 3D velocity, banking, falling crash on death. */
export abstract class AirUnit extends Enemy {
  readonly air = true;
  vy = 0;
  bank = 0;
  pitchV = 0;
  protected mat = machineMat(3.2);
  protected crashing = false;
  protected crashSpin = 0;
  protected killedByPlayer = true;
  /** Set by a locked Skylance missile just before its damage lands. */
  lockHit = false;
  protected loopSnd: LoopHandle | null = null;
  protected smokeT = 0;
  protected readonly ah: AirHost;
  /** Imported model shown instead of the code-built body (null = code-built). */
  protected glb: GlbVisual | null = null;
  private rotorA = 0;

  constructor(host: AirHost, hp: number, x: number, y: number, z: number) {
    super(host, hp, x, z);
    this.ah = host;
    this.y = y;
    this.aware = true;
  }

  get aimHeight(): number { return 0; }
  get py(): number { return this.y; }

  /** Flies toward a point; returns the remaining distance. */
  protected flyTo(tx: number, ty: number, tz: number, speed: number, turn: number, dt: number): number {
    const dx = tx - this.x, dy = ty - this.y, dz = tz - this.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-3) return 0;
    const k = Math.min(1, turn * dt);
    this.vx += ((dx / d) * speed - this.vx) * k;
    this.vy += ((dy / d) * speed - this.vy) * k;
    this.vz += ((dz / d) * speed - this.vz) * k;
    this.integrate(dt);
    return d;
  }

  protected integrate(dt: number): void {
    const prevHeading = this.heading;
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    if (Math.hypot(this.vx, this.vz) > 0.5) {
      const want = Math.atan2(this.vx, this.vz);
      let d = want - this.heading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.heading += d * Math.min(1, dt * 3);
    }
    let turn = this.heading - prevHeading;
    while (turn > Math.PI) turn -= Math.PI * 2;
    while (turn < -Math.PI) turn += Math.PI * 2;
    this.bank += (THREE.MathUtils.clamp(-turn / Math.max(dt, 1e-3) * 0.35, -0.7, 0.7) - this.bank) * Math.min(1, dt * 4);
    this.pitchV += (THREE.MathUtils.clamp(-this.vy * 0.04, -0.4, 0.4) - this.pitchV) * Math.min(1, dt * 4);
    this.dist = Math.hypot(this.tgt.x - this.x, this.tgt.z - this.z);
  }

  /** Burning, spinning fall; the crash explodes on the ground. */
  protected updateCrash(dt: number, crashRadius: number, crashDamage: number, scale: number): void {
    this.deadTime += dt;
    this.crashSpin += dt * (3 + this.deadTime * 3);
    this.vy -= 16 * dt;
    this.vx *= 1 - dt * 0.3; this.vz *= 1 - dt * 0.3;
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    this.heading += dt * 4;
    this.smokeT -= dt;
    if (this.smokeT <= 0) { this.smokeT = 0.05; this.host.ctx.fx.smokePuff(this.x, this.y, this.z, 0.8 * scale); this.host.ctx.fx.firePuff(this.x, this.y, this.z, 0.5 * scale); }
    if (this.y <= 0.6) {
      this.crashing = false;
      this.object.visible = false;
      this.host.ctx.explode(this.x, 0.4, this.z, crashRadius, crashDamage, this.killedByPlayer, scale);
      this.y = -100;
    }
  }

  protected startCrash(): void {
    this.crashing = true;
    this.loopSnd?.stop(); this.loopSnd = null;
    this.dropColliders();
    this.host.ctx.fx.explosion(this.x, this.y, this.z, 0.45);
  }

  protected die(kind: DamageKind): void {
    this.killedByPlayer = true;
    this.ah.onAirDown(this, this.lockHit && kind === 'explosion');
    this.startCrash();
  }

  protected partMultiplier(part: HitPart): { mul: number; crit: boolean; blocked: boolean; surface: ImpactSurface } {
    if (part === 'weak' || part.startsWith('pod')) return { mul: 2, crit: true, blocked: false, surface: 'crit' };
    return { mul: 1, crit: false, blocked: false, surface: 'metal' };
  }

  protected place(): void {
    this.object.position.set(this.x, this.y, this.z);
    this.object.rotation.set(this.pitchV, this.heading, this.bank + (this.crashing || !this.alive ? this.crashSpin : 0), 'YXZ');
    setFlash(this.mat, this.flash > 0 ? 0.45 : 0);
    setGlbFlash(this.glb, this.flash > 0 ? 0.45 : 0);
  }

  /** Swaps the code-built body for the imported model; true when it is in use. */
  protected useModel(v: GlbVisual | null): boolean {
    if (!v) return false;
    for (const c of [...this.object.children]) c.visible = false;
    this.glb = v;
    this.object.add(v.root);
    return true;
  }

  /** Helicopter rotors on the imported model (main about Y, tail about X). */
  protected spinRotors(dt: number, rate: number): void {
    if (!this.glb) return;
    this.rotorA += dt * rate;
    const m = this.glb.part('rotor_main'), t = this.glb.part('rotor_tail');
    if (m) m.rotation.y = this.rotorA;
    if (t) t.rotation.x = this.rotorA * 1.7;
  }

  get finished(): boolean { return !this.alive && !this.crashing && this.deadTime > 0.3; }
  dispose(): void { this.loopSnd?.stop(); this.loopSnd = null; super.dispose(); }
}

/** Point where a lane enters the airspace above the base. */
export function laneStart(l: AirLane, t = 0): THREE.Vector3 {
  return new THREE.Vector3(l.from.x + (l.to.x - l.from.x) * t, l.from.y + (l.to.y - l.from.y) * t, l.from.z + (l.to.z - l.from.z) * t);
}

// ================================================================== GNAT

let gnatGeo: THREE.BufferGeometry | null = null;
let gnatRotorGeo: THREE.BufferGeometry | null = null;

export class Gnat extends AirUnit {
  readonly type = 'gnat' as const;
  private state: 'enter' | 'orbit' | 'tell' | 'dive' | 'climb' = 'enter';
  private t = 0;
  private orbitA = Math.random() * Math.PI * 2;
  private orbitR = 16 + Math.random() * 12;
  private orbitH = 11 + Math.random() * 6;
  private orbitDir = Math.random() < 0.5 ? 1 : -1;
  private cd = 2 + Math.random() * 5;
  private shots = 0; private shotT = 0;
  private rotors: THREE.Mesh;
  private diveX = 0; private diveY = 0; private diveZ = 0;
  private entry: THREE.Vector3;

  constructor(host: AirHost, lane: AirLane, offset: number) {
    super(host, 25, laneStart(lane, 0.35).x + offset * 2.5, laneStart(lane, 0.35).y - 8 + offset, laneStart(lane, 0.35).z + offset * 2.5);
    this.entry = laneStart(lane, 0.8);
    this.radius = 0.5;
    if (!gnatGeo) {
      const k = new Kit();
      k.box(0.36, 0.12, 0.36, DARK, 0, 0, 0);
      k.box(0.24, 0.08, 0.2, PLATE, 0, 0.09, 0);
      k.add(new THREE.SphereGeometry(0.07, 10, 8), 0xff2020, 1, 0, -0.02, 0.19);           // red eye
      for (const [ax, az] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        k.box(0.36, 0.04, 0.05, MECH, ax * 0.2, 0.02, az * 0.2, 0, 0, Math.PI / 4 * ax * az);
        k.add(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 8), GUN, 0, ax * 0.34, 0.06, az * 0.34);
      }
      k.box(0.05, 0.05, 0.18, GUN, 0, -0.08, 0.14);                                          // gun
      gnatGeo = k.build();
      const r = new Kit();
      for (const [ax, az] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) r.add(new THREE.CircleGeometry(0.15, 14), 0x9aa0a6, 0, ax * 0.34, 0.11, az * 0.34, -Math.PI / 2);
      gnatRotorGeo = r.build();
    }
    this.object.add(outlined(gnatGeo, this.mat, 0.025, false));
    this.rotors = new THREE.Mesh(gnatRotorGeo!, new THREE.MeshBasicMaterial({ color: 0x9aa0a6, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
    this.object.add(this.rotors);
    const { R } = host.ctx.physics;
    this.addCollider(R.ColliderDesc.ball(0.38), 'body');
    this.loopSnd = host.ctx.audio.loop('buzz', 'enemies', 0.18);
    this.syncBody();
  }

  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    if (!this.alive) { if (this.crashing) this.updateCrash(dt, 2.2, 10, 0.35); else this.deadTime += dt; this.syncBody(); return; }
    this.pickTarget();
    const p = this.tgt;
    this.t += dt;
    const cx = ARENA.x, cz = ARENA.z;
    switch (this.state) {
      case 'enter':
        if (this.flyTo(this.entry.x, this.orbitH + 6, this.entry.z, 16, 2, dt) < 6) this.state = 'orbit';
        break;
      case 'orbit': {
        this.orbitA += dt * this.orbitDir * (9 / this.orbitR);
        this.flyTo(cx + Math.cos(this.orbitA) * this.orbitR, this.orbitH + Math.sin(this.t * 1.3) * 1.2, cz + Math.sin(this.orbitA) * this.orbitR, 11, 2.5, dt);
        this.cd -= dt;
        if (this.cd <= 0 && this.ah.divers < 2 && !p.dead) { this.ah.divers++; this.state = 'tell'; this.t = 0; }
        break;
      }
      case 'tell':
        // hover, eye flares red and the buzz rises: a dive is coming
        this.vx *= 1 - dt * 3; this.vy *= 1 - dt * 3; this.vz *= 1 - dt * 3;
        this.integrate(dt);
        this.loopSnd?.setRate(1.6);
        if (this.t > 0.6) {
          this.state = 'dive'; this.t = 0; this.shots = 3; this.shotT = 0.25;
          const side = (Math.random() - 0.5) * 6;
          this.diveX = p.x + side; this.diveY = p.y + 4.5; this.diveZ = p.z - side;
        }
        break;
      case 'dive': {
        const d = this.flyTo(this.diveX, this.diveY, this.diveZ, 17, 3, dt);
        this.heading = Math.atan2(p.x - this.x, p.z - this.z);
        if (this.dist < 22) {
          this.shotT -= dt;
          if (this.shotT <= 0 && this.shots > 0) {
            this.shotT = 0.13; this.shots--;
            this.host.ctx.audio.play('enemy_rifle', 'enemies', 0.35, 1.5, this.x, this.y, this.z);
            this.host.ctx.fx.muzzle(this.x, this.y - 0.1, this.z, 0, -0.2, 0, 0.4);
            this.shootAtPlayer(this.x, this.y - 0.1, this.z, 0.05, 4, true);
          }
        }
        if (d < 2.5 || this.t > 3.5) { this.state = 'climb'; this.t = 0; this.ah.divers = Math.max(0, this.ah.divers - 1); this.loopSnd?.setRate(1); }
        break;
      }
      case 'climb':
        if (this.flyTo(this.x + (this.x - cx) * 0.1, this.orbitH + 3, this.z + (this.z - cz) * 0.1, 14, 2, dt) < 3 || this.t > 2.5) { this.state = 'orbit'; this.cd = 4 + Math.random() * 6; }
        break;
    }
    this.loopSnd?.setPos(this.x, this.y, this.z);
    this.syncBody();
  }

  protected die(kind: DamageKind): void {
    if (this.state === 'tell' || this.state === 'dive') this.ah.divers = Math.max(0, this.ah.divers - 1);
    this.host.ctx.fx.sparks(this.x, this.y, this.z);
    super.die(kind);
  }

  render(dt: number): void {
    this.place();
    this.rotors.rotation.y += dt * 40;
    setTell(this.mat, this.alive && this.state === 'tell' ? 0.6 + 0.4 * Math.sin(this.t * 40) : 0);
  }

  aimPoints(out: AimPoints): void { out.add(this.x, this.y, this.z, false); }
}

// ================================================================== VULTURE

let vultureGeo: THREE.BufferGeometry | null = null;
let fanGeo: THREE.BufferGeometry | null = null;

export class Vulture extends AirUnit {
  readonly type = 'vulture' as const;
  private state: 'enter' | 'hover' | 'paint' | 'strafe' = 'enter';
  private t = 0;
  private cd = 4;
  private orbitA = Math.random() * Math.PI * 2;
  private fans: THREE.Mesh[] = [];
  private podHp = [260, 260];
  private line = { x1: 0, z1: 0, x2: 0, z2: 0, mark: -1 };
  private tickT = 0;
  private entry: THREE.Vector3;
  private spin = 0;

  constructor(host: AirHost, lane: AirLane) {
    super(host, 900, laneStart(lane, 0.45).x, laneStart(lane, 0.45).y, laneStart(lane, 0.45).z);
    this.podHp = this.podHp.map(v => v * host.ctx.difficulty.hp);
    this.entry = laneStart(lane, 0.85);
    this.radius = 3;
    if (!vultureGeo) {
      const k = new Kit();
      // fuselage: armoured nose, cockpit slit, tail boom (front = +Z)
      k.add(new THREE.SphereGeometry(1, 18, 12).scale(1.05, 0.85, 2.2), DARK, 0, 0, 0, 0.3);
      k.box(1.5, 0.5, 2.6, PLATE, 0, 0.55, -0.2);
      k.box(1.2, 0.18, 0.6, 0xff2a20, 0.9, 0, 0.35, 1.95, -0.2);                             // cockpit glow
      k.box(0.5, 0.5, 3.6, DARK, 0, 0.2, -3.2);                                               // tail boom
      k.box(0.12, 1.3, 1.0, PLATE, 0, 0.8, -4.6);                                             // fin
      k.box(2.2, 0.1, 0.7, PLATE, 0, 0.35, -4.5);                                             // stabiliser
      k.box(5.4, 0.22, 1.1, PLATE, 0, 0.1, 0);                                                // stub wings
      k.box(0.35, 0.35, 1.2, GUN, 0, -0.75, 1.6);                                             // chin gun
      k.add(new THREE.CylinderGeometry(0.08, 0.08, 1.0, 8), GUN, 0, 0, -0.75, 2.4, Math.PI / 2);
      for (const sx of [-1, 1]) {
        // ducted fan nacelles
        k.add(new THREE.TorusGeometry(1.15, 0.24, 10, 28), MECH, 0, sx * 3.3, 0.1, 0, Math.PI / 2);
        k.add(new THREE.CylinderGeometry(0.35, 0.35, 0.5, 12), DARK, 0, sx * 3.3, 0.1, 0);
        k.add(new THREE.CircleGeometry(0.28, 12), 0xff6a20, 1, sx * 3.3, -0.16, 0, Math.PI / 2);  // engine core glow (weak point)
        k.box(0.12, 0.5, 2.2, PLATE, 0, sx * 3.3, 0.1, 0);
      }
      vultureGeo = k.build();
      const f = new Kit();
      for (let i = 0; i < 5; i++) f.box(0.18, 0.04, 1.0, 0x8a9096, 0, 0, 0, 0, 0, (i / 5) * Math.PI, 0);
      fanGeo = f.build();
    }
    this.object.add(outlined(vultureGeo, this.mat, 0.07, host.ctx.shadows));
    const fanMat = new THREE.MeshStandardMaterial({ color: 0x8a9096, metalness: 0.7, roughness: 0.4, transparent: true, opacity: 0.6 });
    for (const sx of [-1, 1]) { const f = new THREE.Mesh(fanGeo!, fanMat); f.position.set(sx * 3.3, 0.1, 0); this.fans.push(f); this.object.add(f); }
    const { R } = host.ctx.physics;
    if (this.useModel(glbVisual('ah64', AH64_SCALE, 'middle', host.ctx.shadows))) {
      // AH-64: the two engine nacelles are the weak points (glowing exhausts)
      addEngineGlow(this.object);
      this.addCollider(R.ColliderDesc.cuboid(0.9, 1.0, 3.2).setTranslation(0, -0.3, 0.8), 'body');
      this.addCollider(R.ColliderDesc.cuboid(0.35, 0.6, 2.6).setTranslation(0, 0, -4.0), 'body');
      this.addCollider(R.ColliderDesc.cuboid(2.6, 0.2, 0.6).setTranslation(0, -0.6, 0.6), 'body');
      for (const [i, sx] of [[0, -1], [1, 1]] as const) this.addCollider(R.ColliderDesc.ball(AH64_POD.r).setTranslation(sx * AH64_POD.x, AH64_POD.y, AH64_POD.z), i === 0 ? 'pod0' : 'pod1');
    } else {
      this.addCollider(R.ColliderDesc.cuboid(1.05, 0.9, 2.3), 'body');
      this.addCollider(R.ColliderDesc.cuboid(0.4, 0.4, 2.2).setTranslation(0, 0.2, -3.2), 'body');
      this.addCollider(R.ColliderDesc.ball(1.15).setTranslation(-3.3, 0.1, 0), 'pod0');
      this.addCollider(R.ColliderDesc.ball(1.15).setTranslation(3.3, 0.1, 0), 'pod1');
    }
    this.loopSnd = host.ctx.audio.loop('rotor', 'enemies', 0.5);
    this.syncBody();
  }

  damage(amount: number, part: HitPart, kind: DamageKind, dx: number, dy: number, dz: number, fromPlayer: boolean) {
    const r = super.damage(amount, part, kind, dx, dy, dz, fromPlayer);
    if (this.alive && r.dealt > 0 && (part === 'pod0' || part === 'pod1')) {
      const i = part === 'pod0' ? 0 : 1;
      this.podHp[i] -= r.dealt;
      if (this.podHp[i] <= 0) {
        // a nacelle is gone: it spins and goes down hard
        const px = this.glb ? AH64_POD.x : 3.3;
        this.host.ctx.fx.explosion(this.x + (i === 0 ? -px : px) * Math.cos(this.heading), this.y, this.z - (i === 0 ? -px : px) * Math.sin(this.heading), 0.7);
        this.spin = i === 0 ? 1 : -1;
        this.hp = 0; this.alive = false; r.killed = true;
        this.die(kind);
      }
    }
    return r;
  }

  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    if (this.line.mark >= 0 && (this.state !== 'paint' || !this.alive)) { this.host.ctx.fx.endTelegraph(this.line.mark); this.line.mark = -1; }
    if (!this.alive) {
      if (this.crashing) { this.crashSpin += dt * 3 * (this.spin || 1); this.updateCrash(dt, 8, 120, 1.8); } else this.deadTime += dt;
      this.syncBody();
      return;
    }
    this.pickTarget();
    const p = this.tgt;
    this.t += dt;
    switch (this.state) {
      case 'enter':
        if (this.flyTo(this.entry.x, 20, this.entry.z, 14, 1, dt) < 8) { this.state = 'hover'; this.t = 0; }
        break;
      case 'hover': {
        this.orbitA += dt * 0.25;
        this.flyTo(ARENA.x + Math.cos(this.orbitA) * 22, 18 + Math.sin(this.t) * 0.8, ARENA.z + Math.sin(this.orbitA) * 16, 7, 1, dt);
        this.cd -= dt;
        if (this.cd <= 0 && !p.dead) {
          // strafing line across the target, painted on the ground 1 s ahead
          const a = this.heading + Math.PI / 2 + (Math.random() - 0.5) * 0.8;
          const len = 26;
          this.line.x1 = p.x - Math.sin(a) * len / 2; this.line.z1 = p.z - Math.cos(a) * len / 2;
          this.line.x2 = p.x + Math.sin(a) * len / 2; this.line.z2 = p.z + Math.cos(a) * len / 2;
          this.line.mark = this.host.ctx.fx.telegraph(this.line.x1, this.line.z1, this.line.x2, this.line.z2, 2.2, 1.1);
          this.host.ctx.audio.play('incoming', 'enemies', 0.8, 1.3, p.x, 1, p.z);
          this.state = 'paint'; this.t = 0;
        }
        break;
      }
      case 'paint':
        this.vx *= 1 - dt * 2; this.vy *= 1 - dt * 2; this.vz *= 1 - dt * 2;
        this.integrate(dt);
        this.heading += Math.atan2(Math.sin(Math.atan2(this.line.x1 - this.x, this.line.z1 - this.z) - this.heading), Math.cos(Math.atan2(this.line.x1 - this.x, this.line.z1 - this.z) - this.heading)) * Math.min(1, dt * 3);
        if (this.t > 1.0) { this.state = 'strafe'; this.t = 0; this.tickT = 0; }
        break;
      case 'strafe': {
        // the impact point sweeps the painted line in 1.2 s
        const k = Math.min(1, this.t / 1.2);
        const ix = this.line.x1 + (this.line.x2 - this.line.x1) * k, iz = this.line.z1 + (this.line.z2 - this.line.z1) * k;
        this.heading = Math.atan2(ix - this.x, iz - this.z);
        this.vx *= 1 - dt; this.vz *= 1 - dt; this.integrate(dt);
        this.tickT -= dt;
        if (this.tickT <= 0) {
          this.tickT = 0.07;
          const c = this.host.ctx;
          const gx = this.x + Math.sin(this.heading) * 2.2, gy = this.y - 0.8, gz = this.z + Math.cos(this.heading) * 2.2;
          const ox = ix + (Math.random() - 0.5) * 1.2, oz = iz + (Math.random() - 0.5) * 1.2;
          c.fx.tracer(gx, gy, gz, ox, 0.05, oz, 320);
          c.fx.impact(ox, 0.05, oz, 0, 1, 0, 'sand', Math.random() < 0.4);
          c.audio.play(this.glb ? 'chaingun' : 'lmg', 'enemies', 0.55, 1, gx, gy, gz);
          for (const t of c.players) if (!t.dead && Math.hypot(t.x - ix, t.z - iz) < 1.7) t.damage(9 * c.difficulty.dmg, this.x, this.z);
        }
        if (k >= 1) { this.state = 'hover'; this.cd = 6 + Math.random() * 3; }
        break;
      }
    }
    this.loopSnd?.setPos(this.x, this.y, this.z);
    this.syncBody();
  }

  render(dt: number): void {
    this.place();
    for (let i = 0; i < 2; i++) this.fans[i].rotation.y += dt * (this.podHp[i] > 0 ? 30 : 4);
    this.spinRotors(dt, 26);
    setTell(this.mat, this.alive && this.state === 'paint' ? 0.6 + 0.4 * Math.sin(this.t * 30) : 0);
    setGlbTell(this.glb, this.alive && this.state === 'paint' ? 0.6 + 0.4 * Math.sin(this.t * 30) : 0);
    if (this.alive && (this.podHp[0] < 130 || this.podHp[1] < 130) && Math.random() < 0.3) this.host.ctx.fx.smokePuff(this.x, this.y + 0.5, this.z, 0.6);
  }

  aimPoints(out: AimPoints): void {
    out.add(this.x, this.y, this.z, false);
    const c = Math.cos(this.heading), s = Math.sin(this.heading);
    out.add(this.x - 3.3 * c, this.y, this.z + 3.3 * s, true);
    out.add(this.x + 3.3 * c, this.y, this.z - 3.3 * s, true);
  }
}

// ================================================================== JAVELIN

let javelinGeo: THREE.BufferGeometry | null = null;

export class Javelin extends AirUnit {
  readonly type = 'javelin' as const;
  private state: 'warn' | 'run' | 'gone' = 'warn';
  private t = 0;
  private dirX = 1; private dirZ = 0;
  private sx = 0; private sz = 0;
  private corridor = -1;
  private bombT = 0;
  private dropped = 0;
  private siren: LoopHandle | null = null;
  private burner: THREE.Mesh;
  static readonly SPEED = 72;
  static readonly WARN = 2;

  /** A run crosses the base through the aim point at heading `a` (from a random side by default). */
  constructor(host: AirHost, aimX: number, aimZ: number, a = Math.random() * Math.PI * 2) {
    super(host, 380, aimX - Math.sin(a) * (Javelin.SPEED * Javelin.WARN + 60), 26, aimZ - Math.cos(a) * (Javelin.SPEED * Javelin.WARN + 60));
    const dx = Math.sin(a), dz = Math.cos(a);
    this.dirX = dx; this.dirZ = dz;
    this.sx = aimX; this.sz = aimZ;
    this.heading = a;
    this.radius = 3;
    if (!javelinGeo) {
      const k = new Kit();
      k.add(new THREE.ConeGeometry(0.7, 3.2, 12), DARK, 0, 0, 0, 4.4, Math.PI / 2);            // nose
      k.box(1.4, 1.0, 5.6, PLATE, 0, 0, 0.4);
      k.box(0.8, 0.4, 1.6, 0xff2a20, 0.8, 0, 0.6, 2.6);                                         // canopy glow
      // delta wings
      const wing = new THREE.BufferGeometry();
      const v = new Float32Array([0, 0, 2.5, -5.2, 0, -3.0, 5.2, 0, -3.0, 0, 0, 2.5, 5.2, 0, -3.0, -5.2, 0, -3.0]);
      wing.setAttribute('position', new THREE.BufferAttribute(v, 3)); wing.computeVertexNormals();
      k.add(wing, PLATE, 0, 0, -0.1, 0);
      k.box(0.15, 1.8, 1.6, PLATE, 0, 0, 1.0, -2.8, 0.35);                                       // fin
      k.add(new THREE.CylinderGeometry(0.55, 0.6, 0.6, 14), MECH, 0, 0, 0, -2.6, Math.PI / 2);
      javelinGeo = k.build();
    }
    this.object.add(outlined(javelinGeo, this.mat, 0.08, host.ctx.shadows));
    this.burner = new THREE.Mesh(new THREE.ConeGeometry(0.5, 2.4, 12, 1, true).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.5, 0.5), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.burner.position.z = -4;
    this.object.add(this.burner);
    const { R } = host.ctx.physics;
    if (this.useModel(glbVisual('f15', F15_SCALE, 'middle', host.ctx.shadows))) {
      // F-15: two afterburners at the tail, hitbox over fuselage and wings
      this.burner.visible = true;
      this.burner.position.set(-0.5, -0.15, -7.6); this.burner.scale.setScalar(0.9);
      const b2 = this.burner.clone(); b2.position.x = 0.5; this.burner.add(b2); b2.position.set(1.0, 0, 0);
      this.addCollider(R.ColliderDesc.cuboid(1.2, 0.8, 7.4), 'body');
      this.addCollider(R.ColliderDesc.cuboid(5.0, 0.25, 2.2).setTranslation(0, -0.1, -1.6), 'body');
    } else this.addCollider(R.ColliderDesc.cuboid(2.6, 0.6, 3.6), 'body');
    // the warning: red corridor across the base and a rising siren
    const half = 50;
    // (a co-op client gets the host's corridor through the effect stream)
    if (!host.ctx.visualOnly) this.corridor = host.ctx.fx.telegraph(aimX - dx * half, aimZ - dz * half, aimX + dx * half, aimZ + dz * half, 7, Javelin.WARN + 1.4);
    this.siren = host.ctx.audio.loop('siren', 'world', 0.55);
    this.object.visible = false;
    this.syncBody();
  }

  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    this.t += dt;
    if (!this.alive) { this.siren?.stop(); this.siren = null; if (this.crashing) this.updateCrash(dt, 7, 90, 1.6); else this.deadTime += dt; this.syncBody(); return; }
    if (this.state === 'warn') {
      this.siren?.setRate(0.7 + this.t / Javelin.WARN * 0.9);
      this.x += this.dirX * Javelin.SPEED * dt; this.z += this.dirZ * Javelin.SPEED * dt;
      if (this.t >= Javelin.WARN) { this.state = 'run'; this.object.visible = true; this.siren?.stop(); this.siren = null; this.host.ctx.audio.play('jet', 'world', 1, 1, this.x, this.y, this.z); }
    } else if (this.state === 'run') {
      this.x += this.dirX * Javelin.SPEED * dt; this.z += this.dirZ * Javelin.SPEED * dt;
      // bombs along the corridor
      const along = (this.x - this.sx) * this.dirX + (this.z - this.sz) * this.dirZ;
      this.bombT -= dt;
      if (along > -44 && along < 44 && this.bombT <= 0 && this.dropped < 9) {
        this.bombT = 9 / Javelin.SPEED;
        this.dropped++;
        this.host.ctx.proj.lobShell(this.x, this.y - 1, this.z, this.x + this.dirX * 10, this.z + this.dirZ * 10, 1.1);
      }
      if (along > 140) { this.state = 'gone'; this.alive = false; this.hp = 0; this.dropColliders(); this.object.visible = false; this.deadTime = 1; }
    }
    this.dist = Math.hypot(this.tgt.x - this.x, this.tgt.z - this.z);
    this.syncBody();
  }

  render(): void {
    this.place();
    this.burner.scale.set(1, 1, 0.8 + Math.random() * 0.4);
  }

  /** Flew off without being shot down: not a kill. */
  get escaped(): boolean { return this.state === 'gone'; }
  netState(): number[] { return [this.state === 'run' ? 1 : 0, Math.round(this.sx * 10) / 10, Math.round(this.sz * 10) / 10, Math.round(Math.atan2(this.dirX, this.dirZ) * 1000) / 1000]; }
  applyNetState(s: number[]): void { if (s[0] === 1 && this.state === 'warn') { this.state = 'run'; this.object.visible = true; this.siren?.stop(); this.siren = null; } }
  aimPoints(out: AimPoints): void { if (this.state === 'run') out.add(this.x, this.y, this.z, false); }
  dispose(): void { this.siren?.stop(); if (this.corridor >= 0) this.host.ctx.fx.endTelegraph(this.corridor); super.dispose(); }
}

// ================================================================== MULE

let muleGeo: THREE.BufferGeometry | null = null;

export class Mule extends AirUnit {
  readonly type = 'mule' as const;
  private state: 'in' | 'descend' | 'hover' | 'out' = 'in';
  private t = 0;
  private dropX: number; private dropZ: number;
  private cargo: EnemyType[];
  private exit: THREE.Vector3;
  private engines: THREE.Mesh[] = [];
  private dustMark = -1;
  private podHp = [220, 220];

  constructor(host: AirHost, lane: AirLane, dropX: number, dropZ: number, cargo: EnemyType[]) {
    super(host, 700, laneStart(lane, 0.4).x, laneStart(lane, 0.4).y, laneStart(lane, 0.4).z);
    this.podHp = this.podHp.map(v => v * host.ctx.difficulty.hp);
    this.dropX = dropX; this.dropZ = dropZ;
    this.cargo = cargo;
    this.exit = laneStart(lane, 0.0);
    this.radius = 3;
    if (!muleGeo) {
      const k = new Kit();
      k.box(2.4, 2.0, 6.0, DARK, 0, 0, 0);                                                       // cargo body
      k.box(2.0, 1.0, 1.6, PLATE, 0, 0.3, 3.4, 0, 0.35);                                         // cockpit
      k.box(1.6, 0.25, 0.8, 0xff2a20, 0.9, 0, 0.75, 3.7, 0.35);                                  // glass glow
      k.box(2.2, 0.15, 2.0, PLATE, 0, -0.9, -3.4, 0, -0.5);                                      // rear ramp
      k.box(6.6, 0.25, 1.4, PLATE, 0, 0.9, 0.4);                                                 // wing
      k.box(0.15, 1.4, 1.4, PLATE, 0, 1.3, -2.8);                                                // fin
      for (const sx of [-1, 1]) k.box(0.3, 0.3, 1.8, MECH, 0, sx * 1.35, -0.6, 0.2);             // skids
      muleGeo = k.build();
    }
    this.object.add(outlined(muleGeo, this.mat, 0.07, host.ctx.shadows));
    const engGeo = new THREE.CylinderGeometry(0.6, 0.6, 2.0, 14);
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 1.2, 0.4) });
    for (const sx of [-1, 1]) {
      const e = new THREE.Mesh(engGeo, this.mat);
      e.position.set(sx * 3.4, 0.9, 0.4);
      const g = new THREE.Mesh(new THREE.CircleGeometry(0.45, 14), glow); g.rotation.x = Math.PI / 2; g.position.y = -1.01; e.add(g);
      this.engines.push(e); this.object.add(e);
    }
    const { R } = host.ctx.physics;
    if (this.useModel(glbVisual('ah64', AH64_SCALE * 1.08, 'middle', host.ctx.shadows))) {
      addEngineGlow(this.object, 1.08);
      this.addCollider(R.ColliderDesc.cuboid(1.0, 1.1, 3.5).setTranslation(0, -0.3, 0.8), 'body');
      this.addCollider(R.ColliderDesc.cuboid(0.4, 0.65, 2.8).setTranslation(0, 0, -4.3), 'body');
      for (const [i, sx] of [[0, -1], [1, 1]] as const) this.addCollider(R.ColliderDesc.ball(AH64_POD.r * 1.08).setTranslation(sx * AH64_POD.x * 1.08, AH64_POD.y * 1.08, AH64_POD.z * 1.08), i === 0 ? 'pod0' : 'pod1');
    } else {
      this.addCollider(R.ColliderDesc.cuboid(1.2, 1.0, 3.4), 'body');
      this.addCollider(R.ColliderDesc.cuboid(0.65, 1.0, 0.65).setTranslation(-3.4, 0.9, 0.4), 'pod0');
      this.addCollider(R.ColliderDesc.cuboid(0.65, 1.0, 0.65).setTranslation(3.4, 0.9, 0.4), 'pod1');
    }
    this.loopSnd = host.ctx.audio.loop('rotor', 'enemies', 0.45);
    this.loopSnd?.setRate(0.8);
    this.syncBody();
  }

  damage(amount: number, part: HitPart, kind: DamageKind, dx: number, dy: number, dz: number, fromPlayer: boolean) {
    const r = super.damage(amount, part, kind, dx, dy, dz, fromPlayer);
    if (this.alive && r.dealt > 0 && (part === 'pod0' || part === 'pod1')) {
      const i = part === 'pod0' ? 0 : 1;
      this.podHp[i] -= r.dealt;
      if (this.podHp[i] <= 0) { this.hp = 0; this.alive = false; r.killed = true; this.die(kind); }
    }
    return r;
  }

  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    if (!this.alive) {
      if (this.dustMark >= 0) { this.host.ctx.fx.endMarker(this.dustMark); this.dustMark = -1; }
      if (this.crashing) this.updateCrash(dt, 7, 100, 1.5); else this.deadTime += dt;
      this.syncBody();
      return;
    }
    this.pickTarget();
    this.t += dt;
    switch (this.state) {
      case 'in':
        if (this.flyTo(this.dropX, 16, this.dropZ, 15, 1.2, dt) < 4) { this.state = 'descend'; this.t = 0; }
        break;
      case 'descend':
        if (this.flyTo(this.dropX, 5, this.dropZ, 5, 2, dt) < 0.6) {
          this.state = 'hover'; this.t = 0;
          this.dustMark = this.host.ctx.fx.marker(this.dropX, this.dropZ, 4.5, 4);
        }
        break;
      case 'hover':
        this.vx *= 1 - dt * 3; this.vy = Math.sin(this.t * 2) * 0.3; this.vz *= 1 - dt * 3;
        this.integrate(dt);
        if (Math.random() < dt * 20) this.host.ctx.fx.impact(this.dropX + (Math.random() - 0.5) * 7, 0.05, this.dropZ + (Math.random() - 0.5) * 7, 0, 1, 0, 'sand', false);
        if (this.t > 4) {
          // ramp down: the squad deploys
          this.ah.dropInfantry(this.cargo, this.dropX, this.dropZ);
          this.cargo = [];
          if (this.dustMark >= 0) { this.host.ctx.fx.endMarker(this.dustMark); this.dustMark = -1; }
          this.state = 'out'; this.t = 0;
        }
        break;
      case 'out':
        if (this.flyTo(this.exit.x, this.exit.y, this.exit.z, 18, 0.8, dt) < 10 || this.t > 14) {
          this.alive = false; this.hp = 0; this.dropColliders(); this.object.visible = false; this.deadTime = 1; this.loopSnd?.stop(); this.loopSnd = null; this.escapedOut = true;
        }
        break;
    }
    this.spinRotors(dt, 24);
    this.loopSnd?.setPos(this.x, this.y, this.z);
    this.syncBody();
  }

  escapedOut = false;
  /** Flew away after unloading: not a kill. */
  get escaped(): boolean { return this.escapedOut; }

  render(): void {
    this.place();
    const tilt = this.state === 'hover' || this.state === 'descend' ? 0 : 0.5;
    for (const e of this.engines) e.rotation.x += (tilt - e.rotation.x) * 0.05;
  }

  aimPoints(out: AimPoints): void {
    out.add(this.x, this.y, this.z, false);
    const c = Math.cos(this.heading), s = Math.sin(this.heading);
    out.add(this.x - 3.4 * c, this.y + 0.9, this.z + 3.4 * s, true);
    out.add(this.x + 3.4 * c, this.y + 0.9, this.z - 3.4 * s, true);
  }
}
