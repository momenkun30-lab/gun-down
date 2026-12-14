// Stage 1 props that now explode and chain: fuel-barrel clusters and the fuel tanker.
import type { CombatCtx } from './context';
import type { Damageable, DamageKind, DamageResult, HitPart } from './types';
import type { WorldView } from '../world/world-view';

const RES: DamageResult = { dealt: 0, crit: false, killed: false, blocked: false, surface: 'metal' };

class ExplosiveProp implements Damageable {
  readonly team = 'prop' as const;
  alive = true;
  hp: number;
  private fuse = -1;
  constructor(readonly id: string, readonly px: number, readonly py: number, readonly pz: number, readonly radius: number, hp: number,
    private blast: number, private dmg: number, private scale: number, private host: ExplosiveProps) { this.hp = hp; }

  damage(amount: number, _part: HitPart, kind: DamageKind, _dx: number, _dy: number, _dz: number, fromPlayer: boolean): DamageResult {
    RES.dealt = amount; RES.killed = false; RES.surface = 'metal';
    if (!this.alive) return RES;
    this.hp -= amount;
    if (this.hp <= 0 && this.fuse < 0) {
      // chain reactions ripple instead of all popping on the same frame
      this.fuse = kind === 'explosion' ? 0.12 + Math.random() * 0.18 : 0;
      this.host.arm(this, fromPlayer);
      if (this.fuse === 0) this.tick(0);
    }
    return RES;
  }

  tick(dt: number): boolean {
    if (!this.alive) return true;
    if (this.fuse < 0) return false;
    this.fuse -= dt;
    if (this.fuse > 0) return false;
    this.alive = false;
    this.host.boom(this, this.blast, this.dmg, this.scale);
    return true;
  }
}

export class ExplosiveProps {
  private props: ExplosiveProp[] = [];
  private armed: { p: ExplosiveProp; fromPlayer: boolean }[] = [];

  constructor(private ctx: CombatCtx, private view: WorldView) {
    for (const c of ctx.layout.colliders) {
      if (c.kind !== 'box') continue;
      const barrels = c.group === 'barrels';
      const tanker = c.group === 'tanker';
      if (!barrels && !tanker) continue;
      const p = new ExplosiveProp(c.id, c.c.x, c.c.y, c.c.z, Math.max(c.h.x, c.h.z), tanker ? 160 : 35, tanker ? 9 : 5, tanker ? 190 : 110, tanker ? 2.6 : 1.3, this);
      this.props.push(p);
      ctx.targets.add(p);
      const col = ctx.physics.byId.get(c.id);
      if (col) ctx.hits.add(col.handle, p, 'body');
    }
  }

  arm(p: ExplosiveProp, fromPlayer: boolean): void { this.armed.push({ p, fromPlayer }); }

  boom(p: ExplosiveProp, radius: number, dmg: number, scale: number): void {
    const from = this.armed.find(a => a.p === p)?.fromPlayer ?? true;
    this.ctx.targets.delete(p);
    const col = this.ctx.physics.byId.get(p.id);
    if (col) this.ctx.hits.remove(col.handle);
    if (scale < 2) {
      // barrels are gone; the tanker stays as a burnt hulk
      this.ctx.physics.removeWorldCollider(p.id);
      this.view.hideKitCollider(p.id);
    }
    this.ctx.explode(p.px, p.py + 0.3, p.pz, radius, dmg, from, scale);
  }

  update(dt: number): void {
    for (let i = this.armed.length - 1; i >= 0; i--) if (this.armed[i].p.tick(dt)) this.armed.splice(i, 1);
  }
}
