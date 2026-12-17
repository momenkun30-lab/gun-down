// SKYBREAKER — the wave 10 flying fortress, three phases:
//   1. Four engine pods (weak points). Belly cannon rakes a painted ground line; launches GNATs.
//   2. Descends. Four rocket turrets fire salvos onto landing circles; MULEs bring infantry.
//      Destroying every turret breaks the hull open.
//   3. Sweeping beam: anyone with a line of sight to the emitter burns, so get inside the hangars
//      or the wreck. After each sweep the core is exposed for 6 s. Dust-storm lighting.
//      Killing the core drops it onto the runway in slow motion.
import * as THREE from 'three';
import type { AimPoints } from '../combat/aim-assist';
import type { LoopHandle } from '../audio/audio';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { DamageKind, DamageResult, HitPart, ImpactSurface } from '../combat/types';
import { GROUP_WORLD } from '../world/physics';
import { AirUnit, Gnat, Mule, arena, type AirHost } from './air';
import { Kit } from './machines';
import { setTell } from './soldier-rig';

const DARK = 0x1f2124, PLATE = 0x32363a, MECH = 0x474b50;

export interface BossHost extends AirHost {
  addAir(e: AirUnit): void;
  onBossPhase(phase: 1 | 2 | 3): void;
  /** The core is gone: slow-motion crash, then victory. */
  onBossDown(x: number, z: number): void;
}

interface Part { name: HitPart; hp: number; max: number; x: number; y: number; z: number; collider: RAPIER.Collider | null; mesh: THREE.Object3D }

let hullGeo: THREE.BufferGeometry | null = null;

export class Skybreaker extends AirUnit {
  readonly type = 'skybreaker' as const;
  phase: 1 | 2 | 3 = 1;
  private bh: BossHost;
  private t = 0;
  private pods: Part[] = [];
  private turrets: Part[] = [];
  private core: Part;
  private coreOpen = 0;
  private hatch: THREE.Group;
  private coreMesh: THREE.Mesh;
  private beamMesh: THREE.Mesh;
  private beamSnd: LoopHandle | null = null;
  private rakeT = 5; private gnatT = 8; private salvoT = 4; private muleT = 10;
  private rake: { mark: number; t: number; x1: number; z1: number; x2: number; z2: number; hits: number } | null = null;
  private p3: 'sweep-charge' | 'sweep' | 'exposed' = 'sweep-charge';
  private p3T = 0;
  private sweepA = 0;
  private alt = 34;
  private down = false;
  private downT = 0;

