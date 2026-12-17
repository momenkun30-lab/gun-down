// Salvage drops: health (green), armour (cyan), ammo (white). They bob and spin, and are
// pulled to the player inside 4 m. The drop table leans toward what the player is short of.
import * as THREE from 'three';
import type { CombatCtx } from './context';
import { cloneModel } from '../world/models';

type Kind = 'health' | 'armour' | 'ammo' | 'skylance';
interface Drop { kind: Kind; active: boolean; mesh: THREE.Mesh; x: number; y: number; z: number; vx: number; vz: number; t: number; pull: number }

const COLORS: Record<Kind, THREE.Color> = { health: new THREE.Color(0.3, 2.4, 0.6), armour: new THREE.Color(0.2, 1.8, 2.6), ammo: new THREE.Color(2.2, 2.2, 2.0), skylance: new THREE.Color(2.6, 1.6, 0.3) };

export class Pickups {
  readonly root = new THREE.Group();
  private drops: Drop[] = [];
  onPickup: (kind: Kind) => void = () => {};
  /** MAGNET raises the pull range; FIELD MEDIC makes med packs stronger. */
  magnetRange = 4;
  healMul = 1;
  /** Wave 4 supply drop: a crate with a light beam that holds the Skylance. */
  private crate: THREE.Group;
  private crateOn = false;
  private crateT = 0;

  constructor(private ctx: CombatCtx, private ammoFraction: () => number) {
    const geos: Record<Exclude<Kind, 'skylance'>, THREE.BufferGeometry> = {
      health: new THREE.BoxGeometry(0.32, 0.22, 0.32),
      armour: new THREE.OctahedronGeometry(0.22),
      ammo: new THREE.BoxGeometry(0.36, 0.18, 0.22),
    };
    // supply crate: olive case with a tall amber beacon beam
    this.crate = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.5, 0.6), new THREE.MeshStandardMaterial({ color: 0x4d5338, roughness: 0.7, metalness: 0.3, emissive: COLORS.skylance, emissiveIntensity: 0.15 }));
    box.position.y = 0.25;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 40, 12, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(2, 1.2, 0.2), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    beam.position.y = 20;
    // imported ammo crate (open case of stick grenades) instead of the plain box, when loaded
    const crateGlb = cloneModel('crate');
    if (crateGlb) {
      box.visible = false;
      const holder = new THREE.Group(); holder.name = 'supply_crate_glb';
      crateGlb.scale.setScalar(1.6);
      holder.add(crateGlb);
      // amber glow under the case so it still reads as the supply drop from across the base
      const glow = new THREE.Mesh(new THREE.CircleGeometry(1.2, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.9, 0.15), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.rotation.x = -Math.PI / 2; glow.position.y = 0.02;
      this.crate.add(holder, glow);
      box.removeFromParent();
      this.crate.add(beam);
    } else this.crate.add(box, beam);
    this.crate.visible = false;
    this.root.add(this.crate);
    for (const kind of ['health', 'armour', 'ammo'] as const) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x202224, emissive: COLORS[kind], emissiveIntensity: 1, roughness: 0.4, metalness: 0.4 });
      for (let i = 0; i < 6; i++) {
        const mesh = new THREE.Mesh(geos[kind], mat);
        mesh.visible = false;
        this.root.add(mesh);
        this.drops.push({ kind, active: false, mesh, x: 0, y: 0, z: 0, vx: 0, vz: 0, t: 0, pull: 0 });
      }
    }
  }

  /** Rolls the drop table at a position. */
  maybeDrop(x: number, z: number, chance: number, count = 1): void {
    for (let n = 0; n < count; n++) {
      if (Math.random() > chance) continue;
      const h = this.ctx.health;
      const wH = 0.15 + (1 - h.health / h.maxHealth) * 1.4;
      const wA = 0.15 + (1 - h.armour / h.maxArmour) * 0.7;
      const wM = 0.2 + (1 - this.ammoFraction()) * 1.4;
      const r = Math.random() * (wH + wA + wM);
      const kind: Kind = r < wH ? 'health' : r < wH + wA ? 'armour' : 'ammo';
      const d = this.drops.find(k => k.kind === kind && !k.active) ?? this.drops.find(k => k.kind === kind)!;
      Object.assign(d, { active: true, x: x + (Math.random() - 0.5), y: 0.4, z: z + (Math.random() - 0.5), vx: (Math.random() - 0.5) * 3, vz: (Math.random() - 0.5) * 3, t: 0, pull: 0 });
      d.mesh.visible = true;
    }
  }

  /** Drops the Skylance crate at (x, z). */
  dropCrate(x: number, z: number): void { this.crate.position.set(x, 0, z); this.crate.visible = true; this.crateOn = true; this.crateT = 0; }
  get crateActive(): boolean { return this.crateOn; }
  get cratePos(): { x: number; z: number } { return { x: this.crate.position.x, z: this.crate.position.z }; }

  update(dt: number): void {
    const p = this.ctx.player;
    if (this.crateOn) {
      this.crateT += dt;
      this.crate.children[0].rotation.y = Math.sin(this.crateT) * 0.1;
      if (Math.hypot(p.x - this.crate.position.x, p.z - this.crate.position.z) < 1.6 && !this.ctx.health.dead) {
        this.crateOn = false; this.crate.visible = false;
        this.ctx.audio.play('pickup', 'ui', 1, 0.6);
        this.onPickup('skylance');
      }
    }
    for (const d of this.drops) {
      if (!d.active) continue;
      d.t += dt;
      const dx = p.x - d.x, dy = p.y + 0.9 - d.y, dz = p.z - d.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < this.magnetRange && !this.ctx.health.dead) {
        d.pull = Math.min(18, d.pull + dt * 30);
        d.x += (dx / dist) * d.pull * dt; d.y += (dy / dist) * d.pull * dt; d.z += (dz / dist) * d.pull * dt;
      } else {
        d.pull = 0;
        d.x += d.vx * dt; d.z += d.vz * dt;
        d.vx *= 1 - dt * 3; d.vz *= 1 - dt * 3;
        d.y = 0.45 + Math.sin(d.t * 3) * 0.08;
      }
      if (dist < 0.9) { this.collect(d); continue; }
      if (d.t > 30) { d.active = false; d.mesh.visible = false; continue; }
      d.mesh.position.set(d.x, d.y, d.z);
      d.mesh.rotation.y = d.t * 2.5;
    }
  }

  private collect(d: Drop): void {
    d.active = false; d.mesh.visible = false;
    const h = this.ctx.health;
    if (d.kind === 'health') h.heal(30 * this.healMul, 0);
    if (d.kind === 'armour') h.heal(0, 40);
    this.ctx.audio.play('pickup', 'ui', 0.7, d.kind === 'health' ? 1 : d.kind === 'armour' ? 1.2 : 0.85);
    this.onPickup(d.kind);
  }

  clear(): void { for (const d of this.drops) { d.active = false; d.mesh.visible = false; } this.crateOn = false; this.crate.visible = false; this.magnetRange = 4; this.healMul = 1; }
}
