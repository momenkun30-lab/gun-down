// The player's weapons: firing (hitscan through rapier with weak-point colliders), spread and
// bloom, recoil pattern, range falloff, pellets, crits, reloads driven by view-model clip
// events (the left hand seats the magazine / each shell), pump cycling, swapping, ADS, frag
// grenades, auto-reload when empty and optional auto-fire on target (touch / gamepad).
import * as THREE from 'three';
import { type ActionLayer, Source } from '../input/actions';
import { GROUP_ENEMY, GROUP_WORLD, type RayHit } from '../world/physics';
import type { CombatCtx } from './context';
import type { Projectiles } from './projectiles';
import type { ViewModel, WeaponId } from './viewmodel';
import { falloff, GRENADE, WEAPONS, type WeaponDef } from './weapon-defs';
import type { ImpactSurface } from './types';

type State = 'drawing' | 'ready' | 'reloading' | 'holstering' | 'throwing';

export const SURFACE: Record<string, ImpactSurface> = {
  sand: 'sand', concrete: 'dust', tWall: 'dust', barrier: 'dust', sandbag: 'sand', hangar: 'metal', metal: 'metal',
  container: 'metal', crate: 'dust', fuelTank: 'metal', wreck: 'metal', glass: 'glass', invisible: 'dust',
};

export interface ArsenalEvents {
  hitMarker(kind: 'hit' | 'crit' | 'kill' | 'block'): void;
  ammo(): void;
}

export class Arsenal {
  current: WeaponId = 'carbine';
  state: State = 'drawing';
  ammo: Record<WeaponId, { mag: number; reserve: number }> = {
    carbine: { mag: WEAPONS.carbine.magazine, reserve: WEAPONS.carbine.reserve },
    shotgun: { mag: WEAPONS.shotgun.magazine, reserve: WEAPONS.shotgun.reserve },
  };
  grenades = GRENADE.carried;
  ads = false;
  private cooldown = 0;
  private bloom = 0;
  private shotIndex = 0;
  private recoilPitch = 0; private recoilYaw = 0;
  private sinceShot = 9;
  private pendingSwap: WeaponId | null = null;
  private stopReload = false;
  private grenadeCd = 0;
  private fireHeldPrev = false;
  private hit: RayHit = { toi: 0, nx: 0, ny: 0, nz: 0, handle: 0 };
  private dir = new THREE.Vector3(); private right = new THREE.Vector3(); private up = new THREE.Vector3();
  private tmp = new THREE.Vector3(); private tmp2 = new THREE.Vector3();
  onTarget = false;
  reloadProgress = 0;
  private reloadT = 0; private reloadDur = 0;

  constructor(private ctx: CombatCtx, private vm: ViewModel, private input: ActionLayer, private proj: Projectiles, private events: ArsenalEvents) {
    this.vm.equip(this.current, () => { this.state = 'ready'; });
  }

  get def(): WeaponDef { return WEAPONS[this.current]; }
  get busy(): boolean { return this.state !== 'ready'; }

  reset(): void {
    this.ammo.carbine = { mag: WEAPONS.carbine.magazine, reserve: WEAPONS.carbine.reserve };
    this.ammo.shotgun = { mag: WEAPONS.shotgun.magazine, reserve: WEAPONS.shotgun.reserve };
    this.grenades = GRENADE.carried;
    this.current = 'carbine';
    this.state = 'drawing';
    this.vm.equip('carbine', () => { this.state = 'ready'; });
    this.events.ammo();
  }

