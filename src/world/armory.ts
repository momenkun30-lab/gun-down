// Armory depot on the big online map, south of the road outside KESTREL's east gate: a
// reinforced concrete store with a locked steel door. Shooting the door (any weapon; explosions
// too) dents and cracks it, with sparks on every hit, until it bursts open. Inside: weapon crates,
// the RPG-7 bazooka on an open crate and stacked rocket crates (218 rockets). Each player takes
// their own bazooka with E / the get-in button.
// Co-op: the host owns the door's health; the guest's hits are sent to the host, and the host
// sends the door state back (health share, broken).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CombatCtx } from '../combat/context';
import type { Damageable, DamageKind, DamageResult, HitPart } from '../combat/types';
import type { Collider } from './layout-types';

export const ARMORY = { x: 122, z: 40, halfX: 8, halfZ: 6, doorX: 122, doorZ: 34.3 };
const DOOR_HP = 420;
const TAKE_RANGE = 2.8;
const RES: DamageResult = { dealt: 0, crit: false, killed: false, blocked: false, surface: 'metal' };

const box = (id: string, mat: string, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): Collider =>
  ({ kind: 'box', id, mat: mat as never, c: { x: cx, y: cy, z: cz }, h: { x: hx, y: hy, z: hz }, yaw: 0, pitch: 0 });

