// The online map's phase 2 additions, built from the supplied models once they are parsed:
//  - four giant warehouses west of KESTREL (Quonset hangars, 39 m long), each locked behind a steel
//    roller door that has to be shot or blown open: VEHICLES (seven pickups and armoured cars),
//    TANKS (Challenger 2, ARX 8x8, Bogdana 155), WEAPONS (M249 SAW, RPG-7, the PKM and a second
//    M249 on display) and SUPPLY (ammunition, armour, the Antelope missile truck)
//  - three districts: the industrial airbase outpost (west), "Area 51" in its red-rock canyon
//    (south-east) and the old hangar village (north-west corner), with box colliders generated
//    offline from their geometry (tools/asset-pipeline/make_colliders.py)
//  - 20 F-15s parked on the two aprons (10 per runway, instanced: two draw calls for all of them)
//  - two Z-10 attack helicopters on helipads beside the warehouses
// Co-op: the host owns each door's health (like the armory): guest hits go to the host, the host
// sends the state back.
import * as THREE from 'three';
import type { CombatCtx } from '../combat/context';
import type { Damageable, DamageKind, DamageResult, HitPart } from '../combat/types';
import type { Collider } from './layout-types';
import { cloneModel, loadModels, P2_KEYS, type ModelKey } from './models';
import type { VehicleKind } from '../game/vehicle-catalog';
import airbaseCols from '../assets/colliders/airbase.json';
import area51Cols from '../assets/colliders/area51.json';
import ffvillageCols from '../assets/colliders/ffvillage.json';

type Cols = [number, number, number, number, number][];   // cx, cz, hx, hz, height

const RES: DamageResult = { dealt: 0, crit: false, killed: false, blocked: false, surface: 'metal' };
const DOOR_HP = 900;
const WH_SCALE = 2;
/** Warehouse model (scale 1): door opening and interior, local space (door end at -z). */
const OPEN = { hx: 1.65 * WH_SCALE, h: 3.43 * WH_SCALE, z: -9.3 * WH_SCALE };
const HALF_W = 5.8 * WH_SCALE, FRONT_Z = 7.15 * WH_SCALE;

/** What can be taken in the warehouses: the three machine guns, the RPG-7, a full resupply. */
export type Pickup = 'lmg' | 'lmg2' | 'lmg3' | 'rpg' | 'supply';
export type WarehouseId = 'vehicles' | 'tanks' | 'weapons' | 'supply';
export interface WarehouseDef { id: WarehouseId; x: number; z: number; yaw: number; en: string; ar: string }
/** North of the road the doors face south (+z) onto it, south of the road they face north. */
export const WAREHOUSES: WarehouseDef[] = [
  { id: 'vehicles', x: -190, z: -48.6, yaw: Math.PI, en: 'VEHICLES', ar: 'مخزن المركبات' },
  { id: 'tanks', x: -262, z: -48.6, yaw: Math.PI, en: 'TANKS', ar: 'مخزن الدبابات' },
  { id: 'weapons', x: -190, z: 48.6, yaw: 0, en: 'WEAPONS', ar: 'مخزن الأسلحة' },
  { id: 'supply', x: -262, z: 48.6, yaw: 0, en: 'SUPPLY', ar: 'مخزن الإمداد' },
];
/** Parking spots inside (local x, z; every vehicle faces the door). */
const PARKING: Record<WarehouseId, [VehicleKind, number, number][]> = {
  vehicles: [['police', -5, -9], ['hilux16', 5, -9], ['lc79', -5, 0.5], ['lc200', 5, 0.5], ['novator', -5, 10], ['spartan', 5, 10]],
  tanks: [['challenger', -6.6, -6], ['arx', 6.6, -6], ['bogdana', 0, 6.5]],
  weapons: [],
  // the phase 1 machines too: the PzH heavy tank, the Type 93 rocket launcher and the red Hilux
  supply: [['antelope', 6.5, 5], ['tank', 0.5, 5], ['truck', 6.5, -8], ['pickup', 0.5, -10]],
};
/** Reserved ground (the expanse keeps its scattered cover and yards out of these). */
export const RESERVED: [number, number, number, number][] = [
  [-345, -75, -160, 75],      // warehouses and helipads
  [330, 115, 625, 365],       // Area 51
  [-795, -45, -695, 25],      // airbase outpost
  [-785, -790, -705, -705],   // hangar village
];
export const DISTRICTS = {
  airbase: { model: 'p2_airbase' as ModelKey, cols: airbaseCols as Cols, x: -745 + 0.45, z: 0 + 10 },
  area51: { model: 'p2_area51' as ModelKey, cols: area51Cols as Cols, x: 476 - 8.5, z: 240 + 21.8 },
  ffvillage: { model: 'p2_ffvillage' as ModelKey, cols: ffvillageCols as Cols, x: -745 - 17.6, z: -745 + 22.2 },
};
export const HELIPADS: [number, number][] = [[-330, -45], [-330, 45]];
/** 20 jets: ten in front of each hangar row, noses toward the runway. */
export function jetSpots(): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const side of [-1, 1]) for (let i = 0; i < 10; i++) out.push([-540 + i * 120, side * 600, side < 0 ? 0 : Math.PI]);
  return out;
}

