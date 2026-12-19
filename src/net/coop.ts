// 2-player co-op over the Link. The host runs the whole simulation (enemies, waves, boss, HEAT);
// the joining phone runs its own player and weapons and shows the host's enemies as puppets.
//   both ways, 20 Hz  "p"    player state (position, look, weapon, flags, health)
//   both ways         "ev"   effects and sounds to replay (tracers, impacts, explosions, telegraphs…)
//   host -> client    "s"    snapshot, 15 Hz: enemies, director, HEAT / FURY, crate
//   host -> client    "dmg"  damage dealt to the client's player
//   client -> host    "hit"  the client's bullet hit a puppet (the host applies it)
//   client -> host    "gren" / "msl"  grenade thrown / Skylance missile fired by the client
//   either            "revive"  you were revived by your partner
// Friendly fire is off: player bullets never test the player group, and player explosions do not
// hurt players in co-op. No chat of any kind.
import * as THREE from 'three';
import type { Link } from './link';
import { Avatar, RemoteTarget, type PartnerState } from './avatar';
import type { CombatCtx, PlayerHealth } from '../combat/context';
import type { EnemyManager } from '../director/enemy-manager';
import type { Enemy, EnemyType } from '../enemies/enemy';
import { Gnat, Javelin, Mule, Vulture } from '../enemies/air';
import { Skybreaker } from '../enemies/boss';
import type { Player } from '../player/player';
import type { Arsenal } from '../combat/arsenal';
import type { Heat } from '../game/heat';
import type { Director } from '../game/director';
import type { HitPart, DamageKind } from '../combat/types';
import type { ActionLayer } from '../input/actions';

const TYPES: EnemyType[] = ['trooper', 'rusher', 'gunner', 'pinwheel', 'bulwark', 'lobber', 'gnat', 'vulture', 'javelin', 'mule', 'skybreaker', 'tank', 'atank', 'atruck'];
const WEAPON_IDX = { carbine: 0, shotgun: 1, skylance: 2, bazooka: 3, lmg: 4 } as const;
const r2 = (v: number) => Math.round(v * 100) / 100;

export interface CoopHooks {
  /** Client: the host started a mission at this difficulty. */
  onStart(difficulty: 'easy' | 'medium' | 'hard', battle: string | null): void;
  /** Client: wave events from the host (banners, lighting, unlocks). */
  onWave(n: number, phase: 'start' | 'cleared', crate: [number, number] | null): void;
  onBossPhase(p: 1 | 2 | 3): void;
  onCards(): void;
  onEnd(victory: boolean, shared: { wave: number; kills: number; air: number; bestTier: number; time: number; score: number }): void;
  onMenu(): void;
  /** Host: the client chose an upgrade. */
  onPicked(): void;
  onRevived(): void;
  onLost(): void;
  /** A replayed explosion (camera shake / vibration on this phone). */
  onRemoteBlast(x: number, y: number, z: number, scale: number): void;
  /** Drive to base 2: 'start' (wave 4 down), the partner's seat, 'arrive'. */
  onDrive(ev: 'start' | 'arrive' | 'seat', seat: 'driver' | 'passenger' | null): void;
  /** Online extras the mission code does not own: lobby, chat, motor-pool vehicles. */
  onExtra?(type: string, args: unknown[]): void;
}

export class Coop {
  readonly avatar: Avatar;
  remote: RemoteTarget | null = null;
  readonly isHost: boolean;
  private sendT = 0; private snapT = 0; private evT = 0;
  private events: unknown[][] = [];
  private replaying = false;
  private puppets = new Map<number, Enemy>();
  private targets = new Map<number, { x: number; y: number; z: number; h: number; s: number[]; alive: boolean }>();
  reviveT = 0;
  private v = new THREE.Vector3();
  partnerDownT = 0;