function label(lines: { text: string; font: string; color: string; y: number }[], w: number, h: number, bg: string, stripe = false): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  if (stripe) {
    g.save(); g.beginPath(); g.rect(0, h - 26, w, 26); g.clip();
    for (let x = -40; x < w + 40; x += 36) { g.fillStyle = '#f2c230'; g.beginPath(); g.moveTo(x, h); g.lineTo(x + 18, h); g.lineTo(x + 44, h - 26); g.lineTo(x + 26, h - 26); g.fill(); }
    g.restore();
  }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const l of lines) { g.font = l.font; g.fillStyle = l.color; g.fillText(l.text, w / 2, l.y); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** The door is a target like a barrel: bullets and blasts wear it down. */
class ArmoryDoor implements Damageable {
  readonly team = 'prop' as const;
  readonly radius = 1.4;
  readonly px = ARMORY.doorX; readonly py = 1.7; readonly pz = ARMORY.doorZ;
  hp = DOOR_HP;
  constructor(private owner: Armory) {}
  get alive(): boolean { return !this.owner.broken; }
  damage(amount: number, _part: HitPart, kind: DamageKind, dx: number, _dy: number, dz: number, fromPlayer: boolean): DamageResult {
    RES.dealt = 0; RES.killed = false; RES.surface = 'metal';
    if (this.owner.broken || !fromPlayer) return RES;
    RES.dealt = amount;
    this.owner.hurt(kind === 'explosion' ? amount * 1.5 : amount, dx, dz);
    return RES;
  }
}

export class Armory {
  readonly root = new THREE.Group();
  readonly colliders: Collider[] = [];
  readonly door: ArmoryDoor;
  broken = false;
  /** Door hits and breaks (tests). */
  hits = 0;
  /** Host: the door changed (send it to the guest). Guest: a hit to send to the host. */
  onChange: ((hpFrac: number, broken: boolean) => void) | null = null;
  onNetHit: ((amount: number) => void) | null = null;
  private leaves: THREE.Group[] = [];
  private crackTex: THREE.CanvasTexture;
  private crackCanvas: HTMLCanvasElement;
  private crackLevel = 0;
  private openT = -1;
  private shake = 0;
  private added = false;
  private registered = false;
  private bazookaModel: THREE.Group;
  private glow = 0;

  constructor(private ctx: CombatCtx) {
    this.door = new ArmoryDoor(this);
    this.root.name = 'armory';
    const { x: X, z: Z, halfX: HX, halfZ: HZ } = ARMORY;
    const H = 4.4, T = 0.3;
    // ---- colliders
    const zN = Z - HZ + T, zS = Z + HZ - T;
    const dl = ARMORY.doorX - 1.6, dr = ARMORY.doorX + 1.6;
    this.colliders.push(
      box('armory_wall_nw', 'concrete', (X - HX + dl) / 2, H / 2, zN, (dl - (X - HX)) / 2, H / 2, T),
      box('armory_wall_ne', 'concrete', (dr + X + HX) / 2, H / 2, zN, (X + HX - dr) / 2, H / 2, T),
      box('armory_lintel', 'concrete', ARMORY.doorX, 3.9, zN, 1.6, 0.5, T),
      box('armory_wall_s', 'concrete', X, H / 2, zS, HX, H / 2, T),
      box('armory_wall_w', 'concrete', X - HX + T, H / 2, Z, T, H / 2, HZ),
      box('armory_wall_e', 'concrete', X + HX - T, H / 2, Z, T, H / 2, HZ),
      box('armory_roof', 'concrete', X, H + 0.15, Z, HX + 0.2, 0.15, HZ + 0.2),
      box('armory_door', 'metal', ARMORY.doorX, 1.7, ARMORY.doorZ, 1.6, 1.7, 0.12),
      box('armory_crate_rpg', 'crate', X, 0.45, Z + 3.5, 1.1, 0.45, 0.5),
      box('armory_rockets_e', 'crate', X + 5.5, 0.6, Z + 2, 1.3, 0.6, 2.6),
      box('armory_rockets_w', 'crate', X - 5.5, 0.6, Z + 2, 1.3, 0.6, 2.6),
      box('armory_bags_w', 'sandbag', ARMORY.doorX - 3.2, 0.5, zN - 1.6, 1.2, 0.5, 0.45),
      box('armory_bags_e', 'sandbag', ARMORY.doorX + 3.2, 0.5, zN - 1.6, 1.2, 0.5, 0.45),
    );
    // ---- the building
    const shadows = ctx.shadows;
    const parts = new Map<string, THREE.BufferGeometry[]>();
    const put = (key: string, g: THREE.BufferGeometry, x: number, y: number, z: number) => {
      g.translate(x, y, z);
      if (g.index) g = g.toNonIndexed();
      g.deleteAttribute('uv');
      let a = parts.get(key); if (!a) { a = []; parts.set(key, a); } a.push(g);
    };
    for (const c of this.colliders) {
      if (c.kind !== 'box' || c.id === 'armory_door') continue;
      const key = c.id.startsWith('armory_bags') ? 'bags' : c.id.includes('rockets') || c.id.includes('crate') ? 'crate' : c.id === 'armory_roof' ? 'roof' : 'wall';
      if (key === 'crate') continue;   // crates are built in detail below
      put(key, new THREE.BoxGeometry(c.h.x * 2, c.h.y * 2, c.h.z * 2), c.c.x, c.c.y, c.c.z);
    }
    // reinforcement: concrete pilasters, a parapet, a floor slab and a ramp in front of the door
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) put('trim', new THREE.BoxGeometry(0.9, H + 0.6, 0.9), X + sx * (HX - 0.1), (H + 0.6) / 2, Z + sz * (HZ - 0.1));
    put('trim', new THREE.BoxGeometry(HX * 2 + 0.8, 0.5, 0.4), X, H + 0.45, Z - HZ - 0.05);
    put('trim', new THREE.BoxGeometry(HX * 2 + 0.8, 0.5, 0.4), X, H + 0.45, Z + HZ + 0.05);
    put('floor', new THREE.BoxGeometry(HX * 2 - 0.6, 0.06, HZ * 2 - 0.6), X, 0.03, Z);
    put('floor', new THREE.BoxGeometry(4.2, 0.05, 2.4), ARMORY.doorX, 0.025, zN - 1.4);
    put('trim', new THREE.BoxGeometry(4.0, 0.35, 0.35), ARMORY.doorX, 4.55, zN - 0.2);   // door hood
    const mats: Record<string, THREE.MeshStandardMaterial> = {
      wall: new THREE.MeshStandardMaterial({ color: 0xb4aa98, roughness: 0.92 }),
      trim: new THREE.MeshStandardMaterial({ color: 0x8f877a, roughness: 0.9 }),
      roof: new THREE.MeshStandardMaterial({ color: 0x6f716c, roughness: 0.8, metalness: 0.2 }),
      floor: new THREE.MeshStandardMaterial({ color: 0x7c7466, roughness: 0.95 }),
      bags: new THREE.MeshStandardMaterial({ color: 0x9b8763, roughness: 1 }),
    };
    for (const [k, list] of parts) {
      const m = new THREE.Mesh(mergeGeometries(list, false)!, mats[k]);
      m.castShadow = shadows; m.receiveShadow = true;
      this.root.add(m);
    }
    // sign over the door and on the roof (seen from the road)
    const signTex = label([
      { text: 'ARMORY', font: '700 54px Arial, sans-serif', color: '#f1f1ec', y: 44 },
      { text: 'مخزن الأسلحة', font: '700 46px Tahoma, Arial, sans-serif', color: '#ffd27a', y: 104 },
    ], 512, 164, '#2b3324', true);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.15), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.7, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.25 }));
    sign.position.set(ARMORY.doorX, 4.0 + 0.35, zN - T - 0.42);
    sign.rotation.y = Math.PI;
    this.root.add(sign);
    const roofSign = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.9), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.8 }));
    roofSign.rotation.x = -Math.PI / 2; roofSign.rotation.z = Math.PI;
    roofSign.position.set(X, H + 0.32, Z);
    this.root.add(roofSign);
    // lamp over the door (emissive, no light cost)
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.22), new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0xffd27a, emissiveIntensity: 2.2 }));
    lamp.position.set(ARMORY.doorX, 3.55, zN - T - 0.2);
    this.root.add(lamp);

    // ---- the door: two steel leaves with a crack / dent overlay that grows with damage
    this.crackCanvas = document.createElement('canvas');
    this.crackCanvas.width = 256; this.crackCanvas.height = 256;
    this.crackTex = new THREE.CanvasTexture(this.crackCanvas);
    this.crackTex.colorSpace = THREE.SRGBColorSpace;
    this.paintDoor();
    const doorMat = new THREE.MeshStandardMaterial({ map: this.crackTex, roughness: 0.55, metalness: 0.65 });
    for (const side of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(ARMORY.doorX + side * 1.6, 0, ARMORY.doorZ);
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.58, 3.38, 0.16), doorMat);
      leaf.position.set(-side * 0.8, 1.7, 0);
      // each leaf shows its half of the texture
      const uv = leaf.geometry.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, side < 0 ? uv.getX(i) * 0.5 : 0.5 + uv.getX(i) * 0.5);
      leaf.castShadow = shadows;
      hinge.add(leaf);
      this.leaves.push(hinge);
      this.root.add(hinge);
    }

    // ---- inside: crates, rocket stacks, the bazooka
    const wood = new THREE.MeshStandardMaterial({ color: 0x6d5a3a, roughness: 0.85 });
    const olive = new THREE.MeshStandardMaterial({ color: 0x4f5636, roughness: 0.75, metalness: 0.15 });
    const stencil = label([
      { text: 'RPG-7', font: '700 46px Arial, sans-serif', color: '#e9e4d0', y: 42 },
      { text: '218 ROCKETS', font: '700 30px Arial, sans-serif', color: '#ffd27a', y: 92 },
      { text: '218 صاروخ', font: '700 30px Tahoma, Arial, sans-serif', color: '#ffd27a', y: 132 },
    ], 256, 160, '#4f5636');
    const stencilMat = new THREE.MeshStandardMaterial({ map: stencil, roughness: 0.8 });
    for (const sx of [-1, 1]) {
      // three rows of long rocket crates, stacked two high
      for (let row = 0; row < 3; row++) for (let lvl = 0; lvl < 2; lvl++) {
        const crate = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.55, 1.5), [olive, olive, olive, olive, stencilMat, stencilMat]);
        crate.position.set(X + sx * 5.5, 0.3 + lvl * 0.6, Z + 0.4 + row * 1.65 - 0.8);
        crate.castShadow = shadows;
        this.root.add(crate);
      }
    }
    const open = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.75, 1.0), wood); base.position.y = 0.375; open.add(base);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 1.0), wood); lid.position.set(0, 0.95, 0.62); lid.rotation.x = -1.2; open.add(lid);
    open.position.set(X, 0, Z + 3.5);
    this.root.add(open);
    this.bazookaModel = buildWorldBazooka();
    this.bazookaModel.position.set(X, 0.95, Z + 3.5);
    this.bazookaModel.rotation.y = Math.PI / 2 + 0.15;
    this.root.add(this.bazookaModel);
    // a rifle rack along the back wall
    for (let i = 0; i < 6; i++) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 0.05), new THREE.MeshStandardMaterial({ color: 0x2b2a27, roughness: 0.6, metalness: 0.5 }));
      r.position.set(X - 2.5 + i * 1.0, 1.0, Z + HZ - 0.55); r.rotation.z = 0.12;
      this.root.add(r);
    }
    const rack = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.1, 0.4), wood); rack.position.set(X, 0.48, Z + HZ - 0.55); this.root.add(rack);
    this.root.visible = false;
  }

  // ---------------------------------------------------------------- world
  /** Puts the building into the world (online map) or takes it out. */
  setActive(on: boolean): void {
    const ph = this.ctx.physics;
    this.root.visible = on;
    if (on && !this.added) {
      ph.addWorldColliders(this.broken ? this.colliders.filter(c => c.id !== 'armory_door') : this.colliders);
      this.added = true;
      this.register();
    } else if (!on && this.added) {
      for (const c of this.colliders) ph.removeWorldCollider(c.id);
      this.unregister();
      this.added = false;
    }
  }

  private register(): void {
    if (this.registered || this.broken) return;
    const col = this.ctx.physics.byId.get('armory_door');
    if (col) this.ctx.hits.add(col.handle, this.door, 'body');
    this.ctx.targets.add(this.door);
    this.registered = true;
  }
  private unregister(): void {
    const col = this.ctx.physics.byId.get('armory_door');
    if (col) this.ctx.hits.remove(col.handle);
    this.ctx.targets.delete(this.door);
    this.registered = false;
  }

  /** New mission: the door is locked again. */
  reset(): void {
    const wasAdded = this.added;
    if (wasAdded) this.setActive(false);
    this.broken = false; this.door.hp = DOOR_HP; this.hits = 0;
    this.crackLevel = 0; this.openT = -1;
    for (const [i, l] of this.leaves.entries()) { l.rotation.set(0, 0, 0); l.position.set(ARMORY.doorX + (i === 0 ? -1.6 : 1.6), 0, ARMORY.doorZ); }
    this.paintDoor();
    if (wasAdded) this.setActive(true);
  }

  get hpFrac(): number { return this.broken ? 0 : this.door.hp / DOOR_HP; }

  // ---------------------------------------------------------------- damage
  hurt(amount: number, dx: number, dz: number): void {
    if (this.broken) return;
    this.hits++;
    this.shake = 1;
    const c = this.ctx;
    // sparks and a ring of steel where it was hit
    c.fx.impact(ARMORY.doorX + (Math.random() - 0.5) * 2.4, 0.8 + Math.random() * 2.2, ARMORY.doorZ - 0.15, 0, 0, -1, 'metal', false);
    if (Math.random() < 0.3) c.audio.play('grenade_bounce', 'world', 0.35, 1.6, ARMORY.doorX, 1.7, ARMORY.doorZ);
    void dx; void dz;
    if (c.visualOnly) { this.onNetHit?.(amount); return; }
    this.door.hp -= amount;
    this.updateCracks();
    if (this.door.hp <= 0) this.breakOpen();
    else this.onChange?.(this.hpFrac, false);
  }

  /** Guest: the host's door state. */
  setNet(hpFrac: number, broken: boolean): void {
    if (this.broken) return;
    this.door.hp = Math.max(0, hpFrac) * DOOR_HP;
    this.updateCracks();
    if (broken) this.breakOpen();
  }

  private updateCracks(): void {
    const lvl = this.door.hp <= 0 ? 4 : Math.min(3, Math.floor((1 - this.hpFrac) * 4));
    if (lvl !== this.crackLevel) { this.crackLevel = lvl; this.paintDoor(); }
  }

  private breakOpen(): void {
    if (this.broken) return;
    this.broken = true;
    this.door.hp = 0;
    this.openT = 0;
    const c = this.ctx;
    this.unregister();
    c.physics.removeWorldCollider('armory_door');
    c.fx.shatter(ARMORY.doorX, 1.7, ARMORY.doorZ, 0x5a5c58);
    for (let i = 0; i < 10; i++) c.fx.smokePuff(ARMORY.doorX + (Math.random() - 0.5) * 3, 0.4 + Math.random() * 2.6, ARMORY.doorZ + (Math.random() - 0.3), 0.9);
    for (let i = 0; i < 4; i++) c.fx.impact(ARMORY.doorX + (Math.random() - 0.5) * 3, 0.5 + Math.random() * 2.8, ARMORY.doorZ, 0, 0, -1, 'metal', false);
    c.audio.play('explosion_small', 'world', 0.9, 1.2, ARMORY.doorX, 1.7, ARMORY.doorZ);
    c.audio.play('armour_break', 'world', 1, 0.8, ARMORY.doorX, 1.7, ARMORY.doorZ);
    this.onChange?.(0, true);
  }

  private paintDoor(): void {
    const g = this.crackCanvas.getContext('2d')!;
    const W = 256, H = 256;
    g.fillStyle = '#56605a'; g.fillRect(0, 0, W, H);
    // panels, rivets, a hazard band and the lock plate
    g.strokeStyle = '#3c443f'; g.lineWidth = 4;
    for (const x0 of [8, 136]) { g.strokeRect(x0 + 6, 14, 100, 104); g.strokeRect(x0 + 6, 138, 100, 104); }
    g.fillStyle = '#2f3532';
    for (let x = 6; x < W; x += 20) { g.beginPath(); g.arc(x, 6, 2.2, 0, 7); g.fill(); g.beginPath(); g.arc(x, H - 6, 2.2, 0, 7); g.fill(); }
    g.fillStyle = '#c9a22a'; g.fillRect(0, 120, W, 14);
    g.fillStyle = '#1d1f1e'; for (let x = -10; x < W; x += 22) { g.beginPath(); g.moveTo(x, 134); g.lineTo(x + 10, 134); g.lineTo(x + 22, 120); g.lineTo(x + 12, 120); g.fill(); }
    g.fillStyle = '#9a9b8f'; g.fillRect(118, 104, 20, 46); g.fillStyle = '#222'; g.fillRect(124, 120, 8, 14);
    // damage: dents, bullet scars, cracks
    const rnd = mulberry(7);
    const L = this.crackLevel;
    for (let i = 0; i < L * 26; i++) {
      const x = rnd() * W, y = rnd() * H, r = 2 + rnd() * 3;
      g.fillStyle = 'rgba(20,22,21,0.85)'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
      g.fillStyle = 'rgba(210,205,190,0.55)'; g.beginPath(); g.arc(x - 1, y - 1, r * 0.45, 0, 7); g.fill();
    }
    g.strokeStyle = 'rgba(12,12,12,0.9)';
    for (let k = 0; k < L * 3; k++) {
      g.lineWidth = 1.5 + rnd() * 2;
      let x = 90 + rnd() * 76, y = 60 + rnd() * 140;
      g.beginPath(); g.moveTo(x, y);
      for (let s = 0; s < 6; s++) { x += (rnd() - 0.5) * 50; y += (rnd() - 0.5) * 50; g.lineTo(x, y); }
      g.stroke();
    }
    if (L >= 3) { g.fillStyle = 'rgba(255,140,40,0.35)'; g.fillRect(116, 100, 24, 54); }
    this.crackTex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- pickup
  /** A player at (x, z) can take the bazooka. */
  canTake(x: number, z: number): boolean {
    return this.root.visible && this.broken && Math.hypot(x - ARMORY.x, z - (ARMORY.z + 3.5)) < TAKE_RANGE;
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number): void {
    if (!this.root.visible) return;
    // leaves: a shiver on each hit, then they blow in off their hinges
    this.shake = Math.max(0, this.shake - dt * 8);
    if (this.openT >= 0 && this.openT < 1) {
      this.openT = Math.min(1, this.openT + dt * 1.8);
      const e = 1 - Math.pow(1 - this.openT, 3);
      const [l, r] = this.leaves;
      l.rotation.y = -e * 1.75; l.position.z = ARMORY.doorZ + e * 0.15;
      r.rotation.y = e * 1.2; r.rotation.x = e * 0.25; r.position.set(ARMORY.doorX + 1.6 - e * 0.2, -e * 0.05, ARMORY.doorZ + e * 0.6);
    } else if (!this.broken) {
      const s = this.shake * 0.02;
      for (const [i, l] of this.leaves.entries()) l.rotation.y = (i === 0 ? 1 : -1) * s * Math.sin(this.ctx.time * 60);
    }
    // the bazooka glints so it can be found in the dark store
    this.glow += dt;
    this.bazookaModel.rotation.y = Math.PI / 2 + 0.15 + Math.sin(this.glow * 0.8) * 0.06;
  }
}

