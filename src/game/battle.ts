// Battle director for the big map (Military Operations, Capture, Full War). Runs on the host (or
// solo); the guest mirrors zones, outposts, the clock and the allies from its messages.
//
// Reinforcements: each side has a pool; at most `onField` soldiers (both sides) fight at once, the
// rest arrive in squads of 6 from points out of the players' sight.
// Zones (Capture, Full War): five areas. A side with soldiers inside and nobody of the other side
// turns it over in ~12 s; the zone's flag and ring take its colour.
// Outposts (Military Operations): six fortified enemy positions of three buildings each; the enemy
// reinforces from the outposts still standing. Buildings fall to explosives (bullets barely scratch them).
// Commanders (Full War): every 25 s each side's AI commander picks its targets; friendly squads are
// sent to them, the enemy reinforces toward its own.
// Air support (Capture, Full War): a pair of F-15s bombs the enemy at the current objective every
// ~70 s, never with friends close to the bombs.
import * as THREE from 'three';
import type { CombatCtx } from '../combat/context';
import type { Damageable, DamageKind, DamageResult, HitPart } from '../combat/types';
import type { Enemy, EnemyType } from '../enemies/enemy';
import type { EnemyManager } from '../director/enemy-manager';
import type { Collider } from '../world/layout-types';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cloneModel } from '../world/models';
import { GROUP_WORLD } from '../world/physics';
import { TOWER_SCALE } from '../world/expanse';
import { WAREHOUSES } from '../world/outposts';
import type { Armor } from '../enemies/armor';
import { AllyForce, type AllySoldier } from './allies';
import type { MotorPool } from './motor-pool';
import type { DriveVehicle } from './vehicle';
import { OPEN_BED, SEATS, type VehicleKind } from './vehicle-catalog';
import type { BattleConfig, Role, SquadSlot } from './battle-config';

export type Order = 'attack' | 'follow' | 'hold';
/** An enemy (or friendly) base: a walled compound with two gates, towers, a barracks, a bunker. */
interface Compound { x: number; z: number; h: number; gates: { x: number; z: number; nx: number; nz: number }[]; zone: Zone | null; outpost: number }
const WALL_H = 2.8, WALL_T = 1.0, GATE_W = 10;
const HESCO = 0xa38d68, CONC = 0xb9b1a2, SAND = 0x9b8763, ROOF = 0x6f6a5e, BOOM = 0xc23a2e;

export type Side = 'ally' | 'enemy' | 'none';
export interface Zone { id: string; name: string; ar: string; x: number; z: number; r: number; owner: Side; progress: number; root: THREE.Group; ring: THREE.Mesh; flag: THREE.Mesh }

const ZONES: [string, string, string, number, number][] = [
  ['A', 'COMMS MAST', 'برج الاتصالات', 100, -300],
  ['B', 'NORTH-WEST BUNKERS', 'المخابئ الشمالية', -320, -300],
  ['C', 'AREA 51', 'المنطقة 51', 470, 240],
  ['D', 'BARRACKS', 'الثكنات', -268, 215],
  ['E', 'EAST BUNKERS', 'المخابئ الشرقية', 440, -300],
];
const OUTPOSTS: [number, number][] = [[380, -440], [620, -100], [690, 480], [180, 430], [-60, -380], [-600, 250]];
const ENEMY_SPAWNS: [number, number][] = [[720, -360], [720, 360], [560, -700], [560, 700], [780, 0], [300, 700], [300, -700]];
export const ALLY_BASE = { x: -244, z: 8 };
/** Where the AI crews' vehicles line up at the start: the south side of the warehouse yard, facing east. */
const STAGING: [number, number][] = [[-214, -14], [-228, -14], [-242, -14], [-256, -14], [-214, -20], [-228, -20]];
/** What vehicles drive around (x0, x1, z0, z1): the two walled bases in the middle, the four warehouses. */
const OBSTACLES: [number, number, number, number][] = [
  [-160, 365, -150, 150],
  [-208, -172, -69, -24], [-280, -244, -69, -24], [-208, -172, 24, 69], [-280, -244, 24, 69],
];
const COL = { ally: 0x3fd65a, enemy: 0xe8463a, none: 0xb9b2a2 };

type Struct = 'bunker' | 'hut' | 'tent' | 'barracks';
const STRUCT: Record<Struct, { w: number; h: number; d: number; hp: number; color: number }> = {
  barracks: { w: 16, h: 4, d: 7, hp: 1400, color: 0x8b8170 },
  bunker: { w: 8, h: 3, d: 6, hp: 900, color: 0x8f877a },
  hut: { w: 4.2, h: 3.6, d: 4.2, hp: 420, color: 0x7a5b3c },
  tent: { w: 6, h: 2.8, d: 4.6, hp: 300, color: 0x5d6342 },
};

/** A building of an enemy outpost: a target (explosives bring it down). */
class Building implements Damageable {
  readonly team = 'prop' as const;
  readonly radius: number;
  hp: number; readonly maxHp: number;
  alive = true;
  readonly mesh: THREE.Mesh;
  readonly collider: Collider;
  fallT = -1;
  constructor(private b: Battle, readonly index: number, readonly kind: Struct, readonly px: number, readonly pz: number, yaw: number) {
    const S = STRUCT[kind];
    this.hp = this.maxHp = S.hp;
    this.radius = Math.max(S.w, S.d) / 2;
    const g = kind === 'tent' ? new THREE.CylinderGeometry(S.d / 2, S.d / 2, S.w, 3, 1).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).scale(1, 1.1, 1) : new THREE.BoxGeometry(S.w, S.h, S.d);
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: S.color, roughness: 0.9 }));
    this.mesh.position.set(px, kind === 'tent' ? S.h / 2 - 0.3 : S.h / 2, pz);
    this.mesh.rotation.y = yaw;
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    if (kind === 'barracks') { const roof = new THREE.Mesh(new THREE.BoxGeometry(S.w + 0.8, 0.45, S.d + 0.8), new THREE.MeshStandardMaterial({ color: ROOF, roughness: 0.8, metalness: 0.3 })); roof.position.y = S.h / 2 + 0.22; this.mesh.add(roof); }
    if (kind === 'bunker') { const roof = new THREE.Mesh(new THREE.BoxGeometry(S.w + 1, 0.5, S.d + 1), new THREE.MeshStandardMaterial({ color: 0x6c6457, roughness: 1 })); roof.position.y = S.h / 2 + 0.25; this.mesh.add(roof); }
    if (kind === 'hut') { const roof = new THREE.Mesh(new THREE.ConeGeometry(S.w * 0.8, 1.4, 4), new THREE.MeshStandardMaterial({ color: 0x4a3a28, roughness: 1 })); roof.position.y = S.h / 2 + 0.7; roof.rotation.y = Math.PI / 4; this.mesh.add(roof); }
    this.collider = { kind: 'box', id: `bt_b${index}`, mat: 'concrete', cover: 'high', c: { x: px, y: S.h / 2, z: pz }, h: { x: S.w / 2, y: S.h / 2, z: S.d / 2 }, yaw, pitch: 0 };
  }
  get py(): number { return STRUCT[this.kind].h / 2; }
  damage(amount: number, _part: HitPart, kind: DamageKind, _dx: number, _dy: number, _dz: number, _fromPlayer: boolean): DamageResult {
    const r: DamageResult = { dealt: 0, crit: false, killed: false, blocked: false, surface: 'dust' };
    if (!this.alive) return r;
    const dealt = kind === 'explosion' ? amount : amount * 0.06;
    r.dealt = dealt;
    this.b.hitBuilding(this, dealt);
    r.killed = !this.alive;
    return r;
  }
}

interface Crew { vehicle: DriveVehicle; driver: AllySoldier; riders: AllySoldier[]; state: 'wait' | 'convoy' | 'board' | 'drive' | 'deploy' | 'hold'; route: [number, number][]; tight: number; stuckT: number; reverseT: number; lastX: number; lastZ: number; goal: [number, number] }

export class Battle {
  readonly allies: AllyForce;
  readonly root = new THREE.Group();
  /** Jets in flight (kept across a restart: a strike already called still lands). */
  private readonly air = new THREE.Group();
  cfg: BattleConfig | null = null;
  active = false;
  /** Guest: mirror only. */
  puppet = false;
  state: 'running' | 'won' | 'lost' = 'running';
  time = 0;
  zones: Zone[] = [];
  buildings: Building[] = [];
  /** Reinforcements still to come, per side. */
  allyPool = 0; enemyPool = 0;
  enemySpawned = 0; enemyKilled = 0;
  allySpawned = 0;
  playerLives = 5;
  objective = '';
  objectiveAr = '';
  /** The current objective zone (Capture) or the friendly commander's main target (Full War). */
  focus: Zone | null = null;
  private crews: Crew[] = [];
  private spawnT = 0; private commandT = 0; private strikeT = 40; private zoneT = 0; private netT = 0;
  private colliders: Collider[] = [];
  private jets: { obj: THREE.Object3D; x: number; z: number; dx: number; dz: number; t: number; bombs: [number, number][]; dropped: number; enemy: boolean }[] = [];
  /** Enemy air raids: the next one, and one announced but not yet over its target. */
  private enemyAirT = 70;
  private raid: { x: number; z: number; t: number } | null = null;
  enemyRaids = 0;
  private enemyTarget: Zone | null = null;
  strikeCount = 0;
  /** The player's standing order to the squad (the Command screen): attack the objective, follow me, hold here. */
  order: Order = 'attack';
  /** The squad from the setup screen, slot by slot (AI slots only). */
  slotAllies: AllySoldier[] = [];
  private holdAt = new Map<AllySoldier, [number, number]>();
  onMessage: (en: string, ar: string, danger?: boolean) => void = () => {};
  onEnd: (victory: boolean) => void = () => {};
  /** Host → guest: zone / outpost state, the clock, counters (2 Hz) and allies (10 Hz). */
  onNet: ((type: string, a: unknown[]) => void) | null = null;