  /** Called every fixed tick. */
  tick(dt: number, eyeX: number, eyeY: number, eyeZ: number, yaw: number, pitch: number, firingAllowed: boolean): void {
    const inp = this.input;
    const def = this.def;
    this.cooldown -= dt;
    this.grenadeCd -= dt;
    this.sinceShot += dt;
    this.bloom = Math.max(0, this.bloom - def.bloomRecover * dt * (this.sinceShot > 0.12 ? 1 : 0.25));
    if (this.state === 'reloading') { this.reloadT += dt; this.reloadProgress = Math.min(1, this.reloadT / Math.max(0.01, this.reloadDur)); }

    // recoil recovery after the trigger is released
    if (this.sinceShot > 0.14 && (this.recoilPitch > 0 || Math.abs(this.recoilYaw) > 0)) {
      const k = Math.min(1, dt * 7) * def.recoilRecover;
      const dp = this.recoilPitch * k, dy = this.recoilYaw * k;
      this.ctx.player.pitch -= dp; this.ctx.player.yaw -= dy;
      this.recoilPitch -= dp / def.recoilRecover; this.recoilYaw -= dy / def.recoilRecover;
      if (this.recoilPitch < 0.0005) { this.recoilPitch = 0; this.recoilYaw = 0; }
    }

    this.ads = inp.isDown('ads') && this.state !== 'holstering' && this.state !== 'throwing' && !this.ctx.player.sliding;
    if (!firingAllowed) return;

    // weapon select
    let want: WeaponId | null = null;
    if (inp.wasPressed('weapon1')) want = 'carbine';
    if (inp.wasPressed('weapon2')) want = 'shotgun';
    if (inp.wasPressed('swap')) want = this.current === 'carbine' ? 'shotgun' : 'carbine';
    if (want && want !== this.current && this.state !== 'holstering' && this.state !== 'throwing') this.swapTo(want);

    // aim direction
    this.aim(yaw, pitch);

    // auto-fire on target (touch / gamepad, opt-in)
    const assisted = inp.lastSource === Source.Touch || inp.lastSource === Source.Gamepad;
    this.onTarget = false;
    if (this.ctx.settings.value.autoFire && assisted) {
      if (this.ctx.physics.rayHit(eyeX, eyeY, eyeZ, this.dir.x, this.dir.y, this.dir.z, def.range * 0.7, GROUP_WORLD | GROUP_ENEMY, this.hit)) {
        const t = this.ctx.hits.get(this.hit.handle);
        this.onTarget = !!t && t.target.team === 'enemy' && t.target.alive;
      }
    }
    const fireHeld = inp.isDown('fire') || this.onTarget;
    const firePressed = inp.wasPressed('fire') || (this.onTarget && !this.fireHeldPrev);
    this.fireHeldPrev = fireHeld;

    // grenade
    if (inp.wasPressed('grenade') && this.grenades > 0 && this.state === 'ready' && this.grenadeCd <= 0) this.throwGrenade();

    // reload
    const a = this.ammo[this.current];
    if (inp.wasPressed('reload') && this.state === 'ready' && a.mag < def.magazine && a.reserve > 0) this.startReload();

    // shotgun: firing interrupts a shell-by-shell reload
    if (this.state === 'reloading' && def.mode === 'pump' && firePressed && a.mag > 0) this.stopReload = true;

    if (this.state !== 'ready') return;
    const wantsShot = def.mode === 'auto' ? fireHeld : firePressed || (fireHeld && this.cooldown <= -0.05);
    if (!wantsShot || this.cooldown > 0) return;
    if (a.mag <= 0) {
      if (firePressed) this.ctx.audio.play('empty', 'weapons', 0.6);
      if (a.reserve > 0) this.startReload();
      return;
    }
    this.fire(eyeX, eyeY, eyeZ, yaw, pitch);
    if (a.mag === 0 && a.reserve > 0) this.cooldown = Math.max(this.cooldown, 0.18); // brief beat, then auto-reload
  }

  /** Auto-reload when the magazine runs dry (called after the cooldown). */
  update(): void {
    const a = this.ammo[this.current];
    if (this.state === 'ready' && a.mag === 0 && a.reserve > 0 && this.cooldown <= 0) this.startReload();
  }

  private aim(yaw: number, pitch: number): void {
    const cp = Math.cos(pitch);
    this.dir.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
    this.right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    this.up.crossVectors(this.right, this.dir).normalize();
  }

