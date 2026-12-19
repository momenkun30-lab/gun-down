import { WEAPONS } from '../combat/weapon-defs';
// ?debug=1 → window.__gd (read game state, inject actions without pointer lock),
// FPS / draw-call overlay, lighting buttons, and an in-game benchmark (?bench=1).
import type * as THREE from 'three';
import { model } from '../world/models';
import { ACTIONS, type Action, type ActionLayer, Source } from '../input/actions';
import type { Player } from '../player/player';
import type { Environment, LightingName } from '../world/environment';
import type { NavGrid } from '../world/nav';
import type { WorldLayout } from '../world/layout-types';
import type { TierSpec } from './quality';
import type { EnemyManager } from '../director/enemy-manager';
import type { EnemyType } from '../enemies/enemy';
import type { PlayerHealth } from '../combat/context';
import type { Arsenal } from '../combat/arsenal';
import type { ViewModel } from '../combat/viewmodel';
import type { Physics } from '../world/physics';
import { GROUP_WORLD } from '../world/physics';
import { AimPoints, type AimPointLite } from '../combat/aim-assist';

export interface CombatDebug { enemies: EnemyManager; health: PlayerHealth; arsenal: Arsenal; vm: ViewModel; physics: Physics; restart: () => void; skirmish: { enabled: boolean }; camera: THREE.Camera; audio: { play: (...a: never[]) => void } }

export interface PerfSample { fps: number; frameMs: number; drawCalls: number; triangles: number; pixelRatio: number; renderScale: number; width: number; height: number }

export interface DebugContext {
  renderer: THREE.WebGLRenderer;
  input: ActionLayer;
  player: Player;
  env: Environment;
  nav: NavGrid;
  layout: WorldLayout;
  tier: TierSpec;
  perf: () => PerfSample;
  isPaused: () => boolean;
  setPaused: (p: boolean) => void;
  startGame: () => void;
  simTime: () => number;
  combat: CombatDebug;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  game: { [k: string]: any };
}

export type GripPose = 'hip' | 'ads' | 'reload' | 'reload_empty' | 'shell' | 'pump' | 'g1_ready' | 'g2_hook' | 'g3_windup' | 'g4_release' | 'off';

export interface BenchView { name: string; x: number; y: number; z: number; yaw: number; pitch: number }

export const BENCH_VIEWS: BenchView[] = [
  { name: 'runway east', x: -50, y: 0, z: 2, yaw: -Math.PI / 2, pitch: -0.02 },
  { name: 'apron to hangars', x: 0, y: 0, z: -12, yaw: 0, pitch: 0.05 },
  { name: 'tower roof south', x: 1.5, y: 4.5, z: -28.4, yaw: Math.PI, pitch: -0.12 },
  { name: 'fuel dock west', x: 49, y: 3, z: 13.5, yaw: Math.PI / 2, pitch: -0.05 },
  { name: 'wreck interior', x: -40, y: 0.25, z: 24, yaw: -Math.PI / 2, pitch: 0 },
  { name: 'watch platform NE', x: -54, y: 3, z: 38.5, yaw: -Math.PI * 0.75, pitch: -0.06 },
  { name: 'hangar B mezzanine', x: 30, y: 3, z: -39.6, yaw: Math.PI, pitch: -0.15 },
  { name: 'spawn north', x: 0, y: 0, z: 4, yaw: 0, pitch: 0 },
];

export interface BenchResult { tier: string; ua: string; views: { name: string; fpsAvg: number; fpsLow: number; drawCalls: number; triangles: number }[]; overall: { fpsAvg: number; fpsLow: number; maxDrawCalls: number; maxTriangles: number } }

