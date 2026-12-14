// Salvage drops: health (green), armour (cyan), ammo (white). They bob and spin, and are
// pulled to the player inside 4 m. The drop table leans toward what the player is short of.
import * as THREE from 'three';
import type { CombatCtx } from './context';

type Kind = 'health' | 'armour' | 'ammo';
interface Drop { kind: Kind; active: boolean; mesh: THREE.Mesh; x: number; y: number; z: number; vx: number; vz: number; t: number; pull: number }

const COLORS: Record<Kind, THREE.Color> = { health: new THREE.Color(0.3, 2.4, 0.6), armour: new THREE.Color(0.2, 1.8, 2.6), ammo: new THREE.Color(2.2, 2.2, 2.0) };

export class Pickups {
  readonly root = new THREE.Group();
  private drops: Drop[] = [];
  onPickup: (kind: Kind) => void = () => {};

  constructor(private ctx: CombatCtx, private ammoFraction: () => number) {
    const geos: Record<Kind, THREE.BufferGeometry> = {
      health: new THREE.BoxGeometry(0.32, 0.22, 0.32),
      armour: new THREE.OctahedronGeometry(0.22),
      ammo: new THREE.BoxGeometry(0.36, 0.18, 0.22),
    };
    for (const kind of ['health', 'armour', 'ammo'] as Kind[]) {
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

  update(dt: number): void {
    const p = this.ctx.player;
    for (const d of this.drops) {
      if (!d.active) continue;
      d.t += dt;
      const dx = p.x - d.x, dy = p.y + 0.9 - d.y, dz = p.z - d.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 4 && !this.ctx.health.dead) {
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
    if (d.kind === 'health') h.heal(30, 0);
    if (d.kind === 'armour') h.heal(0, 40);
    this.ctx.audio.play('pickup', 'ui', 0.7, d.kind === 'health' ? 1 : d.kind === 'armour' ? 1.2 : 0.85);
    this.onPickup(d.kind);
  }

  clear(): void { for (const d of this.drops) { d.active = false; d.mesh.visible = false; } }
}