  private fire(ex: number, ey: number, ez: number, _yaw: number, _pitch: number): void {
    const def = this.def;
    const a = this.ammo[this.current];
    a.mag--;
    this.cooldown = 60 / def.rpm;
    this.sinceShot = 0;
    const pl = this.ctx.player;
    const moving = Math.hypot(pl.vx, pl.vz) > 1 ? 1.35 : 1;
    const air = pl.grounded ? 1 : 1.8;
    const crouch = pl.crouched ? 0.8 : 1;
    const spread = ((this.ads ? def.spreadAds : def.spreadHip) + this.bloom) * moving * air * crouch;
    this.bloom = Math.min(def.bloomMax, this.bloom + def.bloomPerShot);
    // muzzle and tracer origin (world)
    const muzzle = this.vm.muzzleWorld(this.ctx.camera, this.tmp2);
    let killed = false, anyHit = false, anyCrit = false, blocked = false;
    for (let i = 0; i < def.pellets; i++) {
      // uniform disc spread
      const r = spread * Math.sqrt(Math.random()), th = Math.random() * Math.PI * 2;
      const dx = this.dir.x + this.right.x * Math.cos(th) * r + this.up.x * Math.sin(th) * r;
      const dy = this.dir.y + this.right.y * Math.cos(th) * r + this.up.y * Math.sin(th) * r;
      const dz = this.dir.z + this.right.z * Math.cos(th) * r + this.up.z * Math.sin(th) * r;
      const l = Math.hypot(dx, dy, dz);
      const nx = dx / l, ny = dy / l, nz = dz / l;
      const res = this.trace(ex, ey, ez, nx, ny, nz, def, muzzle, i % def.tracerEvery === 0 || (def.pellets === 1 && this.shotIndex % def.tracerEvery === 0));
      if (res === 'kill') { killed = true; anyHit = true; }
      else if (res === 'crit') { anyCrit = true; anyHit = true; }
      else if (res === 'hit') anyHit = true;
      else if (res === 'block') blocked = true;
    }
    if (killed) this.events.hitMarker('kill');
    else if (anyCrit) this.events.hitMarker('crit');
    else if (anyHit) this.events.hitMarker('hit');
    else if (blocked) this.events.hitMarker('block');
    // recoil (gameplay), view-model kick, sound, casing
    const step = def.recoil[def.patternLoop ? Math.min(this.shotIndex, def.recoil.length - 1) : 0];
    const touchK = this.input.lastSource === Source.Touch ? 0.7 : 1;
    const adsK = this.ads ? 0.75 : 1;
    const kp = step.pitch * touchK * adsK, ky = step.yaw * touchK * adsK;
    pl.pitch += kp; pl.yaw += ky;
    this.recoilPitch += kp; this.recoilYaw += ky;
    this.shotIndex = this.sinceShot < 0.25 ? this.shotIndex + 1 : 0;
    this.vm.kick(def.mode === 'pump' ? 0.11 : 0.045, def.mode === 'pump' ? 0.07 : 0.025);
    // per-shot variation (pitch +-4% inside play(), level here) so rapid fire sounds natural
    this.ctx.audio.play(this.current === 'carbine' ? 'carbine' : 'shotgun', 'weapons', 0.82 + Math.random() * 0.12, 0.98 + Math.random() * 0.04);
    this.ctx.fx.pulse(muzzle.x, muzzle.y, muzzle.z, def.mode === 'pump' ? 10 : 6, 0.05);
    this.ctx.feel.addShake(def.mode === 'pump' ? 0.25 : 0.06);
    if (def.mode === 'pump') this.ctx.feel.vibrate(40, 0.7);
    this.ctx.noise(pl.x, pl.z, 45);
    if (def.mode === 'auto') this.ejectCasing();
    if (def.mode === 'pump' && a.mag > 0) {
      this.vm.play('pump', { duration: 60 / def.rpm, onEvent: e => { if (e === 'pump') this.ctx.audio.play('pump', 'weapons', 0.7); if (e === 'eject') this.ejectCasing(); } });
    }
    this.events.ammo();
  }

  /** One ray: returns what it hit for hit-marker priority. */
  private trace(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, def: WeaponDef, muzzle: THREE.Vector3, tracer: boolean): 'kill' | 'crit' | 'hit' | 'block' | 'miss' {
    const c = this.ctx;
    const hit = c.physics.rayHit(ox, oy, oz, dx, dy, dz, def.range, GROUP_WORLD | GROUP_ENEMY, this.hit, c.player.body);
    const dist = hit ? this.hit.toi : def.range;
    // rockets in the path?
    const rk = this.proj.rayRocket(ox, oy, oz, dx, dy, dz, dist);
    if (rk >= 0) {
      this.proj.shootRocketAt(ox + dx * rk, oy + dy * rk, oz + dz * rk);
      if (tracer) c.fx.tracer(muzzle.x, muzzle.y, muzzle.z, ox + dx * rk, oy + dy * rk, oz + dz * rk);
      return 'hit';
    }
    const hx = ox + dx * dist, hy = oy + dy * dist, hz = oz + dz * dist;
    if (tracer) c.fx.tracer(muzzle.x, muzzle.y, muzzle.z, hx, hy, hz);
    if (!hit) return 'miss';
    const t = c.hits.get(this.hit.handle);
    if (t) {
      if (!t.target.alive) return 'miss';
      const dmg = def.damage * falloff(def, dist);
      const r = t.target.damage(dmg, t.part, def.pellets > 1 ? 'pellet' : 'bullet', dx, dy, dz, true);
      c.fx.impact(hx, hy, hz, this.hit.nx, this.hit.ny, this.hit.nz, r.surface, false);
      if (r.blocked) { c.audio.play(r.surface === 'energy' ? 'shield_hit' : 'helmet_ping', 'world', 0.6, 1, hx, hy, hz); return 'block'; }
      if (r.killed) { c.onKill(t.target, r.crit, 'bullet'); return 'kill'; }
      return r.crit ? 'crit' : 'hit';
    }
    const info = c.physics.worldColliders.get(this.hit.handle);
    const surface = SURFACE[info?.mat ?? 'concrete'] ?? 'dust';
    c.fx.impact(hx, hy, hz, this.hit.nx, this.hit.ny, this.hit.nz, surface, surface !== 'glass');
    return 'miss';
  }