export function installDebug(ctx: DebugContext, uiRoot: HTMLElement): void {
  const hud = document.createElement('div');
  hud.id = 'debug-hud';
  uiRoot.appendChild(hud);
  const tools = document.createElement('div');
  tools.id = 'debug-tools';
  const TYPES: EnemyType[] = ['trooper', 'rusher', 'gunner', 'pinwheel', 'bulwark', 'lobber'];
  tools.innerHTML = '<button class="dbg-toggle" data-cmd="toggle">debug ▾</button><i class="brk"></i>' + ['afternoon', 'dusk', 'night'].map(n => `<button data-light="${n}">${n}</button>`).join('') + '<button data-bench="1">bench</button>'
    + '<i class="brk"></i>' + TYPES.map(t => `<button data-spawn="${t}">+${t}</button>`).join('')
    + '<i class="brk"></i><button data-cmd="mix">+test mix</button><button data-cmd="kill">kill all</button><button data-cmd="god">god</button><button data-cmd="skirmish">auto enemies</button><button data-cmd="playtest">playtest 20</button>'
    + '<i class="brk"></i>' + ['hip', 'ads', 'reload', 'reload_empty', 'shell', 'pump', 'g1_ready', 'g2_hook', 'g3_windup', 'g4_release', 'off'].map(g => `<button data-grip="${g}">grip:${g}</button>`).join('');
  uiRoot.appendChild(tools);
  if (document.body.classList.contains('touch')) tools.classList.add('collapsed');
  tools.addEventListener('pointerdown', e => e.stopPropagation());
  tools.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const l = t.dataset.light as LightingName | undefined;
    if (l) ctx.env.setLightingState(l, 4);
    if (t.dataset.bench) void api.bench().then(showBench);
    if (t.dataset.spawn) api.spawn(t.dataset.spawn as EnemyType, 1, api.nearestGate());
    if (t.dataset.cmd === 'toggle') tools.classList.toggle('collapsed');
    if (t.dataset.cmd === 'mix') api.testMix();
    if (t.dataset.cmd === 'skirmish') { cb.skirmish.enabled = !cb.skirmish.enabled; t.classList.toggle('on', cb.skirmish.enabled); }
    if (t.dataset.cmd === 'kill') api.killAll();
    if (t.dataset.cmd === 'god') { cb.health.god = !cb.health.god; t.classList.toggle('on', cb.health.god); }
    if (t.dataset.cmd === 'playtest') void api.playtest(20).then(r => showText(`playtest: ${r.kills} kills in ${r.seconds}s, errors ${r.errors.length}${r.errors.length ? '\n' + r.errors.slice(0, 5).join('\n') : ''}`));
    if (t.dataset.grip) api.grip(t.dataset.grip as GripPose);
  });
  const cb = ctx.combat;
  const soundLog: string[] = [];
  const origPlay = cb.audio.play.bind(cb.audio) as (...a: unknown[]) => void;
  (cb.audio as unknown as { play: (...a: unknown[]) => void }).play = (...a: unknown[]) => { soundLog.push(String(a[0])); if (soundLog.length > 500) soundLog.shift(); origPlay(...a); };
  const errors: string[] = [];
  window.addEventListener('error', e => errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
  const origErr = console.error.bind(console);
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); origErr(...a); };

  const timers = new Set<number>();
  const api = {
    version: 1,
    ACTIONS,
    BENCH_VIEWS,
    lastBench: null as BenchResult | null,
    state() {
      const p = ctx.player;
      return {
        t: ctx.simTime(), paused: ctx.isPaused(),
        player: { x: p.x, y: p.y, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, yaw: p.yaw, pitch: p.pitch, speed: Math.hypot(p.vx, p.vz), grounded: p.grounded, crouched: p.crouched, sliding: p.sliding, sprinting: p.sprinting, slideCooldown: p.slideCooldown, eye: p.eye, stuckTime: p.stuckTime },
        input: ctx.input.snapshot(),
        lighting: ctx.env.lightingState,
        tier: ctx.tier.tier,
        perf: ctx.perf(),
      };
    },
    /** Press an action for `ms` milliseconds (default 120). */
    press(action: Action, ms = 120) {
      ctx.input.setButton(Source.Debug, action, true);
      const id = window.setTimeout(() => { ctx.input.setButton(Source.Debug, action, false); timers.delete(id); }, ms);
      timers.add(id);
    },
    hold(action: Action, down = true) { ctx.input.setButton(Source.Debug, action, down); },
    release(action: Action) { ctx.input.setButton(Source.Debug, action, false); },
    /** Movement axes: x strafe right, y forward, each in [-1,1]. Persist until changed. */
    move(x: number, y: number) { ctx.input.setMove(Source.Debug, x, y); },
    /** Look delta in radians (positive yaw turns left, positive pitch looks up). */
    look(dYaw: number, dPitch = 0) { ctx.input.addLook(dYaw, dPitch, Source.Debug); },
    /** Absolute view direction (radians). Yaw 0 faces -Z (north). */
    setView(yaw: number, pitch = 0) { ctx.player.yaw = yaw; ctx.player.pitch = pitch; },
    teleport(x: number, y: number, z: number, yaw?: number) { ctx.player.teleport(x, y, z, yaw); },
    releaseAll() { ctx.input.releaseSource(Source.Debug); },
    setLighting(name: LightingName, seconds = 0) { ctx.env.setLightingState(name, seconds); },
    perf: ctx.perf,
    pause(p: boolean) { ctx.setPaused(p); },
    start() { ctx.startGame(); },
    /** A* path in world space: [[x,z], ...]. */
    path(ax: number, az: number, bx: number, bz: number) {
      const out: number[] = [];
      const n = ctx.nav.findPath(ax, az, bx, bz, out);
      const pts: [number, number][] = [];
      for (let i = 0; i < n; i++) pts.push([out[i * 2], out[i * 2 + 1]]);
      return pts;
    },
    walkable(x: number, z: number) { return ctx.nav.isWalkable(x, z); },
    /** Bottom and top (x,z) of a ramp collider, for scripted stair climbs. */
    rampEnds(id: string) {
      const c = ctx.layout.colliders.find(k => k.id === id);
      if (!c || c.kind !== 'box' || !c.ramp) return null;
      const dx = Math.sin(c.yaw), dz = Math.cos(c.yaw), hz = c.h.z * Math.cos(c.pitch);
      return { bottom: [c.c.x - dx * (hz + 1.2), c.c.z - dz * (hz + 1.2)], top: [c.c.x + dx * (hz + 0.6), c.c.z + dz * (hz + 0.6)] };
    },
    layout() {
      const L = ctx.layout;
      return { name: L.name, bounds: L.bounds, spawnGates: L.spawnGates, airLanes: L.airLanes, supplyDrops: L.supplyDrops, elevated: L.elevated, landmarks: L.landmarks, coverPoints: L.coverPoints.length, colliders: L.colliders.length };
    },
    // ------------------------------------------------------------ combat test range
    spawn(type: EnemyType, count = 1, gateId?: string) { return cb.enemies.spawn(type, count, gateId); },
    /** Which imported models are live: the GLB soldier on enemies, glove hands on the weapons, the knife. */
    assets() {
      const rigs = cb.enemies.enemies.map(e => (e as unknown as { rig?: { source?: string } }).rig?.source).filter(Boolean);
      const gloves = [...cb.vm.slots.entries()].filter(([, s]) => !!s.root.getObjectByName('glove_hands')).map(([id]) => id);
      return { soldier: !!model('soldier'), hands: !!model('hands'), enemyRigs: rigs, gloves, knife: cb.vm.knife.available, meleeState: cb.arsenal.state };
    },
    /** Put a soldier right in front of the player (melee tests). */
    spawnInFront(type: EnemyType = 'trooper', dist = 1.6) {
      const p = ctx.player, n = cb.enemies.enemies.length;
      cb.enemies.spawn(type, 1);
      const e = cb.enemies.enemies[n];
      if (!e) return false;
      const x = p.x - Math.sin(p.yaw) * dist, z = p.z - Math.cos(p.yaw) * dist;
      e.netPlace(x, p.y, z, p.yaw + Math.PI, 0);
      return { index: n, x: +x.toFixed(2), z: +z.toFixed(2), hp: e.hp };
    },
    enemy(i: number) { const e = cb.enemies.enemies[i]; return e ? { hp: +e.hp.toFixed(1), alive: e.alive, type: e.type } : null; },
    nearestGate() {
      let best = ctx.layout.spawnGates[0], bd = Infinity;
      for (const g of ctx.layout.spawnGates) { const d = Math.hypot(g.pos.x - ctx.player.x, g.pos.z - ctx.player.z); if (d < bd) { bd = d; best = g; } }
      return best.id;
    },
    /** The stage 2 budget scene: 8 soldiers + 6 PINWHEELs + 1 BULWARK spread over the gates. */
    testMix() {
      const gates = ctx.layout.spawnGates.map(g => g.id);
      const soldiers: EnemyType[] = ['trooper', 'trooper', 'trooper', 'trooper', 'rusher', 'rusher', 'gunner', 'trooper'];
      soldiers.forEach((t, i) => cb.enemies.spawn(t, 1, gates[i % gates.length]));
      for (let i = 0; i < 6; i++) cb.enemies.spawn('pinwheel', 1, gates[(i + 1) % gates.length]);
      cb.enemies.spawn('bulwark', 1, gates[0]);
      return cb.enemies.alive;
    },
    killAll() { cb.enemies.killAll(); },
    god(on = true) { cb.health.god = on; },
    restart() { cb.restart(); },
    combat() {
      const a = cb.arsenal;
      return { ads: a.ads, recoil: +((a as unknown as { recoilPitch: number }).recoilPitch ?? 0).toFixed(4), health: cb.health.health, armour: cb.health.armour, dead: cb.health.dead, weapon: a.current, ammo: a.ammo, grenades: a.grenades, state: a.state, alive: cb.enemies.alive, kills: cb.enemies.kills, errors: errors.slice() };
    },
    errors() { return errors.slice(); },
    // ------------------------------------------------------------ stage 3
    /** Starts a solo mission (the 10-wave ASSAULT). */
    mission(m: 'solo' | 'host' | 'client' = 'solo') { ctx.game.startMission(m); },
    /** Jumps the director to wave n (1..10) now. */
    wave(n: number) {
      ctx.game.director.enabled = true; cb.enemies.clear();
      // waves 5-10 are fought at base 2
      if (ctx.game.toBase && ctx.game.base() !== (n >= 5 ? 2 : 1)) ctx.game.toBase(n >= 5 ? 2 : 1);
      ctx.game.director.begin(n);
    },
    drive(cmd: 'start' | 'state' | 'toVehicle' | 'skip' = 'state') { return ctx.game.drive[cmd](); },
    /** Online rooms, lobby, chat (host / join / start / chat / state). */
    get online() { return ctx.game.online; },
    /** The online base and where the player stands. */
    world() { return ctx.game.world(); },
    /** Online vehicles (state / rig / to / aim / cam / spawnTarget). */
    get pool() { return ctx.game.pool; },
    /** Solo AI teammate (on / state). */
    get bot() { return ctx.game.bot; },
    /** Intro narration: which voice is available and what was handed to it. */
    voice() { return ctx.game.voice(); },
    /** HUD editor (open / drag / set / toggle / save / reset / draft / buttons / saved). */
    get hud() { return ctx.game.hud; },
    /** Online map: enemy armour, the armory and its door, map probes. */
    get armor() { return ctx.game.armor; },
    get armory() { return ctx.game.armory; },
    get map() { return ctx.game.map; },
    /** Fixed M2 Browning positions (list / to / state / aimAt) and the sound counters. */
    get m2() { return ctx.game.m2; },
    get sounds() { return ctx.game.sounds; },
    get weaponSounds() { return ctx.game.weaponSounds; },
    get outposts() { return ctx.game.outposts; },
    /** Phase 3 battle modes (start / status / crews / zones / outposts / allies / capture / blowAll / strike ...). */
    get battle() { return ctx.game.battle; },
    get gates() { return ctx.game.gates; },
    /** Soundtrack state and volume. */
    music() { return ctx.game.music(); },
    setMusic(v: number, muted = false) { return ctx.game.setMusic(v, muted); },
    toBase(b: 1 | 2) { ctx.game.toBase(b); return ctx.game.base(); },
    models() { return ctx.game.models(); },
    /** Soldier animation states (mocap state machine). */
    soldierAnims() { return cb.enemies.enemies.map((e, index) => ({ e, index })).filter(o => 'debugAnim' in o.e).map(o => ({ index: o.index, dist: +o.e.dist.toFixed(1), ...(o.e as unknown as { debugAnim(): Record<string, unknown> }).debugAnim() })); },
    simTime() { return ctx.simTime(); },
    /** Keeps one soldier on the spot (it still aims, shoots and reacts). */
    holdEnemy(i: number, on = true) { const e = cb.enemies.enemies[i] as unknown as { holdStill?: boolean }; if (!e || !('holdStill' in e)) return false; e.holdStill = on; return true; },
    /** Damages the soldier held with holdEnemy (stable across list changes). */
    hurtHeld(amount: number) { const e = cb.enemies.enemies.find(x => (x as unknown as { holdStill?: boolean }).holdStill); if (!e) return null; e.damage(amount, 'body', 'bullet', 0, 0, 1, true); return e.hp; },
    /** Damages one enemy (by list index) as a body hit from the player. */
    hurtEnemy(i: number, amount: number) { const e = cb.enemies.enemies[i]; if (!e) return null; e.damage(amount, 'body', 'bullet', 0, 0, 1, true); return e.hp; },
    probe(dist = 3) { return ctx.game.probe(dist); },
    flow() { return ctx.game.paused(); },
    freezeEnemies(on = true) { ctx.game.freezeEnemies(on); },
    /** Tests: switch the wave director on or off (off = killAll never opens the upgrade cards). */
    directorOn(on: boolean) { ctx.game.director.enabled = on; return on; },
    /**
     * Collider audit on the active base: n walkable points (seeded), teleport, settle, then try to
     * walk four ways. Floating = not grounded after settling; trapped = could not move any way.
     */
    async audit(n = 16, seed = 7) {
      const L = ctx.game.layoutNow(), nav = ctx.game.navNow();
      let s = seed;
      const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
      const waitSim = async (sec: number) => { const t0 = ctx.simTime(), r0 = performance.now(); while (ctx.simTime() - t0 < sec && performance.now() - r0 < 20000) await wait(40); };
      const out = { base: ctx.game.base(), points: 0, floating: [] as number[][], trapped: [] as number[][], worstMove: 99, stalled: false };
      const s0 = ctx.simTime(); await wait(1500);
      if (ctx.simTime() - s0 < 0.05) { out.stalled = true; return out; }   // game paused: nothing to measure
      for (let i = 0, tries = 0; i < n && tries < n * 40; tries++) {
        const x = L.bounds.min.x + rnd() * (L.bounds.max.x - L.bounds.min.x), z = L.bounds.min.z + rnd() * (L.bounds.max.z - L.bounds.min.z);
        if (!nav.isWalkable(x, z)) continue;
        i++; out.points++;
        ctx.player.teleport(x, 0.05, z, rnd() * 6.28);
        await waitSim(0.4);
        if (!ctx.player.grounded) out.floating.push([+x.toFixed(1), +z.toFixed(1), +ctx.player.y.toFixed(2)]);
        let best = 0;
        for (const [mx, my] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
          const px = ctx.player.x, pz = ctx.player.z;
          ctx.input.setMove(Source.Debug, mx, my); await waitSim(0.3); ctx.input.setMove(Source.Debug, 0, 0);
          best = Math.max(best, Math.hypot(ctx.player.x - px, ctx.player.z - pz));
        }
        out.worstMove = Math.min(out.worstMove, +best.toFixed(2));
        if (best < 0.25) out.trapped.push([+x.toFixed(1), +z.toFixed(1)]);
      }
      return out;
    },
    gfx() { return ctx.game.gfx(); },
    /** A blast 12 m in front of the player (no damage), to see the fireball at a given scale. */
    explode(scale = 1) { ctx.game.explode(scale); },
    director() { const d = ctx.game.director; return { wave: d.wave, state: d.state, remaining: d.remaining, t: d.t }; },
    heat() { const h = ctx.game.heat; return { heat: h.heat, tier: h.tier, score: h.score, fury: h.fury, furyActive: h.furyActive, best: h.bestTier }; },
    fillFury() { ctx.game.heat.fury = 100; ctx.game.heat.onFuryReady(); },
    pickCard(i = 0) { const el = document.querySelectorAll('#cards [data-card]')[i] as HTMLElement | undefined; el?.click(); return !!el; },
    upgrade(id: string) { ctx.game.upgrades.apply(id, { mods: ctx.game.mods, arsenal: cb.arsenal, health: cb.health, player: ctx.player, heat: ctx.game.heat, pickups: ctx.game.pickups }); },
    mods() { return { ...ctx.game.mods }; },
    end(victory: boolean) { ctx.game.endMission(victory); },
    menu() { ctx.game.toMenu(); },
    mode() { return ctx.game.mode(); },
    boss() { const b = cb.enemies.boss; return b ? { phase: b.phase, frac: b.phaseFrac, defeated: b.defeated, beam: b.beamWarning, core: b.coreExposed } : null; },
    /** Damages every live boss part (tests phase changes). */
    hurtBoss(amount = 5000) {
      const b = cb.enemies.boss; if (!b) return null;
      for (const part of ['pod0', 'pod1', 'pod2', 'pod3', 'pod4', 'pod5', 'pod6', 'pod7', 'weak']) b.damage(amount, part as never, 'explosion', 0, 0, 1, true);
      cb.enemies.checkDeaths();
      return api.boss();
    },
    unlockSkylance() { cb.arsenal.unlockSkylance(); },
    /** Frags are locked in wave 1 by design (unlocked by a later wave); tests unlock them directly. */
    unlockGrenades() { cb.arsenal.grenadesLocked = false; },
    /** Full magazines and reserves (long test sections empty the rifle). */
    refill() {
      const a = cb.arsenal as unknown as { ammo: Record<string, { mag: number; reserve: number }> };
      for (const w of ['carbine', 'shotgun'] as const) a.ammo[w] = { mag: WEAPONS[w].magazine, reserve: WEAPONS[w].reserve };
      return a.ammo.carbine;
    },
    lockState() { const a = cb.arsenal; return { weapon: a.current, target: a.lockTarget ? (a.lockTarget as unknown as { type: string }).type : null, progress: a.lockProgress, locked: a.locked }; },
    /** Points the view at the nearest aircraft (lock-on tests). */
    aimAtAir() {
      let best: { x: number; y: number; z: number } | null = null, bd = Infinity;
      for (const e of cb.enemies.enemies) if (e.alive && e.air) { const d = Math.hypot(e.x - ctx.player.x, e.z - ctx.player.z); if (d < bd) { bd = d; best = e; } }
      if (!best) return false;
      const p = ctx.player, ey = p.y + p.eye;
      p.yaw = Math.atan2(-(best.x - p.x), -(best.z - p.z));
      p.pitch = Math.atan2(best.y - ey, Math.hypot(best.x - p.x, best.z - p.z));
      return true;
    },
    // co-op handshake without a camera (CI: two pages in one browser)
    async coopHost() { const l = new ctx.game.Link('host'); (api as unknown as { _link: unknown })._link = l; l.onOpen = () => ctx.game.beginCoop(l); return await l.createOffer(); },
    async coopJoin(offer: string) { const l = new ctx.game.Link('join'); l.onOpen = () => ctx.game.beginCoop(l); return await l.acceptOffer(offer); },
    async coopAccept(answer: string) { await ((api as unknown as { _link: { acceptAnswer(a: string): Promise<void> } })._link).acceptAnswer(answer); },
    coopState() {
      const c = ctx.game.coop();
      if (!c) return null;
      return { open: c.link.open, host: c.isHost, rx: { ...c.rx }, tx: { ...c.tx }, partner: { ...c.partner }, puppets: cb.enemies.enemies.filter(e => e.puppet).length, enemies: cb.enemies.enemies.length, alive: cb.enemies.alive };
    },
    /** Kills the player (death screen test). */
    die() { cb.health.god = false; cb.health.damage(99999, ctx.player.x + 1, ctx.player.z); },
    /** Every sound played since the last call (names), for audio isolation tests. */
    takeSounds() { const s = soundLog.slice(); soundLog.length = 0; return s; },
    /** Thin posts in the layout (pillar collision tests). */
    pillars() {
      return ctx.layout.colliders.filter(c => c.kind === 'box' && c.h.x < 0.4 && c.h.z < 0.4 && c.h.y > 1).map(c => ({ id: c.id, x: c.c.x, z: c.c.z, hx: (c as { h: { x: number } }).h.x }));
    },
    /** Camera and weapon positions this frame. */
    view() {
      const r = cb.vm.current?.root;
      return { cx: cb.camera.position.x, cy: cb.camera.position.y, cz: cb.camera.position.z, vx: r?.position.x ?? 0, vy: r?.position.y ?? 0, vz: r?.position.z ?? 0, rx: r?.rotation.x ?? 0, ry: r?.rotation.y ?? 0 };
    },
    /**
     * Walks with the given move axes for `ms`, sampling camera and weapon every rendered frame.
     * Used to measure jitter against walls and pillars.
     */
    async walkSample(x: number, z: number, yaw: number, mx: number, my: number, ms = 2000) {
      ctx.player.teleport(x, 0.05, z, yaw); ctx.player.pitch = 0;
      await wait(400);
      ctx.input.setMove(Source.Debug, mx, my);
      const samples: number[][] = [];
      const t0 = performance.now();
      await new Promise<void>(res => {
        const f = () => {
          const v = api.view();
          samples.push([performance.now() - t0, v.cx, v.cy, v.cz, v.vx, v.vy, v.vz, ctx.player.x, ctx.player.z]);
          if (performance.now() - t0 < ms) requestAnimationFrame(f); else res();
        };
        requestAnimationFrame(f);
      });
      ctx.input.setMove(Source.Debug, 0, 0);
      return samples;
    },
    /**
     * Freezes the view model at a moment of a clip so the hands can be checked against the weapon
     * (screenshots at FOV 60-110 and 4:3-21:9). 'off' resumes normal play.
     */
    grip(pose: GripPose) {
      const vm = cb.vm;
      ctx.input.setButton(Source.Debug, 'ads', pose === 'ads');
      vm.freezeAt = null;
      vm.stop();
      const weapon = cb.arsenal.current;
      if (pose === 'off' || pose === 'hip' || pose === 'ads') { vm.equip(weapon); return; }
      // the four grenade steps from the reference sheet
      const frag: Partial<Record<GripPose, number>> = { g1_ready: 0.26, g2_hook: 0.42, g3_windup: 0.86, g4_release: 0.94 };
      if (frag[pose] !== undefined) {
        vm.equip('frag');
        vm.play('throw');
        vm.freezeAt = frag[pose]!;
        return;
      }
      const shotgun = pose === 'shell' || pose === 'pump';
      const want = shotgun ? 'shotgun' : 'carbine';
      if (weapon !== want) { ctx.input.setButton(Source.Debug, 'swap', true); setTimeout(() => ctx.input.setButton(Source.Debug, 'swap', false), 80); setTimeout(() => api.grip(pose), 900); return; }
      vm.equip(weapon);
      vm.stop();
      const clip = ({ reload: 'reload_tactical', reload_empty: 'reload_empty', shell: 'reload_shell', pump: 'pump' } as Record<string, string>)[pose];
      const at = ({ reload: 0.9, reload_empty: 1.1, shell: 0.3, pump: 0.18 } as Record<string, number>)[pose];
      vm.play(clip);
      vm.freezeAt = at;
    },
    /**
     * Scripted playtest: god mode, enemies spawned near the player a few at a time, the view
     * auto-aims at the nearest visible enemy and fires. Resolves when `target` enemies are dead
     * (or after `timeoutS`) with the count and any console errors.
     */
    async playtest(target = 20, timeoutS = 240): Promise<{ kills: number; seconds: number; errors: string[] }> {
      const startErrors = errors.length;
      const startKills = cb.enemies.kills;
      if (ctx.isPaused()) ctx.startGame();
      cb.health.god = true;
      const types: EnemyType[] = ['trooper', 'rusher', 'trooper', 'pinwheel', 'gunner', 'trooper', 'lobber', 'rusher', 'pinwheel', 'trooper'];
      let ti = 0;
      const t0 = performance.now();
      const gates = ctx.layout.spawnGates;
      let gi = 0;
      const moveToGate = () => {
        const g = gates[gi++ % gates.length];
        // stand 14 m inside the gate on walkable ground, facing it
        for (let d = 14; d > 4; d -= 1) {
          const x = g.pos.x + g.facing.x * d, z = g.pos.z + g.facing.z * d;
          if (ctx.nav.isWalkable(x, z)) { ctx.player.teleport(x, 0.1, z, Math.atan2(g.facing.x, g.facing.z)); return g.id; }
        }
        return g.id;
      };
      let gateId = moveToGate();
      let lastKill = performance.now();
      let prevKills = 0;
      const aimDir = { yaw: 0, pitch: 0 };
      const pts = new AimPoints();
      return new Promise(res => {
        const step = () => {
          const kills = cb.enemies.kills - startKills;
          const secs = (performance.now() - t0) / 1000;
          if (kills >= target || secs > timeoutS) {
            ctx.input.setButton(Source.Debug, 'fire', false);
            cb.health.god = false;
            res({ kills, seconds: Math.round(secs), errors: errors.slice(startErrors) });
            return;
          }
          if (cb.health.dead) cb.restart();
          if (cb.enemies.alive < 3) { cb.enemies.spawn(types[ti++ % types.length], 1, gateId); }
          // aim at the nearest enemy with a clear line
          cb.enemies.aimPoints(pts);
          const p = ctx.player;
          const ey = p.y + p.eye;
          let best: AimPointLite | null = null, bd = Infinity;
          for (let qi = 0; qi < pts.count; qi++) {
            const q = pts.items[qi];
            const dx = q.x - p.x, dy = q.y - ey, dz = q.z - p.z, d = Math.hypot(dx, dy, dz);
            if (d > 60 || d > bd) continue;
            if (cb.physics.rayDistance(p.x, ey, p.z, dx / d, dy / d, dz / d, d - 0.5, p.body, GROUP_WORLD) >= 0) continue;
            best = q; bd = d;
          }
          if (best) {
            aimDir.yaw = Math.atan2(-(best.x - p.x), -(best.z - p.z));
            aimDir.pitch = Math.atan2(best.y - ey, Math.hypot(best.x - p.x, best.z - p.z));
            p.yaw = aimDir.yaw; p.pitch = aimDir.pitch;
            ctx.input.setButton(Source.Debug, 'fire', true);
          } else {
            ctx.input.setButton(Source.Debug, 'fire', false);
          }
          // nothing dying for a while: clear the field (not counted) and move to the next gate
          if (kills > prevKills) { prevKills = kills; lastKill = performance.now(); }
          if (performance.now() - lastKill > 15000) { cb.enemies.clear(); gateId = moveToGate(); lastKill = performance.now(); }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    },
    async bench(settleMs = 1200, sampleMs = 2500): Promise<BenchResult> {
      const views: BenchResult['views'] = [];
      const wasPaused = ctx.isPaused();
      ctx.setPaused(true);
      for (const v of BENCH_VIEWS) {
        ctx.player.teleport(v.x, v.y, v.z, v.yaw);
        ctx.player.pitch = v.pitch;
        await wait(settleMs);
        const frames: number[] = [];
        let dc = 0, tri = 0;
        const t0 = performance.now();
        let last = t0;
        await new Promise<void>(res => {
          const f = (t: number) => {
            frames.push(t - last); last = t;
            const p = ctx.perf();
            dc = Math.max(dc, p.drawCalls); tri = Math.max(tri, p.triangles);
            if (t - t0 < sampleMs) requestAnimationFrame(f); else res();
          };
          requestAnimationFrame(f);
        });
        frames.shift();
        const sorted = [...frames].sort((a, b) => b - a);
        const avg = frames.reduce((a, b) => a + b, 0) / frames.length;
        const low = sorted[Math.max(0, Math.floor(sorted.length * 0.05) - 1)] ?? avg;
        views.push({ name: v.name, fpsAvg: round1(1000 / avg), fpsLow: round1(1000 / low), drawCalls: dc, triangles: tri });
      }
      ctx.setPaused(wasPaused);
      const overall = {
        fpsAvg: round1(views.reduce((a, v) => a + v.fpsAvg, 0) / views.length),
        fpsLow: Math.min(...views.map(v => v.fpsLow)),
        maxDrawCalls: Math.max(...views.map(v => v.drawCalls)),
        maxTriangles: Math.max(...views.map(v => v.triangles)),
      };
      const result: BenchResult = { tier: ctx.tier.tier, ua: navigator.userAgent, views, overall };
      api.lastBench = result;
      try { localStorage.setItem(`gd.bench.${ctx.tier.tier}`, JSON.stringify(result)); } catch { /* ignore */ }
      return result;
    },
  };
  (window as unknown as { __gd: typeof api }).__gd = api;

  // HUD refresh 4x per second (debug only; allocation here is fine)
  let acc = 0;
  const loop = (t: number) => {
    requestAnimationFrame(loop);
    if (t - acc < 250) return;
    acc = t;
    const p = ctx.perf();
    const pl = ctx.player;
    const ls = ctx.env.lightingState;
    hud.textContent =
      `${p.fps.toFixed(0)} fps  ${p.frameMs.toFixed(1)} ms\n` +
      `draw ${p.drawCalls}  tris ${(p.triangles / 1000).toFixed(1)}k\n` +
      `${ctx.tier.tier}  dpr ${p.pixelRatio.toFixed(2)} x${p.renderScale.toFixed(2)}  ${p.width}x${p.height}\n` +
      `pos ${pl.x.toFixed(1)} ${pl.y.toFixed(2)} ${pl.z.toFixed(1)}  v ${Math.hypot(pl.vx, pl.vz).toFixed(1)}\n` +
      `${pl.grounded ? 'GROUND' : 'AIR'}${pl.crouched ? ' CROUCH' : ''}${pl.sliding ? ' SLIDE' : ''}${pl.sprinting ? ' SPRINT' : ''}\n` +
      `light ${ls.current}${ls.t < 1 ? ` → ${ls.target} ${(ls.t * 100).toFixed(0)}%` : ''}`;
  };
  requestAnimationFrame(loop);

  function showText(text: string): void {
    let box = document.getElementById('bench-result');
    if (!box) { box = document.createElement('div'); box.id = 'bench-result'; box.className = 'card'; uiRoot.appendChild(box); }
    box.textContent = text;
    box.style.whiteSpace = 'pre-wrap';
    const close = document.createElement('div');
    close.innerHTML = '<div class="row" style="margin-top:10px"><button class="btn" data-close>Close</button></div>';
    box.appendChild(close);
    close.querySelector('[data-close]')!.addEventListener('click', () => box!.remove());
  }
  function showBench(r: BenchResult): void {
    let box = document.getElementById('bench-result');
    if (!box) { box = document.createElement('div'); box.id = 'bench-result'; box.className = 'card'; uiRoot.appendChild(box); }
    box.innerHTML = `<b>Bench ${r.tier}</b> — avg ${r.overall.fpsAvg} fps, 5% low ${r.overall.fpsLow} fps, max ${r.overall.maxDrawCalls} draws, ${(r.overall.maxTriangles / 1000).toFixed(1)}k tris<br>` +
      r.views.map(v => `${v.name}: ${v.fpsAvg} / ${v.fpsLow} fps, ${v.drawCalls} draws, ${(v.triangles / 1000).toFixed(1)}k`).join('<br>') +
      '<div class="row" style="margin-top:10px"><button class="btn" data-close>Close</button></div>';
    box.querySelector('[data-close]')!.addEventListener('click', () => box!.remove());
  }

  if (new URLSearchParams(location.search).get('bench') === '1' || location.hash === '#bench') {
    ctx.startGame();
    setTimeout(() => void api.bench().then(showBench), 1500);
  }
}

function wait(ms: number): Promise<void> { return new Promise(r => setTimeout(r, ms)); }
function round1(v: number): number { return Math.round(v * 10) / 10; }