  constructor(host: BossHost) {
    super(host, 1, arena().x, 40, arena().z - 90);
    this.bh = host;
    this.radius = 14;
    this.heading = 0;
    const d = host.ctx.difficulty.hp;
    if (!hullGeo) {
      const k = new Kit();
      // flying wing: central armoured hull, swept wings, tail booms (front = +Z)
      k.add(new THREE.SphereGeometry(1, 24, 14).scale(4.2, 2.4, 11), DARK, 0, 0, 0, 0);
      k.box(6.5, 1.6, 15, PLATE, 0, 1.3, -1);
      k.box(3.4, 0.6, 3.2, 0xff2a20, 0.9, 0, 1.6, 8.6);                                         // bridge glow
      const wing = (sx: number) => {
        const g = new THREE.BufferGeometry();
        const v = new Float32Array([0, 0, 5, sx * 17, 0, -3, 0, 0, -6, sx * 17, 0, -3, sx * 17, 0, -6.5, 0, 0, -6]);
        if (sx < 0) for (let i = 0; i < v.length; i += 9) { const t = [v[i + 3], v[i + 4], v[i + 5]]; v[i + 3] = v[i + 6]; v[i + 4] = v[i + 7]; v[i + 5] = v[i + 8]; v[i + 6] = t[0]; v[i + 7] = t[1]; v[i + 8] = t[2]; }
        g.setAttribute('position', new THREE.BufferAttribute(v, 3)); g.computeVertexNormals();
        return g;
      };
      for (const sx of [-1, 1]) {
        k.add(wing(sx), PLATE, 0, 0, 0.2, 0);
        k.add(wing(sx), DARK, 0, 0, -0.3, 0, Math.PI, 0, 0);
        k.box(1.2, 2.4, 9, DARK, 0, sx * 7.5, 0.4, -9);                                           // tail booms
        k.box(0.3, 3.4, 2.4, PLATE, 0, sx * 7.5, 2.2, -12.5);
        for (let i = 0; i < 6; i++) k.box(0.9, 0.25, 0.25, 0xff5a1a, 0.8, sx * (3 + i * 2.2), -0.35, -5.6);  // trailing-edge vents
      }
      k.box(1.4, 1.4, 4.5, MECH, 0, 0, -2.4, 3.5);                                                 // belly cannon housing
      k.add(new THREE.CylinderGeometry(0.35, 0.35, 4, 10), 0x111214, 0, 0, -2.6, 6.4, Math.PI / 2);
      hullGeo = k.build();
    }
    this.object.add(this.outline(hullGeo));
    // engine pods (phase 1 weak points)
    const podGeo = new THREE.CylinderGeometry(1.5, 1.7, 5.2, 16).rotateX(Math.PI / 2);
    const exhaust = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.3, 0.4) });
    for (let i = 0; i < 4; i++) {
      const x = [-12, -6, 6, 12][i], z = [-1.5, 1.5, 1.5, -1.5][i];
      const m = new THREE.Mesh(podGeo, this.mat);
      m.position.set(x, -1.2, z);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(1.2, 16), exhaust); glow.position.z = -2.65; glow.rotation.y = Math.PI; m.add(glow);
      const fan = new THREE.Mesh(new THREE.CircleGeometry(1.35, 16), new THREE.MeshBasicMaterial({ color: 0x6a7076 })); fan.position.z = 2.62; m.add(fan);
      this.object.add(m);
      this.pods.push({ name: `pod${i}`, hp: 520 * d, max: 520 * d, x, y: -1.2, z, collider: null, mesh: m });
    }
    // rocket turrets (phase 2): domes on the wings and hull
    const tGeo = new THREE.SphereGeometry(1.3, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    const barrelGeo = new THREE.BoxGeometry(1.4, 0.7, 1.8);
    for (let i = 0; i < 4; i++) {
      const x = [-9, -3, 3, 9][i], z = [-2, 4, 4, -2][i];
      const g = new THREE.Group();
      const dome = new THREE.Mesh(tGeo, this.mat);
      const pod = new THREE.Mesh(barrelGeo, this.mat); pod.position.set(0, 0.9, 0.5);
      g.add(dome, pod);
      g.position.set(x, 1.0, z);
      this.object.add(g);
      this.turrets.push({ name: `pod${4 + i}`, hp: 360 * d, max: 360 * d, x, y: 1.0, z, collider: null, mesh: g });
    }
    // armoured core under a hatch
    this.coreMesh = new THREE.Mesh(new THREE.SphereGeometry(1.6, 18, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.4, 0.3) }));
    this.coreMesh.position.set(0, -2.2, -1);
    this.object.add(this.coreMesh);
    this.hatch = new THREE.Group();
    for (const sx of [-1, 1]) { const h = new THREE.Mesh(new THREE.BoxGeometry(2, 0.3, 4), this.mat); h.position.set(sx * 1, 0, 0); h.name = `hatch${sx}`; this.hatch.add(h); }
    this.hatch.position.set(0, -2.6, -1);
    this.object.add(this.hatch);
    this.core = { name: 'weak', hp: 1800 * d, max: 1800 * d, x: 0, y: -2.2, z: -1, collider: null, mesh: this.coreMesh };
    // sweeping beam
    this.beamMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.4, 1, 12, 1, true).translate(0, -0.5, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.6, 0.4), transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.beamMesh.visible = false;
    this.beamMesh.frustumCulled = false;
    host.ctx.scene.add(this.beamMesh);

    const { R } = host.ctx.physics;
    this.addCollider(R.ColliderDesc.cuboid(4.2, 2.4, 11), 'shield');
    this.addCollider(R.ColliderDesc.cuboid(16, 0.6, 4.5).setTranslation(0, 0, -2.5), 'shield');
    for (const p of this.pods) p.collider = this.addCollider(R.ColliderDesc.cuboid(1.6, 1.6, 2.6).setTranslation(p.x, p.y, p.z), p.name);
    this.hp = 1e9;
    this.loopSnd = host.ctx.audio.loop('rotor', 'enemies', 0.7);
    this.loopSnd?.setRate(0.45);
    if (!host.ctx.visualOnly) host.ctx.audio.play('boss_horn', 'world', 1);
    this.syncBody();
  }

  private outline(geo: THREE.BufferGeometry): THREE.Object3D {
    const g = new THREE.Group();
    const m = new THREE.Mesh(geo, this.mat);
    m.castShadow = this.host.ctx.shadows;
    g.add(m);
    return g;
  }

  /** 0..1 health of the current phase (HUD boss bar). */
  get phaseFrac(): number {
    const parts = this.phase === 1 ? this.pods : this.phase === 2 ? this.turrets : [this.core];
    let hp = 0, max = 0;
    for (const p of parts) { hp += Math.max(0, p.hp); max += p.max; }
    return max > 0 ? hp / max : 0;
  }
  get defeated(): boolean { return this.down; }

  damage(amount: number, part: HitPart, kind: DamageKind, dx: number, dy: number, dz: number, fromPlayer: boolean): DamageResult {
    const r = { dealt: 0, crit: false, killed: false, blocked: false, surface: 'metal' as ImpactSurface };
    if (!this.alive || this.down) return r;
    const all = [...this.pods, ...this.turrets, this.core];
    const p = all.find(q => q.name === part && q.collider);
    if (!p) {
      // armour: explosions scratch it, bullets spark off
      r.blocked = kind !== 'explosion'; r.surface = 'metal';
      return r;
    }
    const m = this.partMultiplier(part);
    const mods = this.host.ctx.mods;
    const dealt = amount * m.mul * (fromPlayer ? mods.damage * (m.crit ? mods.critMul : 1) * mods.airDamage : 1);
    p.hp -= dealt;
    r.dealt = dealt; r.crit = m.crit; r.surface = m.surface;
    this.flash = 0.08;
    if (p.hp <= 0) this.breakPart(p);
    if (this.down) r.killed = true;
    void dx; void dy; void dz;
    return r;
  }

  private world(p: { x: number; y: number; z: number }, out: THREE.Vector3): THREE.Vector3 {
    out.set(p.x, p.y, p.z);
    return this.object.localToWorld(out);
  }

  private breakPart(p: Part): void {
    const c = this.host.ctx;
    if (p.collider) { c.hits.remove(p.collider.handle); c.physics.world.removeCollider(p.collider, false); this.colliders = this.colliders.filter(q => q !== p.collider); p.collider = null; }
    const w = this.world(p, new THREE.Vector3());
    c.fx.explosion(w.x, w.y, w.z, 1.1);
    c.audio.play('grenade_blast', 'world', 1, 0.8, w.x, w.y, w.z);
    c.feel.addShake(0.3);
    if (p !== this.core) { p.mesh.visible = false; this.ah.onAirDown(this, false); }
    if (this.phase === 1 && this.pods.every(q => q.hp <= 0)) this.setPhase(2);
    else if (this.phase === 2 && this.turrets.every(q => q.hp <= 0)) this.setPhase(3);
    else if (p === this.core) this.defeat();
  }

  private setPhase(ph: 2 | 3): void {
    const { R } = this.host.ctx.physics;
    this.phase = ph;
    this.t = 0;
    if (ph === 2) {
      this.alt = 20;
      for (const t of this.turrets) t.collider = this.addCollider(R.ColliderDesc.cuboid(1.3, 1.2, 1.3).setTranslation(t.x, t.y + 0.4, t.z), t.name);
    } else {
      this.alt = 22;
      this.p3 = 'sweep-charge'; this.p3T = 0;
    }
    this.host.ctx.audio.play('boss_horn', 'world', 1, ph === 2 ? 1.1 : 1.2);
    this.bh.onBossPhase(ph);
  }

  private defeat(): void {
    this.down = true;
    this.alive = false;
    this.hp = 0;
    this.beamSnd?.stop(); this.beamSnd = null;
    this.beamMesh.visible = false;
    this.dropColliders();
    this.bh.onBossDown(this.x, this.z);
  }

  private exposeCore(on: boolean): void {
    const { R } = this.host.ctx.physics;
    if (on && !this.core.collider && this.core.hp > 0) this.core.collider = this.addCollider(R.ColliderDesc.ball(1.8).setTranslation(this.core.x, this.core.y, this.core.z), 'weak');
    if (!on && this.core.collider) { this.host.ctx.hits.remove(this.core.collider.handle); this.host.ctx.physics.world.removeCollider(this.core.collider, false); this.colliders = this.colliders.filter(q => q !== this.core.collider); this.core.collider = null; }
  }

  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt);
    const c = this.host.ctx;
    if (this.down) {
      // crash: nose down onto the runway, explosions all along the hull
      this.downT += dt;
      this.vy -= 6 * dt;
      this.x += (arena().x - this.x) * dt * 0.3; this.z += (arena().z + 3 - this.z) * dt * 0.3;
      this.y = Math.max(2.5, this.y + this.vy * dt);
      this.pitchV = Math.min(0.35, this.pitchV + dt * 0.2);
      this.bank += dt * 0.15;
      if (Math.random() < dt * 14) {
        const a = new THREE.Vector3((Math.random() - 0.5) * 30, 0, (Math.random() - 0.5) * 18);
        this.object.localToWorld(a);
        c.fx.explosion(a.x, a.y, a.z, 0.8 + Math.random() * 0.6);
        if (Math.random() < 0.3) c.audio.play('grenade_blast', 'world', 0.8, 0.7, a.x, a.y, a.z);
      }
      if (this.y <= 2.6 && this.downT > 0.5 && !this.crashedDone) {
        this.crashedDone = true;
        c.explode(this.x, 1, this.z, 14, 300, true, 2.6);
        c.feel.addShake(1);
      }
      if (this.downT > 4) { this.object.visible = false; this.deadTime = 10; }
      this.syncBodySafe();
      return;
    }
    this.pickTarget();
    const p = this.tgt;
    this.t += dt;
    // slow figure-eight over the base
    const tt = c.time * 0.05;
    const tx = arena().x + Math.sin(tt) * 22, tz = arena().z + Math.sin(tt * 2) * 12 - 4;
    this.flyTo(tx, this.alt, tz, this.phase === 1 ? 6 : 4, 0.4, dt);

    if (this.phase === 1) {
      // belly cannon rake
      this.rakeT -= dt;
      if (!this.rake && this.rakeT <= 0 && !p.dead) {
        const a = Math.random() * Math.PI;
        const x1 = p.x - Math.sin(a) * 15, z1 = p.z - Math.cos(a) * 15, x2 = p.x + Math.sin(a) * 15, z2 = p.z + Math.cos(a) * 15;
        this.rake = { mark: c.fx.telegraph(x1, z1, x2, z2, 3.2, 2.5), t: 0, x1, z1, x2, z2, hits: 0 };
        c.audio.play('incoming', 'enemies', 1, 0.8, p.x, 1, p.z);
      }
      if (this.rake) {
        this.rake.t += dt;
        const k = (this.rake.t - 1.2) / 1.2;
        const want = Math.floor(Math.max(0, k) * 9);
        while (this.rake.hits < Math.min(9, want)) {
          const f = this.rake.hits / 8;
          const ix = this.rake.x1 + (this.rake.x2 - this.rake.x1) * f, iz = this.rake.z1 + (this.rake.z2 - this.rake.z1) * f;
          c.fx.tracer(this.x, this.y - 2.6, this.z + 6, ix, 0.1, iz, 400);
          c.explode(ix, 0.2, iz, 3, 28, false, 0.5);
          this.rake.hits++;
        }
        if (this.rake.t > 2.5) { c.fx.endTelegraph(this.rake.mark); this.rake = null; this.rakeT = 6 + Math.random() * 2; }
      }
      // GNAT launches
      this.gnatT -= dt;
      if (this.gnatT <= 0) {
        this.gnatT = 16;
        const lane = c.layout.airLanes[Math.floor(Math.random() * c.layout.airLanes.length)];
        for (let i = 0; i < 3; i++) {
          const g = new Gnat(this.bh, lane, i - 1);
          g.x = this.x + (i - 1) * 3; g.y = this.y - 3; g.z = this.z;
          this.bh.addAir(g);
        }
      }
    } else if (this.phase === 2) {
      this.salvoT -= dt;
      if (this.salvoT <= 0 && !p.dead) {
        this.salvoT = 5;
        const w = new THREE.Vector3();
        for (const t of this.turrets) {
          if (t.hp <= 0) continue;
          this.world(t, w);
          for (let i = 0; i < 3; i++) {
            const ox = p.x + (Math.random() - 0.5) * 8, oz = p.z + (Math.random() - 0.5) * 8;
            c.proj.lobShell(w.x, w.y + 1, w.z, ox, oz, 1.5 + i * 0.2);
          }
          c.audio.play('rocket', 'enemies', 0.7, 0.9, w.x, w.y, w.z);
        }
      }
      this.muleT -= dt;
      if (this.muleT <= 0) {
        this.muleT = 22;
        const lanes = c.layout.airLanes, lane = lanes[Math.floor(Math.random() * lanes.length)];
        const drops = c.layout.supplyDrops;
        let best = drops[0], bd = -1;
        for (const dd of drops) { const dist = Math.hypot(dd.pos.x - p.x, dd.pos.z - p.z); if (dist > 14 && (bd < 0 || dist < bd)) { bd = dist; best = dd; } }
        this.bh.addAir(new Mule(this.bh, lane, best.pos.x, best.pos.z, ['trooper', 'trooper', 'trooper']));
      }
    } else {
      this.p3T += dt;
      if (this.p3 === 'sweep-charge') {
        this.coreOpen = Math.max(0, this.coreOpen - dt * 2);
        this.exposeCore(false);
        if (this.p3T > 1.2) { this.p3 = 'sweep'; this.p3T = 0; this.sweepA = Math.atan2(p.x - this.x, p.z - this.z) - 1.2; this.beamSnd = c.audio.loop('beam', 'enemies', 0.8); }
      } else if (this.p3 === 'sweep') {
        // the beam sweeps across the base; anyone the emitter can see takes damage
        this.sweepA += dt * 0.6;
        const ox = this.x, oy = this.y - 2.8, oz = this.z;
        const gx = ox + Math.sin(this.sweepA) * 26, gz = oz + Math.cos(this.sweepA) * 26;
        this.beamMesh.visible = true;
        this.beamMesh.position.set(ox, oy, oz);
        const dir = new THREE.Vector3(gx - ox, 0.05 - oy, gz - oz);
        const len = dir.length();
        this.beamMesh.scale.set(1, len, 1);
        this.beamMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
        if (Math.random() < dt * 30) c.fx.impact(gx, 0.05, gz, 0, 1, 0, 'energy', true);
        for (const t of c.players) {
          if (t.dead) continue;
          const vx = t.x - ox, vy = t.y + 1.2 - oy, vz = t.z - oz, vd = Math.hypot(vx, vy, vz);
          const blocked = c.physics.rayDistance(ox, oy, oz, vx / vd, vy / vd, vz / vd, vd - 0.6, undefined, GROUP_WORLD) >= 0;
          if (!blocked) t.damage(24 * dt * c.difficulty.dmg, ox, oz);
        }
        this.beamSnd?.setPos(gx, 1, gz);
        if (this.p3T > 4) { this.p3 = 'exposed'; this.p3T = 0; this.beamMesh.visible = false; this.beamSnd?.stop(); this.beamSnd = null; c.audio.play('wave_clear', 'ui', 0.6, 0.7); }
      } else {
        // the core hangs open for 6 s
        this.coreOpen = Math.min(1, this.coreOpen + dt * 3);
        this.exposeCore(true);
        if (this.p3T > 6) { this.p3 = 'sweep-charge'; this.p3T = 0; }
      }
    }
    this.loopSnd?.setPos(this.x, this.y, this.z);
    this.syncBodySafe();
  }

  private crashedDone = false;
  private syncBodySafe(): void { this.syncBody(); }

  netState(): number[] {
    return [this.phase, +this.coreOpen.toFixed(2), this.p3 === 'sweep' ? 1 : 0, +this.sweepA.toFixed(3), ...this.pods.map(p => Math.round(p.hp)), ...this.turrets.map(p => Math.round(p.hp)), Math.round(this.core.hp), this.down ? 1 : 0, this.p3 === 'exposed' ? 1 : this.p3 === 'sweep' ? 2 : 0];
  }
  applyNetState(s: number[]): void {
    const ph = s[0] as 1 | 2 | 3;
    if (ph > this.phase) this.setPhase(ph as 2 | 3);
    this.coreOpen = s[1];
    this.pods.forEach((p, i) => { p.hp = s[4 + i]; if (p.hp <= 0 && p.collider) this.breakPart(p); });
    this.turrets.forEach((p, i) => { p.hp = s[8 + i]; if (p.hp <= 0 && p.collider) this.breakPart(p); });
    this.core.hp = s[12];
    this.p3 = s[14] === 1 ? 'exposed' : s[14] === 2 ? 'sweep' : 'sweep-charge';
    this.exposeCore(this.p3 === 'exposed');
    // beam visuals
    if (s[2] === 1) {
      this.sweepA = s[3];
      const ox = this.x, oy = this.y - 2.8, oz = this.z;
      const gx = ox + Math.sin(this.sweepA) * 26, gz = oz + Math.cos(this.sweepA) * 26;
      const dir = new THREE.Vector3(gx - ox, 0.05 - oy, gz - oz);
      this.beamMesh.visible = true;
      this.beamMesh.position.set(ox, oy, oz);
      this.beamMesh.scale.set(1, dir.length(), 1);
      this.beamMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
    } else this.beamMesh.visible = false;
    if (s[13] === 1 && !this.down) this.defeat();
  }

  /** Shown on the HUD while the beam is charging or sweeping. */
  get beamWarning(): boolean { return this.phase === 3 && (this.p3 === 'sweep-charge' || this.p3 === 'sweep'); }
  get coreExposed(): boolean { return this.phase === 3 && this.p3 === 'exposed'; }

  render(dt: number): void {
    this.place();
    this.coreMesh.visible = this.phase === 3;
    this.hatch.children.forEach((h, i) => { h.rotation.z = (i === 0 ? 1 : -1) * this.coreOpen * 1.3; });
    (this.coreMesh.material as THREE.MeshBasicMaterial).color.setRGB(2 + 2 * this.coreOpen + Math.sin(performance.now() * 0.01) * this.coreOpen, 0.3, 0.25);
    setTell(this.mat, this.rake && this.rake.t < 1.2 ? 0.7 : this.p3 === 'sweep-charge' && this.phase === 3 ? 0.8 : 0);
    for (const p of this.pods) if (p.hp <= 0 && Math.random() < dt * 12) { const w = this.world(p, new THREE.Vector3()); this.host.ctx.fx.smokePuff(w.x, w.y, w.z, 1.4); }
  }

  protected partMultiplier(part: HitPart): { mul: number; crit: boolean; blocked: boolean; surface: ImpactSurface } {
    if (part === 'weak') return { mul: 2, crit: true, blocked: false, surface: 'crit' };
    if (part.startsWith('pod')) return { mul: 1.5, crit: true, blocked: false, surface: 'crit' };
    return { mul: 0, crit: false, blocked: true, surface: 'metal' };
  }

  aimPoints(out: AimPoints): void {
    const w = new THREE.Vector3();
    for (const p of this.phase === 1 ? this.pods : this.phase === 2 ? this.turrets : [this.core]) if (p.hp > 0 && p.collider) { this.world(p, w); out.add(w.x, w.y, w.z, true); }
  }

  get finished(): boolean { return this.down && this.downT > 6; }
  dispose(): void { this.beamSnd?.stop(); this.host.ctx.scene.remove(this.beamMesh); super.dispose(); }
}