const box = (id: string, mat: string, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw = 0): Collider =>
  ({ kind: 'box', id, mat: mat as never, c: { x: cx, y: cy, z: cz }, h: { x: hx, y: hy, z: hz }, yaw, pitch: 0 });

function label(lines: { text: string; font: string; color: string; y: number }[], w: number, h: number, bg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = '#f2c230'; g.fillRect(0, h - 14, w, 14);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const l of lines) { g.font = l.font; g.fillStyle = l.color; g.fillText(l.text, w / 2, l.y); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function mulberry(seed: number): () => number {
  let a = seed;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A warehouse's roller door: a target like the armory door, but much tougher. */
class RollerDoor implements Damageable {
  readonly team = 'prop' as const;
  readonly radius = 3;
  px: number; readonly py = 3; pz: number;
  hp = DOOR_HP;
  constructor(private owner: Warehouse) { this.px = owner.doorX; this.pz = owner.doorZ; }
  get alive(): boolean { return !this.owner.broken; }
  damage(amount: number, _part: HitPart, kind: DamageKind, _dx: number, _dy: number, _dz: number, fromPlayer: boolean): DamageResult {
    RES.dealt = 0; RES.killed = false; RES.surface = 'metal';
    if (this.owner.broken || !fromPlayer) return RES;
    RES.dealt = amount;
    this.owner.hurt(kind === 'explosion' ? amount * 2 : amount);
    return RES;
  }
}

export class Warehouse {
  readonly root = new THREE.Group();
  readonly colliders: Collider[] = [];
  readonly door: RollerDoor;
  readonly doorX: number; readonly doorZ: number;
  broken = false;
  hits = 0;
  onChange: ((hpFrac: number, broken: boolean) => void) | null = null;
  onNetHit: ((amount: number) => void) | null = null;
  private leaf = new THREE.Group();
  private canvas = document.createElement('canvas');
  private tex: THREE.CanvasTexture;
  private crack = 0;
  private openT = -1;
  private shake = 0;
  private registered = false;

  constructor(private ctx: CombatCtx, readonly def: WarehouseDef, model: THREE.Group | null) {
    const { x, z, yaw } = def;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const at = (lx: number, lz: number): [number, number] => [x + c * lx + s * lz, z - s * lx + c * lz];
    [this.doorX, this.doorZ] = at(0, OPEN.z - 0.15);
    this.root.name = `warehouse_${def.id}`;
    if (model) {
      model.scale.setScalar(WH_SCALE);
      model.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = ctx.shadows; o.receiveShadow = true; } });
      this.root.add(model);
    }
    this.root.position.set(x, 0, z);
    this.root.rotation.y = yaw;
    // ---- colliders: the arch as stepped walls, the closed end, the door end around the opening
    const L = (FRONT_Z - OPEN.z) / 2, cz = (FRONT_Z + OPEN.z) / 2;
    const id = (n: string) => `wh_${def.id}_${n}`;
    const add = (n: string, mat: string, lx: number, ly: number, lz: number, hx: number, hy: number, hz: number) => {
      const [wx, wz] = at(lx, lz);
      this.colliders.push(box(id(n), mat, wx, ly, wz, hx, hy, hz, yaw));
    };
    for (const sx of [-1, 1]) {
      add(`side${sx}`, 'metal', sx * (HALF_W + 0.1), 3.4, cz, 0.45, 3.4, L);
      add(`arch1${sx}`, 'metal', sx * (HALF_W - 1.9), 8.0, cz, 1.6, 1.3, L);
      add(`arch2${sx}`, 'metal', sx * (HALF_W - 5.3), 10.4, cz, 2.0, 1.2, L);
      add(`end${sx}`, 'metal', sx * (OPEN.hx + (HALF_W - OPEN.hx) / 2 + 0.2), 6, OPEN.z, (HALF_W - OPEN.hx) / 2 + 0.2, 6, 0.4);
    }
    add('roof', 'metal', 0, 11.7, cz, 3.3, 0.45, L);
    add('back', 'metal', 0, 6, FRONT_Z + 0.2, HALF_W + 0.5, 6, 0.4);
    add('lintel', 'metal', 0, (OPEN.h + 12) / 2, OPEN.z, OPEN.hx, (12 - OPEN.h) / 2, 0.4);
    add('door', 'metal', 0, OPEN.h / 2, OPEN.z - 0.15, OPEN.hx, OPEN.h / 2, 0.25);
    // ---- the roller door (slats, rivets, hazard band; dents and cracks grow with damage)
    this.canvas.width = 256; this.canvas.height = 256;
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.paint();
    const leafMesh = new THREE.Mesh(new THREE.BoxGeometry(OPEN.hx * 2, OPEN.h, 0.22), new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.55, metalness: 0.6 }));
    leafMesh.position.y = OPEN.h / 2;
    leafMesh.castShadow = ctx.shadows;
    this.leaf.add(leafMesh);
    this.leaf.position.set(0, 0, OPEN.z - 0.15);
    this.root.add(this.leaf);
    this.door = new RollerDoor(this);
    // ---- sign over the door (and painted on the roof, seen from the air)
    const sign = label([
      { text: def.en, font: '700 60px Arial, sans-serif', color: '#f1f1ec', y: 52 },
      { text: def.ar, font: '700 50px Tahoma, Arial, sans-serif', color: '#ffd27a', y: 118 },
    ], 512, 170, '#2b3324');
    const signMat = new THREE.MeshStandardMaterial({ map: sign, roughness: 0.7, emissive: 0xffffff, emissiveMap: sign, emissiveIntensity: 0.25 });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.1), signMat);
    front.position.set(0, OPEN.h + 1.6, OPEN.z - 0.5); front.rotation.y = Math.PI;
    this.root.add(front);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.15, 0.3), new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0xffd27a, emissiveIntensity: 2.2 }));
    lamp.position.set(0, OPEN.h + 0.3, OPEN.z - 0.5);
    this.root.add(lamp);
    this.root.visible = false;
  }

  /** Local warehouse coordinates to world. */
  toWorld(lx: number, lz: number): [number, number] {
    const c = Math.cos(this.def.yaw), s = Math.sin(this.def.yaw);
    return [this.def.x + c * lx + s * lz, this.def.z - s * lx + c * lz];
  }
  /** World to local. */
  toLocal(x: number, z: number): [number, number] {
    const c = Math.cos(this.def.yaw), s = Math.sin(this.def.yaw), dx = x - this.def.x, dz = z - this.def.z;
    return [c * dx - s * dz, s * dx + c * dz];
  }
  /** Inside the building (doors open). */
  inside(x: number, z: number): boolean {
    const [lx, lz] = this.toLocal(x, z);
    return Math.abs(lx) < HALF_W && lz > OPEN.z && lz < FRONT_Z;
  }

  register(): void {
    if (this.registered || this.broken) return;
    const col = this.ctx.physics.byId.get(`wh_${this.def.id}_door`);
    if (col) this.ctx.hits.add(col.handle, this.door, 'body');
    this.ctx.targets.add(this.door);
    this.registered = true;
  }
  unregister(): void {
    const col = this.ctx.physics.byId.get(`wh_${this.def.id}_door`);
    if (col) this.ctx.hits.remove(col.handle);
    this.ctx.targets.delete(this.door);
    this.registered = false;
  }

  get hpFrac(): number { return this.broken ? 0 : this.door.hp / DOOR_HP; }

  hurt(amount: number): void {
    if (this.broken) return;
    this.hits++;
    this.shake = 1;
    const c = this.ctx;
    const [ix, iz] = this.toWorld((Math.random() - 0.5) * OPEN.hx * 1.6, OPEN.z - 0.4);
    c.fx.impact(ix, 0.8 + Math.random() * (OPEN.h - 1.2), iz, -Math.sin(this.def.yaw), 0, -Math.cos(this.def.yaw), 'metal', false);
    if (Math.random() < 0.3) c.audio.play('grenade_bounce', 'world', 0.35, 1.4, this.doorX, 2, this.doorZ);
    if (c.visualOnly) { this.onNetHit?.(amount); return; }
    this.door.hp -= amount;
    this.updateCracks();
    if (this.door.hp <= 0) this.breakOpen(); else this.onChange?.(this.hpFrac, false);
  }
  setNet(hpFrac: number, broken: boolean): void {
    if (this.broken) return;
    this.door.hp = Math.max(0, hpFrac) * DOOR_HP;
    this.updateCracks();
    if (broken) this.breakOpen();
  }
  private updateCracks(): void {
    const lvl = this.door.hp <= 0 ? 4 : Math.min(3, Math.floor((1 - this.hpFrac) * 4));
    if (lvl !== this.crack) { this.crack = lvl; this.paint(); }
  }
  private breakOpen(): void {
    if (this.broken) return;
    this.broken = true; this.door.hp = 0; this.openT = 0;
    const c = this.ctx;
    this.unregister();
    c.physics.removeWorldCollider(`wh_${this.def.id}_door`);
    c.fx.shatter(this.doorX, 3, this.doorZ, 0x5a5c58);
    for (let i = 0; i < 14; i++) { const [px, pz] = this.toWorld((Math.random() - 0.5) * OPEN.hx * 2, OPEN.z - Math.random()); c.fx.smokePuff(px, 0.5 + Math.random() * OPEN.h, pz, 1.2); }
    c.audio.play('explosion_small', 'world', 1, 1.0, this.doorX, 3, this.doorZ);
    c.audio.play('armour_break', 'world', 1, 0.7, this.doorX, 3, this.doorZ);
    this.onChange?.(0, true);
  }
  /** New mission: locked again. */
  reset(): void {
    this.broken = false; this.door.hp = DOOR_HP; this.hits = 0; this.crack = 0; this.openT = -1;
    this.leaf.rotation.set(0, 0, 0); this.leaf.position.set(0, 0, OPEN.z - 0.15); this.leaf.visible = true;
    this.paint();
  }

  private paint(): void {
    const g = this.canvas.getContext('2d')!, W = 256, H = 256;
    g.fillStyle = '#5d635c'; g.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 12) { g.fillStyle = y % 24 ? '#535953' : '#676d66'; g.fillRect(0, y, W, 10); g.fillStyle = '#3b403b'; g.fillRect(0, y + 10, W, 2); }
    g.fillStyle = '#c9a22a'; g.fillRect(0, H - 22, W, 22);
    g.fillStyle = '#1d1f1e'; for (let x = -10; x < W; x += 22) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + 10, H); g.lineTo(x + 22, H - 22); g.lineTo(x + 12, H - 22); g.fill(); }
    const rnd = mulberry(11), L = this.crack;
    for (let i = 0; i < L * 30; i++) {
      const x = rnd() * W, y = rnd() * H, r = 2 + rnd() * 3.5;
      g.fillStyle = 'rgba(20,22,21,0.85)'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
      g.fillStyle = 'rgba(210,205,190,0.5)'; g.beginPath(); g.arc(x - 1, y - 1, r * 0.45, 0, 7); g.fill();
    }
    g.strokeStyle = 'rgba(12,12,12,0.9)';
    for (let k = 0; k < L * 4; k++) {
      g.lineWidth = 1.5 + rnd() * 2.5; let x = 40 + rnd() * 176, y = 30 + rnd() * 190;
      g.beginPath(); g.moveTo(x, y); for (let q = 0; q < 6; q++) { x += (rnd() - 0.5) * 60; y += (rnd() - 0.5) * 60; g.lineTo(x, y); } g.stroke();
    }
    this.tex.needsUpdate = true;
  }

  update(dt: number): void {
    this.shake = Math.max(0, this.shake - dt * 8);
    if (this.openT >= 0 && this.openT < 1) {
      // the door buckles and falls in
      this.openT = Math.min(1, this.openT + dt * 1.4);
      const e = 1 - Math.pow(1 - this.openT, 3);
      this.leaf.rotation.x = e * 1.45;
      this.leaf.position.z = OPEN.z - 0.15 + e * 0.6;
      this.leaf.position.y = -e * 0.05;
    } else if (!this.broken) this.leaf.rotation.x = this.shake * 0.01 * Math.sin(this.ctx.time * 60);
  }
}

