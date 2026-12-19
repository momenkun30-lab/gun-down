// Spawns, updates and cleans up enemies; owns the flow field refresh, cover claims, live caps
// (soldiers: LOW 6 / MEDIUM 8 / HIGH 12), hearing, and the test-range spawner.
import { Tank } from '../enemies/tank';
import type { AimPoints } from '../combat/aim-assist';
import type { CombatCtx } from '../combat/context';
import { Enemy, type EnemyHost, type EnemyType } from '../enemies/enemy';
import { Armor } from '../enemies/armor';
import { Soldier } from '../enemies/soldier';
import { Bulwark, Lobber, Pinwheel } from '../enemies/machines';
import { type AirUnit, Gnat, Javelin, Mule, Vulture } from '../enemies/air';
import { Skybreaker, type BossHost } from '../enemies/boss';

export const SOLDIERS: ReadonlySet<EnemyType> = new Set(['trooper', 'rusher', 'gunner']);

export class EnemyManager implements EnemyHost, BossHost {
  readonly enemies: Enemy[] = [];
  private covers = new Map<number, Enemy>();
  private coverOf = new Map<Enemy, number>();
  private flowT = 0;
  private flowX = 1e9; private flowZ = 1e9;
  private frame = 0;
  kills = 0;
  /** Aircraft shot down (results screen). */
  airKills = 0;
  divers = 0;
  boss: Skybreaker | null = null;
  onDeath: (e: Enemy) => void = () => {};
  /** An aircraft went down; `locked` = Skylance lock kill (HEAT bonus). */
  onAir: (e: AirUnit, locked: boolean) => void = () => {};
  onPhase: (p: 1 | 2 | 3) => void = () => {};
  onBossDefeated: (x: number, z: number) => void = () => {};
  /** Co-op client: enemies are puppets driven by the host; nothing is simulated here. */
  puppets = false;
  private nextNetId = 1;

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

  get airAlive(): number { let n = 0; for (const e of this.enemies) if (e.alive && e.air) n++; return n; }
  get soldiersAlive(): number { let n = 0; for (const e of this.enemies) if (e.alive && (e.type === 'trooper' || e.type === 'rusher' || e.type === 'gunner')) n++; return n; }
  get alive(): number { let n = 0; for (const e of this.enemies) if (e.alive && !e.roaming) n++; return n; }