  private ejectCasing(): void {
    const p = this.vm.ejectWorld(this.ctx.camera, this.tmp);
    const r = this.right;
    this.ctx.fx.casing(p.x, p.y, p.z, r.x * 2.6 + this.up.x * 1.2, 1.8 + Math.random(), r.z * 2.6 + this.up.z * 1.2, this.ctx.player.y);
  }

  private startReload(): void {
    const def = this.def;
    const a = this.ammo[this.current];
    if (a.reserve <= 0 || a.mag >= def.magazine) return;
    this.state = 'reloading';
    this.reloadT = 0;
    if (def.mode === 'auto') {
      const empty = a.mag === 0;
      this.reloadDur = empty ? def.reloadEmpty : def.reloadTactical;
      this.vm.play(empty ? 'reload_empty' : 'reload_tactical', {
        duration: this.reloadDur,
        onEvent: e => {
          if (e === 'mag_out') this.ctx.audio.play('mag_out', 'weapons', 0.8);
          if (e === 'mag_in') {
            this.ctx.audio.play('mag_in', 'weapons', 0.9);
            const need = def.magazine - a.mag;
            const take = Math.min(need, a.reserve);
            a.mag += take; a.reserve -= take;
            this.events.ammo();
          }
          if (e === 'bolt') this.ctx.audio.play('bolt', 'weapons', 0.9);
        },
        onEnd: () => { if (this.state === 'reloading') this.state = 'ready'; this.reloadProgress = 0; },
      });
    } else {
      this.stopReload = false;
      const shells = Math.min(def.magazine - a.mag, a.reserve);
      this.reloadDur = def.reloadStart + shells * def.reloadShell + def.reloadEnd;
      const wasEmpty = a.mag === 0;
      this.vm.play('reload_start', { duration: def.reloadStart, onEnd: () => this.nextShell(wasEmpty) });
    }
  }

  private nextShell(wasEmpty: boolean): void {
    const def = this.def;
    const a = this.ammo[this.current];
    if (this.state !== 'reloading' || this.current !== 'shotgun') return;
    if (this.stopReload || a.mag >= def.magazine || a.reserve <= 0) {
      const quick = this.stopReload;
      this.vm.play('reload_end', {
        duration: quick ? 0.18 : def.reloadEnd,
        onEnd: () => {
          this.reloadProgress = 0;
          if (wasEmpty && !quick) {
            this.vm.play('pump', { duration: 60 / def.rpm * 0.7, onEvent: e => { if (e === 'pump') this.ctx.audio.play('pump', 'weapons', 0.7); }, onEnd: () => { this.state = 'ready'; } });
          } else this.state = 'ready';
        },
      });
      return;
    }
    this.vm.play('reload_shell', {
      duration: def.reloadShell,
      onEvent: e => {
        if (e === 'shell_in' && a.reserve > 0 && a.mag < def.magazine) {
          a.mag++; a.reserve--;
          this.ctx.audio.play('shell_in', 'weapons', 0.8);
          this.events.ammo();
        }
      },
      onEnd: () => this.nextShell(wasEmpty),
    });
  }

  private swapTo(id: WeaponId): void {
    if (this.state === 'reloading') { this.vm.stop(); this.reloadProgress = 0; }
    this.pendingSwap = id;
    this.state = 'holstering';
    this.vm.play('holster', {
      duration: this.def.holsterTime,
      onEnd: () => {
        this.current = this.pendingSwap!;
        this.pendingSwap = null;
        this.state = 'drawing';
        this.shotIndex = 0; this.bloom = 0;
        this.ctx.audio.play('draw', 'weapons', 0.6);
        this.vm.equip(this.current, () => { this.state = 'ready'; this.cooldown = 0; });
        this.events.ammo();
      },
    });
  }