  constructor(private ctx: CombatCtx, private enemies: EnemyManager, private pool: MotorPool) {
    this.allies = new AllyForce(ctx, enemies);
    this.root.name = 'battle';
    ctx.scene.add(this.root);
    this.air.name = 'battle_air'; ctx.scene.add(this.air);
    this.allies.seat = a => this.placeRider(a);
    this.allies.via = (x, z, gx, gz) => this.allyVia(x, z, gx, gz);
  }

  get mode(): BattleConfig['mode'] | null { return this.cfg?.mode ?? null; }

  // ================================================================ start / stop
  start(cfg: BattleConfig, puppet: boolean): void {
    this.stop();
    this.cfg = cfg; this.puppet = puppet; this.active = true; this.state = 'running'; this.time = 0;
    this.allies.puppets = puppet;
    this.allyPool = cfg.allies; this.enemyPool = cfg.enemies;
    this.enemySpawned = this.enemyKilled = this.allySpawned = this.strikeCount = 0;
    this.playerLives = cfg.mode === 'war' ? 999 : 5;
    this.objective = this.objectiveAr = ''; this.batchN = 0; this.garrisoned = this.stationedArmor = 0;
    this.enemyAirT = 70; this.raid = null; this.enemyRaids = 0;
    this.convoyT = 0; this.convoyOn = false; this.pvGoneT = 0; this.convoyStats = { started: false, lead: -1 };
    this.battalions = []; this.battalionT = 45;
    this.spawnT = 0; this.commandT = 0; this.strikeT = 45; this.zoneT = 0;
    this.order = cfg.mode === 'ops' ? 'follow' : 'attack';
    if (cfg.mode !== 'ops') this.buildZones(cfg.mode === 'capture' ? 'enemy' : 'none');
    if (cfg.mode === 'war') {
      // Full War: the enemy starts on the two eastern zones, we hold the western one
      const byX = [...this.zones].sort((a, b) => a.x - b.x);
      byX.forEach((z, i) => { z.owner = i === 0 ? 'ally' : i >= byX.length - 2 ? 'enemy' : 'none'; z.progress = z.owner === 'ally' ? 1 : z.owner === 'enemy' ? -1 : 0; this.paintZone(z); });
    }
    if (cfg.mode === 'ops') this.buildOutposts();
    this.finishStatic();
    if (this.colliders.length) this.ctx.physics.addWorldColliders(this.colliders);
    for (const b of this.buildings) { const c = this.ctx.physics.byId.get(b.collider.id); if (c) this.ctx.hits.add(c.handle, b, 'body'); this.ctx.targets.add(b); }
    if (puppet) return;
    // the squad: AI soldiers of the roles chosen on the setup screen (the rest of the pool reinforces)
    const slots = cfg.squad.filter(s => s.who === 'ai');
    const first = Math.min(this.allyCap(), this.allyPool);
    this.slotAllies = [];
    for (let i = 0; i < first; i++) {
      const slot = slots[i];
      const a = this.spawnAlly(slot?.role ?? this.poolRole(i), i);
      if (slot) this.slotAllies.push(a);
    }
    this.setupCrews();
    this.setObjective();
    // every enemy base is manned from the start: soldiers inside the walls, a tank or a technical parked by the rear gate
    let k = 0;
    for (const c of this.compounds) {
      if (this.compoundSide(c) !== 'enemy') continue;
      this.garrison(c, cfg.mode === 'capture' ? 6 : 5, k++);
    }
  }

  stop(): void {
    this.active = false;
    for (const b of this.buildings) { const c = this.ctx.physics.byId.get(b.collider.id); if (c) this.ctx.hits.remove(c.handle); this.ctx.targets.delete(b); }
    for (const c of this.colliders) this.ctx.physics.removeWorldCollider(c.id);
    this.colliders = []; this.buildings = []; this.zones = []; this.outposts = []; this.crews = []; this.compounds = []; this.staticParts = []; this.slotAllies = [];
    for (const v of this.pool.vehicles) v.aiCrew = false;
    this.pool.ai.clear();
    this.root.clear();
    this.allies.clear();
    this.cfg = null; this.focus = null; this.enemyTarget = null;
  }

  private allyCap(): number { const c = this.cfg!; return c.mode === 'war' ? Math.round(c.onField * 0.4) : c.mode === 'capture' ? Math.min(c.allies, 12) : Math.min(c.allies, 12); }
  private enemyCap(): number { const c = this.cfg!; return Math.max(12, c.onField - Math.min(this.allyCap(), c.allies)); }
  private poolRole(i: number): Role { return (['rifleman', 'rifleman', 'gunner', 'rifleman', 'rpg', 'medic', 'rifleman', 'sniper'] as Role[])[i % 8]; }

  private spawnAlly(role: Role, i: number): AllySoldier {
    const a = this.allies.spawn(role, ALLY_BASE.x - 6 + (i % 5) * 3, ALLY_BASE.z - 8 + Math.floor(i / 5) * 3 % 16, -Math.PI / 2, i % 3);
    this.allyPool--; this.allySpawned++;
    const p = this.ctx.players[0];
    a.goalX = p ? p.x : ALLY_BASE.x; a.goalZ = p ? p.z : ALLY_BASE.z;
    return a;
  }

