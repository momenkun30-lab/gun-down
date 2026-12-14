// Skirmish population (until the stage 3 director exists): keeps Airbase KESTREL occupied by
// TROOPERs, RUSHERs and GUNNERs, entering through the gates farthest from the player, with a
// PINWHEEL now and then and the heavier machines once the player has some kills.
import type { EnemyManager } from './enemy-manager';
import type { EnemyType } from '../enemies/enemy';
import type { WorldLayout } from '../world/layout-types';
import type { Player } from '../player/player';

export class Skirmish {
  enabled = true;
  private t = 0;
  private next = 6;          // first contact a few seconds after the start
  private spawned = 0;

  constructor(private enemies: EnemyManager, private layout: WorldLayout, private player: Player, private soldierCap: number) {}

  reset(): void { this.t = 0; this.next = 6; this.spawned = 0; }

  update(dt: number): void {
    if (!this.enabled) return;
    this.t += dt;
    if (this.t < this.next) return;
    const kills = this.enemies.kills;
    // the field fills up as the player proves themselves
    const wantSoldiers = Math.min(this.soldierCap, 3 + Math.floor(kills / 4));
    const soldiers = this.enemies.soldiersAlive;
    if (soldiers < wantSoldiers) {
      const group = Math.min(wantSoldiers - soldiers, 1 + Math.floor(Math.random() * 3));
      const gate = this.pickGate();
      for (let i = 0; i < group; i++) this.enemies.spawn(this.pickSoldier(kills), 1, gate);
      this.spawned += group;
      this.next = this.t + 4 + Math.random() * 4;
    } else {
      this.next = this.t + 2;
    }
    // machines
    const alive = this.enemies.enemies.filter(e => e.alive);
    const count = (t: EnemyType) => alive.filter(e => e.type === t).length;
    if (kills >= 3 && count('pinwheel') < 2 && Math.random() < 0.25) this.enemies.spawn('pinwheel', 1 + Math.floor(Math.random() * 2), this.pickGate());
    if (kills >= 12 && count('lobber') < 1 && Math.random() < 0.12) this.enemies.spawn('lobber', 1, this.pickGate());
    if (kills >= 20 && count('bulwark') < 1 && Math.random() < 0.08) this.enemies.spawn('bulwark', 1, this.pickGate());
  }

  private pickSoldier(kills: number): EnemyType {
    const r = Math.random();
    const gunners = this.enemies.enemies.filter(e => e.alive && e.type === 'gunner').length;
    if (kills >= 6 && gunners < 1 + Math.floor(kills / 15) && r < 0.15) return 'gunner';
    if (r < 0.45) return 'rusher';
    return 'trooper';
  }

  /** One of the two gates farthest from the player, so nothing spawns in sight. */
  private pickGate(): string {
    const p = this.player;
    const gates = [...this.layout.spawnGates].sort((a, b) => Math.hypot(b.pos.x - p.x, b.pos.z - p.z) - Math.hypot(a.pos.x - p.x, a.pos.z - p.z));
    return gates[Math.floor(Math.random() * Math.min(2, gates.length))].id;
  }
}