  /**
   * Grenade: the weapon drops out of view, the two-hand frag rig plays the 4-step throw
   * (ready, hook and pull the pin, spoon off and wind-up, release), then the weapon comes back.
   * The frag is launched on an arc that lands where the crosshair points (within 30 m).
   */
  private throwGrenade(): void {
    if (this.state === 'reloading') { this.vm.stop(); this.reloadProgress = 0; }
    this.state = 'throwing';
    this.grenadeCd = GRENADE.cooldown;
    this.vm.play('holster', {
      duration: 0.16,
      onEnd: () => {
        if (this.state !== 'throwing') return;
        this.vm.equip('frag', () => {
          this.vm.play('throw', {
            onEvent: e => {
              const pl = this.ctx.player;
              if (e === 'grenade_pin') this.ctx.audio.play('grenade_pin', 'weapons', 0.8);
              if (e === 'spoon') this.ctx.audio.play('spoon', 'weapons', 0.6);
              if (e === 'release' && this.state === 'throwing') {
                this.grenades--;
                this.launch(pl.x, pl.y + pl.eye, pl.z, pl.yaw, pl.pitch);
                this.events.ammo();
              }
            },
            onEnd: () => {
              if (this.state !== 'throwing') return;
              this.state = 'drawing';
              this.ctx.audio.play('draw', 'weapons', 0.5);
              this.vm.equip(this.current, () => { this.state = 'ready'; this.cooldown = 0; });
            },
          });
        });
      },
    });
  }

  private launch(ex: number, ey: number, ez: number, yaw: number, pitch: number): void {
    this.aim(yaw, pitch);
    const pl = this.ctx.player;
    // leaves the right hand, a little right of and below the eye
    const sx = ex + this.dir.x * 0.45 + this.right.x * 0.16, sy = ey + this.dir.y * 0.45 + 0.05, sz = ez + this.dir.z * 0.45 + this.right.z * 0.16;
    const G = 20;
    let vx: number, vy: number, vz: number;
    const reach = 30;
    if (this.ctx.physics.rayHit(ex, ey, ez, this.dir.x, this.dir.y, this.dir.z, reach, GROUP_WORLD | GROUP_ENEMY, this.hit, pl.body)) {
      // ballistic arc onto the crosshair point: flight time grows with distance
      const tx = ex + this.dir.x * this.hit.toi + this.hit.nx * 0.15;
      const ty = ey + this.dir.y * this.hit.toi + this.hit.ny * 0.15;
      const tz = ez + this.dir.z * this.hit.toi + this.hit.nz * 0.15;
      const dx = tx - sx, dy = ty - sy, dz = tz - sz;
      const T = Math.min(1.25, Math.max(0.32, Math.hypot(dx, dz) / 15));
      vx = dx / T; vy = dy / T + 0.5 * G * T; vz = dz / T;
      const sp = Math.hypot(vx, vy, vz);
      if (sp > 26) { const k = 26 / sp; vx *= k; vy *= k; vz *= k; }
    } else {
      const s = GRENADE.throwSpeed;
      vx = this.dir.x * s; vy = this.dir.y * s + GRENADE.throwUp; vz = this.dir.z * s;
    }
    this.proj.throwGrenade(sx, sy, sz, vx + pl.vx * 0.3, vy, vz + pl.vz * 0.3, true);
  }

  addAmmo(): void {
    this.ammo.carbine.reserve = Math.min(WEAPONS.carbine.reserve * 1.5, this.ammo.carbine.reserve + WEAPONS.carbine.magazine);
    this.ammo.shotgun.reserve = Math.min(WEAPONS.shotgun.reserve * 1.5, this.ammo.shotgun.reserve + 6);
    this.grenades = Math.min(GRENADE.max, this.grenades + 1);
    this.events.ammo();
  }

  /** 0..1, how full the player's ammo is (drop-table bias). */
  ammoFraction(): number {
    const c = (this.ammo.carbine.reserve + this.ammo.carbine.mag) / (WEAPONS.carbine.reserve + WEAPONS.carbine.magazine);
    const s = (this.ammo.shotgun.reserve + this.ammo.shotgun.mag) / (WEAPONS.shotgun.reserve + WEAPONS.shotgun.magazine);
    return Math.min(1, (c * 2 + s + this.grenades / GRENADE.max) / 4);
  }

  get fireBlocksSprint(): boolean { return this.sinceShot < 0.35 || this.ads; }
  get spreadNow(): number { return ((this.ads ? this.def.spreadAds : this.def.spreadHip) + this.bloom); }
}