/** Pickups inside the weapons and supply warehouses (local positions). */
const PICKUPS: { wh: WarehouseId; what: Pickup; lx: number; lz: number }[] = [
  { wh: 'weapons', what: 'lmg', lx: -5, lz: -6 },
  { wh: 'weapons', what: 'rpg', lx: 5, lz: -6 },
  { wh: 'supply', what: 'supply', lx: -5, lz: -6 },
  // the two machine guns on the back tables
  { wh: 'weapons', what: 'lmg2', lx: -5, lz: 4 },
  { wh: 'weapons', what: 'lmg3', lx: 5, lz: 4 },
];

export class Outposts {
  readonly root = new THREE.Group();
  readonly colliders: Collider[] = [];
  readonly warehouses: Warehouse[] = [];
  built = false;
  private active = false;
  private added = false;
  private loading: Promise<void> | null = null;
  private glints: THREE.Object3D[] = [];
  private t = 0;

  constructor(private ctx: CombatCtx) { this.root.name = 'outposts'; this.root.visible = false; }

  /** Parses the models (first time) and builds everything; resolves when it is in the world. */
  load(): Promise<void> {
    if (!this.loading) this.loading = loadModels(P2_KEYS).then(() => { this.build(); if (this.active) this.setActive(true); });
    return this.loading;
  }

