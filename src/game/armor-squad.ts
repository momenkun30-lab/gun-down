// Enemy armour on the online map: a few tanks and technicals roam the open ground outside the
// bases. A destroyed vehicle is replaced after a while, at its own starting area, out of sight of
// the players. Runs on the host (or solo); the guest sees them through the enemy snapshot.
// Practice ground: fewer of them, and they hold fire until shot at or a player comes close.
import { Armor, type ArmorKind } from '../enemies/armor';
import type { EnemyManager } from '../director/enemy-manager';
import { GROUP_WORLD } from '../world/physics';

interface Slot { kind: ArmorKind; x: number; z: number; h: number; unit: Armor | null; wait: number; counted: boolean }

const ONLINE: [ArmorKind, number, number, number][] = [
  ['tank', 20, -310, 0], ['tank', 40, 330, Math.PI],
  ['truck', -320, -40, Math.PI / 2], ['truck', 470, 70, -Math.PI / 2], ['truck', 230, -280, 0],
];
const PRACTICE: [ArmorKind, number, number, number][] = [
  ['tank', 20, -320, 0], ['truck', -330, 50, Math.PI / 2], ['truck', 440, -90, -Math.PI / 2],
];
const RESPAWN = 70;

export class ArmorSquad {
  private slots: Slot[] = [];
  active = false;
  passive = false;
  /** Vehicles destroyed this mission (tests / HUD). */
  destroyed = 0;
  /** Each new unit drives the next model in the list (tank: PzH / Challenger / ARX; technical: Toyota / LC79 / Hilux). */
  private variantSeq = 0;

  constructor(private enemies: EnemyManager) {}

  get units(): Armor[] { return this.slots.map(s => s.unit).filter((u): u is Armor => !!u && !u.removed); }

  /** Starts the roaming armour (online match or practice ground). */
  start(practice: boolean): void {
    this.stop();
    this.active = true;
    this.passive = practice;
    this.destroyed = 0;
    for (const [kind, x, z, h] of practice ? PRACTICE : ONLINE) this.slots.push({ kind, x, z, h, unit: null, wait: 0, counted: false });
    for (const s of this.slots) this.spawn(s);
  }

  stop(): void {
    for (const s of this.slots) {
      const u = s.unit;
      if (!u) continue;
      const i = this.enemies.enemies.indexOf(u);
      if (i >= 0) { this.enemies.enemies.splice(i, 1); u.dispose(); }
    }
    this.slots.length = 0;
    this.active = false;
  }

  /** A clear spot near (x, z): nothing standing within the hull's reach. */
  private clearSpot(x: number, z: number): [number, number] {
    const ph = this.enemies.ctx.physics;
    for (let ring = 0; ring < 6; ring++) {
      for (let k = 0; k < (ring ? 8 : 1); k++) {
        const a = (k / 8) * Math.PI * 2, r = ring * 14;
        const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
        let ok = true;
        for (let j = 0; j < 8 && ok; j++) {
          const b = (j / 8) * Math.PI * 2;
          if (ph.rayDistance(cx, 1.2, cz, Math.cos(b), 0, Math.sin(b), 7, undefined, GROUP_WORLD) >= 0) ok = false;
        }
        if (ok && ph.rayDistance(cx, 12, cz, 0, -1, 0, 11.5, undefined, GROUP_WORLD) < 0) return [cx, cz];
      }
    }
    return [x, z];
  }

  private spawn(s: Slot): void {
    const [x, z] = this.clearSpot(s.x, s.z);
    const u = new Armor(this.enemies, s.kind, x, z, s.h, this.variantSeq++);
    u.passive = this.passive;
    this.enemies.add(u);
    s.unit = u;
  }

  update(dt: number): void {
    if (!this.active) return;
    const ps = this.enemies.ctx.players;
    for (const s of this.slots) {
      const u = s.unit;
      if (u && u.alive) continue;
      if (u && !s.counted) { s.counted = true; s.wait = RESPAWN; this.destroyed++; }
      s.wait -= dt;
      if (s.wait > 0) continue;
      // only where no player can watch it appear
      if (ps.some(p => !p.dead && Math.hypot(p.x - s.x, p.z - s.z) < 180)) { s.wait = 5; continue; }
      if (u && !u.removed) { const i = this.enemies.enemies.indexOf(u); if (i >= 0) { this.enemies.enemies.splice(i, 1); u.dispose(); } }
      s.counted = false;
      this.spawn(s);
    }
  }
}
