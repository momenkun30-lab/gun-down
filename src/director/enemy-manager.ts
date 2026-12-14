// Spawns, updates and cleans up enemies; owns the flow field refresh, cover claims, live caps
// (soldiers: LOW 6 / MEDIUM 8 / HIGH 12), hearing, and the test-range spawner.
import type { AimPoints } from '../combat/aim-assist';
import type { CombatCtx } from '../combat/context';
import { Enemy, type EnemyHost, type EnemyType } from '../enemies/enemy';
import { Soldier } from '../enemies/soldier';
import { Bulwark, Lobber, Pinwheel } from '../enemies/machines';

export class EnemyManager implements EnemyHost {
  readonly enemies: Enemy[] = [];
  private covers = new Map<number, Enemy>();
  private coverOf = new Map<Enemy, number>();
  private flowT = 0;
  private flowX = 1e9; private flowZ = 1e9;
  private frame = 0;
  kills = 0;
  onDeath: (e: Enemy) => void = () => {};

  constructor(readonly ctx: CombatCtx) {}

  flowAt(x: number, z: number, out: number[]): boolean { return this.ctx.nav.flowAt(x, z, out); }
  claimCover(who: Enemy, idx: number): boolean {
    const cur = this.covers.get(idx);
    if (cur && cur !== who && cur.alive) return false;
    this.covers.set(idx, who); this.coverOf.set(who, idx);
    return true;
  }
  releaseCover(who: Enemy): void { const i = this.coverOf.get(who); if (i !== undefined) { this.covers.delete(i); this.coverOf.delete(who); } }
  coverTaken(idx: number, who: Enemy): boolean { const c = this.covers.get(idx); return !!c && c !== who && c.alive; }

  get soldiersAlive(): number { let n = 0; for (const e of this.enemies) if (e.alive && (e.type === 'trooper' || e.type === 'rusher' || e.type === 'gunner')) n++; return n; }
  get alive(): number { let n = 0; for (const e of this.enemies) if (e.alive) n++; return n; }

  /** Test range: spawns `count` enemies of a type at a spawn gate (soldier caps apply). */
  spawn(type: EnemyType, count: number, gateId?: string): number {
    const gates = this.ctx.layout.spawnGates;
    const gate = gates.find(g => g.id === gateId) ?? gates[Math.floor(Math.random() * gates.length)];
    let made = 0;
    for (let i = 0; i < count; i++) {
      const soldier = type === 'trooper' || type === 'rusher' || type === 'gunner';
      if (soldier && this.soldiersAlive >= this.ctx.tierSoldierCap) break;
      if (this.alive >= 24) break;
      // spread out inward from the gate on walkable ground
      let x = gate.pos.x, z = gate.pos.z;
      for (let tries = 0; tries < 20; tries++) {
        const side = (Math.random() - 0.5) * 8, deep = 1 + Math.random() * 6;
        const px = -gate.facing.z, pz = gate.facing.x;
        const cx = gate.pos.x + gate.facing.x * deep + px * side, cz = gate.pos.z + gate.facing.z * deep + pz * side;
        if (this.ctx.nav.isWalkable(cx, cz) && this.enemies.every(e => !e.alive || Math.hypot(e.x - cx, e.z - cz) > 1.6)) { x = cx; z = cz; break; }
      }
      let e: Enemy;
      switch (type) {
        case 'pinwheel': e = new Pinwheel(this, x, z); break;
        case 'bulwark': e = new Bulwark(this, x, z); break;
        case 'lobber': e = new Lobber(this, x, z); break;
        default: e = new Soldier(this, type, x, z);
      }
      e.hear(this.ctx.player.x, this.ctx.player.z);
      this.enemies.push(e);
      made++;
    }
    return made;
  }

  noise(x: number, z: number, radius: number): void {
    for (const e of this.enemies) if (e.alive && Math.hypot(e.x - x, e.z - z) < radius) e.hear(x, z);
  }

  update(dt: number): void {
    const p = this.ctx.player;
    // flow field toward the player, refreshed when the player moves ~1.5 m (max 4 Hz)
    this.flowT -= dt;
    if (this.flowT <= 0 && Math.hypot(p.x - this.flowX, p.z - this.flowZ) > 1.5) {
      this.flowT = 0.25;
      this.flowX = p.x; this.flowZ = p.z;
      this.ctx.nav.updateFlowField(p.x, p.z);
    }
    for (const e of this.enemies) e.update(dt);
    this.checkDeaths();
    // clean up finished bodies and wrecks
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i] as Enemy & { finished?: boolean };
      if (!e.alive && e.finished) { this.releaseCover(e); e.dispose(); this.enemies.splice(i, 1); }
    }
  }

  /** Visual update; animation at half rate beyond 30 m. */
  render(dt: number): void {
    this.frame++;
    for (const e of this.enemies) e.render(dt, e.dist > 30, this.frame);
  }

  /** Called after deaths caused outside update() (explosions, shots). */
  checkDeaths(): void {
    for (const e of this.enemies) {
      if (!e.alive && !this.counted.has(e)) { this.counted.add(e); this.kills++; this.onDeath(e); }
    }
  }
  private counted = new WeakSet<Enemy>();

  killAll(): void { for (const e of this.enemies) if (e.alive) e.damage(99999, 'body', 'explosion', 0, 0, 1, false); }

  clear(): void { for (const e of this.enemies) { this.releaseCover(e); e.dispose(); } this.enemies.length = 0; this.ctx.tokens.clear(); }

  aimPoints(out: AimPoints): void {
    out.reset();
    for (const e of this.enemies) if (e.alive) e.aimPoints(out);
  }
}