/** World model of the bazooka (on its crate). */
function buildWorldBazooka(): THREE.Group {
  const g = new THREE.Group();
  const tube = new THREE.MeshStandardMaterial({ color: 0x3f4730, roughness: 0.6, metalness: 0.35, emissive: 0x2a2a10, emissiveIntensity: 0.4 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a4f2a, roughness: 0.7 });
  const war = new THREE.MeshStandardMaterial({ color: 0x56603f, roughness: 0.55, metalness: 0.3, emissive: 0x403a10, emissiveIntensity: 0.5 });
  const cyl = (r: number, len: number, m: THREE.Material, z: number) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 16).rotateX(Math.PI / 2), m); c.position.z = z; g.add(c); return c; };
  cyl(0.05, 1.0, tube, 0);
  cyl(0.065, 0.26, wood, 0.2); cyl(0.06, 0.15, wood, -0.2);
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.095, 0.18, 16).rotateX(Math.PI / 2), tube); cone.position.z = 0.58; g.add(cone);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 14, 10).scale(1, 1, 1.25), war); bulb.position.z = -0.62; g.add(bulb);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.18, 14).rotateX(-Math.PI / 2), war); tip.position.z = -0.8; g.add(tip);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.04), wood); grip.position.set(0, -0.09, 0.05); grip.rotation.x = -0.35; g.add(grip);
  const sight = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.05, 0.2), new THREE.MeshStandardMaterial({ color: 0x1d1f1e })); sight.position.set(-0.07, 0.07, -0.1); g.add(sight);
  g.scale.setScalar(1.15);
  return g;
}

function mulberry(seed: number): () => number {
  let a = seed;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
