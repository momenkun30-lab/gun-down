// ASSAULT: the 10-wave director. Data-driven waves, scaled by difficulty (enemy health and damage
// in the enemies themselves, spawn pacing here). Infantry walks in through the gates farthest from
// the players in squads, machines roll in between, aircraft arrive on the air lanes. When a wave
// is down to its last 3 enemies for 10 s they are marked on the HUD. Between waves: +25 health,
// grenades restocked, a lighting change, and a field upgrade.
import type { EnemyType } from '../enemies/enemy';
import type { EnemyManager } from '../director/enemy-manager';
import { SOLDIERS } from '../director/enemy-manager';
import type { WorldLayout } from '../world/layout-types';
import type { LightingName } from '../world/environment';
import type { Target } from '../combat/target';
import type { DifficultySpec } from './difficulty';

interface Group { type: EnemyType; count: number; at: number; cargo?: EnemyType[] }
export interface WaveDef { n: number; name: string; ar: string; light: LightingName; groups: Group[]; unlock?: 'grenades' | 'skylance'; boss?: boolean }

const T = (count: number, at = 0): Group => ({ type: 'trooper', count, at });
const MULE_CARGO: EnemyType[] = ['trooper', 'trooper', 'trooper', 'trooper', 'gunner'];

export const WAVES: WaveDef[] = [
  { n: 1, name: 'FIRST CONTACT', ar: 'الاشتباك الأول', light: 'afternoon', groups: [T(6)] },
  { n: 2, name: 'ROLLING START', ar: 'البداية المتدحرجة', light: 'afternoon', unlock: 'grenades', groups: [T(6), { type: 'pinwheel', count: 4, at: 8 }] },
  { n: 3, name: 'EYES UP', ar: 'ارفع عينيك', light: 'afternoon', groups: [T(5), { type: 'rusher', count: 2, at: 10 }, { type: 'gnat', count: 8, at: 6 }] },
  { n: 4, name: 'HEAVY WEATHER', ar: 'طقس عاصف', light: 'dusk', unlock: 'skylance', groups: [{ type: 'bulwark', count: 1, at: 6 }, T(6), { type: 'rusher', count: 3, at: 12 }] },
  { n: 5, name: 'GUNSHIP INBOUND', ar: 'الحوامة قادمة', light: 'dusk', groups: [{ type: 'vulture', count: 1, at: 4 }, T(6), { type: 'tank', count: 1, at: 10 }, { type: 'gunner', count: 1, at: 14 }, { type: 'gnat', count: 6, at: 18 }] },
  { n: 6, name: 'RAIN OF STEEL', ar: 'مطر الفولاذ', light: 'dusk', groups: [{ type: 'lobber', count: 2, at: 4 }, T(6), { type: 'tank', count: 1, at: 8 }, { type: 'rusher', count: 3, at: 10 }, { type: 'pinwheel', count: 6, at: 16 }] },
  { n: 7, name: 'DROPZONE', ar: 'منطقة الإنزال', light: 'night', groups: [{ type: 'mule', count: 1, at: 2, cargo: MULE_CARGO }, { type: 'mule', count: 1, at: 22, cargo: MULE_CARGO }, { type: 'gnat', count: 8, at: 8 }] },
  { n: 8, name: 'STRIKE PACKAGE', ar: 'حزمة الضربات', light: 'night', groups: [{ type: 'javelin', count: 1, at: 8 }, { type: 'javelin', count: 1, at: 24 }, { type: 'javelin', count: 1, at: 40 }, { type: 'vulture', count: 2, at: 4 }, T(6), { type: 'tank', count: 1, at: 16 }, { type: 'gunner', count: 2, at: 12 }] },
  { n: 9, name: 'ALL IN', ar: 'الهجوم الشامل', light: 'night', groups: [{ type: 'bulwark', count: 2, at: 6 }, { type: 'tank', count: 2, at: 12 }, { type: 'lobber', count: 2, at: 10 }, { type: 'vulture', count: 1, at: 14 }, { type: 'mule', count: 1, at: 20, cargo: MULE_CARGO }, { type: 'gunner', count: 2, at: 4 }, { type: 'rusher', count: 4, at: 8 }, { type: 'gnat', count: 10, at: 12 }, { type: 'pinwheel', count: 6, at: 24 }] },
  { n: 10, name: 'SKYBREAKER', ar: 'سكاي بريكر', light: 'dusk', boss: true, groups: [{ type: 'skybreaker', count: 1, at: 2 }] },
];

export type DirectorState = 'idle' | 'countdown' | 'active' | 'cleared' | 'victory';

interface Pending { type: EnemyType; at: number; cargo?: EnemyType[]; n?: number }