  /** Test range: spawns `count` enemies of a type at a spawn gate (soldier caps apply). */
  spawn(type: EnemyType, count: number, gateId?: string): number {
    const gates = this.ctx.layout.spawnGates.filter(g => !g.id.endsWith('_road'));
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
      if (type === 'gnat' || type === 'vulture' || type === 'javelin' || type === 'mule' || type === 'skybreaker') { made += this.spawnAir(type, 1) ? 1 : 0; continue; }
      this.add(this.makeGround(type, x, z));
      made++;
    }
    return made;
  }

  makeGround(type: EnemyType, x: number, z: number, variant = 0): Enemy {
    switch (type) {
      case 'pinwheel': return new Pinwheel(this, x, z);
      case 'bulwark': return new Bulwark(this, x, z);
      case 'lobber': return new Lobber(this, x, z);
      case 'tank': return new Tank(this, x, z);
      case 'atank': return new Armor(this, 'tank', x, z, 0, variant);
      case 'atruck': return new Armor(this, 'truck', x, z, 0, variant);
      default: return new Soldier(this, type as 'trooper' | 'rusher' | 'gunner', x, z);
    }
  }

  /** Every new enemy (HUD warnings, co-op replication). */
  onSpawn: (e: Enemy) => void = () => {};

  add(e: Enemy): Enemy {
    if (!e.netId) e.netId = this.nextNetId++;
    this.onSpawn(e);
    if (!e.air) e.hear(this.ctx.player.x, this.ctx.player.z);
    this.enemies.push(e);
    return e;
  }
  addAir(e: AirUnit): void { this.add(e); }

  /** Aircraft enter along an air lane (random unless given). GNATs come as a swarm of `count`. */
  spawnAir(type: EnemyType, count = 1, laneId?: string, cargo?: EnemyType[]): boolean {
    const lanes = this.ctx.layout.airLanes;
    const lane = lanes.find(l => l.id === laneId) ?? lanes[Math.floor(Math.random() * lanes.length)];
    const p = this.ctx.player;
    switch (type) {
      case 'gnat': for (let i = 0; i < count; i++) this.add(new Gnat(this, lane, i - (count - 1) / 2)); return true;
      case 'vulture': this.add(new Vulture(this, lane)); return true;
      case 'javelin': this.add(new Javelin(this, p.x + (Math.random() - 0.5) * 10, p.z + (Math.random() - 0.5) * 10)); return true;
      case 'mule': {
        const drops = this.ctx.layout.supplyDrops;
        let best = drops[0], bd = -1;
        for (const d of drops) { const dist = Math.hypot(d.pos.x - p.x, d.pos.z - p.z); if (dist > 16 && (bd < 0 || dist < bd)) { bd = dist; best = d; } }
        this.add(new Mule(this, lane, best.pos.x, best.pos.z, cargo ?? ['trooper', 'trooper', 'trooper', 'trooper', 'gunner']));
        return true;
      }
      case 'skybreaker': if (!this.boss) { this.boss = new Skybreaker(this); this.add(this.boss); } return true;
      default: return false;
    }
  }

  /** MULE ramp: the squad spreads out around the drop point. */
  dropInfantry(types: EnemyType[], x: number, z: number): void {
    types.forEach((t, i) => {
      const a = (i / types.length) * Math.PI * 2;
      let px = x + Math.cos(a) * 2.2, pz = z + Math.sin(a) * 2.2;
      if (!this.ctx.nav.isWalkable(px, pz)) { px = x; pz = z; }
      const e = this.add(this.makeGround(t, px, pz));
      e.hear(this.ctx.player.x, this.ctx.player.z);
    });
  }

  onAirDown(e: AirUnit, locked: boolean): void { this.airKills++; this.onAir(e, locked); }
  onBossPhase(p: 1 | 2 | 3): void { this.onPhase(p); }
  onBossDown(x: number, z: number): void { this.onBossDefeated(x, z); }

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
    if (this.puppets) return;
    const edt = dt * this.ctx.enemyTimeScale;
    for (const e of this.enemies) {
      e.update(edt);
      // THERMITE burn
      if (e.burnT > 0 && e.alive) {
        e.burnT -= dt;
        if (Math.random() < dt * 10) this.ctx.fx.firePuff(e.x, e.py, e.z, 0.25);
        const r = e.damage(e.burn * dt, 'body', 'burn', 0, 0, 1, true);
        if (r.killed) this.ctx.onKill(e, false, 'explosion');
      }
    }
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
    const edt = dt * this.ctx.enemyTimeScale;
    for (const e of this.enemies) e.render(edt, e.dist > 30, this.frame);
  }

  /** Called after deaths caused outside update() (explosions, shots). */
  checkDeaths(): void {
    for (const e of this.enemies) {
      if (!e.alive && !this.counted.has(e)) {
        this.counted.add(e);
        // aircraft that simply flew away are not kills
        if ((e as Enemy & { escaped?: boolean }).escaped) continue;
        this.kills++; this.onDeath(e);
      }
    }
  }
  private counted = new WeakSet<Enemy>();

  killAll(): void { for (const e of this.enemies) if (e.alive) e.damage(99999, 'body', 'explosion', 0, 0, 1, false); }

  clear(): void {
    for (const e of this.enemies) { this.releaseCover(e); e.dispose(); }
    this.enemies.length = 0; this.ctx.tokens.clear();
    this.boss = null; this.divers = 0; this.airKills = 0;
  }

  aimPoints(out: AimPoints): void {
    out.reset();
    for (const e of this.enemies) if (e.alive) e.aimPoints(out);
  }
}