  // ================================================================ map pieces
  private buildZones(owner: Side): void {
    for (const [id, name, ar, zx, zz] of ZONES) {
      const [x, z] = this.openSpot(zx, zz, 29);
      const root = new THREE.Group(); root.position.set(x, 0, z);
      const ring = new THREE.Mesh(new THREE.RingGeometry(17.2, 18, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: COL[owner], transparent: true, opacity: 0.55, depthWrite: false }));
      ring.position.y = 0.06; root.add(ring);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 9, 8), new THREE.MeshStandardMaterial({ color: 0xcfcfcf, metalness: 0.6, roughness: 0.4 }));
      pole.position.y = 4.5; root.add(pole);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.6), new THREE.MeshStandardMaterial({ color: COL[owner], side: THREE.DoubleSide, emissive: COL[owner], emissiveIntensity: 0.35 }));
      flag.position.set(1.35, 8.1, 0); root.add(flag);
      const c = document.createElement('canvas'); c.width = 128; c.height = 128;
      const g = c.getContext('2d')!; g.fillStyle = 'rgba(0,0,0,0.6)'; g.beginPath(); g.arc(64, 64, 58, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.font = '700 84px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(id, 64, 70);
      const tex = new THREE.CanvasTexture(c);
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
      label.position.y = 11.5; label.scale.setScalar(3.2); root.add(label);
      this.root.add(root);
      const zone: Zone = { id, name, ar, x, z, r: 18, owner, progress: owner === 'ally' ? 1 : owner === 'enemy' ? -1 : 0, root, ring, flag };
      this.zones.push(zone);
      const cp = this.buildCompound(x, z, 26, -1);
      cp.zone = zone;
    }
  }

  private buildOutposts(): void {
    this.outposts = OUTPOSTS.map(([x, z]) => this.openSpot(x, z, 25));
    for (const [i, [ox, oz]] of this.outposts.entries()) {
      this.buildCompound(ox, oz, 22, i);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.5), new THREE.MeshStandardMaterial({ color: COL.enemy, side: THREE.DoubleSide, emissive: COL.enemy, emissiveIntensity: 0.3 }));
      flag.position.set(ox + 1.3, 7.5, oz); this.root.add(flag);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 8, 8), new THREE.MeshStandardMaterial({ color: 0xbdbdbd })); pole.position.set(ox, 4, oz); this.root.add(pole);
    }
  }

  // ---------------------------------------------------------------- compounds
  compounds: Compound[] = [];
  private staticParts: THREE.BufferGeometry[] = [];
  private sid = 0;
  /** A box in the merged static mesh (vertex colour), with a collider unless `collide` is false. */
  private sbox(x: number, y: number, z: number, w: number, h: number, d: number, color: number, collide: 'high' | 'low' | false, yaw = 0, mat: 'concrete' | 'sandbag' | 'metal' = 'concrete'): void {
    const g = new THREE.BoxGeometry(w, h, d).rotateY(yaw).translate(x, y, z).toNonIndexed();
    g.deleteAttribute('uv');
    const col = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    this.staticParts.push(g);
    if (collide) this.colliders.push({ kind: 'box', id: `bt_s${this.sid++}`, mat, cover: collide, c: { x, y, z }, h: { x: w / 2, y: h / 2, z: d / 2 }, yaw, pitch: 0 });
  }
  /** The merged walls, sandbags, gates and (in zones) the base buildings: one mesh for every compound. */
  private finishStatic(): void {
    if (!this.staticParts.length) return;
    const g = mergeGeometries(this.staticParts, false);
    this.staticParts = [];
    if (!g) return;
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.02 }));
    m.castShadow = true; m.receiveShadow = true; m.name = 'battle_compounds';
    this.root.add(m);
  }

  /**
   * A walled military base around (cx, cz), half size h: HESCO walls with two gates (the one facing
   * our base and the one behind), gate posts with a boom, sandbag positions inside each gate, two
   * watchtowers on opposite corners, a barracks, a bunker and a tent along the walls without gates.
   * `outpost` ≥ 0: Military Operations, where those three buildings can be blown up.
   */
  private buildCompound(cx: number, cz: number, h: number, outpost: number): Compound {
    const gatesOnX = Math.abs(ALLY_BASE.x - cx) >= Math.abs(ALLY_BASE.z - cz);
    const c: Compound = { x: cx, z: cz, h, gates: [], zone: null, outpost };
    for (const ax of ['x', 'z'] as const) for (const sd of [-1, 1]) {
      const gated = (ax === 'x') === gatesOnX;
      const segs: [number, number][] = gated ? [[-h, -GATE_W / 2], [GATE_W / 2, h]] : [[-h - WALL_T / 2, h + WALL_T / 2]];
      for (const [a, b] of segs) {
        const len = b - a, mid = (a + b) / 2;
        if (ax === 'x') this.sbox(cx + sd * h, WALL_H / 2, cz + mid, WALL_T, WALL_H, len, HESCO, 'high');
        else this.sbox(cx + mid, WALL_H / 2, cz + sd * h, len, WALL_H, WALL_T, HESCO, 'high');
      }
      // a darker cap along the top of the wall
      if (ax === 'x') this.sbox(cx + sd * h, WALL_H + 0.12, cz, WALL_T + 0.1, 0.24, h * 2, 0x7d6b4f, false);
      else this.sbox(cx, WALL_H + 0.12, cz + sd * h, h * 2, 0.24, WALL_T + 0.1, 0x7d6b4f, false);
      if (!gated) continue;
      const gx = ax === 'x' ? cx + sd * h : cx, gz = ax === 'x' ? cz : cz + sd * h;
      c.gates.push({ x: gx, z: gz, nx: ax === 'x' ? sd : 0, nz: ax === 'z' ? sd : 0 });
      for (const e of [-1, 1]) {
        const px = ax === 'x' ? gx : gx + e * (GATE_W / 2 + 0.55), pz = ax === 'x' ? gz + e * (GATE_W / 2 + 0.55) : gz;
        this.sbox(px, 1.75, pz, 1.1, 3.5, 1.1, CONC, 'high');
      }
      // the boom, raised (above head height), and sandbag positions just inside the gate
      if (ax === 'x') this.sbox(gx, 3.35, gz, 0.22, 0.22, GATE_W, BOOM, false); else this.sbox(gx, 3.35, gz, GATE_W, 0.22, 0.22, BOOM, false);
      const ix = ax === 'x' ? gx - sd * 6 : gx, iz = ax === 'x' ? gz : gz - sd * 6;
      for (const e of [-1, 1]) {
        if (ax === 'x') this.sbox(ix, 0.5, iz + e * 7, 1.2, 1.0, 4.5, SAND, 'low', 0, 'sandbag');
        else this.sbox(ix + e * 7, 0.5, iz, 4.5, 1.0, 1.2, SAND, 'low', 0, 'sandbag');
      }
    }
    // watchtowers on two opposite corners
    for (const [sx, sz] of [[-1, -1], [1, 1]] as const) {
      const tx = cx + sx * (h - 3.2), tz = cz + sz * (h - 3.2);
      const t = cloneModel('p2_watchtower');
      if (t) { t.scale.setScalar(TOWER_SCALE); t.position.set(tx, 0, tz); t.rotation.y = Math.atan2(cx - tx, cz - tz); t.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } }); this.root.add(t); }
      else { this.sbox(tx, 4, tz, 3, 8, 3, CONC, false); }
      this.colliders.push({ kind: 'box', id: `bt_t${this.sid++}`, mat: 'metal', c: { x: tx, y: 5, z: tz }, h: { x: 2.2, y: 5, z: 2.2 }, yaw: 0, pitch: 0 });
    }
    // the buildings along the two walls without gates
    const along = gatesOnX ? 0 : Math.PI / 2;
    const at = (u: number, v: number): [number, number] => gatesOnX ? [cx + u, cz + v] : [cx + v, cz + u];
    const plan: [Struct, number, number][] = [['barracks', 0, -(h - 5.2)], ['bunker', 7, h - 4.8], ['tent', -8, h - 4.6]];
    plan.forEach(([k, u, v], j) => {
      const [bx, bz] = at(u, v);
      if (outpost >= 0) {
        const b = new Building(this, outpost * 3 + j, k, bx, bz, along);
        this.buildings.push(b); this.root.add(b.mesh); this.colliders.push(b.collider);
      } else {
        const S = STRUCT[k === 'tent' ? 'hut' : k];
        const w = gatesOnX ? S.w : S.d, d = gatesOnX ? S.d : S.w;
        this.sbox(bx, S.h / 2, bz, w, S.h, d, S.color, 'high');
        this.sbox(bx, S.h + 0.22, bz, w + 0.8, 0.44, d + 0.8, ROOF, false);
      }
    });
    this.compounds.push(c);
    return c;
  }

  /** Who holds a compound: its zone's owner; an outpost is the enemy's while a building stands. */
  private compoundSide(c: Compound): Side {
    if (c.zone) return c.zone.owner;
    return this.buildings.slice(c.outpost * 3, c.outpost * 3 + 3).some(b => b.alive) ? 'enemy' : 'none';
  }
  private inside(x: number, z: number, c: Compound, pad = 0): boolean { return Math.abs(x - c.x) < c.h + pad && Math.abs(z - c.z) < c.h + pad; }
  /** Allies on foot: through a compound's gate when the goal is inside it; round the bases, warehouses and
   *  compounds in the way otherwise (the route is worked out every two seconds per stretch of ground). */
  private viaCache = new Map<string, [number, number] | null>();
  private viaT = 0;
  private allyVia(x: number, z: number, gx: number, gz: number): [number, number] | null {
    const g = this.gateVia(x, z, gx, gz);
    if (g) return g;
    if (Math.hypot(gx - x, gz - z) < 12) return null;
    if (this.time - this.viaT > 2) { this.viaCache.clear(); this.viaT = this.time; }
    const k = `${Math.round(x / 10)},${Math.round(z / 10)}|${Math.round(gx / 10)},${Math.round(gz / 10)}`;
    if (this.viaCache.has(k)) return this.viaCache.get(k)!;
    const r = this.routeTo(x, z, gx, gz);
    const w = r.length > 1 ? r[0] : null;
    this.viaCache.set(k, w);
    return w;
  }
  /** Allies walk through the gates: into a compound when their goal is inside it, out of it when it is not. */
  private gateVia(x: number, z: number, gx: number, gz: number): [number, number] | null {
    for (const c of this.compounds) {
      const goalIn = this.inside(gx, gz, c, -1.5), meIn = this.inside(x, z, c, -1);
      if (goalIn === meIn) continue;
      if (!goalIn && !meIn) continue;
      // the gate nearest to the target side
      const ref = goalIn ? [x, z] : [gx, gz];
      let g = c.gates[0], bd = Infinity;
      for (const q of c.gates) { const d = Math.hypot(q.x - ref[0], q.z - ref[1]); if (d < bd) { bd = d; g = q; } }
      if (!g) continue;
      const ox = g.x + g.nx * 6, oz = g.z + g.nz * 6, ix = g.x - g.nx * 5, iz = g.z - g.nz * 5;
      const nearGate = Math.hypot(x - g.x, z - g.z) < 6.5;
      if (goalIn) return nearGate || Math.hypot(x - ox, z - oz) < 3 ? [ix, iz] : [ox, oz];
      return nearGate || Math.hypot(x - ix, z - iz) < 3 ? [ox, oz] : [ix, iz];
    }
    return null;
  }

  /** Soldiers inside the walls holding the base, and one parked tank or technical that fights from where it stands. */
  private garrison(c: Compound, n: number, k: number): void {
    const types: EnemyType[] = ['trooper', 'gunner', 'trooper', 'rusher', 'trooper', 'gunner'];
    for (let i = 0; i < n && this.enemyPool > 0; i++) {
      const a = (i / n) * Math.PI * 2 + k, r = 7 + (i % 3) * 2.5;
      const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
      const e = this.enemies.makeGround(types[i % types.length], x, z);
      this.enemies.add(e);
      e.hear(x + (Math.random() - 0.5) * 4, z + (Math.random() - 0.5) * 4);
      this.enemyPool--; this.enemySpawned++; this.garrisoned++;
    }
    // the vehicle: by the rear gate (away from our side), its gun covering the front
    const rear = c.gates.reduce((b, g) => Math.hypot(g.x - ALLY_BASE.x, g.z - ALLY_BASE.z) > Math.hypot(b.x - ALLY_BASE.x, b.z - ALLY_BASE.z) ? g : b, c.gates[0]);
    const vx = rear ? c.x + (rear.x - c.x) * 0.45 : c.x, vz = rear ? c.z + (rear.z - c.z) * 0.45 : c.z;
    const armor = this.enemies.makeGround(k % 2 === 0 ? 'atruck' : 'atank', vx, vz, k % 3) as Armor;
    armor.guard = true;
    this.enemies.add(armor);
    this.stationedArmor++;
  }
  /** Counters for tests: soldiers / armour placed in the bases at the start. */
  garrisoned = 0; stationedArmor = 0;

  /** Where the outposts stand this battle (moved off anything solid). */
  outposts: [number, number][] = [];
  /** A spot near (x, z) with nothing solid within `reach` metres at waist height. */
  private openSpot(x: number, z: number, reach: number): [number, number] {
    const ph = this.ctx.physics;
    for (let ring = 0; ring < 8; ring++) {
      for (let k = 0; k < (ring ? 10 : 1); k++) {
        const a = (k / 10) * Math.PI * 2, r = ring * 16;
        const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
        if (Math.abs(cx) > 820 || Math.abs(cz) > 820) continue;
        let ok = true;
        for (let j = 0; j < 12 && ok; j++) { const b = (j / 12) * Math.PI * 2; if (ph.rayDistance(cx, 1.2, cz, Math.cos(b), 0, Math.sin(b), reach, undefined, GROUP_WORLD) >= 0) ok = false; }
        if (ok && ph.rayDistance(cx, 20, cz, 0, -1, 0, 19.5, undefined, GROUP_WORLD) < 0) return [cx, cz];
      }
    }
    return [x, z];
  }
  get outpostsLeft(): number { let n = 0; for (let i = 0; i < this.outposts.length; i++) if (this.buildings.slice(i * 3, i * 3 + 3).some(b => b.alive)) n++; return n; }
  get buildingsLeft(): number { return this.buildings.filter(b => b.alive).length; }

  hitBuilding(b: Building, dealt: number): void {
    if (this.puppet) { this.onNet?.('bth', [b.index, Math.round(dealt)]); this.ctx.fx.impact(b.px, b.py + Math.random() * 2, b.pz, 0, 1, 0, 'dust', false); return; }
    b.hp -= dealt;
    this.ctx.fx.impact(b.px + (Math.random() - 0.5) * 3, b.py + Math.random() * 2, b.pz + (Math.random() - 0.5) * 3, 0, 1, 0, 'dust', false);
    if (b.hp <= 0) this.collapse(b);
  }
  /** Guest hits on a building (host). */
  netHitBuilding(i: number, dealt: number): void { const b = this.buildings[i]; if (b && b.alive && !this.puppet) this.hitBuilding(b, dealt); }

  private collapse(b: Building): void {
    if (!b.alive) return;
    b.alive = false; b.hp = 0; b.fallT = 0;
    const c = this.ctx.physics.byId.get(b.collider.id); if (c) this.ctx.hits.remove(c.handle);
    this.ctx.targets.delete(b);
    this.ctx.physics.removeWorldCollider(b.collider.id);
    this.ctx.fx.explosion(b.px, 1.5, b.pz, 2.2, 0x6a5f52);
    for (let i = 0; i < 10; i++) this.ctx.fx.smokePuff(b.px + (Math.random() - 0.5) * 6, 1 + Math.random() * 3, b.pz + (Math.random() - 0.5) * 6, 1.6);
    this.ctx.audio.play('explosion_big', 'world', 1, 0.9, b.px, 2, b.pz);
    const left = this.outpostsLeft;
    this.onMessage(`BUILDING DESTROYED · ${left} OUTPOSTS LEFT`, `تم تدمير مبنى · باقي ${left} مواقع`);
  }

  // ================================================================ enemies
  private spawnPoint(): [number, number] {
    const c = this.cfg!;
    const humans = this.ctx.players.filter(p => p.id < 100 && !p.dead);
    const far = (x: number, z: number) => humans.every(p => Math.hypot(p.x - x, p.z - z) > 110);
    // reinforcements come out of the enemy's own bases (inside the walls), from the map's edge only when it has none left
    const held = this.compounds.filter(q => this.compoundSide(q) === 'enemy');
    let pts: [number, number][] = held.map(q => [q.x + (Math.random() - 0.5) * 10, q.z + (Math.random() - 0.5) * 10] as [number, number]);
    if (!pts.length && c.mode !== 'ops') {
      pts = this.enemyTarget ? [...ENEMY_SPAWNS].sort((a, b) => Math.hypot(a[0] - this.enemyTarget!.x, a[1] - this.enemyTarget!.z) - Math.hypot(b[0] - this.enemyTarget!.x, b[1] - this.enemyTarget!.z)).slice(0, 3) : ENEMY_SPAWNS;
    }
    if (!pts.length) pts = ENEMY_SPAWNS;
    const ok = pts.filter(([x, z]) => far(x, z));
    const pick = (ok.length ? ok : pts)[Math.floor(Math.random() * (ok.length || pts.length))];
    return pick;
  }

  /** A squad of n at (x, z), heading for (gx, gz) (they fight whoever they meet on the way). */
  private spawnEnemySquad(x: number, z: number, n: number, gx = x, gz = z): void {
    const types: EnemyType[] = ['trooper', 'trooper', 'trooper', 'gunner', 'rusher', 'trooper'];
    for (let i = 0; i < n && this.enemyPool > 0; i++) {
      const a = (i / n) * Math.PI * 2, r = 3 + Math.random() * 4;
      const e = this.enemies.makeGround(types[i % types.length], x + Math.cos(a) * r, z + Math.sin(a) * r);
      this.enemies.add(e);
      e.hear(gx + (Math.random() - 0.5) * 16, gz + (Math.random() - 0.5) * 16);
      this.enemyPool--; this.enemySpawned++;
    }
  }
  private spawnEnemyBatch(): void {
    const [x, z] = this.spawnPoint();
    const c = this.cfg!;
    // where they go: Operations: hold their outpost (every third squad counter-attacks the players);
    // Capture: the zone under attack; Full War: their commander's target
    let g: [number, number] = [x, z];
    if (c.mode === 'ops') { if (++this.batchN % 3 === 0) { const p = this.ctx.players[0]; g = [p.x, p.z]; } }
    else if (c.mode === 'capture') { const t = this.focus ?? this.zones.find(q => q.owner !== 'enemy'); if (t) g = [t.x, t.z]; }
    else { const t = this.enemyTarget ?? this.zones[0]; if (t) g = [t.x, t.z]; }
    this.spawnEnemySquad(x, z, 6, g[0], g[1]);
  }
  private batchN = 0;
  /** Full War: idle enemies (not in a fight) are sent to their commander's target. */
  private sendEnemies(z: Zone): void {
    for (const e of this.enemies.enemies) {
      if (!e.alive || e.air || e.roaming || e.sees) continue;
      if (Math.random() < 0.7) e.hear(z.x + (Math.random() - 0.5) * 20, z.z + (Math.random() - 0.5) * 20);
    }
  }

  private enemiesOnField(): number { let n = 0; for (const e of this.enemies.enemies) if (e.alive && !e.roaming && !e.air) n++; return n; }

  /** An enemy died (any cause). */
  enemyDied(e: Enemy): void { if (this.active && !e.roaming) this.enemyKilled++; }

  // ================================================================ crews (AI drivers)
  private setupCrews(): void {
    const c = this.cfg!;
    if (c.mode === 'ops') return;
    const used = new Set<number>();
    const aiSlots = c.squad.filter(s => s.who === 'ai');
    const byVehicle = new Map<string, AllySoldier[]>();
    const squad = this.allies.list.slice(0, aiSlots.length);
    aiSlots.forEach((s, i) => { const a = squad[i]; if (a && s.vehicle) { const k = s.vehicle; if (!byVehicle.has(k)) byVehicle.set(k, []); byVehicle.get(k)!.push(a); } });
    for (const [kind, crew] of byVehicle) {
      // as many vehicles of that model as the crew needs (each takes its seat count)
      let left = crew.slice();
      while (left.length) {
        const v = this.pool.vehicles.find(q => q.kind === kind && !used.has(q.id) && q.driver === null);
        if (!v) break;
        used.add(v.id);
        const st = STAGING[this.crews.length % STAGING.length];
        v.teleport(st[0], st[1], Math.PI / 2);
        const seats = SEATS[kind as VehicleKind];
        const group = left.slice(0, seats); left = left.slice(seats);
        const driver = group.find(a => a.role === 'driver') ?? group[0];
        const riders = this.seatOrder(group.filter(a => a !== driver));
        // the crew starts aboard (the warehouses are their barracks); later re-boarding is on foot
        for (const a of [driver, ...riders]) { a.riding = v.id; a.setPos(v.x, v.z); }
        this.crews.push({ vehicle: v, driver, riders, state: 'wait', route: [], tight: 0, stuckT: 0, reverseT: 0, lastX: v.x, lastZ: v.z, goal: [v.x, v.z] });
      }
    }
  }

  /** Waypoints from (fx, fz) to (tx, tz) around the obstacles (corner to corner, a few levels deep). */
  /** Solid areas to go round on the way to (gx, gz): the bases in the middle, the warehouses, and every
   *  walled compound except one the goal (or the traveller) is in. */
  private obstacles(x: number, z: number, gx: number, gz: number): [number, number, number, number][] {
    const out = OBSTACLES.slice();
    for (const c of this.compounds) if (!this.inside(gx, gz, c, 2) && !this.inside(x, z, c, 2)) out.push([c.x - c.h - 3, c.x + c.h + 3, c.z - c.h - 3, c.z + c.h + 3]);
    return out;
  }
  private routeTo(fx: number, fz: number, tx: number, tz: number, depth = 0, obs = this.obstacles(fx, fz, tx, tz)): [number, number][] {
    const hit = (ax: number, az: number, bx: number, bz: number): [number, number, number, number] | null => {
      const n = Math.max(8, Math.ceil(Math.hypot(bx - ax, bz - az) / 4));
      for (let i = 1; i < n; i++) {
        const x = ax + (bx - ax) * i / n, z = az + (bz - az) * i / n;
        for (const o of obs) if (x > o[0] && x < o[1] && z > o[2] && z < o[3]) return o;
      }
      return null;
    };
    const o = depth < 4 ? hit(fx, fz, tx, tz) : null;
    if (!o) return [[tx, tz]];
    const m = 8;
    const corners: [number, number][] = [[o[0] - m, o[2] - m], [o[1] + m, o[2] - m], [o[0] - m, o[3] + m], [o[1] + m, o[3] + m]];
    corners.sort((a, b) => (Math.hypot(a[0] - fx, a[1] - fz) + Math.hypot(a[0] - tx, a[1] - tz)) - (Math.hypot(b[0] - fx, b[1] - fz) + Math.hypot(b[0] - tx, b[1] - tz)));
    // a corner reachable without crossing this same obstacle
    const c = corners.find(q => hit(fx, fz, q[0], q[1]) !== o) ?? corners[0];
    return [...this.routeTo(fx, fz, c[0], c[1], depth + 1, obs), ...this.routeTo(c[0], c[1], tx, tz, depth + 1, obs)];
  }

  /** The player's vehicle while they drive it (the convoy forms behind it). */
  private playerVehicle(): DriveVehicle | null { return this.pool.mine?.seat === 'driver' ? this.pool.myVehicle : null; }
  private convoyT = 0; private convoyOn = false; private pvGoneT = 0;
  /** Counters for tests. */
  convoyStats = { started: false, lead: -1 };
  private tickCrews(dt: number): void {
    // the convoy: the vehicles wait in their row until the player drives off (or 18 s pass); then the
    // first leads toward the objective and the rest follow in a column behind the player's vehicle
    const pv = this.playerVehicle();
    this.convoyT += dt;
    const waiting = this.crews.filter(c => c.state === 'wait' && c.driver.alive);
    if (waiting.length) {
      const go = !!pv && Math.abs(pv.speed) > 1.5;
      if (go || this.convoyT > 18) {
        waiting.forEach((c, i) => {
          if (go && i > 0) c.state = 'convoy';
          else { c.state = 'board'; c.stuckT = 99; }
        });
        this.convoyOn = go; this.convoyStats.started = go; this.convoyStats.lead = go ? this.crews.indexOf(waiting[0]) : -1;
        if (go) this.onMessage('CONVOY: FOLLOWING YOU · LEAD VEHICLE AHEAD', 'الرتل ماشي وراك · عربية في المقدمة');
      }
    }
    if (pv) this.pvGoneT = 0; else this.pvGoneT += dt;
    let rank = 0;
    for (const cr of this.crews) {
      const v = cr.vehicle;
      const live = [cr.driver, ...cr.riders].filter(a => a.alive);
      if (!cr.driver.alive) { this.pool.ai.delete(v.id); v.aiCrew = false; for (const a of cr.riders) if (a.riding !== null) this.unload(a, v); continue; }
      const goal = this.crewGoal();
      const cmd = this.pool.ai.get(v.id) ?? { throttle: 0, steer: 0, aim: null, heavy: false };
      this.pool.ai.set(v.id, cmd);
      // the gunner: nearest enemy in 130 m
      let tgt: Enemy | null = null, bd = 130;
      for (const e of this.enemies.enemies) { if (!e.alive || e.air) continue; const d = Math.hypot(e.x - v.x, e.z - v.z); if (d < bd) { bd = d; tgt = e; } }
      cmd.aim = tgt && live.length > 1 ? new THREE.Vector3(tgt.x, tgt.y + tgt.aimHeight * 0.55, tgt.z) : null;
      cmd.heavy = !!tgt && (tgt.type === 'atank' || tgt.type === 'atruck');
      switch (cr.state) {
        case 'wait': cmd.throttle = 0; cmd.steer = 0; break;
        case 'convoy': {
          rank++;
          // out of the column: the player stopped driving for a while, or the objective is close
          const g0 = this.crewGoal();
          if (this.pvGoneT > 8 || (pv && Math.hypot(pv.x - g0[0], pv.z - g0[1]) < 70)) { cr.state = 'board'; cr.stuckT = 99; break; }
          if (!pv) { cmd.throttle = 0; cmd.steer = 0; break; }
          // a slot in the column behind the player's vehicle
          const back = 13 * rank;
          const tx = pv.x - Math.sin(pv.yaw) * back, tz = pv.z - Math.cos(pv.yaw) * back;
          const dx = tx - v.x, dz = tz - v.z, d = Math.hypot(dx, dz);
          let ang = Math.atan2(dx, dz) - v.yaw; while (ang > Math.PI) ang -= Math.PI * 2; while (ang < -Math.PI) ang += Math.PI * 2;
          if (cr.reverseT > 0) { cr.reverseT -= dt; cmd.throttle = -0.8; cmd.steer = ang > 0 ? 1 : -1; break; }
          const moved = Math.hypot(v.x - cr.lastX, v.z - cr.lastZ);
          cr.lastX = v.x; cr.lastZ = v.z;
          if (d > 10 && moved < 0.6 * dt && v.starting <= 0) { cr.stuckT += dt; if (cr.stuckT > 2.2) { cr.stuckT = 0; cr.reverseT = 1.6; } } else cr.stuckT = 0;
          cmd.steer = THREE.MathUtils.clamp(-ang * 2.2, -1, 1);
          cmd.throttle = d < 7 ? 0 : Math.abs(ang) > 1.6 ? 0.3 : THREE.MathUtils.clamp(d / 40, 0.35, 1);
          break;
        }
        case 'board': {
          // everybody walks to it and gets in
          let all = true;
          for (const a of live) {
            if (a.riding !== null) continue;
            const d = Math.hypot(a.x - v.x, a.z - v.z);
            if (d < 5) { a.riding = v.id; a.setPos(v.x, v.z); }
            else { a.goalX = v.x; a.goalZ = v.z; a.spread = 0.5; all = false; }
          }
          cmd.throttle = 0; cmd.steer = 0;
          cr.stuckT += dt;
          if (all || cr.stuckT > 15 && cr.driver.riding !== null) {
            cr.stuckT = 0;
            for (const a of live) if (a.riding === null && Math.hypot(a.x - v.x, a.z - v.z) < 80) { a.riding = v.id; }   // stragglers catch up
            cr.state = 'drive'; cr.goal = goal;
            // out of a warehouse through its door (lined up on the door first), or straight ahead
            const exit = this.warehouseExit(v);
            const from = exit.length ? exit[exit.length - 1] : [v.x + Math.sin(v.yaw) * 22, v.z + Math.cos(v.yaw) * 22] as [number, number];
            cr.route = [...(exit.length ? exit : [from]), ...this.routeTo(from[0], from[1], goal[0], goal[1])];
            cr.tight = exit.length;
          }
          break;
        }
        case 'drive': {
          // the lead vehicle of the convoy keeps within reach of the player
          if (this.convoyOn && pv && this.crews.indexOf(cr) === this.convoyStats.lead && Math.hypot(v.x - pv.x, v.z - pv.z) > 110) { cmd.throttle = 0; cmd.steer = 0; break; }
          if (Math.hypot(goal[0] - cr.goal[0], goal[1] - cr.goal[1]) > 30) { cr.goal = goal; cr.route = this.routeTo(v.x, v.z, goal[0], goal[1]); }
          const wp = cr.route[0];
          if (!wp) { cr.state = 'deploy'; break; }
          const dx = wp[0] - v.x, dz = wp[1] - v.z, d = Math.hypot(dx, dz);
          if (d < (cr.tight > 0 ? 3.5 : cr.route.length > 1 ? 14 : 32)) { cr.route.shift(); if (cr.tight > 0) cr.tight--; break; }
          let ang = Math.atan2(dx, dz) - v.yaw; while (ang > Math.PI) ang -= Math.PI * 2; while (ang < -Math.PI) ang += Math.PI * 2;
          // stuck against something: back up and turn
          if (cr.reverseT > 0) { cr.reverseT -= dt; cmd.throttle = -0.8; cmd.steer = ang > 0 ? 1 : -1; break; }
          const moved = Math.hypot(v.x - cr.lastX, v.z - cr.lastZ);
          cr.lastX = v.x; cr.lastZ = v.z;
          if (moved < 0.6 * dt && v.starting <= 0) { cr.stuckT += dt; if (cr.stuckT > 2.2) { cr.stuckT = 0; cr.reverseT = 1.8; } } else cr.stuckT = 0;
          // steer is + = right (yaw decreases); the angle is + = left
          cmd.steer = THREE.MathUtils.clamp(-ang * 2.2, -1, 1);
          cmd.throttle = cr.tight > 0 ? (Math.abs(ang) > 0.9 ? 0.25 : 0.4) : Math.abs(ang) > 1.6 ? 0.35 : d > 60 ? 1 : 0.6;
          break;
        }
        case 'deploy': {
          cmd.throttle = -0.4; cmd.steer = 0;
          if (Math.abs(v.speed) < 1) {
            cmd.throttle = 0;
            // the riders get out and fight; one stays on the gun
            const stay = cr.riders.find(a => a.alive && a.riding !== null && a.role === 'gunner') ?? null;
            for (const a of cr.riders) if (a !== stay && a.riding !== null) this.unload(a, v);
            cr.state = 'hold';
          }
          break;
        }
        case 'hold': {
          cmd.throttle = 0; cmd.steer = 0;
          if (this.order !== 'hold' && Math.hypot(goal[0] - v.x, goal[1] - v.z) > 70) { cr.state = 'board'; cr.stuckT = 0; }
          break;
        }
      }
      if (this.order === 'hold' && cr.state === 'drive') cr.state = 'deploy';
    }
  }

  /** Gunners take the gun seat; the rest sit behind. */
  private seatOrder(list: AllySoldier[]): AllySoldier[] {
    const g = list.find(a => a.role === 'gunner') ?? list.find(a => a.role === 'rpg') ?? list[0];
    return g ? [g, ...list.filter(a => a !== g)] : [];
  }
  /** Where a crew member sits (vehicle space; feet height) and whether it can be seen there.
   *  0: driver (in the cab), 1: at the gun, 2–3: in the back. */
  private seatLocal(v: DriveVehicle, idx: number): [number, number, number, boolean] | null {
    const S = v.spec, open = !!OPEN_BED[v.kind as VehicleKind];
    if (idx <= 0) return null;
    if (idx === 1) {
      const atGun = S.cls !== 'tank' && !S.rws;
      return atGun ? [S.mount[0], S.gunner[1] - 1.62, S.gunner[2] + 0.05, false] : null;
    }
    if (!open) return null;
    return [idx === 2 ? -0.55 : 0.55, S.mount[1] - 0.12, S.mount[2] - 0.95, true];
  }
  /** Each tick for a riding ally: on its seat (seen) or inside the vehicle (hidden). */
  private placeRider(a: AllySoldier): void {
    const v = a.riding !== null ? this.pool.byId(a.riding) : undefined;
    const cr = v ? this.crews.find(q => q.vehicle === v) : undefined;
    const idx = cr ? [cr.driver, ...cr.riders].indexOf(a) : -1;
    const p = v ? this.seatLocal(v, idx) : null;
    if (!v || !p) { a.rideVisible = false; if (v) { a.s.x = v.x; a.s.z = v.z; a.s.y = -30; } return; }
    const c = Math.cos(v.yaw), sn = Math.sin(v.yaw);
    a.s.x = v.x + c * p[0] + sn * p[2]; a.s.z = v.z - sn * p[0] + c * p[2]; a.s.y = p[1];
    a.s.vx = a.s.vz = 0;
    a.s.yaw = (idx === 1 ? v.yaw + v.aimYaw : v.yaw) + Math.PI;
    a.s.pitch = idx === 1 ? v.aimPitch : 0;
    a.s.crouch = p[3];
    a.rideVisible = true;
  }
  /** A vehicle parked in a warehouse: line up on the door inside, then out past it. */
  private warehouseExit(v: DriveVehicle): [number, number][] {
    for (const d of WAREHOUSES) {
      const c = Math.cos(d.yaw), sn = Math.sin(d.yaw), dx = v.x - d.x, dz = v.z - d.z;
      const lx = c * dx - sn * dz, lz = sn * dx + c * dz;
      if (Math.abs(lx) > 12 || lz < -19.5 || lz > 15) continue;
      const w = (x: number, z: number): [number, number] => [d.x + c * x + sn * z, d.z - sn * x + c * z];
      return [w(0, Math.min(lz - 3, -11)), w(0, -26), w(0, -36)];
    }
    return [];
  }
  private unload(a: AllySoldier, v: DriveVehicle): void {
    a.riding = null; a.rideVisible = false;
    const ang = Math.random() * Math.PI * 2;
    a.setPos(v.x + Math.cos(ang) * 4, v.z + Math.sin(ang) * 4);
  }
  /** Where the crews drive: the objective. */
  private crewGoal(): [number, number] {
    if (this.order === 'follow') { const p = this.ctx.players[0]; return [p.x, p.z]; }
    const z = this.focus;
    if (z) { const dx = ALLY_BASE.x - z.x, dz = ALLY_BASE.z - z.z, l = Math.hypot(dx, dz) || 1; return [z.x + dx / l * 44, z.z + dz / l * 44]; }
    const p = this.ctx.players[0];
    return [p.x, p.z];
  }

  // ================================================================ objectives / commanders
  private setObjective(): void {
    const c = this.cfg!;
    if (c.mode === 'ops') {
      this.objective = `DESTROY THE OUTPOSTS · ${this.outpostsLeft} LEFT`;
      this.objectiveAr = `دمّر المواقع · باقي ${this.outpostsLeft}`;
      return;
    }
    if (c.mode === 'capture') {
      const left = this.zones.filter(z => z.owner !== 'ally');
      const from = this.ctx.players[0];
      left.sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z));
      if (!this.focus || this.focus.owner === 'ally') this.focus = left[0] ?? null;
      if (this.focus) { this.objective = `CAPTURE ZONE ${this.focus.id} · ${this.focus.name}`; this.objectiveAr = `استولِ على المنطقة ${this.focus.id} · ${this.focus.ar}`; }
    }
  }

  /** Full War commanders (and the Capture squad's orders). */
  private command(): void {
    const c = this.cfg!;
    // crews boarding or on the road follow their vehicle, not the commander
    const busy = new Set<AllySoldier>();
    for (const cr of this.crews) if (cr.driver.alive) { busy.add(cr.driver); if (cr.state !== 'hold') for (const r of cr.riders) busy.add(r); }
    const list = this.allies.list.filter(a => a.alive && a.riding === null && !busy.has(a));
    if (this.order === 'follow') {
      const p = this.ctx.players[0];
      for (const a of list) { a.goalX = p.x; a.goalZ = p.z; a.spread = 5; }
      if (c.mode !== 'war') return;
    } else if (this.order === 'hold') {
      for (const a of list) { let h = this.holdAt.get(a); if (!h) { h = [a.x, a.z]; this.holdAt.set(a, h); } a.goalX = h[0]; a.goalZ = h[1]; a.spread = 1.5; }
      if (c.mode !== 'war') return;
    }
    if (c.mode === 'ops') {
      // attack: the nearest outpost still standing
      const p = this.ctx.players[0];
      const alive = this.compounds.filter(q => this.compoundSide(q) === 'enemy').sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
      const t = alive[0];
      for (const a of list) { if (t) { a.goalX = t.x; a.goalZ = t.z; a.spread = 8; } else { a.goalX = p.x; a.goalZ = p.z; a.spread = 5; } }
      return;
    }
    if (c.mode === 'capture') {
      const z = this.focus;
      for (const a of list) { if (z) { a.goalX = z.x; a.goalZ = z.z; a.spread = 7; } }
      return;
    }
    // ---- war: the friendly commander picks two targets and one zone to hold
    const notOurs = this.zones.filter(z => z.owner !== 'ally').sort((a, b) => Math.hypot(a.x - ALLY_BASE.x, a.z - ALLY_BASE.z) - Math.hypot(b.x - ALLY_BASE.x, b.z - ALLY_BASE.z));
    const ours = this.zones.filter(z => z.owner === 'ally');
    const targets = [notOurs[0], notOurs[1] ?? notOurs[0], ours[0] ?? notOurs[0]].filter(Boolean) as Zone[];
    const prev = this.focus;
    this.focus = targets[0] ?? null;
    if (this.order === 'attack') for (const a of list) { const z = targets[a.squad % targets.length]; if (z) { a.goalX = z.x; a.goalZ = z.z; a.spread = 8; } }
    if (this.focus && this.focus !== prev) {
      this.objective = `COMMANDER: TAKE ZONE ${this.focus.id} · ${this.focus.name}`; this.objectiveAr = `القائد: هاجموا المنطقة ${this.focus.id} · ${this.focus.ar}`;
      this.onMessage(this.objective, this.objectiveAr);
    }
    // ---- the enemy commander: the zone it does not hold nearest its side
    const theirs = this.zones.filter(z => z.owner !== 'enemy').sort((a, b) => b.x - a.x);
    const et = theirs[0] ?? null;
    if (et) this.sendEnemies(et);
    if (et && et !== this.enemyTarget) { this.enemyTarget = et; this.onMessage(`ENEMY COMMANDER IS MOVING ON ZONE ${et.id}`, `قائد العدو يتحرك نحو المنطقة ${et.id}`, true); }
  }

  private tickZones(): void {
    for (const z of this.zones) {
      let a = 0, e = 0;
      for (const p of this.ctx.players) if (!p.dead && Math.hypot(p.x - z.x, p.z - z.z) < z.r) a++;
      for (const q of this.enemies.enemies) if (q.alive && !q.air && Math.hypot(q.x - z.x, q.z - z.z) < z.r) e++;
      const before = z.owner;
      if (a > 0 && e === 0) z.progress = Math.min(1, z.progress + 0.5 / 6 * Math.min(3, a));
      else if (e > 0 && a === 0) z.progress = Math.max(-1, z.progress - 0.5 / 6 * Math.min(3, e));
      if (z.progress >= 1) z.owner = 'ally'; else if (z.progress <= -1) z.owner = 'enemy'; else if (Math.abs(z.progress) < 0.05) z.owner = 'none';
      if (z.owner !== before) {
        this.paintZone(z);
        if (z.owner === 'ally') this.onMessage(`ZONE ${z.id} CAPTURED · ${z.name}`, `تمت السيطرة على المنطقة ${z.id} · ${z.ar}`);
        else if (z.owner === 'enemy') this.onMessage(`ZONE ${z.id} LOST`, `خسرنا المنطقة ${z.id}`, true);
        if (this.cfg!.mode === 'capture') { this.setObjective(); this.command(); }
      }
    }
  }
  private paintZone(z: Zone): void {
    (z.ring.material as THREE.MeshBasicMaterial).color.setHex(COL[z.owner]);
    const fm = z.flag.material as THREE.MeshStandardMaterial; fm.color.setHex(COL[z.owner]); fm.emissive.setHex(COL[z.owner]);
  }

  // ================================================================ air support
  private callStrike(): void {
    // the biggest knot of enemies near the objective, with no friend inside 18 m
    const centre = this.focus ?? this.zones.find(z => z.owner === 'enemy') ?? null;
    let best: Enemy | null = null, bn = 0;
    for (const e of this.enemies.enemies) {
      if (!e.alive || e.air) continue;
      if (centre && Math.hypot(e.x - centre.x, e.z - centre.z) > 90) continue;
      if (this.ctx.players.some(p => !p.dead && Math.hypot(p.x - e.x, p.z - e.z) < 18)) continue;
      let n = 0; for (const o of this.enemies.enemies) if (o.alive && Math.hypot(o.x - e.x, o.z - e.z) < 14) n++;
      if (n > bn) { bn = n; best = e; }
    }
    if (!best) return;
    const tx = best.x, tz = best.z;
    const dir = Math.random() * Math.PI * 2, dx = Math.sin(dir), dz = Math.cos(dir);
    this.strike(tx, tz, dx, dz);
    this.onNet?.('bts', [Math.round(tx), Math.round(tz), +dx.toFixed(3), +dz.toFixed(3), 900, 0]);
    this.onMessage('AIR SUPPORT INBOUND', 'الدعم الجوي في الطريق');
  }
  /** Two F-15s cross the target; bombs fall along their line (both phones draw it; the host's bombs hurt). */
  strike(tx: number, tz: number, dx: number, dz: number, run = 900, enemy = false): void {
    if (enemy) this.enemyRaids++; else this.strikeCount++;
    for (const side of [-1, 1]) {
      const obj = cloneModel('p2_f15') ?? new THREE.Mesh(new THREE.ConeGeometry(1.5, 12, 6).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x777777 }));
      const ox = -dz * side * 14, oz = dx * side * 14;
      const sx = tx - dx * run + ox, sz = tz - dz * run + oz;
      obj.position.set(sx, 90, sz); obj.rotation.y = Math.atan2(dx, dz);
      this.air.add(obj);
      const bombs: [number, number][] = [];
      for (let k = -2; k <= 2; k++) bombs.push([tx + dx * k * 9 + ox * 0.4, tz + dz * k * 9 + oz * 0.4]);
      this.jets.push({ obj, x: sx, z: sz, dx, dz, t: 0, bombs, dropped: 0, enemy });
    }
    this.ctx.audio.play('jet', 'world', 1, 1, tx, 60, tz);
  }
  private tickJets(dt: number): void {
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.t += dt;
      const sp = 150;
      j.x += j.dx * sp * dt; j.z += j.dz * sp * dt;
      j.obj.position.set(j.x, 90, j.z);
      // bombs fall as the jet passes over each point
      while (j.dropped < j.bombs.length) {
        const [bx, bz] = j.bombs[j.dropped];
        const along = (bx - j.x) * j.dx + (bz - j.z) * j.dz;
        if (along > 60) break;
        const drop = j.dropped++;
        setTimeout(() => {
          this.ctx.fx.explosion(bx, 1, bz, 2.4);
          this.ctx.audio.play('explosion_big', 'world', 1, 1, bx, 2, bz);
          if (!this.puppet) this.ctx.explode(bx, 1, bz, 10, j.enemy ? 120 : 170, !j.enemy, 2.4);
        }, 900 + drop * 60);
      }
      if (j.t > 13) { j.obj.removeFromParent(); this.jets.splice(i, 1); }
    }
  }

  // ================================================================ the player
  /** The player died: respawn at the base (lives in Operations / Capture). Returns false when out of lives. */
  playerDied(): boolean {
    if (!this.active) return false;
    this.playerLives--;
    return this.playerLives > 0;
  }

  // ================================================================ per tick
  update(dt: number): void {
    if (!this.active || !this.cfg) return;
    this.time += dt;
    for (const b of this.buildings) if (b.fallT >= 0 && b.fallT < 1) { b.fallT = Math.min(1, b.fallT + dt * 0.8); b.mesh.scale.y = 1 - b.fallT * 0.78; b.mesh.position.y = STRUCT[b.kind].h / 2 * b.mesh.scale.y; b.mesh.rotation.z = b.fallT * 0.12; (b.mesh.material as THREE.MeshStandardMaterial).color.setHex(0x3a352f); }
    if (this.puppet) return;
    const c = this.cfg;
    this.allies.update(dt);
    // reinforcements
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.state === 'running') {
      this.spawnT = 4;
      if (this.enemyPool > 0 && this.enemiesOnField() < this.enemyCap() - 4 && !(c.mode === 'ops' && this.outpostsLeft === 0)) this.spawnEnemyBatch();
      const onField = this.allies.alive;
      if (this.allyPool > 0 && onField < this.allyCap()) {
        const n = Math.min(this.allyPool, this.allyCap() - onField, 5);
        for (let i = 0; i < n; i++) { const a = this.spawnAlly(this.poolRole(this.allySpawned), this.allySpawned); if (this.focus) { a.goalX = this.focus.x; a.goalZ = this.focus.z; } }
        if (n >= 3) this.onMessage(`REINFORCEMENTS · ${n}`, `تعزيزات · ${n}`);
      }
    }
    this.tickCrews(dt);
    this.commandT -= dt;
    if (this.commandT <= 0) { this.commandT = c.mode === 'war' ? 25 : 2; this.command(); }
    this.zoneT -= dt;
    if (this.zoneT <= 0) { this.zoneT = 0.5; this.tickZones(); if (c.mode === 'ops') this.setObjective(); }
    if (c.mode !== 'ops') { this.strikeT -= dt; if (this.strikeT <= 0) { this.strikeT = 70; this.callStrike(); } }
    // enemy battalions (Capture, Full War): every ~2 minutes, one advances behind its commander
    if (c.mode !== 'ops') {
      this.battalionT -= dt;
      if (this.battalionT <= 0 && this.state === 'running' && this.battalions.length < 2) { this.battalionT = 110; this.launchBattalion(); }
      this.battalionSlow -= dt;
      if (this.battalionSlow <= 0) { this.battalionSlow = 1; this.tickBattalions(); }
    }
    // enemy air raids: announced (siren), then two jets bomb where we were
    this.enemyAirT -= dt;
    if (this.enemyAirT <= 0 && !this.raid && this.state === 'running') { this.enemyAirT = 80 + Math.random() * 40; this.announceRaid(); }
    if (this.raid) { this.raid.t -= dt; if (this.raid.t <= 0) { const r = this.raid; this.raid = null; this.enemyStrike(r.x, r.z); } }
    this.checkEnd();
    // co-op
    this.netT -= dt;
    if (this.netT <= 0 && this.onNet) { this.netT = 0.5; this.onNet('bt', this.netState()); }
    const snap = this.allies.snapshot(dt);
    if (snap && this.onNet) this.onNet('al', snap);
  }

  render(dt: number): void { if (this.active) this.allies.render(dt); }

  get timeLeft(): number { return this.cfg?.mode === 'war' ? Math.max(0, this.cfg.minutes * 60 - this.time) : 0; }

  private checkEnd(): void {
    if (this.state !== 'running') return;
    const c = this.cfg!;
    let win: boolean | null = null;
    const enemyGone = this.enemyPool <= 0 && this.enemiesOnField() === 0;
    const allyGone = this.allyPool <= 0 && this.allies.alive === 0;
    if (c.mode === 'ops') { if (this.outpostsLeft === 0 && this.enemiesOnField() === 0 || enemyGone) win = true; }
    else if (c.mode === 'capture') { if (this.zones.every(z => z.owner === 'ally')) win = true; else if (allyGone && this.playerLives <= 0) win = false; }
    else {
      if (this.timeLeft <= 0) {
        const a = this.zones.filter(z => z.owner === 'ally').length, e = this.zones.filter(z => z.owner === 'enemy').length;
        win = a > e || a === e && this.enemyKilled >= this.allies.killed;
      } else if (enemyGone) win = true;
      else if (allyGone && this.zones.every(z => z.owner !== 'ally')) win = false;
    }
    if (win !== null) { this.state = win ? 'won' : 'lost'; this.onEnd(win); }
  }

  // ================================================================ co-op mirror
  netState(): unknown[] {
    return [Math.round(this.time), this.zones.map(z => [z.owner === 'ally' ? 1 : z.owner === 'enemy' ? 2 : 0, Math.round(z.progress * 100)]), this.buildings.map(b => b.alive ? 1 : 0), this.enemyKilled, this.enemyPool, this.allies.alive, this.allyPool, this.focus ? this.zones.indexOf(this.focus) : -1];
  }
  applyNet(a: unknown[]): void {
    if (!this.puppet) return;
    const [time, zones, blds, killed, epool, aalive, apool, focus] = a as [number, [number, number][], number[], number, number, number, number, number];
    this.time = time; this.enemyKilled = killed; this.enemyPool = epool; this.allyPool = apool; this.guestAllies = aalive;
    zones.forEach(([o, p], i) => { const z = this.zones[i]; if (!z) return; const owner: Side = o === 1 ? 'ally' : o === 2 ? 'enemy' : 'none'; z.progress = p / 100; if (owner !== z.owner) { z.owner = owner; this.paintZone(z); } });
    blds.forEach((alive, i) => { const b = this.buildings[i]; if (b && b.alive && !alive) this.collapse(b); });
    this.focus = focus >= 0 ? this.zones[focus] ?? null : null;
    if (this.cfg?.mode === 'ops') this.setObjective();
    else if (this.focus) { this.objective = `ZONE ${this.focus.id} · ${this.focus.name}`; this.objectiveAr = `المنطقة ${this.focus.id} · ${this.focus.ar}`; }
  }
  private guestAllies = 0;
  get alliesOnField(): number { return this.puppet ? this.guestAllies : this.allies.alive; }

  /** The HUD's numbers. */
  status(): { mode: string; objective: string; objectiveAr: string; zones: { id: string; owner: Side; progress: number }[]; time: number; timeLeft: number; allies: number; allyPool: number; killed: number; enemies: number; outposts: number; lives: number; strikes: number; state: string; puppet: boolean } {
    return {
      mode: this.cfg?.mode ?? '', objective: this.objective, objectiveAr: this.objectiveAr,
      zones: this.zones.map(z => ({ id: z.id, owner: z.owner, progress: z.progress })), time: this.time, timeLeft: this.timeLeft,
      allies: this.alliesOnField, allyPool: this.allyPool, killed: this.enemyKilled, enemies: this.cfg?.enemies ?? 0, outposts: this.outpostsLeft, lives: this.playerLives,
      strikes: this.strikeCount, state: this.state, puppet: this.puppet,
    };
  }

  // ================================================================ the Command screen
  /** A standing order for the whole squad. */
  setOrder(o: Order): void {
    if (!this.active) return;
    this.order = o;
    this.holdAt.clear();
    this.commandT = 0;
    if (o === 'hold') for (const cr of this.crews) if (cr.state === 'drive') cr.state = 'deploy';
    if (o !== 'hold') for (const cr of this.crews) if (cr.state === 'hold') { cr.state = 'board'; cr.stuckT = 0; }
    const t = { attack: ['SQUAD: ATTACK THE OBJECTIVE', 'الفرقة: هجوم على الهدف'], follow: ['SQUAD: ON ME', 'الفرقة: اتبعوني'], hold: ['SQUAD: HOLD POSITION', 'الفرقة: ثبّتوا مواقعكم'] }[o];
    this.onMessage(t[0], t[1]);
  }

  /** The squad as the Command screen shows it: each AI slot's soldier alive or not, riding or not. */
  squadState(): { alive: boolean; role: Role; vehicle: VehicleKind | null; riding: boolean }[] {
    const slots = this.cfg?.squad.filter(q => q.who === 'ai') ?? [];
    return slots.map((sl, i) => { const a = this.slotAllies[i]; return { alive: !!a?.alive, role: a?.role ?? sl.role, vehicle: sl.vehicle, riding: a?.riding != null }; });
  }

  /**
   * New roles and vehicles from the Command screen, during the battle: roles change on the spot; a
   * soldier moved to another vehicle gets out of the old one and walks to the new one (a free one of
   * that model, or a crew of that model with a seat left).
   */
  applySquad(squad: SquadSlot[]): void {
    if (!this.active || !this.cfg) return;
    const ai = squad.filter(q => q.who === 'ai');
    const old = this.cfg.squad.filter(q => q.who === 'ai');
    this.cfg.squad = this.cfg.squad.map(q => q.who === 'ai' ? (ai.shift() ?? q) : q);
    const now = this.cfg.squad.filter(q => q.who === 'ai');
    // roles
    now.forEach((sl, i) => { const a = this.slotAllies[i]; if (a?.alive) a.setRole(sl.role); });
    // who belongs where now
    const want = new Map<AllySoldier, VehicleKind | null>();
    now.forEach((sl, i) => { const a = this.slotAllies[i]; if (a?.alive) want.set(a, sl.vehicle); });
    const changed = now.some((sl, i) => sl.vehicle !== old[i]?.vehicle);
    if (!changed) return;
    // members whose vehicle changed leave their crews
    for (let k = this.crews.length - 1; k >= 0; k--) {
      const cr = this.crews[k], v = cr.vehicle;
      const keep = (a: AllySoldier) => !want.has(a) || want.get(a) === v.kind;
      for (const a of [cr.driver, ...cr.riders]) if (!keep(a) && a.riding === v.id) this.unload(a, v);
      cr.riders = cr.riders.filter(keep);
      if (!keep(cr.driver) || !cr.driver.alive) {
        const nd = cr.riders.shift();
        if (nd) cr.driver = nd;
        else { this.pool.ai.delete(v.id); v.aiCrew = false; this.crews.splice(k, 1); }
      }
    }
    // soldiers with a vehicle but no crew of it: join a crew of that model with a free seat, or take a free one
    const inCrew = new Set<AllySoldier>();
    for (const cr of this.crews) for (const a of [cr.driver, ...cr.riders]) inCrew.add(a);
    for (const [a, kind] of want) {
      if (!kind || inCrew.has(a)) continue;
      let cr = this.crews.find(q => q.vehicle.kind === kind && 1 + q.riders.length < SEATS[kind]);
      if (!cr) {
        let best: DriveVehicle | null = null, bd = Infinity;
        for (const v of this.pool.vehicles) {
          if (v.kind !== kind || v.driver !== null || this.pool.ai.has(v.id) || v.aiCrew) continue;
          const d = Math.hypot(v.x - a.x, v.z - a.z); if (d < bd) { bd = d; best = v; }
        }
        if (!best) continue;
        cr = { vehicle: best, driver: a, riders: [], state: 'board', route: [], tight: 0, stuckT: 0, reverseT: 0, lastX: best.x, lastZ: best.z, goal: [best.x, best.z] };
        this.crews.push(cr);
      } else { cr.riders = this.seatOrder([...cr.riders, a]); if (cr.state !== 'board') { cr.state = 'board'; cr.stuckT = 0; } }
      inCrew.add(a);
    }
    this.commandT = 0;
    this.onMessage('SQUAD REASSIGNED', 'تم توزيع الأدوار والمركبات');
  }

  // ---------------------------------------------------------------- enemy battalions
  /** A commander leads tanks, technicals and troops from an enemy base toward its target; on contact
   *  the formation breaks and every unit picks its own targets. */
  battalions: { cmdr: Enemy; units: Enemy[]; armor: Armor[]; tx: number; tz: number; engaged: boolean }[] = [];
  private battalionT = 45; private battalionSlow = 0;
  private launchBattalion(): void {
    const c = this.cfg!;
    const held = this.compounds.filter(q => this.compoundSide(q) === 'enemy');
    const from = held.length ? held[Math.floor(Math.random() * held.length)] : null;
    const [sx, sz] = from ? [from.x, from.z] : ENEMY_SPAWNS[Math.floor(Math.random() * ENEMY_SPAWNS.length)];
    const tgt = c.mode === 'war' ? (this.enemyTarget ?? this.focus) : c.mode === 'capture' ? (this.focus ?? this.zones.find(z => z.owner === 'ally')) : null;
    const p = this.ctx.players[0];
    const [tx, tz] = tgt ? [tgt.x, tgt.z] : [p.x, p.z];
    const cmdr = this.enemies.makeGround('gunner', sx, sz);
    this.enemies.add(cmdr);
    const units: Enemy[] = [];
    for (let i = 0; i < 6 && this.enemyPool > 0; i++) {
      const e = this.enemies.makeGround(i % 3 === 2 ? 'gunner' : 'trooper', sx + (Math.random() - 0.5) * 8, sz + (Math.random() - 0.5) * 8);
      this.enemies.add(e); units.push(e); this.enemyPool--; this.enemySpawned++;
    }
    const armor: Armor[] = [];
    for (const k of ['atruck', Math.random() < 0.5 ? 'atank' : 'atruck'] as const) {
      const a = this.enemies.makeGround(k, sx + (Math.random() - 0.5) * 14, sz + (Math.random() - 0.5) * 14, Math.floor(Math.random() * 3)) as Armor;
      this.enemies.add(a); armor.push(a);
    }
    this.battalions.push({ cmdr, units, armor, tx, tz, engaged: false });
    this.onMessage('ENEMY BATTALION ADVANCING WITH ITS COMMANDER', 'كتيبة العدو تتقدم وراء قائدها', true);
  }
  private tickBattalions(): void {
    const ours = [...this.ctx.players.filter(p => !p.dead), ...this.allies.list.filter(a => a.alive)];
    for (let i = this.battalions.length - 1; i >= 0; i--) {
      const b = this.battalions[i];
      const all = [b.cmdr, ...b.units, ...b.armor].filter(e => e.alive);
      if (!all.length) { this.battalions.splice(i, 1); continue; }
      if (!b.engaged) {
        // contact: anyone of ours within 120 m of any unit, or the commander is down
        b.engaged = !b.cmdr.alive || all.some(e => ours.some(o => Math.hypot(o.x - e.x, o.z - e.z) < 120));
        if (b.engaged) { this.onMessage('ENEMY BATTALION ENGAGED', 'اشتباك مع كتيبة العدو', true); continue; }
        // the commander goes for the target; the rest keep their place behind him
        const c = b.cmdr;
        c.hear(b.tx, b.tz);
        const dx = b.tx - c.x, dz = b.tz - c.z, l = Math.hypot(dx, dz) || 1, fx = dx / l, fz = dz / l;
        b.units.forEach((u, k) => { if (u.alive) { const row = 1 + Math.floor(k / 3), col = (k % 3) - 1; u.hear(c.x - fx * row * 6 - fz * col * 5, c.z - fz * row * 6 + fx * col * 5); } });
        b.armor.forEach((a, k) => { if (a.alive) a.goTo(c.x - fx * (22 + k * 16), c.z - fz * (22 + k * 16)); });
      }
    }
  }

  /** Enemy jets: a target (a player, or where our soldiers bunch up), a siren, five seconds to move. */
  private announceRaid(): void {
    const humans = this.ctx.players.filter(p => p.id < 100 && !p.dead);
    let tx: number, tz: number;
    const live = this.allies.list.filter(a => a.alive && a.riding === null);
    if (humans.length && (Math.random() < 0.45 || !live.length)) { const h = humans[Math.floor(Math.random() * humans.length)]; tx = h.x; tz = h.z; }
    else if (live.length) {
      let best = live[0], bn = 0;
      for (const a of live) { let n = 0; for (const b of live) if (Math.hypot(a.x - b.x, a.z - b.z) < 15) n++; if (n > bn) { bn = n; best = a; } }
      tx = best.x; tz = best.z;
    } else return;
    this.raid = { x: tx, z: tz, t: 5 };
    this.ctx.audio.play('siren', 'world', 0.8, 1, tx, 4, tz);
    this.onMessage('ENEMY JETS INBOUND · TAKE COVER', 'طيران العدو جاي! اتحرك من مكانك', true);
  }
  private enemyStrike(x: number, z: number): void {
    // from the enemy's side (east) toward ours
    const a = Math.atan2(ALLY_BASE.x - 700, ALLY_BASE.z - 0) + (Math.random() - 0.5) * 0.8;
    const dx = Math.sin(a), dz = Math.cos(a);
    this.strike(x, z, dx, dz, 620, true);
    this.onNet?.('bts', [Math.round(x), Math.round(z), +dx.toFixed(3), +dz.toFixed(3), 620, 1]);
  }
  /** Debug: an enemy raid now. */
  debugRaid(): void { this.announceRaid(); if (this.raid) this.raid.t = 0.5; }
  debugBattalion(): void { this.launchBattalion(); }
  battalionState(): { cmdr: boolean; units: number; armor: number; engaged: boolean; cx: number; cz: number; spread: number; armorMoved: number[] }[] {
    return this.battalions.map(b => {
      const all = [b.cmdr, ...b.units].filter(e => e.alive);
      const spread = all.length ? Math.max(...all.map(e => Math.hypot(e.x - b.cmdr.x, e.z - b.cmdr.z))) : 0;
      return { cmdr: b.cmdr.alive, units: b.units.filter(e => e.alive).length, armor: b.armor.filter(a => a.alive).length, engaged: b.engaged, cx: Math.round(b.cmdr.x), cz: Math.round(b.cmdr.z), spread: Math.round(spread), armorMoved: b.armor.map(a => Math.round(Math.hypot(a.x - b.cmdr.x, a.z - b.cmdr.z))) };
    });
  }

  /** The radio: a pair of jets on (x, z), flying in from our side. */
  strikeAt(x: number, z: number): void {
    const a = Math.atan2(x - ALLY_BASE.x, z - ALLY_BASE.z);
    const dx = Math.sin(a), dz = Math.cos(a);
    this.strike(x, z, dx, dz, 520);
    this.onNet?.('bts', [Math.round(x), Math.round(z), +dx.toFixed(3), +dz.toFixed(3), 520, 0]);
    this.onMessage('AIR STRIKE INBOUND', 'الطيران في الطريق للهدف');
  }
  /** Jets fly and bombs fall whether a battle is on or not (the radio works on the large map). */
  tickAir(dt: number): void { this.tickJets(dt); }

  /** Debug: crews and where they are going. */
  crewState(): { kind: string; state: string; x: number; z: number; speed: number; riders: number; seats: number; visible: number; goal: [number, number] }[] {
    return this.crews.map(c => ({ kind: c.vehicle.kind, state: c.state, x: Math.round(c.vehicle.x), z: Math.round(c.vehicle.z), speed: +c.vehicle.speed.toFixed(1), riders: [c.driver, ...c.riders].filter(a => a.riding === c.vehicle.id).length, seats: SEATS[c.vehicle.kind as VehicleKind], visible: [c.driver, ...c.riders].filter(a => a.riding === c.vehicle.id && a.rideVisible).length, goal: c.goal }));
  }
  /** Debug: force an outcome / move time. */
  debugCapture(id: string): void { const z = this.zones.find(q => q.id === id); if (z) { z.progress = 1; z.owner = 'ally'; this.paintZone(z); this.setObjective(); } }
  debugBlowAll(): void { for (const b of this.buildings) if (b.alive) this.collapse(b); }
  debugStrike(): void { this.callStrike(); }
  get jetsInAir(): number { return this.jets.length; }
  get outpostSpots(): [number, number][] { return this.outposts; }
  get zoneSpots(): { id: string; x: number; z: number }[] { return this.zones.map(z => ({ id: z.id, x: Math.round(z.x), z: Math.round(z.z) })); }
}