export class Director {
  state: DirectorState = 'idle';
  wave = 0;            // 1-based; 0 = not started
  t = 0;               // time in the current state
  private queue: Pending[] = [];
  private lastFew = 0;
  private squadT = 0;
  enabled = true;
  /** Hooks for the game. */
  onWaveStart: (w: WaveDef) => void = () => {};
  onWaveCleared: (w: WaveDef) => void = () => {};
  onCountdown: (w: WaveDef, secondsLeft: number) => void = () => {};

  constructor(private enemies: EnemyManager, private layout: WorldLayout, private players: () => Target[], private diff: () => DifficultySpec) {}

  /** The active base (KESTREL for waves 1-4, NILE after the drive). */
  setLayout(l: WorldLayout): void { this.layout = l; }

  get def(): WaveDef { return WAVES[Math.max(0, Math.min(WAVES.length - 1, this.wave - 1))]; }
  get remaining(): number { return this.queue.length + this.enemies.alive; }

  reset(): void { this.state = 'idle'; this.wave = 0; this.t = 0; this.queue.length = 0; this.lastFew = 0; }

  /** Starts the countdown into wave n (1..10). */
  begin(n: number): void {
    this.wave = n;
    this.state = 'countdown';
    this.t = 0;
    this.queue.length = 0;
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.t += dt;
    if (this.state === 'countdown') {
      this.onCountdown(this.def, Math.max(0, 3 - this.t));
      if (this.t >= 3) this.startWave();
    } else if (this.state === 'active') {
      this.feed(dt);
      if (!this.def.boss && this.queue.length === 0 && this.enemies.alive === 0) {
        this.state = 'cleared'; this.t = 0;
        this.onWaveCleared(this.def);
      }
      // the last 3 of a wave are marked after 10 s
      if (this.queue.length === 0 && this.enemies.alive > 0 && this.enemies.alive <= 3) {
        this.lastFew += dt;
        if (this.lastFew > 10) for (const e of this.enemies.enemies) if (e.alive && !e.roaming) e.marked = true;
      } else this.lastFew = 0;
    }
  }

  private startWave(): void {
    const w = this.def;
    this.state = 'active';
    this.t = 0;
    this.lastFew = 0;
    const gap = this.diff().spawnGap;
    this.queue = [];
    for (const g of w.groups) {
      if (g.type === 'gnat') { for (let i = 0; i < g.count; i += 4) this.queue.push({ type: 'gnat', at: (g.at + i * 1.5) * gap, n: Math.min(4, g.count - i) }); continue; }
      for (let i = 0; i < g.count; i++) {
        // soldiers trickle in squad by squad; machines and aircraft come a few seconds apart
        const spacing = SOLDIERS.has(g.type) ? 3.4 : g.type === 'pinwheel' ? 1.2 : 6;
        this.queue.push({ type: g.type, at: (g.at + Math.floor(i / (SOLDIERS.has(g.type) ? 3 : 1)) * spacing) * gap, cargo: g.cargo });
      }
    }
    this.queue.sort((a, b) => a.at - b.at);
    this.onWaveStart(w);
  }

  /** Releases due spawns; infantry respects the live soldier cap. */
  private feed(dt: number): void {
    this.squadT -= dt;
    for (let i = 0; i < this.queue.length; i++) {
      const p = this.queue[i];
      if (p.at > this.t) break;
      if (SOLDIERS.has(p.type) && this.enemies.soldiersAlive >= this.enemies.ctx.tierSoldierCap) continue;
      if (SOLDIERS.has(p.type) && this.squadT > 0) continue;
      this.queue.splice(i, 1); i--;
      this.spawnOne(p);
      if (SOLDIERS.has(p.type)) this.squadT = 0.35;
    }
  }

  private spawnOne(p: Pending): void {
    const e = this.enemies;
    if (p.type === 'gnat') { e.spawnAir('gnat', p.n ?? 4); return; }
    if (p.type === 'vulture' || p.type === 'javelin' || p.type === 'skybreaker') { e.spawnAir(p.type, 1); return; }
    if (p.type === 'mule') { e.spawnAir('mule', 1, undefined, p.cargo); return; }
    e.spawn(p.type, 1, this.farGate());
  }

  /** One of the two gates farthest from every player, so nothing spawns in sight. */
  private farGate(): string {
    const ps = this.players();
    const score = (g: { pos: { x: number; z: number } }) => Math.min(...ps.map(p => Math.hypot(g.pos.x - p.x, g.pos.z - p.z)));
    // the road entrance of base 2 is never a spawn gate
    const gates = this.layout.spawnGates.filter(g => !g.id.endsWith('_road')).sort((a, b) => score(b) - score(a));
    return gates[Math.floor(Math.random() * Math.min(2, gates.length))].id;
  }
}