  private build(): void {
    if (this.built) return;
    const ctx = this.ctx, shadows = ctx.shadows;
    for (const d of WAREHOUSES) {
      const w = new Warehouse(ctx, d, cloneModel('p2_milbuilding'));
      this.warehouses.push(w);
      this.root.add(w.root);
      this.colliders.push(...w.colliders);
    }
    this.furnish();
    // ---- districts
    for (const [name, d] of Object.entries(DISTRICTS)) {
      const m = cloneModel(d.model);
      if (m) {
        m.position.set(d.x, 0, d.z);
        m.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = shadows; o.receiveShadow = true; (o as THREE.Mesh).matrixAutoUpdate = false; o.updateMatrix(); } });
        m.name = `district_${name}`;
        this.root.add(m);
      }
      d.cols.forEach(([cx, cz, hx, hz, h], i) => this.colliders.push(box(`d_${name}_${i}`, 'concrete', d.x + cx, h / 2, d.z + cz, hx, h / 2, hz)));
    }
    // ---- 20 parked jets (instanced) with a collider each
    const jets = jetSpots();
    const jet = cloneModel('p2_f15');
    if (jet) this.root.add(instanced(jet, jets.map(([x, z, yaw]) => new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, z)), shadows, 'jets'));
    jets.forEach(([x, z, yaw], i) => {
      this.colliders.push(box(`jet_${i}`, 'metal', x, 1.6, z, 1.3, 1.6, 9.4, yaw));
      this.colliders.push(box(`jetw_${i}`, 'metal', x - Math.sin(yaw) * 2, 1.5, z - Math.cos(yaw) * 2, 6.4, 0.3, 2.4, yaw));
    });
    // ---- helicopters on their pads
    const heli = cloneModel('p2_z10');
    const padMat = new THREE.MeshStandardMaterial({ color: 0x3c3f3e, roughness: 0.9 });
    const hMat = new THREE.MeshStandardMaterial({ color: 0xe9e4d6, roughness: 0.8 });
    for (const [i, [x, z]] of HELIPADS.entries()) {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 0.1, 32), padMat); pad.position.set(x, 0.05, z); pad.receiveShadow = true; this.root.add(pad);
      for (const [w, d, ox] of [[0.9, 7, -2.2], [0.9, 7, 2.2], [4.4, 0.9, 0]] as const) { const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, d), hMat); b.position.set(x + ox, 0.11, z); this.root.add(b); }
      if (heli) {
        const h = i === 0 ? heli : heli.clone(true);
        h.position.set(x, 0.1, z); h.rotation.y = Math.PI / 2;
        h.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = shadows; });
        this.root.add(h);
      }
      this.colliders.push(box(`heli_${i}`, 'metal', x, 1.9, z, 7.0, 1.9, 1.3, Math.PI / 2));
    }
    this.built = true;
  }

  /** Racks, crates and the weapons on display. */
  private furnish(): void {
    const ctx = this.ctx, shadows = ctx.shadows;
    const wood = new THREE.MeshStandardMaterial({ color: 0x6d5a3a, roughness: 0.85 });
    const olive = new THREE.MeshStandardMaterial({ color: 0x4f5636, roughness: 0.75, metalness: 0.15 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x55595c, roughness: 0.5, metalness: 0.6 });
    for (const w of this.warehouses) {
      const put = (o: THREE.Object3D, lx: number, ly: number, lz: number, ry = 0) => { o.position.set(lx, ly, lz); o.rotation.y = ry; o.traverse(m => { if ((m as THREE.Mesh).isMesh) m.castShadow = shadows; }); w.root.add(o); };
      const crateRow = (lx: number, lz: number, n: number, mat: THREE.Material) => {
        for (let i = 0; i < n; i++) for (let lvl = 0; lvl < 2; lvl++) {
          const c = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.8, 1.0), mat);
          put(c, lx + (i % 2) * 1.5, 0.4 + lvl * 0.82, lz + Math.floor(i / 2) * 1.1);
        }
        const [wx, wz] = w.toWorld(lx + 0.75, lz + n / 4 * 1.1);
        this.colliders.push(box(`wh_${w.def.id}_crates_${lx}_${lz}`, 'crate', wx, 0.82, wz, 1.6, 0.82, n / 4 * 1.1 + 0.5, w.def.yaw));
      };
      if (w.def.id === 'weapons') {
        const table = (lx: number, lz: number, model: ModelKey, rot: number, lift = 0) => {
          const t = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 1.2), wood); put(t, lx, 0.9, lz);
          for (const [a, b] of [[-1.15, -0.5], [1.15, -0.5], [-1.15, 0.5], [1.15, 0.5]]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), steel); put(leg, lx + a, 0.45, lz + b); }
          const g = cloneModel(model);
          if (g) { put(g, lx, 0.94 + lift, lz, rot); this.glints.push(g); }
          const [wx, wz] = w.toWorld(lx, lz);
          this.colliders.push(box(`wh_weapons_table_${lx}_${lz}`, 'crate', wx, 0.47, wz, 1.3, 0.47, 0.6, w.def.yaw));
        };
        table(-5, -6, 'p2_m249b', Math.PI / 2, 0.13);
        table(5, -6, 'p2_rpg7', Math.PI / 2, 0.1);
        table(-5, 4, 'p2_lmg', Math.PI / 2, 0.12);
        table(5, 4, 'p2_m249diy', Math.PI / 2, 0.02);
        crateRow(-9.5, -2, 6, olive);
        crateRow(8, -2, 6, olive);
      }
      if (w.def.id === 'supply') {
        crateRow(-9.5, -12, 8, olive);
        crateRow(-9.5, 0, 8, wood);
        crateRow(-3, 9, 6, olive);
        const ammo = cloneModel('crate');
        if (ammo) put(ammo, -5, 0, -6);
      }
    }
  }

  /** In the world (online map) or out of it. */
  setActive(on: boolean): void {
    this.active = on;
    if (!this.built) return;
    const ph = this.ctx.physics;
    this.root.visible = on;
    for (const w of this.warehouses) w.root.visible = on;
    if (on && !this.added) {
      ph.addWorldColliders(this.colliders.filter(c => !this.warehouses.some(w => w.broken && c.id === `wh_${w.def.id}_door`)));
      for (const w of this.warehouses) w.register();
      this.added = true;
    } else if (!on && this.added) {
      for (const c of this.colliders) ph.removeWorldCollider(c.id);
      for (const w of this.warehouses) w.unregister();
      this.added = false;
    }
  }

  /** New mission: doors locked again. */
  reset(): void {
    const was = this.added;
    if (was) this.setActive(false);
    for (const w of this.warehouses) w.reset();
    if (was) this.setActive(true);
  }

  /** Where each warehouse vehicle is parked (world), in a fixed order (the same on both phones). */
  parking(): { kind: VehicleKind; x: number; z: number; yaw: number }[] {
    const out: { kind: VehicleKind; x: number; z: number; yaw: number }[] = [];
    for (const d of WAREHOUSES) for (const [kind, lx, lz] of PARKING[d.id]) {
      const c = Math.cos(d.yaw), s = Math.sin(d.yaw);
      out.push({ kind, x: d.x + c * lx + s * lz, z: d.z - s * lx + c * lz, yaw: d.yaw + Math.PI });
    }
    return out;
  }

  /** E near a pickup inside an open warehouse: what it is (or null). */
  pickupAt(x: number, z: number, range = 2.6): Pickup | null {
    if (!this.root.visible) return null;
    for (const p of PICKUPS) {
      const w = this.warehouses.find(q => q.def.id === p.wh);
      if (!w || !w.broken) continue;
      const [px, pz] = w.toWorld(p.lx, p.lz - 1.1);
      if (Math.hypot(x - px, z - pz) < range) return p.what;
    }
    return null;
  }
  /** World position in front of a pickup (tests). */
  pickupSpot(what: Pickup): [number, number] {
    const p = PICKUPS.find(q => q.what === what)!;
    return this.warehouses.find(q => q.def.id === p.wh)!.toWorld(p.lx, p.lz - 1.2);
  }
  warehouse(id: WarehouseId): Warehouse | undefined { return this.warehouses.find(w => w.def.id === id); }

  update(dt: number): void {
    if (!this.root.visible) return;
    this.t += dt;
    for (const w of this.warehouses) w.update(dt);
    for (const [i, g] of this.glints.entries()) g.userData.y0 ??= g.position.y, g.position.y = g.userData.y0 + 0.04 + Math.sin(this.t * 1.6 + i) * 0.02;
  }

  stats(): { warehouses: number; colliders: number; jets: number; helis: number; districts: string[] } {
    return { warehouses: this.warehouses.length, colliders: this.colliders.length, jets: jetSpots().length, helis: HELIPADS.length, districts: Object.keys(DISTRICTS).filter(n => !!this.root.getObjectByName(`district_${n}`)) };
  }
}

/** One InstancedMesh per mesh of `src` (shared geometry / material), at each transform. */
export function instanced(src: THREE.Object3D, mats: THREE.Matrix4[], shadows: boolean, name: string): THREE.Group {
  const g = new THREE.Group(); g.name = name;
  src.updateMatrixWorld(true);
  src.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const im = new THREE.InstancedMesh(m.geometry, m.material, mats.length);
    const local = m.matrixWorld.clone();
    mats.forEach((M, i) => im.setMatrixAt(i, M.clone().multiply(local)));
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = shadows; im.receiveShadow = true;
    im.computeBoundingSphere();
    g.add(im);
  });
  return g;
}