  constructor(readonly link: Link, private ctx: CombatCtx, private enemies: EnemyManager, private player: Player, private health: PlayerHealth,
    private arsenal: Arsenal, private heat: Heat, private director: Director, private input: ActionLayer, private hooks: CoopHooks) {
    this.isHost = link.role === 'host';
    this.avatar = new Avatar(ctx.scene, ctx.shadows);
    if (this.isHost) {
      this.remote = new RemoteTarget(ctx.physics, this.avatar, (amount, fx, fz) => this.link.send('dmg', r2(amount), r2(fx), r2(fz)));
      ctx.players.push(this.remote);
    } else {
      ctx.netHit = (e, amount, part, kind, dx, dy, dz) => this.link.send('hit', e.netId, part, r2(amount), kind, r2(dx), r2(dy), r2(dz));
    }
    link.onMessage = m => this.receive(m);
    link.onClose = () => this.hooks.onLost();
    this.wrapForwarding();
  }

  get partner(): PartnerState { return this.avatar.cur; }

  // ---------------------------------------------------------------- forwarding of effects
  private wrapForwarding(): void {
    const fx = this.ctx.fx as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of ['tracer', 'impact', 'muzzle', 'explosion', 'telegraph', 'marker', 'pulse']) {
      const orig = fx[name].bind(fx);
      fx[name] = (...a: unknown[]) => {
        if (!this.replaying && this.link.open) this.events.push(['fx', name, ...a.map(v => typeof v === 'number' ? r2(v) : v)]);
        return orig(...a);
      };
    }
    const audio = this.ctx.audio as unknown as { play: (...a: unknown[]) => void };
    const origPlay = audio.play.bind(audio);
    audio.play = (...a: unknown[]) => {
      const [name, bus, vol, rate, x, y, z] = a as [string, string, number?, number?, number?, number?, number?];
      if (!this.replaying && this.link.open && bus !== 'ui') {
        // my own gun has no position: send it from where I stand
        const p = this.player;
        this.events.push(['au', name, bus, vol ?? 1, rate ?? 1, r2(x ?? p.x), r2(y ?? p.y + 1.4), r2(z ?? p.z)]);
      }
      origPlay(...a);
    };
    if (!this.isHost) {
      // client grenades and missiles: thrown locally for the look, simulated on the host
      const proj = this.ctx.proj as unknown as Record<string, (...a: unknown[]) => unknown>;
      const g = proj.throwGrenade.bind(proj);
      proj.throwGrenade = (...a: unknown[]) => { if (a[6] === true) this.link.send('gren', ...(a.slice(0, 6) as number[]).map(r2)); return g(...a); };
      const rpg = proj.fireRpg.bind(proj);
      proj.fireRpg = (...a: unknown[]) => { this.link.send('rpg', ...(a.slice(0, 6) as number[]).map(r2)); return rpg(...a); };
      const m = proj.fireMissile.bind(proj);
      proj.fireMissile = (...a: unknown[]) => {
        const lock = a[6] as (Enemy | null);
        this.link.send('msl', ...(a.slice(0, 6) as number[]).map(r2), lock?.netId ?? 0);
        return m(...a);
      };
    }
  }

  private replay(ev: unknown[]): void {
    this.replaying = true;
    try {
      if (ev[0] === 'fx') {
        const fx = this.ctx.fx as unknown as Record<string, (...a: unknown[]) => unknown>;
        fx[ev[1] as string]?.(...ev.slice(2));
        if (ev[1] === 'explosion') this.hooks.onRemoteBlast(ev[2] as number, ev[3] as number, ev[4] as number, ev[5] as number);
      } else if (ev[0] === 'au') {
        const [, name, bus, vol, rate, x, y, z] = ev as [string, string, string, number, number, number, number, number];
        (this.ctx.audio.play as (...a: unknown[]) => void)(name, bus, vol, rate, x, y, z);
      }
    } catch { /* ignore a bad event */ }
    this.replaying = false;
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number): void {
    if (!this.link.open) return;
    this.avatar.update(dt);
    this.remote?.sync();
    // my state, 20 Hz
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = 0.05;
      const p = this.player, h = this.health;
      const flags = (p.crouched ? 1 : 0) | (this.arsenal.ads ? 2 : 0) | (h.downed ? 4 : 0) | (h.dead ? 8 : 0);
      this.tx.p = (this.tx.p ?? 0) + 1;
      this.link.sendSnap('p', r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), r2(p.vx), r2(p.vz), flags, WEAPON_IDX[this.arsenal.current], Math.round(h.health), Math.round(h.armour));
    }
    // effects, 15 Hz (reliable)
    this.evT -= dt;
    if (this.evT <= 0 && this.events.length) {
      this.evT = 0.066;
      this.link.send('ev', this.events.splice(0, 60));
      if (this.events.length > 200) this.events.length = 0;
    }
    if (this.isHost) this.hostSnapshot(dt); else this.applyPuppets(dt);
    this.reviveLogic(dt);
  }

  /** Hold RELOAD next to a downed partner for 3 s to revive them. */
  private reviveLogic(dt: number): void {
    const pt = this.partner;
    const near = Math.hypot(pt.x - this.player.x, pt.z - this.player.z) < 2.4;
    if (pt.downed && near && !this.health.downed && !this.health.dead && this.input.isDown('reload')) {
      this.reviveT += dt;
      if (this.reviveT >= 3) { this.reviveT = 0; this.link.send('revive'); this.ctx.audio.play('revive', 'ui', 0.8); }
    } else this.reviveT = Math.max(0, this.reviveT - dt * 2);
    this.partnerDownT = pt.downed ? this.partnerDownT + dt : 0;
  }

  // ---------------------------------------------------------------- host
  private hostSnapshot(dt: number): void {
    this.snapT -= dt;
    if (this.snapT > 0) return;
    this.snapT = 1 / 15;
    const list: unknown[] = [];
    for (const e of this.enemies.enemies) {
      if (e.removed) continue;
      list.push([e.netId, TYPES.indexOf(e.type), r2(e.x), r2(e.y), r2(e.z), r2(e.heading), e.alive ? 1 : 0, e.netState()]);
    }
    const d = this.director, h = this.heat;
    this.tx.s = (this.tx.s ?? 0) + 1;
    this.link.sendSnap('s', list, [d.wave, d.remaining], [Math.round(h.heat), h.score, Math.round(h.fury), r2(h.furyActive), h.bestTier, h.furyDuration]);
  }

  /** The mission starts; `battle` is the encoded BattleConfig of a battle on the large map (null: the campaign). */
  sendStart(difficulty: string, battle: string | null = null): void { this.link.send('start', difficulty, battle); }
  sendWave(n: number, phase: 'start' | 'cleared', crate: [number, number] | null): void { this.link.send('wave', n, phase, crate); }
  sendBossPhase(p: number): void { this.link.send('boss', p); }
  sendCards(): void { this.link.send('cards'); }
  sendPicked(): void { this.link.send('pick'); }
  sendEnd(victory: boolean, s: { wave: number; kills: number; air: number; bestTier: number; time: number; score: number }): void { this.link.send('end', victory, s); }
  sendMenu(): void { this.link.send('menu'); }
  sendDrive(ev: 'start' | 'arrive' | 'seat', seat: 'driver' | 'passenger' | null = null): void { this.link.send('drv', ev, seat); }
  /** The driver streams the vehicle (x, z, yaw, speed, steer) at the snapshot rate. */
  sendVehicle(x: number, z: number, yaw: number, speed: number, steer: number): void { this.link.sendSnap('veh', +x.toFixed(2), +z.toFixed(2), +yaw.toFixed(3), +speed.toFixed(2), +steer.toFixed(3)); }
  /** Latest vehicle state from the partner (null when they are not driving). */
  remoteVehicle: { x: number; z: number; yaw: number; speed: number; steer: number; at: number } | null = null;
  partnerSeat: 'driver' | 'passenger' | null = null;
  requestFury(): void { this.link.send('fury'); }

  // ---------------------------------------------------------------- client puppets
  private applySnapshot(list: [number, number, number, number, number, number, number, number[]][]): void {
    const seen = new Set<number>();
    for (const [id, ti, x, y, z, h, alive, s] of list) {
      seen.add(id);
      let e = this.puppets.get(id);
      if (!e && alive) {
        e = this.makePuppet(TYPES[ti], x, y, z, s) ?? undefined;
        if (!e) continue;
        e.netId = id; e.puppet = true;
        this.puppets.set(id, e);
        this.enemies.enemies.push(e);
        e.netPlace(x, y, z, h, 0);
      }
      if (!e) continue;
      this.targets.set(id, { x, y, z, h, s, alive: !!alive });
    }
    // gone from the host (escaped jets, cleaned-up bodies)
    for (const [id, e] of this.puppets) if (!seen.has(id)) {
      this.puppets.delete(id); this.targets.delete(id);
      if (e.alive) { e.alive = false; e.deadTime = 99; }
      const i = this.enemies.enemies.indexOf(e);
      if (i >= 0) { this.enemies.enemies.splice(i, 1); e.dispose(); }
    }
  }

  private makePuppet(type: EnemyType, x: number, y: number, z: number, s: number[]): Enemy | null {
    const lanes = this.ctx.layout.airLanes;
    switch (type) {
      case 'gnat': return new Gnat(this.enemies, lanes[0], 0);
      case 'vulture': return new Vulture(this.enemies, lanes[0]);
      case 'javelin': return new Javelin(this.enemies, s[1] ?? x, s[2] ?? z, s[3] ?? 0);
      case 'mule': return new Mule(this.enemies, lanes[0], x, z, []);
      case 'skybreaker': { const b = new Skybreaker(this.enemies); this.enemies.boss = b; return b; }
      default: { const e = this.enemies.makeGround(type, x, z, (type === 'atank' || type === 'atruck') ? s[6] ?? 0 : 0); e.y = y; return e; }
    }
  }

  private applyPuppets(dt: number): void {
    const k = 1 - Math.exp(-dt * 14);
    for (const [id, e] of this.puppets) {
      const t = this.targets.get(id);
      if (!t) continue;
      if (!t.alive) { if (e.alive) e.netDie(); continue; }
      if (!e.alive) continue;
      const far = Math.hypot(t.x - e.x, t.z - e.z) > 6;
      let dh = t.h - e.heading; while (dh > Math.PI) dh -= Math.PI * 2; while (dh < -Math.PI) dh += Math.PI * 2;
      e.netPlace(far ? t.x : e.x + (t.x - e.x) * k, far ? t.y : e.y + (t.y - e.y) * k, far ? t.z : e.z + (t.z - e.z) * k, e.heading + dh * k, dt);
      if (t.s.length) e.applyNetState(t.s);
    }
  }

  // ---------------------------------------------------------------- messages
  /** Messages received / sent per type (debug and CI). */
  readonly rx: Record<string, number> = {};
  readonly tx: Record<string, number> = {};

  private receive(m: [string, ...unknown[]]): void {
    const [type, ...a] = m;
    this.rx[type] = (this.rx[type] ?? 0) + 1;
    switch (type) {
      case 'p': {
        const [x, y, z, yaw, pitch, vx, vz, flags, weapon, hp, armour] = a as number[];
        this.avatar.push({ x, y, z, yaw, pitch, vx, vz, crouch: !!(flags & 1), ads: !!(flags & 2), downed: !!(flags & 4), dead: !!(flags & 8), weapon, hp, armour });
        break;
      }
      case 'ev': for (const ev of a[0] as unknown[][]) this.replay(ev); break;
      case 's': {
        this.applySnapshot(a[0] as [number, number, number, number, number, number, number, number[]][]);
        const [wave, remaining] = a[1] as number[];
        this.director.wave = wave; this.clientRemaining = remaining;
        const [heat, score, fury, furyActive, best, furyDur] = a[2] as number[];
        const h = this.heat;
        const wasFury = h.furyActive > 0;
        h.heat = heat; h.score = score; h.fury = fury; h.furyActive = furyActive; h.bestTier = Math.max(h.bestTier, best); h.furyDuration = furyDur;
        if (!wasFury && furyActive > 0) h.onFury(true);
        if (wasFury && furyActive <= 0) h.onFury(false);
        break;
      }
      case 'dmg': this.health.damage(a[0] as number, a[1] as number, a[2] as number); break;
      case 'hit': {
        const [id, part, amount, kind, dx, dy, dz] = a as [number, HitPart, number, DamageKind, number, number, number];
        const e = this.enemies.enemies.find(q => q.netId === id);
        if (!e || !e.alive) break;
        const r = e.damage(amount, part, kind, dx, dy, dz, true);
        if (r.killed) { this.ctx.onKill(e, r.crit, kind === 'explosion' ? 'explosion' : 'bullet'); this.enemies.checkDeaths(); }
        break;
      }
      case 'gren': { const [x, y, z, vx, vy, vz] = a as number[]; this.ctx.proj.throwGrenade(x, y, z, vx, vy, vz, true); break; }
      case 'rpg': { const [x, y, z, dx, dy, dz] = a as number[]; this.ctx.proj.fireRpg(x, y, z, dx, dy, dz); break; }
      case 'msl': {
        const [x, y, z, dx, dy, dz, lockId] = a as number[];
        const lock = lockId ? (this.enemies.enemies.find(q => q.netId === lockId) as unknown as { alive: boolean; x: number; y: number; z: number; lockHit: boolean } | undefined) ?? null : null;
        this.ctx.proj.fireMissile(x, y, z, dx, dy, dz, lock);
        break;
      }
      case 'revive': this.health.revive(40); this.hooks.onRevived(); break;
      case 'fury': this.heat.activateFury(); break;
      case 'start': this.hooks.onStart(a[0] as 'easy' | 'medium' | 'hard', typeof a[1] === 'string' ? a[1] : null); break;
      case 'wave': this.hooks.onWave(a[0] as number, a[1] as 'start' | 'cleared', a[2] as [number, number] | null); break;
      case 'boss': this.hooks.onBossPhase(a[0] as 1 | 2 | 3); break;
      case 'cards': this.hooks.onCards(); break;
      case 'pick': this.hooks.onPicked(); break;
      case 'end': this.hooks.onEnd(a[0] as boolean, a[1] as { wave: number; kills: number; air: number; bestTier: number; time: number; score: number }); break;
      case 'menu': this.hooks.onMenu(); break;
      case 'drv': {
        const ev = a[0] as 'start' | 'arrive' | 'seat', seat = (a[1] ?? null) as 'driver' | 'passenger' | null;
        if (ev === 'seat') { this.partnerSeat = seat; if (seat !== 'driver') this.remoteVehicle = null; }
        this.hooks.onDrive(ev, seat);
        break;
      }
      case 'veh': { const [x, z, yaw, speed, steer] = a as number[]; this.remoteVehicle = { x, z, yaw, speed, steer, at: performance.now() }; break; }
      default: this.hooks.onExtra?.(type, a);
    }
  }

  /** Client: enemies left in the wave, as the host counts them. */
  clientRemaining = 0;

  /** Removes puppets (client) and the partner's hitbox (host). */
  dispose(): void {
    for (const e of this.puppets.values()) { const i = this.enemies.enemies.indexOf(e); if (i >= 0) this.enemies.enemies.splice(i, 1); e.dispose(); }
    this.puppets.clear();
    if (this.remote) { const i = this.ctx.players.indexOf(this.remote); if (i >= 0) this.ctx.players.splice(i, 1); this.remote.dispose(); }
    this.avatar.dispose(this.ctx.scene);
    this.ctx.netHit = undefined;
    this.link.close();
  }

  partnerPos(out: THREE.Vector3): THREE.Vector3 { return out.set(this.partner.x, this.partner.y + 2.1, this.partner.z); }
  get v3(): THREE.Vector3 { return this.v; }
}
