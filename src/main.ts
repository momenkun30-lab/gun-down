// GUN DOWN entry: studio intro, main menu, solo and Wi-Fi co-op missions on Airbase KESTREL
// (10-wave ASSAULT with the SKYBREAKER boss), HEAT / FURY / field upgrades, results.
import { preloadModels, setModelAnisotropy } from './world/models';
import { createSoldierRig } from './enemies/soldier-rig';
import * as THREE from 'three';
import layoutJson from './world/kestrel-layout.json';
import base2Json from './world/base2-layout.json';
import { ARRIVAL, BASE2_CENTER, roadColliders } from './world/base2-src';
import { buildRoadView } from './world/road-view';
import { DriveSequence } from './game/drive';
import { setArena } from './enemies/air';
import type { WorldLayout } from './world/layout-types';
import { loadManifest } from './core/assets';
import { GameLoop } from './core/loop';
import { chooseTier, DynamicResolution, isHigh, isTouchDevice, particleDensity, storeTier, tierSpec, type Tier } from './core/quality';
import { SettingsStore } from './core/settings';
import { installDebug, type PerfSample } from './core/debug';
import { ActionLayer, Source } from './input/actions';
import { KeyboardMouse } from './input/keyboard-mouse';
import { Gamepads } from './input/gamepad';
import { TouchControls } from './input/touch';
import { createPhysics } from './world/physics';
import { NavGrid } from './world/nav';
import { Surfaces } from './world/surfaces';
import { WorldView } from './world/world-view';
import { Environment, LIGHTING_STATES, type LightingName } from './world/environment';
import { Props } from './world/props';
import { Dust } from './fx/dust';
import { DustShafts } from './fx/shafts';
import { Haze } from './fx/haze';
import { hasNativeVoice, primeVoice, speak, spoken as spokenLines } from './audio/voice';
import { Player } from './player/player';
import { CameraRig } from './player/camera-rig';
import { Overlays } from './ui/overlays';
import { Hud } from './ui/hud';
import { detectLang, getLang, onLangChange, setLang, t, type I18nKey } from './ui/i18n';
import { AudioMixer } from './audio/audio';
import { Effects } from './fx/effects';
import { AttackTokens, Feel, HitRegistry, PlayerHealth, type CombatCtx } from './combat/context';
import { Projectiles } from './combat/projectiles';
import { ViewModel } from './combat/viewmodel';
import { Arsenal } from './combat/arsenal';
import { Pickups } from './combat/pickups';
import { ExplosiveProps } from './combat/explosive-props';
import { AimAssist } from './combat/aim-assist';
import { EnemyManager } from './director/enemy-manager';
import { Skirmish } from './director/skirmish';
import { GROUP_WORLD, GROUP_ENEMY, type RayHit } from './world/physics';
import type { Damageable } from './combat/types';
import { WEAPONS } from './combat/weapon-defs';
import { SettingsPanel } from './ui/settings-panel';
import { LocalTarget } from './combat/target';
import { DIFFICULTY } from './game/difficulty';
import { Heat, TIERS } from './game/heat';
import { defaultMods, Upgrades, UPGRADES } from './game/upgrades';
import { Director, WAVES, type WaveDef } from './game/director';
import { StageHud, type Tracked } from './ui/hud3';
import { Cards, CoopScreen, Intro, MainMenu, Results, type RunStats } from './ui/screens';
import { tk } from './ui/i18n';
import { Link, isLinkCode } from './net/link';
import { qrCanvas, Scanner } from './net/qr';
import { Coop } from './net/coop';
import { OnlineRoom, parseRoom, probeRelay, relaySpecs, shareUrl, signalLog, type OnlineStatus } from './net/online';
import { ChatPanel, LobbyScreen, OnlineScreen, onlineError } from './ui/online-ui';
import { buildExpanse, openKestrelGates, openNileGates, EXPANSE_HALF, TOWER_FLOOR, type Expanse } from './world/expanse';
import { Outposts } from './world/outposts';
import { MotorPool } from './game/motor-pool';
import { Battle } from './game/battle';
import { AirWing, type AirInput, type AirKind } from './game/aircraft';
import type { VehicleKind } from './game/vehicle-catalog';
import { decodeConfig, defaultConfig, encodeConfig, type BattleConfig, type BattleMode } from './game/battle-config';
import { BattleSetup } from './ui/battle-setup';
import { TacMap } from './ui/tac-map';
import type { Order } from './game/battle';
import type { SquadSlot } from './game/battle-config';
import { BotTeammate } from './game/bot';
import { HudEditor } from './ui/hud-editor';
import { Music } from './audio/music';
import { SOUNDTRACK_URL } from './assets/audio/soundtrack';
import type { FireEvent } from './game/mounted';
import type { Collider } from './world/layout-types';
import { Enemy } from './enemies/enemy';
import { Armory } from './world/armory';
import { Emplacements, gateSites, kestrelPoints, towerSites } from './game/emplacements';
import { Armor } from './enemies/armor';
import { ArmorSquad } from './game/armor-squad';
import { BAZOOKA } from './combat/weapon-defs';

const layout = layoutJson as unknown as WorldLayout;
/** Forward Base NILE: waves 5-10, reached by the drive after wave 4. */
const layout2 = base2Json as unknown as WorldLayout;
/** Practice ground start: on the road east of KESTREL, looking back west at the truck (75,-14) and the tank (79,16). */
const PRACTICE_SPAWN = { x: 98, y: 0.05, z: 1, yaw: Math.PI / 2 };
/** Battles: the yard between the four warehouses, facing east toward the enemy. */
const BATTLE_SPAWN = { x: -214, y: 0.05, z: 6, yaw: -Math.PI / 2 };
const BATTLE_NAME = { ops: ['MILITARY OPERATIONS', 'عمليات عسكرية'], capture: ['CAPTURE', 'الاستيلاء'], war: ['FULL WAR', 'حرب شاملة'] } as const;
const params = new URLSearchParams(location.search);
// Hosted pages only pass a plain #name: #debug (overlay + __gd) and #bench (benchmark) work there too.
const HASH = location.hash.replace('#', '');
const DEBUG = (params.has('debug') && params.get('debug') !== '0') || HASH === 'debug' || HASH === 'bench';
const FORCE_TOUCH = params.get('touch') === '1';

blockBrowserGestures();

let switchLangRef: (l: 'ar' | 'en') => void = () => {};

async function boot(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const uiRoot = document.getElementById('ui-root')!;
  const settings = new SettingsStore();
  setLang(detectLang(settings.value.lang));
  const modelsReady = preloadModels(); // GLB soldier and hands parse while the engine boots
  const overlays = new Overlays(uiRoot);
  document.getElementById('preload')?.remove();
  const touchMode = FORCE_TOUCH || isTouchDevice();
  document.body.classList.toggle('touch', touchMode);

  const { tier: tierName } = chooseTier(params);
  const tier = tierSpec(tierName, touchMode);
  overlays.progress(0.1, t('boot.engine'));

  // ---------------------------------------------------------------- renderer
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: tier.antialias, powerPreference: 'high-performance', stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = tier.shadowMapSize > 0;
  renderer.shadowMap.type = isHigh(tier.tier) ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  renderer.info.autoReset = false; // two passes per frame (world + view model); reset manually
  const baseDpr = Math.min(window.devicePixelRatio || 1, tier.maxDpr);
  const dynres = new DynamicResolution(touchMode ? 1000 / 45 : 1000 / 58);
  const applySize = () => {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setPixelRatio(baseDpr * dynres.scale);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    vmRef?.setAspect(w / h);
  };
  let vmRef: ViewModel | null = null;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(settings.value.fov, window.innerWidth / window.innerHeight, 0.1, tier.farDistance);
  scene.add(camera);
  applySize();

  // ---------------------------------------------------------------- world
  overlays.progress(0.25, t('boot.loading'));
  const manifest = await loadManifest();
  overlays.progress(0.4, t('boot.physics'));
  const physics = await createPhysics(layout);
  overlays.progress(0.55, t('boot.world'));
  const surfaces = new Surfaces(manifest, tier, renderer.capabilities.getMaxAnisotropy());
  const shadows = tier.shadowMapSize > 0;
  const world = new WorldView(layout, surfaces, shadows);
  scene.add(world.root);
  const env = new Environment(scene, renderer, tier, manifest, world.searchlights);
  env.bindRunwayLights(world.runwayLights.material as THREE.MeshBasicMaterial);
  const startLight = (params.get('light') as LightingName | null) ?? (DEBUG ? 'afternoon' : 'dusk');
  env.setLightingState(LIGHTING_STATES.includes(startLight) ? startLight : 'afternoon', 0);
  const props = new Props(layout, manifest, tier, world, shadows);
  scene.add(props.root);
  const nav = new NavGrid(layout, layout.colliders, 0.4);
  // ---------------------------------------------------------------- base 2 and the road (same physics world, own nav grid)
  physics.addWorldColliders([...layout2.colliders, ...roadColliders()]);
  const world2 = new WorldView(layout2, surfaces, shadows, false);
  world2.root.visible = false;
  scene.add(world2.root);
  const roadView = buildRoadView(surfaces, shadows);
  scene.add(roadView);
  const nav2 = new NavGrid(layout2, layout2.colliders, 0.4);
  /** 1 = KESTREL (waves 1-4), 2 = NILE (waves 5-10). */
  let base: 1 | 2 = 1;
  const dust = new Dust(tier.dustCount, renderer.getPixelRatio());
  scene.add(dust.points);
  const shafts = new DustShafts();
  scene.add(shafts.group);
  // ULTRA: volumetric dust sheets and open-air sun shafts around the camera
  const haze = tier.haze ? new Haze() : null;
  if (haze) scene.add(haze.group);

  // ---------------------------------------------------------------- player + input
  overlays.progress(0.7, t('boot.weapons'));
  await modelsReady;
  const input = new ActionLayer();
  const player = new Player(physics, input, settings, layout.playerSpawn.pos, layout.playerSpawn.yaw);
  const rig = new CameraRig(camera, player, settings);
  const kbm = new KeyboardMouse(input, canvas, settings);
  const pads = new Gamepads(input, settings);
  const touch = new TouchControls(input, uiRoot, settings);
  touch.setEnabled(touchMode);
  const panel = new SettingsPanel(uiRoot, settings, tier.tier);
  const hudEditor = new HudEditor(uiRoot, touch);
  panel.onCustomize = () => { panel.close(); hudEditor.open(); };
  hudEditor.onClose = () => panel.open();
  const music = new Music(settings, SOUNDTRACK_URL);

  // ---------------------------------------------------------------- error banner
  const seenErrors = new Set<string>();
  const errBox = document.createElement('div');
  errBox.id = 'error-banner';
  uiRoot.appendChild(errBox);
  errBox.addEventListener('pointerdown', e => { e.stopPropagation(); errBox.style.display = 'none'; });
  const showError = (e: unknown) => {
    const err = e instanceof Error ? e : new Error(String(e));
    const key = err.message;
    if (seenErrors.has(key)) return;
    seenErrors.add(key);
    console.error(err);
    const line = (err.stack ?? '').split('\n').slice(1, 3).map(l => l.trim()).join(' | ');
    errBox.textContent = `GUN DOWN error (tap to hide, screenshot please): ${err.message} ${line}`;
    errBox.style.display = 'block';
  };
  window.addEventListener('error', e => showError(e.error ?? e.message));
  window.addEventListener('unhandledrejection', e => showError(e.reason));

  // ---------------------------------------------------------------- combat
  overlays.progress(0.82, t('boot.weapons'));
  const audio = new AudioMixer(isHigh(tier.tier));
  const fx = new Effects(shadows);
  // graphics tier: particle density and texture filtering on the imported models
  fx.setDetail(particleDensity(tier.tier));
  setModelAnisotropy(tier.tier === 'ULTRA' ? renderer.capabilities.getMaxAnisotropy() : tier.tier === 'HIGH' ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : tier.tier === 'MEDIUM' ? 4 : 1);
  scene.add(fx.root);
  // shell casings land silently: nothing plays alongside a shot but the shot itself
  const hud = new Hud(uiRoot);
  const feel = new Feel(settings);
  const targets = new Set<Damageable>();
  const soldierCap = tier.tier === 'LOW' ? 6 : tier.tier === 'MEDIUM' ? 8 : 12;
  const ctx = {
    physics, player, fx, audio, nav, layout, settings, camera, scene, feel, targets,
    hits: new HitRegistry(), tokens: new AttackTokens(3), time: 0, shadows: shadows && isHigh(tier.tier), tierSoldierCap: soldierCap,
    mods: defaultMods(), difficulty: DIFFICULTY[settings.value.difficulty], enemyTimeScale: 1, players: [], visualOnly: false,
  } as unknown as CombatCtx;
  const mods = ctx.mods;
  const health = new PlayerHealth({
    onDamage(amount, fromX, fromZ, broke) {
      const dx = fromX - player.x, dz = fromZ - player.z;
      const fwdX = -Math.sin(player.yaw), fwdZ = -Math.cos(player.yaw), rX = Math.cos(player.yaw), rZ = -Math.sin(player.yaw);
      hud.damage(Math.atan2(dx * rX + dz * rZ, dx * fwdX + dz * fwdZ), amount);
      audio.play('hurt', 'ui', Math.min(1, 0.4 + amount / 30));
      feel.vibrate(Math.min(120, 30 + amount * 3), 0.5);
      feel.addShake(Math.min(0.5, amount / 60));
      if (broke) { hud.flashArmourBreak(); hud.alert('alert.armour'); audio.play('armour_break', 'ui', 0.8); }
    },
    onDeath() {
      player.frozen = true;
      touch.releaseAll();
      if (document.pointerLockElement) document.exitPointerLock();
      feel.vibrate(300, 1);
      // battles: back at the base after 4 s while lives remain
      if (battle.active && mode !== 'menu') {
        if (battle.playerDied()) {
          respawnAt = 4;
          stageHud.showBanner(getLang() === 'ar' ? 'سقطت!' : 'YOU WENT DOWN', getLang() === 'ar' ? 'العودة للقاعدة بعد ٤ ثوانٍ' : 'Back at the base in 4 s', battle.mode === 'war' ? '' : (getLang() === 'ar' ? `الأرواح الباقية: ${battle.playerLives}` : `Lives left: ${battle.playerLives}`), 3.5, true);
        } else if (mode === 'client') hud.setDead(true, enemies.kills);
        else setTimeout(() => { if (health.dead) endMission(false); }, 1400);
        return;
      }
      // solo: mission failed (results after a beat); test range: the old death screen
      if (mode === 'menu' || !director.enabled) hud.setDead(true, enemies.kills);
      else setTimeout(() => { if (health.dead) endMission(false); }, 1400);
    },
    onSecondWind() { hud.alert('alert.armour'); stageHud.showBanner('SECOND WIND', '+50', '', 1.6); audio.play('revive', 'ui', 1); },
  });
  ctx.health = health;
  const localTarget = new LocalTarget(player, health);
  ctx.players.push(localTarget);
  const proj = new Projectiles(ctx);
  ctx.proj = proj;
  scene.add(proj.root);
  const vm = new ViewModel();
  vmRef = vm;
  vm.setAspect(window.innerWidth / window.innerHeight);
  vm.calm = settings.value.reduceCameraMotion;
  settings.onChange(v => { vm.calm = v.reduceCameraMotion; });
  const enemies = new EnemyManager(ctx);
  // enemies hold the base in normal play; the debug test range starts empty (toggle in the debug tools)
  const skirmish = new Skirmish(enemies, layout, player, soldierCap);
  skirmish.enabled = !DEBUG;
  ctx.noise = (x, z, r) => enemies.noise(x, z, r);
  ctx.onKill = (target, crit, kind) => {
    const e = target as unknown as Enemy;
    if (e.type) heat.kill(e.type, ctx.time, { crit, air: e.air, explosive: kind === 'explosion' }, tk);
    audio.play('kill', 'ui', 0.4);
    feel.stop(55);
    feel.vibrate(35, 0.6);
    if (kind === 'explosion') hud.hit('kill');
    hud.alert('alert.kill');
  };
  const eyeRay = new THREE.Vector3();
  const sunV = new THREE.Vector3();
  ctx.explode = (x, y, z, radius, damage, fromPlayer, scale = 1) => {
    fx.explosion(x, y, z, scale);
    // scaled blasts: grenade-size, small, or the large missile / shell / crash boom
    audio.play(scale >= 1.45 ? 'explosion_big' : scale >= 0.95 ? 'grenade_blast' : 'explosion_small', 'world', Math.min(1, 0.7 + scale * 0.3), scale > 2.4 ? 0.85 : 1, x, y, z);
    // enemies and the explosive props (barrels, the fuel tanker, the armory door)
    for (const t of [...targets, ...enemies.enemies]) {
      if (!t.alive) continue;
      if (!fromPlayer && t.team === 'enemy') continue;   // enemy shells and grenades spare their own side
      const dx = t.px - x, dy = t.py - y, dz = t.pz - z;
      const d = Math.max(0, Math.hypot(dx, dy, dz) - t.radius * 0.5);
      if (d > radius) continue;
      let f = 1 - d / radius;
      const l = Math.hypot(dx, dy, dz) || 1;
      if (physics.rayDistance(x, y + 0.3, z, dx / l, (dy - 0.3) / l, dz / l, Math.max(0, l - t.radius), undefined, GROUP_WORLD) >= 0) f *= 0.35;
      const r = t.damage(damage * f, 'body', 'explosion', dx / l, dy / l, dz / l, fromPlayer);
      if (r.killed && fromPlayer && t.team === 'enemy') ctx.onKill(t, false, 'explosion');
    }
    for (const tp of ctx.players) {
      if (tp.dead || (fromPlayer && coop)) continue; // co-op: no friendly fire
      const qx = tp.x - x, qy = tp.y + 1 - y, qz = tp.z - z, qd = Math.hypot(qx, qy, qz);
      if (qd >= radius) continue;
      let f = 1 - qd / radius;
      eyeRay.set(qx / qd, qy / qd, qz / qd);
      if (physics.rayDistance(x, y + 0.2, z, eyeRay.x, eyeRay.y, eyeRay.z, qd - 0.4, undefined, GROUP_WORLD) >= 0) f *= 0.3;
      tp.damage(damage * f * (fromPlayer ? 0.6 : 0.85 * ctx.difficulty.dmg), x, z);
    }
    blastFeel(x, y, z, radius, scale);
    enemies.noise(x, z, 50);
    enemies.checkDeaths();
  };
  /** Camera shake, directional jolt and vibration for a blast near this player. */
  const blastFeel = (x: number, y: number, z: number, radius: number, scale: number) => {
    const pd = Math.hypot(player.x - x, player.y + 1 - y, player.z - z);
    const near = Math.max(0, 1 - pd / (radius * 5)) * Math.min(1, scale * 0.7);
    feel.addShake(near);
    if (near > 0.02 && pd > 0.01) {
      // directional jolt: the view is thrown away from the blast
      const fX = -Math.sin(player.yaw), fZ = -Math.cos(player.yaw), rX = Math.cos(player.yaw), rZ = -Math.sin(player.yaw);
      const bx = (x - player.x) / Math.max(0.01, Math.hypot(x - player.x, z - player.z)), bz = (z - player.z) / Math.max(0.01, Math.hypot(x - player.x, z - player.z));
      rig.jolt(bx * rX + bz * rZ, bx * fX + bz * fZ, Math.min(0.12, near * 0.14));
    }
    if (pd < radius * 3) feel.vibrate(80, 0.8);
  };
  const realExplode = ctx.explode;
  // co-op client: explosions are the host's (replayed through the effect stream)
  ctx.explode = (...a) => { if (!ctx.visualOnly) realExplode(...a); };
  const arsenal = new Arsenal(ctx, vm, input, proj, {
    hitMarker(kind) {
      hud.hit(kind);
      if (kind === 'kill') { enemies.checkDeaths(); }
      if (kind === 'crit' && performance.now() - lastCritAlert > 1200) { lastCritAlert = performance.now(); hud.alert('alert.crit'); }
    },
    ammo() { const a = arsenal.ammo[arsenal.current]; hud.setAmmo(WEAPONS[arsenal.current].name, a.mag, a.reserve, arsenal.grenades); },
  });
  hud.setAmmo(WEAPONS.carbine.name, WEAPONS.carbine.magazine, WEAPONS.carbine.reserve, arsenal.grenades);
  const pickups = new Pickups(ctx, () => arsenal.ammoFraction());
  pickups.onPickup = kind => {
    if (kind === 'ammo') arsenal.addAmmo();
    if (kind === 'skylance') { arsenal.unlockSkylance(); stageHud.showBanner('SKYLANCE', t('wave.skylanceGot'), '', 3.5); }
  };
  scene.add(pickups.root);
  enemies.onDeath = e => {
    const soldier = e.type === 'trooper' || e.type === 'rusher' || e.type === 'gunner';
    pickups.maybeDrop(e.x, e.z, e.type === 'bulwark' ? 1 : soldier ? 0.55 : 0.4, e.type === 'bulwark' ? 2 : 1);
  };
  const explosiveProps = new ExplosiveProps(ctx, world);
  const assist = new AimAssist(physics);

  // ---------------------------------------------------------------- stage 3: game systems
  const heat = new Heat();
  const upgrades = new Upgrades();
  const director = new Director(enemies, layout, () => ctx.players, () => ctx.difficulty);
  /** Moves the battle to a base: layout, nav grid, director gates, airspace, what is drawn. */
  const setBase = (b: 1 | 2) => {
    base = b;
    ctx.layout = b === 1 ? layout : layout2;
    ctx.nav = b === 1 ? nav : nav2;
    director.setLayout(ctx.layout);
    if (b === 1) setArena(0, 0); else setArena(BASE2_CENTER.x, BASE2_CENTER.z);
    // base 1's world stays: it owns the shared desert floor and hills, and is visible down the road
    world.root.visible = true; props.root.visible = b === 1;
    world2.root.visible = b === 2;
  };
  director.enabled = false;
  const stageHud = new StageHud(hud.el);
  // battle box: objective, zones, clock, forces (battles on the large map)
  const battleHud = document.createElement('div');
  battleHud.id = 'battle-hud'; battleHud.className = 'hidden';
  hud.el.appendChild(battleHud);
  let battleHudT = 0, battleHudHtml = '';
  const battleHudUpdate = () => {
    const st = battle.status(), ar = getLang() === 'ar';
    const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
    const focus = st.objective.match(/ZONE ([A-E])/)?.[1] ?? '';
    const zones = st.zones.length ? `<div class="bh-zones" dir="ltr">${st.zones.map(z => `<i class="bh-z ${z.owner}${z.id === focus ? ' focus' : ''}">${z.id}</i>`).join('')}</div>` : '';
    const parts = [
      `<span class="a">${ar ? 'جنودنا' : 'Allies'} ${st.allies}${st.allyPool > 0 ? ` +${st.allyPool}` : ''}</span>`,
      `<span class="e">${ar ? 'قتلى العدو' : 'Enemy down'} ${st.killed}/${st.enemies}</span>`,
      st.mode === 'war' ? `<span class="t" dir="ltr">${mmss(st.timeLeft)}</span>` : `<span>${ar ? 'الأرواح' : 'Lives'} ${Math.max(0, st.lives)}</span>`,
    ];
    const html = `<div class="bh-obj">${ar ? st.objectiveAr : st.objective}</div>${zones}<div class="bh-line">${parts.join('')}</div>`;
    if (html !== battleHudHtml) { battleHudHtml = html; battleHud.innerHTML = html; }
  };
  const menu = new MainMenu(uiRoot);
  const coopScreen = new CoopScreen(uiRoot);
  const cards = new Cards(uiRoot);
  const results = new Results(uiRoot);
  type Mode = 'menu' | 'solo' | 'host' | 'client';
  let mode: Mode = 'menu';
  let coop: Coop | null = null;
  let missionTime = 0;
  let ended = false;
  let slowmo = 0;
  let hostPicked = true, clientPicked = true;
  const scanner = new Scanner();
  arsenal.lockables = () => enemies.enemies as unknown as Iterable<Enemy & { lockHit: boolean }>;

  const furyBase = { fireRate: 1 };
  heat.onFury = on => {
    if (on) {
      furyBase.fireRate = mods.fireRate;
      mods.fireRate *= 1.5; mods.infiniteMag = true;
      if (!ctx.visualOnly) ctx.enemyTimeScale = 0.4;
      audio.play('fury', 'ui', 1);
      stageHud.showBanner('', 'FURY', '', 1.4, true);
      feel.vibrate(120, 1);
    } else {
      mods.fireRate = furyBase.fireRate; mods.infiniteMag = false;
      ctx.enemyTimeScale = 1;
    }
  };
  heat.onTier = (tier, up) => { if (up && tier > 0) { audio.play('stinger', 'ui', 0.7, 0.8 + tier * 0.1); stageHud.showBanner('HEAT', getLang() === 'ar' ? TIERS[tier].ar : TIERS[tier].name, `×${TIERS[tier].mul}`, 1.4); } };
  heat.onFuryReady = () => { audio.play('stinger', 'ui', 0.6, 1.4); hud.alert('hud.furyReady'); };
  const activateFury = () => {
    if (mode === 'menu' || health.dead || health.downed) return;
    if (mode === 'client') coop?.requestFury(); else heat.activateFury();
  };
  stageHud.onFuryTap = activateFury;

  enemies.onAir = (e, locked) => {
    if (mode === 'client') return;
    if (locked) heat.add(e.type === 'javelin' ? 600 : 120, tk('heat.lock'));
  };
  enemies.onSpawn = e => {
    if (e.type === 'javelin') hud.alert('alert.javelin', true);
    if (e.type === 'mule') hud.alert('alert.mule');
  };
  enemies.onPhase = p => { bossPhase(p); coop?.sendBossPhase(p); };
  enemies.onBossDefeated = () => {
    stageHud.showBanner('', t('boss.down'), '', 4);
    heat.add(1000, tk('kill.skybreaker'));
    slowmo = 3.2;
    loop.timeScale = 0.3;
    setTimeout(() => { director.state = 'victory'; endMission(true); }, 5200);
  };

  const bossPhase = (p: 1 | 2 | 3) => {
    stageHud.showBanner(t('boss.name'), `${t('boss.phase')} ${p}`, p === 3 ? t('boss.beam') : '', 3, p === 3);
    if (p === 3) env.stormTarget = 1;
  };

  const waveName = (w: WaveDef) => getLang() === 'ar' ? w.ar : w.name;
  /** Wave start on this phone: banner, lighting, unlocks (host: from the director; client: from the host). */
  const onWaveStartLocal = (w: WaveDef, crate: [number, number] | null) => {
    let extra = '';
    if (w.unlock === 'grenades') { arsenal.grenadesLocked = false; arsenal.restockGrenades(); }
    if (w.unlock === 'skylance' && crate) { pickups.dropCrate(crate[0], crate[1]); extra = t('wave.skylanceDrop'); }
    if (w.boss) { env.stormTarget = 0; }
    stageHud.showBanner(`${t('wave.label')} ${w.n}`, waveName(w), extra, 3.4, !!w.boss);
    audio.play(w.boss ? 'boss_horn' : 'wave_start', 'ui', 0.8);
    env.setLightingState(w.light, 5);
  };
  const onWaveClearedLocal = (w: WaveDef) => {
    health.heal(25, 0);
    if (health.downed) { health.revive(30); player.frozen = false; }
    arsenal.restockGrenades(upgrades.grenadeRestock);
    stageHud.showBanner(t('wave.cleared'), waveName(w), t('wave.health'), 2.4);
    audio.play('wave_clear', 'ui', 0.8);
  };
  const openCards = () => {
    const choices = upgrades.draw(3);
    if (!choices.length) { if (mode === 'client') coop?.sendPicked(); else hostPicked = true; return; }
    if (document.pointerLockElement) document.exitPointerLock();
    touch.releaseAll();
    // solo: the battle pauses while choosing; co-op keeps the shared world running
    if (mode === 'solo') setPaused(true);
    cards.open(choices);
  };
  cards.onPick = id => {
    upgrades.apply(id, { mods, arsenal, health, player, heat, pickups });
    audio.play('card', 'ui', 0.8);
    if (mode === 'client') { coop?.sendPicked(); return; }
    hostPicked = true;
    if (mode === 'solo') setPaused(false);
    if (!touchMode && !DEBUG) kbm.requestLock();
  };

  director.onWaveStart = w => {
    let crate: [number, number] | null = null;
    if (w.unlock === 'skylance') {
      // the supply drop lands at the drop point nearest the players (at least 8 m away)
      let best = layout.supplyDrops[0], bd = Infinity;
      for (const d of layout.supplyDrops) { const dist = Math.hypot(d.pos.x - player.x, d.pos.z - player.z); if (dist > 8 && dist < bd) { bd = dist; best = d; } }
      crate = [best.pos.x, best.pos.z];
    }
    onWaveStartLocal(w, crate);
    coop?.sendWave(w.n, 'start', crate);
  };
  director.onWaveCleared = w => {
    onWaveClearedLocal(w);
    heat.add(120 * w.n, tk('heat.wave'));
    coop?.sendWave(w.n, 'cleared', null);
    hostPicked = false; clientPicked = !coop;
    setTimeout(() => { if (mode === 'solo' || mode === 'host') { openCards(); coop?.sendCards(); } }, 2200);
  };

  /** Starts a mission: solo, or as the co-op host / client. */
  const startMission = (m: 'solo' | 'host' | 'client', diff = settings.value.difficulty) => {
    mode = m;
    missionRun++;
    if (emps.mine && player.riding) player.unride(player.x, player.z);
    emps.reset();
    buildEmps();
    ctx.difficulty = DIFFICULTY[diff];
    resetGame();
    Object.assign(mods, defaultMods());
    upgrades.reset();
    heat.reset();
    ctx.enemyTimeScale = 1; loop.timeScale = 1; slowmo = 0;
    env.stormTarget = 0; env.setLightingState('afternoon', 0);
    // grenades are in hand from the start in every mode (they used to unlock on wave 2)
    arsenal.grenadesLocked = false;
    missionTime = 0; ended = false;
    hostPicked = clientPicked = true;
    ctx.visualOnly = m === 'client';
    enemies.puppets = m === 'client';
    skirmish.enabled = false;
    director.reset();
    battle.stop();
    // a battle on the large map (set up before the start; the guest gets it in the start message)
    const bat = battleCfg && battleCfg.map === 'large' ? battleCfg : null;
    if (bat) practice = false;
    // the practice ground is free roam on the online map: no enemy waves
    const calm = m === 'solo' && practice;
    director.enabled = m !== 'client' && !calm && !bat;
    if (m !== 'client' && !calm && !bat) director.begin(1);
    if (m === 'host') coop?.sendStart(diff, bat ? encodeConfig(bat) : null);
    // battles: a death means a respawn at the base, not a downed state
    health.onDown = coop && !bat ? () => !coop!.partner.dead && !coop!.partner.downed && coop!.link.open : null;
    playerMedic = false; respawnAt = 0;
    realistic = false; applyRealism();
    menu.close(); coopScreen.close(); results.close(); cards.close(); lobby.close(); onlineScreen.close();
    if (m === 'solo') { online = practice; if (coop) { coop.dispose(); coop = null; } }
    if (bat) online = true;
    applyOnline(online);
    showGameChat(!!coop);
    motorPool.weapons.mirrored = !!coop;
    music.setDuck(0.45);
    bot.enabled = m === 'solo' && botWanted;
    const sp = calm ? PRACTICE_SPAWN : bat ? BATTLE_SPAWN : { x: layout.playerSpawn.pos.x, y: layout.playerSpawn.pos.y, z: layout.playerSpawn.pos.z, yaw: layout.playerSpawn.yaw };
    if (bot.enabled) bot.spawn(sp.x, sp.y, sp.z + (calm ? 3 : 0), sp.yaw); else bot.hide();
    if (calm) motorPool.home();
    if (online) {
      armory.reset();
      outposts.reset();
      // the host (or a solo player) runs the roaming armour; the guest gets puppets
      if (m !== 'client') armorSquad.start(calm); else armorSquad.stop();
    }
    startGame();
    // practice: straight onto the big map, standing in front of the combat vehicle and the tank
    if (calm) player.teleport(sp.x, sp.y, sp.z, sp.yaw);
    // the guest starts two metres to the side of the host, not inside them
    if (m === 'client') player.teleport(sp.x + 2.2, sp.y, sp.z, sp.yaw);
    else if (bat) player.teleport(sp.x, sp.y, sp.z, sp.yaw);
    battleHud.classList.toggle('hidden', !bat);
    if (bat) {
      const ar = getLang() === 'ar';
      stageHud.showBanner(ar ? BATTLE_NAME[bat.mode][1] : BATTLE_NAME[bat.mode][0], ar ? 'المعركة بدأت' : 'BATTLE STARTS', ar ? 'المستودعات مفتوحة · المركبات جاهزة' : 'Warehouses open · vehicles ready', 3.2);
      // the warehouses' models (and their vehicles) first: the AI crews take those vehicles
      void outposts.load().then(() => {
        if (mode !== m || battleCfg !== bat || ended) return;
        for (const w of outposts.warehouses) if (!w.broken) w.setNet(0, true);
        battle.start(bat, m === 'client');
        realistic = !!bat.realistic; applyRealism();
        if (realistic && battle.mode !== 'war') battle.playerLives = 3;
        applyRole(bat, m === 'client' ? 'p2' : 'p1');
        sideLabels(); radioReadyAt = 0;
        side.querySelector('.bs-cmd')!.classList.add('pulse');
      });
    }
  };
  /** The player's own role from the setup screen. */
  const applyRole = (c: BattleConfig, who: 'p1' | 'p2') => {
    const me = c.squad.find(s => s.who === who);
    if (!me) return;
    if (me.role === 'gunner') { arsenal.unlockLmg(); vm.refreshGlbSlots(); }
    if (me.role === 'rpg') { arsenal.unlockBazooka(); vm.refreshGlbSlots(); }
    playerMedic = me.role === 'medic';
    if (me.role === 'driver' && me.vehicle) {
      // straight to the driver's door of that vehicle
      let best: (typeof motorPool.vehicles)[number] | null = null, bd = Infinity;
      for (const v of motorPool.vehicles) { if (v.kind !== me.vehicle || motorPool.ai.has(v.id)) continue; const d = Math.hypot(v.x - player.x, v.z - player.z); if (d < bd) { bd = d; best = v; } }
      if (best) { const e = best.exitPoint('driver'); player.teleport(e.x, 0.05, e.z, player.yaw); }
    }
  };
  /** Realistic mode (a battle option): deadlier rounds both ways, no crosshair or aim assist, 3 lives. */
  let realistic = false;
  const applyRealism = () => {
    health.takenMul = realistic ? 2 : 1;
    Enemy.lethality = realistic ? 1.8 : 1;
    document.body.classList.toggle('realistic', realistic);
    hud.el.classList.toggle('realistic', realistic);
  };
  /** Medic: health comes back slowly. Respawn: seconds left (0 = none pending). */
  let playerMedic = false;
  let respawnAt = 0;
  const respawn = () => {
    respawnAt = 0;
    if (!battle.active || mode === 'menu' || ended) return;
    health.reset();
    applyRealism();
    player.frozen = false;
    hud.setDead(false);
    if (air.mine) air.leaveNow();
    if (player.riding && !motorPool.mine && !emps.mine) { player.unride(BATTLE_SPAWN.x, BATTLE_SPAWN.z); touch.setDriving(false); }
    arsenal.addAmmo(); arsenal.addAmmo();
    const off = mode === 'client' ? 2.5 : -2.5;
    player.teleport(BATTLE_SPAWN.x, BATTLE_SPAWN.y, BATTLE_SPAWN.z + off + (Math.random() - 0.5) * 3, BATTLE_SPAWN.yaw);
    audio.play('revive', 'ui', 0.8);
  };

  /** The battle's own line on the results screen. */
  const battleResult = (): RunStats['battle'] => {
    if (!battle.active || !battle.cfg) return undefined;
    const ar = getLang() === 'ar', st = battle.status(), m = battle.cfg.mode;
    const mode = ar ? BATTLE_NAME[m][1] : BATTLE_NAME[m][0];
    const down: [string, string] = [ar ? 'قتلى العدو' : 'Enemy down', `${st.killed} / ${st.enemies}`];
    if (m === 'ops') return { mode, rows: [[ar ? 'المواقع المدمّرة' : 'Outposts destroyed', `${6 - st.outposts} / 6`], down] };
    const ours = st.zones.filter(z => z.owner === 'ally').length;
    return { mode, rows: [[ar ? 'المناطق' : 'Zones held', `${ours} / 5`], down] };
  };
  /** Results screen (victory or defeat); the co-op host tells the partner. */
  const endMission = (victory: boolean) => {
    if (ended || mode === 'menu') return;
    ended = true;
    director.enabled = false;
    loop.timeScale = 1;
    const shared = { wave: director.wave, kills: enemies.kills, air: enemies.airKills, bestTier: heat.bestTier, time: missionTime, score: heat.score };
    if (mode === 'host') coop?.sendEnd(victory, shared);
    showResults(victory, shared);
  };
  const showResults = (victory: boolean, s: { wave: number; kills: number; air: number; bestTier: number; time: number; score: number }) => {
    ended = true;
    const stats: RunStats = { victory, ...s, shots: arsenal.shotsFired, hits: arsenal.shotsHit, crits: arsenal.critHits, battle: battleResult() };
    if (document.pointerLockElement) document.exitPointerLock();
    touch.releaseAll();
    hud.setDead(false);
    setPaused(true);
    results.open(stats);
  };

  /** Back to the main menu: everything stops and clears. */
  const toMenu = (tellPartner = true) => {
    if (tellPartner && mode === 'host') coop?.sendMenu();
    mode = 'menu';
    director.enabled = false; director.reset();
    battle.stop(); battleCfg = null; battleHud.classList.add('hidden'); respawnAt = 0;
    realistic = false; applyRealism();
    if (tacMap.isOpen) tacMap.close();
    if (battleSetup.isOpen && battleSetup.commandMode) { battleSetup.close(); battleSetup.onCommandClose(); }
    side.classList.add('hidden'); miniBox.classList.add('hidden');
    enemies.clear(); proj.clear(); pickups.clear(); fx.clear();
    emps.reset();
    if (player.riding) player.unride(layout.playerSpawn.pos.x, layout.playerSpawn.pos.z);
    drive.reset(); touch.setDriving(false); setBase(1);
    loop.timeScale = 1; ctx.enemyTimeScale = 1; env.stormTarget = 0;
    if (!DEBUG) env.setLightingState('dusk', 2);
    music.setDuck(1);
    ctx.visualOnly = false; enemies.puppets = false;
    if (coop) { coop.dispose(); coop = null; }
    room?.close(); room = null;
    online = false; practice = false; practiceCard.classList.add('hidden'); applyOnline(false); showGameChat(false); bot.hide(); gameChat.clear(); lobby.chat.clear(); lobby.close();
    health.onDown = null;
    results.close(); cards.close(); coopScreen.close();
    overlays.hide(overlays.pause);
    hud.setDead(false);
    started = false;
    setPaused(true);
    if (document.pointerLockElement) document.exitPointerLock();
    menu.open();
  };
  results.onRestart = () => {
    if (mode === 'client') return; // the host restarts for both
    startMission(mode === 'host' ? 'host' : 'solo');
  };
  results.onMenu = () => toMenu();

  // ---- menu
  menu.show(settings.value.difficulty, settings.value.fpsCap);
  // Solo (and the co-op host): the battle setup first (small base = the campaign)
  const battleSetup = new BattleSetup(uiRoot);
  let setupFrom: 'menu' | 'coop' | 'lobby' = 'menu';
  const openSetup = (from: 'menu' | 'coop' | 'lobby') => {
    setupFrom = from;
    menu.close(); coopScreen.close(); lobby.close();
    battleSetup.open(from !== 'menu');
  };
  battleSetup.onBack = () => { battleSetup.close(); if (setupFrom === 'menu') menu.open(); else if (setupFrom === 'coop') coopScreen.open(); else lobby.open(true, ''); };
  // ---- in a battle: the radio (tactical map → airstrike) and the Command screen, pinned to the screen's edge
  const side = document.createElement('div');
  side.id = 'battle-side'; side.className = 'hidden';
  side.innerHTML = `<button class="bs-radio" data-act="radio"><span class="ic">📻</span><b></b></button><button class="bs-cmd hidden" data-act="cmd"><span class="ic">🎖️</span><b></b></button>`;
  uiRoot.appendChild(side);
  const sideLabels = () => {
    const ar = getLang() === 'ar';
    side.querySelector('.bs-radio b')!.textContent = ar ? 'لاسلكي' : 'RADIO';
    side.querySelector('.bs-cmd b')!.textContent = ar ? 'القيادة' : 'COMMAND';
  };
  sideLabels();
  side.addEventListener('pointerdown', e => e.stopPropagation());
  const tacMap = new TacMap(uiRoot);
  const miniBox = tacMap.attachMini(uiRoot, () => openRadio());
  const RADIO_CD = 20;
  let radioReadyAt = 0, radioCalls = 0;
  /** Opening the map or the Command screen frees the mouse and freezes the soldier, without pausing the battle. */
  let overlayHeld = false;
  const holdForOverlay = (on: boolean) => {
    if (on) {
      if (document.pointerLockElement) { chatUnlock = true; document.exitPointerLock(); }
      touch.releaseAll(); input.releaseSource(Source.KeyboardMouse);
      if (!pausedOverlayOnly) { pausedOverlayOnly = true; overlayHeld = true; }
    } else if (overlayHeld) { overlayHeld = false; pausedOverlayOnly = false; input.consumeEdges(); }
  };
  const openRadio = () => {
    if (!started || ended || !onlineOn || tacMap.isOpen || battleSetup.isOpen) return;
    holdForOverlay(true);
    audio.play('bolt', 'ui', 0.5, 1.6);
    tacMap.open();
  };
  tacMap.onClose = () => holdForOverlay(false);
  tacMap.data = () => ({
    zones: battle.zones.map(z => ({ id: z.id, x: z.x, z: z.z, owner: z.owner })),
    bases: battle.compounds.map(c => ({ x: c.x, z: c.z, h: c.h, side: c.zone ? c.zone.owner : battle.buildings.slice(c.outpost * 3, c.outpost * 3 + 3).some(b => b.alive) ? 'enemy' as const : 'none' as const })),
    // realistic mode: only the enemies someone of ours can see (within 140 m of a soldier, a player or an aircraft)
    enemies: enemies.enemies.filter(e => e.alive && !e.air && (!realistic || ctx.players.some(p => !p.dead && Math.hypot(p.x - e.x, p.z - e.z) < 140) || battle.allies.list.some(a => a.alive && Math.hypot(a.x - e.x, a.z - e.z) < 140))).map(e => ({ x: e.x, z: e.z, armor: e.type === 'atank' || e.type === 'atruck' || e.type === 'tank' })),
    allies: battle.puppet ? [] : battle.allies.list.filter(a => a.alive).map(a => ({ x: a.x, z: a.z })),
    players: [{ x: player.x, z: player.z, yaw: player.yaw, me: true }, ...(coop && !coop.partner.dead ? [{ x: coop.partner.x, z: coop.partner.z, yaw: coop.partner.yaw, me: false }] : [])],
    vehicles: motorPool.vehicles.map(v => ({ x: v.x, z: v.z })),
    cooldown: Math.max(0, radioReadyAt - ctx.time),
  });
  tacMap.onPick = (x, z) => {
    radioReadyAt = ctx.time + RADIO_CD; radioCalls++;
    if (mode === 'client') coop?.link.send('bstr', Math.round(x), Math.round(z));
    else battle.strikeAt(x, z);
    stageHud.showBanner(getLang() === 'ar' ? 'اللاسلكي' : 'RADIO', getLang() === 'ar' ? 'الطيران في الطريق للهدف' : 'JETS INBOUND', '', 2.4);
  };
  const openCommand = () => {
    if (!started || ended || !battle.active || !battle.cfg || tacMap.isOpen || battleSetup.isOpen) return;
    holdForOverlay(true);
    side.querySelector('.bs-cmd')!.classList.remove('pulse');
    battleSetup.openCommand(battle.cfg, battle.order, battle.squadState().map(q => q.alive));
  };
  battleSetup.onCommandClose = () => holdForOverlay(false);
  battleSetup.onCommand = (squad, order) => {
    if (mode === 'client') { coop?.link.send('bcmd', order, JSON.stringify(squad)); return; }
    applyCommand(squad, order);
  };
  const applyCommand = (squad: SquadSlot[], order: Order) => {
    if (order !== battle.order) battle.setOrder(order);
    battle.applySquad(squad);
  };
  side.addEventListener('click', e => {
    const act = (e.target as HTMLElement).closest('[data-act]')?.getAttribute('data-act');
    if (act === 'radio') openRadio(); else if (act === 'cmd') openCommand();
  });
  window.addEventListener('keydown', e => {
    if (e.target instanceof HTMLInputElement || e.repeat) return;
    if (e.code === 'KeyM') { if (tacMap.isOpen) tacMap.close(); else openRadio(); }
    else if (e.code === 'KeyB') { if (battleSetup.isOpen && battleSetup.commandMode) { battleSetup.close(); battleSetup.onCommandClose(); } else openCommand(); }
  });
  /** Which side buttons show (a few times a second). */
  let sideT = 0;
  const sideTick = () => {
    const now = performance.now(); if (now < sideT) return; sideT = now + 160;
    const on = started && !ended && onlineOn && mode !== 'menu';
    side.classList.toggle('hidden', !on);
    miniBox.classList.toggle('hidden', !on || tacMap.isOpen);
    if (on && !tacMap.isOpen) tacMap.drawMini(player.x, player.z, air.mine ? air.mine.yaw + Math.PI : player.yaw);
    side.querySelector('.bs-cmd')!.classList.toggle('hidden', !battle.active);
    side.querySelector('.bs-radio')!.classList.toggle('cool', radioReadyAt > ctx.time);
  };

  battleSetup.onStart = c => {
    battleSetup.close();
    battleCfg = c.map === 'large' ? c : null;
    requestImmersive(touchMode); audio.unlock();
    if (setupFrom === 'menu') { practice = false; startMission('solo'); }
    else if (coop?.isHost && coop.link.open) startMission('host');
    else { battleCfg = null; menu.open(); }
  };
  menu.onSolo = () => { practice = false; audio.unlock(); openSetup('menu'); };
  menu.onCoop = () => { audio.unlock(); menu.close(); coopScreen.choose(); coopScreen.open(); };
  // Solo: optional AI teammate (remembered on this device)
  let botWanted = (() => { try { return localStorage.getItem('gd.bot') === '1'; } catch { return false; } })();
  menu.setBot(botWanted);
  menu.onBot = () => { botWanted = !botWanted; menu.setBot(botWanted); try { localStorage.setItem('gd.bot', botWanted ? '1' : '0'); } catch { /* ignore */ } audio.play('card', 'ui', 0.5); };
  menu.onSettings = () => panel.open();
  menu.onDifficulty = d => settings.update({ difficulty: d });
  menu.onFps = f => { settings.update({ fpsCap: f }); loop.maxFps = f; };
  menu.onLanguage = () => switchLangRef(getLang() === 'ar' ? 'en' : 'ar');

  // ---- co-op connection screen
  const coopHooks = {
    onStart: (d: 'easy' | 'medium' | 'hard', b: string | null) => { requestImmersive(touchMode); battleSetup.close(); battleCfg = decodeConfig(b); startMission('client', d); },
    onWave: (n: number, phase: 'start' | 'cleared', crate: [number, number] | null) => {
      const w = WAVES[n - 1];
      director.wave = n;
      if (phase === 'start') onWaveStartLocal(w, crate); else onWaveClearedLocal(w);
    },
    onBossPhase: (p: 1 | 2 | 3) => bossPhase(p),
    onCards: () => openCards(),
    onEnd: (v: boolean, s: { wave: number; kills: number; air: number; bestTier: number; time: number; score: number }) => showResults(v, s),
    onMenu: () => toMenu(false),
    onPicked: () => { clientPicked = true; },
    onRevived: () => { player.frozen = false; stageHud.setCoop(''); audio.play('revive', 'ui', 1); },
    onLost: () => {
      motorPool.setPartner(null);
      if (mode === 'menu') {
        // still in the lobby: the slot empties, the host keeps the room screen
        if (coop) { coop.dispose(); coop = null; }
        if (lobby.isOpen) { lobby.set(true, false); lobby.chat.note(t('lobby.left')); }
        return;
      }
      hud.alert('coop.lost', true);
      if (mode === 'client') { setTimeout(() => toMenu(false), 1500); return; }
      // the host carries on alone
      if (coop) { coop.dispose(); coop = null; }
      health.onDown = null;
      if (health.downed) { health.revive(30); player.frozen = false; }
      clientPicked = true;
      if (mode === 'host') mode = 'solo';
    },
    onRemoteBlast: (x: number, y: number, z: number, scale: number) => blastFeel(x, y, z, 6, scale),
    onExtra: (type: string, a: unknown[]) => onlineExtra(type, a),
    onDrive: (ev: 'start' | 'arrive' | 'seat') => {
      if (ev === 'start' && drive.state === 'off') startDrive();
      if (ev === 'arrive' && drive.state !== 'arrived' && drive.state !== 'off') drive.skip();
    },
  };
  const coopFail = (e: unknown) => { console.warn('co-op', e); coopScreen.setStatus(t('coop.failed'), true); };
  let link: Link | null = null;
  const beginCoop = (l: Link) => {
    online = false;
    setChatSide(l.role === 'host');
    coop = new Coop(l, ctx, enemies, player, health, arsenal, heat, director, input, coopHooks);
    coopScreen.connected(l.role === 'host');
    audio.play('card', 'ui', 0.8);
  };
  const scanInto = async (accept: (s: string) => boolean): Promise<string> => {
    const video = coopScreen.video, canvas = coopScreen.scanCanvas;
    if (!video || !canvas) throw new Error('no scanner');
    (video.parentElement as HTMLElement).classList.add('on');
    try { return await scanner.start(video, canvas, accept); }
    catch (e) { coopScreen.setStatus(t('coop.cameraDenied'), true); throw e; }
    finally { (video.parentElement as HTMLElement).classList.remove('on'); }
  };
  coopScreen.onBack = () => { scanner.stop(); link?.close(); link = null; coopScreen.close(); menu.open(); };
  coopScreen.onHost = async () => {
    try {
      link?.close();
      link = new Link('host');
      coopScreen.setStatus(t('coop.connecting'));
      const code = await link.createOffer();
      coopScreen.showCode('host', qrCanvas(code), code, true);
      coopScreen.setStatus('');
      const l = link;
      l.onOpen = () => beginCoop(l);
      const answer = async (c: string) => { try { await l.acceptAnswer(c); coopScreen.setStatus(t('coop.connecting')); } catch (e) { coopFail(e); } };
      coopScreen.onScan = () => { void scanInto(s => s.startsWith('GD1J.')).then(answer).catch(() => {}); };
      coopScreen.onPaste = c => { if (isLinkCode(c)) void answer(c); };
    } catch (e) { coopFail(e); }
  };
  coopScreen.onJoin = () => {
    link?.close();
    const l = new Link('join');
    link = l;
    l.onOpen = () => beginCoop(l);
    coopScreen.showCode('join', null, '', true);
    const offer = async (c: string) => {
      try {
        coopScreen.setStatus(t('coop.connecting'));
        const code = await l.acceptOffer(c);
        coopScreen.showCode('join', qrCanvas(code), code, false);
        coopScreen.setStatus('');
      } catch (e) { coopFail(e); }
    };
    coopScreen.onScan = () => { void scanInto(s => s.startsWith('GD1H.')).then(offer).catch(() => {}); };
    coopScreen.onPaste = c => { if (isLinkCode(c)) void offer(c); };
  };
  coopScreen.onStart = () => { if (coop?.isHost) openSetup('coop'); };

  // ---------------------------------------------------------------- online: rooms over the internet, lobby, chat
  const onlineScreen = new OnlineScreen(uiRoot);
  const lobby = new LobbyScreen(uiRoot);
  const chatHost = document.createElement('div');
  chatHost.className = 'chat-ingame hidden';
  uiRoot.appendChild(chatHost);
  const gameChat = new ChatPanel(chatHost, false);
  const showGameChat = (on: boolean) => { chatHost.classList.toggle('hidden', !on); if (!on) gameChat.toggle(false); };
  const setChatSide = (host: boolean) => { lobby.chat.me = gameChat.me = host ? 1 : 2; };
  let room: OnlineRoom | null = null;
  /** This mission is an online room: the 3 km² base and the motor pool. */
  let online = false;
  /** Practice ground: the online base, alone (from the key button on the online screen). */
  let practice = false;
  const scanWork = document.createElement('canvas');
  const chatSend = (text: string) => {
    const msg = text.replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!msg || !coop) return;
    coop.link.send('chat', msg);
    lobby.chat.add(lobby.chat.me, msg); gameChat.add(gameChat.me, msg);
  };
  lobby.chat.onSend = chatSend;
  gameChat.onSend = chatSend;
  const onlineStatus = (s: OnlineStatus, detail?: string) => {
    if (s === 'error') { onlineScreen.setStatus(onlineError(detail), true); return; }
    const n = room?.relays.length ?? 0;
    onlineScreen.setStatus(s === 'open' ? t('online.open') : s === 'waiting' && n ? `${t('online.waiting')} • ${tf('online.relays', { n })}` : t(`online.${s}` as 'online.waiting'));
  };
  const beginOnline = (l: Link) => {
    const host = l.role === 'host';
    link = l;
    online = true;
    setChatSide(host);
    coop = new Coop(l, ctx, enemies, player, health, arsenal, heat, director, input, coopHooks);
    scanner.stop();
    onlineScreen.close();
    lobby.chat.clear(); gameChat.clear();
    lobby.open(host, room?.code ?? '');
    room?.close(true); room = null;
    coop.link.send('hi');
    audio.play('card', 'ui', 0.8);
  };
  const joinRoom = (text: string) => {
    const code = parseRoom(text);
    if (!code) { onlineScreen.setStatus(t('online.bad'), true); return; }
    room?.close();
    const r = (room = new OnlineRoom());
    r.onStatus = onlineStatus;
    r.onLink = beginOnline;
    r.join(code).catch(e => onlineStatus('error', (e as Error).message));
  };
  menu.onOnline = () => { audio.unlock(); menu.close(); onlineScreen.open(); };
  onlineScreen.onBack = () => { scanner.stop(); room?.close(); room = null; onlineScreen.close(); menu.open(); };
  onlineScreen.onCreate = async () => {
    room?.close();
    const r = (room = new OnlineRoom());
    r.onStatus = onlineStatus;
    r.onLink = beginOnline;
    try {
      const code = await r.host();
      const url = shareUrl(code);
      onlineScreen.showRoom(code, url, qrCanvas(url, 6));
      onlineStatus('waiting');
      // more relays come up after the first: refresh the count
      for (const ms of [3000, 8000, 20000]) setTimeout(() => { if (room === r && !r.link) onlineStatus('waiting'); }, ms);
    } catch (e) { onlineStatus('error', (e as Error).message); }
  };
  onlineScreen.onJoin = joinRoom;
  // ---------------------------------------------------------------- practice ground: the online base alone + a server check
  const practiceCard = document.createElement('div');
  practiceCard.className = 'practice-card hidden';
  uiRoot.appendChild(practiceCard);
  let serverCheck: { ok: number; n: number; relays: { name: string; ok: boolean; ms?: number }[] } | null = null;
  const showPractice = (lines: string[], good: boolean | null, ms = 9000) => {
    practiceCard.innerHTML = `<b>${t('practice.badge')}</b>${lines.map(l => `<span>${l}</span>`).join('')}`;
    practiceCard.classList.remove('hidden');
    practiceCard.classList.toggle('good', good === true);
    practiceCard.classList.toggle('bad', good === false);
    clearTimeout(practiceTimer);
    practiceTimer = window.setTimeout(() => practiceCard.classList.add('hidden'), ms);
  };
  let practiceTimer = 0;
  onlineScreen.onPractice = () => {
    room?.close(); room = null;
    practice = true; battleCfg = null;
    onlineScreen.close();
    requestImmersive(touchMode); audio.unlock();
    startMission('solo');
    serverCheck = null;
    showPractice([t('practice.checking'), t('practice.vehicles'), t('practice.armory'), t('practice.warehouses')], null, 60000);
    // every relay on its own, at once: the same check the room uses
    void Promise.all(relaySpecs().map(sp => probeRelay(sp.name))).then(rs => {
      serverCheck = { ok: rs.filter(r => r.ok).length, n: rs.length, relays: rs };
      if (!practice || mode !== 'solo') return;
      showPractice([serverCheck.ok ? tf('practice.ok', { ok: serverCheck.ok, n: serverCheck.n }) : t('practice.bad'), t('practice.vehicles'), t('practice.armory'), t('practice.warehouses'), t('practice.armor')], serverCheck.ok > 0, 15000);
    });
  };
  onlineScreen.onScan = () => {
    const v = onlineScreen.video;
    if (!v) return;
    v.classList.remove('hidden');
    scanner.start(v, scanWork, s => !!parseRoom(s))
      .then(s => { v.classList.add('hidden'); joinRoom(s); })
      .catch(() => { v.classList.add('hidden'); onlineScreen.setStatus(t('coop.cameraDenied'), true); });
  };
  lobby.onStart = () => { if (coop?.isHost && coop.link.open) openSetup('lobby'); };
  lobby.onLeave = () => {
    if (coop) { coop.dispose(); coop = null; }
    room?.close(); room = null; link = null; online = false;
    lobby.close(); menu.open();
  };
  /** A shared link (…?room=GD-1234) or a scanned one: straight to joining that room. */
  const handleRoomLink = () => {
    const code = parseRoom(params.get('room') ?? '');
    if (!code) return;
    params.delete('room');
    try { history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : '') + location.hash); } catch { /* ignore */ }
    menu.close(); onlineScreen.open(); onlineScreen.showJoin(code);
    onlineScreen.setStatus(t('online.connecting'));
    // the page may still be loading models right after opening the link: join once it is quiet
    const go = () => joinRoom(code);
    setTimeout(() => { const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o: object) => void }).requestIdleCallback; if (ric) ric(go, { timeout: 6000 }); else go(); }, 1500);
  };

  // ---------------------------------------------------------------- the online base: 3 km² expanse and the motor pool
  const bot = new BotTeammate(scene, shadows, ctx, enemies);
  const motorPool = new MotorPool(physics, audio, shadows, ctx, input);
  scene.add(motorPool.group);
  // enemy tanks / technicals roaming the open map, and the armory with the bazooka
  const armorSquad = new ArmorSquad(enemies);
  const armory = new Armory(ctx);
  scene.add(armory.root);
  armory.onChange = (hp, broken) => { if (mode === 'host') coop?.link.send('door', Math.round(hp * 1000) / 1000, broken ? 1 : 0); };
  armory.onNetHit = amount => coop?.link.send('doorhit', Math.round(amount * 10) / 10);
  // phase 2: the warehouses, districts, parked jets and helicopters (models parsed on first use)
  const outposts = new Outposts(ctx);
  // phase 3: battle modes on the large map (allies, zones, enemy outposts, air support)
  const battle = new Battle(ctx, enemies, motorPool);
  // phase 4: the helicopter and the jet the player flies
  const air = new AirWing(ctx, enemies, audio);
  air.onCrash = () => { const g = health.god; health.god = false; health.damage(9999, player.x, player.z); health.damage(9999, player.x, player.z); health.god = g; touch.setDriving(false); };
  const airLook = new Float32Array(2), amv = new Float32Array(2);
  const airInput = (kind: AirKind): AirInput => {
    input.readMove(amv);
    const gas = (input.isDown('gas') ? 1 : 0) - (input.isDown('brake') ? 1 : 0);
    const up = (input.isDown('jump') ? 1 : 0) - (input.isDown('slide') ? 1 : 0);
    const turn = THREE.MathUtils.clamp((input.isDown('steerR') ? 1 : 0) - (input.isDown('steerL') ? 1 : 0) + amv[0], -1, 1);
    const r: AirInput = kind === 'heli'
      ? { climb: THREE.MathUtils.clamp(gas + up, -1, 1), turn, fwd: amv[1], fire: input.isDown('fire'), alt: input.isDown('ads'), lookX: airLook[0], lookY: airLook[1] }
      : { climb: THREE.MathUtils.clamp(gas + up + amv[1], -1, 1), turn, fwd: 0, fire: input.isDown('fire'), alt: input.isDown('ads'), lookX: airLook[0], lookY: airLook[1] };
    airLook[0] = airLook[1] = 0;
    return r;
  };
  /** E / the get-in button by an aircraft: take the controls; again on the ground: get out. */
  const airTick = (): boolean => {
    if (!air.built || !onlineOn) return false;
    const alive = !health.dead && !health.downed;
    if (air.mine) {
      if (!alive) { air.leaveNow(); touch.setDriving(false); return false; }
      if (input.wasPressed('interact')) {
        const ex = air.exit();
        if (ex) { player.unride(ex.x, ex.z, ex.yaw); player.pitch = 0; touch.setDriving(false); }
        else stageHud.showBanner(getLang() === 'ar' ? 'انزل في الأرض أول' : 'LAND FIRST', getLang() === 'ar' ? 'وقّف تماماً عشان تنزل' : 'Stop on the ground to get out', '', 2);
      }
      return true;
    }
    if (!alive || player.riding || drive.seated || motorPool.mine || emps.mine || !input.wasPressed('interact')) return false;
    const a = air.nearest(player.x, player.z);
    if (!a) return false;
    air.enter(a);
    touch.setDriving(true, 'drive', true, false);
    if (arsenal.ads) touch.clearAds();
    stageHud.showBanner(a.kind === 'heli' ? 'Z-10' : 'F-15', getLang() === 'ar' ? (a.kind === 'heli' ? 'الغاز يطلع · الفرامل ينزل · اسحب عشان تميل' : 'الغاز = السرعة · ارفع المقدمة فوق 62 م/ث') : (a.kind === 'heli' ? 'GAS up · BRAKE down · drag to tilt' : 'GAS = throttle · nose up above 62 m/s'), '', 3.5);
    return true;
  };
  /** The battle chosen on the setup screen (null: the campaign / practice). */
  let battleCfg: BattleConfig | null = null;
  {
    const prevDeath = enemies.onDeath;
    enemies.onDeath = e => { prevDeath(e); battle.enemyDied(e); };
  }
  battle.onMessage = (en, ar, danger) => stageHud.showBanner(getLang() === 'ar' ? ar : en, '', '', 2.6, !!danger);
  /** Bumped at every mission start: a battle's delayed end never lands on the next mission. */
  let missionRun = 0;
  battle.onEnd = victory => { const run = missionRun; if (mode === 'solo' || mode === 'host') setTimeout(() => { if (run === missionRun) endMission(victory); }, 1800); };
  battle.onNet = (type, a) => { if (!coop) return; if (type === 'al') coop.link.sendSnap(type, a); else coop.link.send(type, a); };
  battle.allies.onKill = () => { /* ally kills count toward the battle (enemyDied), not the player's score */ };
  /** Debug screenshots: a fixed camera (tests of far-away views). */
  let camOverride: { p: THREE.Vector3; t: THREE.Vector3 } | null = null;
  scene.add(outposts.root);
  let whSpawned = false;
  /** Warehouse bays: when a vehicle has left its bay, a fresh one of the same model takes its place
   *  (a short wait, and only once the bay is clear) so a squad can roll out as one convoy. */
  interface Bay { kind: VehicleKind; x: number; z: number; yaw: number; vid: number; home: number; leftT: number }
  let bays: Bay[] = [];
  let poolBase = 0, bayT = 0;
  const BAY_EXTRA_MAX = 24;
  const bayTick = (dt: number) => {
    bayT -= dt;
    if (bayT > 0 || !bays.length || mode === 'client' || !onlineOn) return;
    bayT = 1;
    for (const b of bays) {
      const v = motorPool.byId(b.vid);
      const gone = !v || Math.hypot(v.x - b.x, v.z - b.z) > 14;
      if (!gone) { b.leftT = 0; continue; }
      if (b.leftT === 0) { b.leftT = ctx.time; continue; }
      if (ctx.time - b.leftT < 4 || motorPool.vehicles.length - poolBase >= BAY_EXTRA_MAX) continue;
      if (motorPool.vehicles.some(q => q.distanceTo(b.x, b.z) < 2.5)) continue;
      if (ctx.players.some(p => !p.dead && Math.hypot(p.x - b.x, p.z - b.z) < 3.5)) continue;
      const nv = motorPool.spawn(b.kind, b.x, b.z, b.yaw);
      b.vid = nv.id; b.leftT = 0;
      bayRefills++;
      coop?.link.send('vsp', b.kind, b.x, b.z, b.yaw);
    }
  };
  let bayRefills = 0;
  /** Restart: the replacements go, the first vehicles go home to their bays. */
  const resetBays = () => { if (poolBase > 0) motorPool.trim(poolBase); for (const b of bays) { b.vid = b.home; b.leftT = 0; } };
  const wireDoors = () => outposts.warehouses.forEach((w, i) => {
    w.onChange = (hp, broken) => { if (mode === 'host') coop?.link.send('whd', i, Math.round(hp * 1000) / 1000, broken ? 1 : 0); };
    w.onNetHit = amount => coop?.link.send('whh', i, Math.round(amount * 10) / 10);
  });
  /** Online map opened: build the outposts (first time), park the warehouse vehicles, fit the new guns. */
  const openOutposts = () => {
    outposts.setActive(true);
    void outposts.load().then(() => {
      wireDoors();
      vm.refreshGlbSlots();
      air.build(); air.setActive(onlineOn);
      if (onlineOn && !whSpawned) {
        bays = outposts.parking().map(p => { const v = motorPool.spawn(p.kind, p.x, p.z, p.yaw); return { ...p, vid: v.id, home: v.id, leftT: 0 }; });
        poolBase = motorPool.vehicles.length;
        whSpawned = true;
      }
    });
  };
  let supplyCd = 0;
  const lmgTaken = new Set<string>();
  /** E at a pickup in an open warehouse: the M249, the RPG-7, or a full resupply. */
  const warehouseTake = (): boolean => {
    if (!outposts.built || player.riding || health.dead || health.downed || !input.wasPressed('interact')) return false;
    const what = outposts.pickupAt(player.x, player.z);
    if (!what) return false;
    if (what === 'lmg' || what === 'lmg2' || what === 'lmg3') {
      // every machine gun on the tables can be taken: the LMG slot, a full belt each time
      arsenal.unlockLmg();
      lmgTaken.add(what);
      stageHud.showBanner(what === 'lmg' ? 'M249 SAW' : what === 'lmg2' ? 'MG · 7.62' : 'M249 PARA', t('wh.gotLmg'), '', 3);
    }
    else if (what === 'rpg') { if (bazookaFull()) { hud.alert('alert.bazookaFull'); return true; } arsenal.unlockBazooka(BAZOOKA.rockets); stageHud.showBanner('RPG-7', t('armory.got'), '', 3); }
    else {
      if (supplyCd > performance.now()) { hud.alert('wh.supplyWait'); return true; }
      supplyCd = performance.now() + 15000;
      for (const w of ['carbine', 'shotgun', 'skylance'] as const) arsenal.ammo[w] = { mag: WEAPONS[w].magazine, reserve: WEAPONS[w].reserve };
      if (arsenal.lmgUnlocked) arsenal.ammo.lmg = { mag: WEAPONS.lmg.magazine, reserve: WEAPONS.lmg.reserve };
      if (arsenal.bazookaUnlocked) arsenal.ammo.bazooka = { mag: 1, reserve: BAZOOKA.rockets - 1 };
      arsenal.grenades = arsenal.grenadeMax;
      health.heal(100, 100);
      stageHud.showBanner(t('wh.supply'), t('wh.gotSupply'), '', 3);
    }
    audio.play('pickup', 'ui', 0.9);
    { const a = arsenal.ammo[arsenal.current]; hud.setAmmo(WEAPONS[arsenal.current].name, a.mag, a.reserve, arsenal.grenades); }
    return true;
  };
  const bazookaFull = () => arsenal.bazookaUnlocked && arsenal.ammo.bazooka.mag + arsenal.ammo.bazooka.reserve >= BAZOOKA.rockets;
  /** E near the open armory's crate: the bazooka (topped up to 218 rockets). */
  const armoryTake = (): boolean => {
    if (!armory.root.visible || player.riding || health.dead || health.downed) return false;
    if (!input.wasPressed('interact') || !armory.canTake(player.x, player.z)) return false;
    if (bazookaFull()) { hud.alert('alert.bazookaFull'); return true; }
    arsenal.unlockBazooka(BAZOOKA.rockets);
    audio.play('pickup', 'ui', 0.9);
    stageHud.showBanner('RPG-7', t('armory.got'), '', 3);
    return true;
  };
  // fixed M2 Browning positions: towers, gates, strong points (built once the models are loaded)
  const emps = new Emplacements(ctx, shadows);
  scene.add(emps.root);
  let empsBuilt = false;
  const buildEmps = () => {
    if (empsBuilt) return;
    empsBuilt = true;
    // the solo truck parks on KESTREL's centre line, just inside the east gate
    emps.add([...gateSites(ctx, layout.spawnGates, 'kestrel', [{ x: 48.5, z: 0, r: 5.5 }]), ...kestrelPoints(), ...gateSites(ctx, layout2.spawnGates, 'nile'), ...towerSites(EXPANSE_HALF - 16, 173, TOWER_FLOOR - 2.65)]);
  };
  emps.onSend = (i, y, p, m) => coop?.link.send('emp', i, y, p, m);
  let empGroups = '';
  /** E at a free M2 (or the foot of its tower): man it; E again: step off. */
  const empTick = (): boolean => {
    const alive = !health.dead && !health.downed;
    if (emps.mine) {
      if (!alive || input.wasPressed('interact')) {
        const ex = emps.leave();
        if (ex) player.unride(ex.x, ex.z, ex.yaw, ex.y);
        player.pitch = 0;
        touch.setDriving(false);
        return true;
      }
      return false;
    }
    if (!alive || player.riding || drive.seated || !input.wasPressed('interact')) return false;
    // the vehicle to base 2 comes first: getting in must not man a gun parked beside it
    const dv = drive.vehicle;
    if (dv && (drive.state === 'brief' || drive.state === 'drive') && dv.distanceTo(player.x, player.z) <= 3.4) return false;
    const e = emps.nearest(player.x, player.y, player.z);
    if (!e) return false;
    emps.man(e);
    e.aimYaw = 0; e.aimPitch = 0.02;
    if (arsenal.ads) touch.clearAds();
    audio.play('bolt', 'weapons', 0.9, 0.7);
    return true;
  };
  let expanse: Expanse | null = null;
  let onlineOn = false;
  const original = new Map<string, Collider>([...layout.colliders, ...roadColliders()].map(c => [c.id, c]));
  /** Vehicles go by their place in the pool on the wire (ids differ between the two phones). */
  const vIndex = (id: number) => motorPool.vehicles.findIndex(v => v.id === id);
  const vId = (i: number) => motorPool.vehicles[i]?.id ?? -1;
  let vsT = 0;
  motorPool.net = {
    seat: o => coop?.link.send('vseat', o ? vIndex(o.id) : -1, o?.seat ?? ''),
    drive: (id, st) => { if ((vsT++ & 1) === 0) coop?.link.sendSnap('vs', vIndex(id), +st.x.toFixed(2), +st.z.toFixed(2), +st.yaw.toFixed(3), +st.speed.toFixed(2), +st.steer.toFixed(3)); },
    aim: (id, yaw, pitch) => { if ((vsT & 1) === 0) coop?.link.sendSnap('va', vIndex(id), +yaw.toFixed(3), +pitch.toFixed(3)); },
    fire: ev => { const e = ev.slice() as FireEvent; e[0] = vIndex(ev[0]); coop?.link.send('vfire', e); },
  };
  motorPool.weapons.onBlast = (x, y, z, r, d, sc) => coop?.link.send('vblast', +x.toFixed(2), +y.toFixed(2), +z.toFixed(2), r, d, sc);
  const applyOnline = (on: boolean) => {
    armory.setActive(on);
    if (on) openOutposts(); else { outposts.setActive(false); whSpawned = false; air.setActive(false); }
    if (!on) armorSquad.stop();
    if (on) {
      if (!expanse) { expanse = buildExpanse(shadows); scene.add(expanse.root); }
      expanse.root.visible = true;
      const gates = openKestrelGates();
      if (!onlineOn) physics.addWorldColliders(expanse.colliders);
      for (const id of gates.remove) physics.removeWorldCollider(id);
      physics.addWorldColliders(gates.add);
      drive.openGates();
      // NILE is part of the online map: drawn (its colliders are always in the world, so a hidden
      // NILE was a block of invisible walls down the road) and its outer gates open too
      const nile = openNileGates();
      for (const id of nile.remove) physics.removeWorldCollider(id);
      physics.addWorldColliders(nile.add);
      world2.root.visible = true;
      // every open gate looks open: no closed leaves or barrier arms across a gap you can drive through
      world.setGatesOpen(world.gateIds, true, shadows);
      world2.setGatesOpen(world2.gateIds, true, shadows);
      if (!onlineOn) {
        motorPool.clear();
        // outside KESTREL's east gate, facing out into the base
        motorPool.spawn('truck', 75, -14, Math.PI / 2);
        motorPool.spawn('tank', 79, 16, Math.PI / 2);
        // the unarmed Hilux, with its M2 Browning in the bed
        motorPool.spawn('pickup', 90, -26, Math.PI / 2);
      }
      onlineOn = true;
    } else if (onlineOn) {
      if (motorPool.mine) { const ex = motorPool.exit(); if (ex) player.unride(ex.x, ex.z); }
      motorPool.clear();
      touch.setDriving(false);
      if (expanse) { expanse.root.visible = false; for (const c of expanse.colliders) physics.removeWorldCollider(c.id); }
      const gates = openKestrelGates();
      for (const c of gates.add) if (c.id !== 'bound_e_n' && c.id !== 'bound_e_s') physics.removeWorldCollider(c.id);
      physics.addWorldColliders(['bound_n', 'bound_s', 'bound_w', 'road_wall_-1', 'road_wall_1'].map(id => original.get(id)).filter((c): c is Collider => !!c));
      const nile = openNileGates();
      for (const c of nile.add) physics.removeWorldCollider(c.id);
      physics.addWorldColliders(nile.remove.map(id => layout2.colliders.find(c => c.id === id)).filter((c): c is Collider => !!c));
      world2.root.visible = base === 2;
      world.setGatesOpen(world.gateIds, false, shadows);
      world2.setGatesOpen(world2.gateIds, false, shadows);
      drive.reset();
      onlineOn = false;
    }
  };
  const poolSeat = new THREE.Vector3();
  /** Get in / out, seat and camera, the vehicles' simulation. Returns true when it used the E press. */
  const poolTick = (dt: number): boolean => {
    if (!motorPool.active) return false;
    const alive = !health.dead && !health.downed;
    let used = false;
    if (input.wasPressed('interact') && alive) {
      if (motorPool.mine) { const ex = motorPool.exit(); if (ex) player.unride(ex.x, ex.z); used = true; }
      else if (!emps.mine && motorPool.canEnter(player.x, player.z) && !drive.canEnter(player.x, player.z)) {
        if (motorPool.enter(player.x, player.z)) { used = true; if (arsenal.ads) touch.clearAds(); }
      }
    }
    if (motorPool.mine && !alive) { const ex = motorPool.exit(); if (ex) player.unride(ex.x, ex.z); }
    if (motorPool.mine && input.wasPressed('seat')) motorPool.switchSeat();
    if (motorPool.mine && input.wasPressed('cam')) motorPool.toggleCam();
    const p = motorPool.tick(dt, poolSeat);
    if (p) player.ride(p.x, p.y - player.eye + 0.05, p.z);
    if (motorPool.mine) touch.setDriving(true, motorPool.mine.seat === 'passenger' ? 'gunner' : 'drive');
    // not while on a ground gun: switching the layout every tick released the finger on FIRE and the
    // aiming drag (the large map's guns turned only by a hair and never fired on a phone)
    else if (!drive.seated && !emps.mine && !air.mine) touch.setDriving(false);
    return used;
  };
  // seat / speed / rockets line and the get-in hint
  const vehHud = document.createElement('div');
  vehHud.className = 'veh-hud';
  hud.el.appendChild(vehHud);
  let vehHudText = '';
  const vehicleHud = () => {
    const st = motorPool.status();
    let html = '';
    const ar = getLang() === 'ar';
    if (air.mine) {
      const a = air.mine;
      const spd = Math.round((a.kind === 'jet' ? a.speed : a.groundSpeed) * 3.6);
      html = `<div class="veh-line"><b>${a.kind === 'heli' ? 'Z-10' : 'F-15'}</b><span dir="ltr">${ar ? 'الارتفاع' : 'ALT'} ${Math.round(a.y)} m · ${spd} km/h${a.kind === 'jet' ? ` · ${ar ? 'الدفع' : 'THR'} ${Math.round(a.throttle * 100)}%` : ''}</span></div>${touchMode ? '' : `<div class="veh-help">${a.kind === 'heli' ? (ar ? 'Space/C طلوع ونزول · W/S ميلان · A/D لف · الماوس اتجاه · يمين صواريخ · E نزول' : 'Space/C up-down · W/S tilt · A/D turn · mouse aim · RMB rockets · E exit') : (ar ? 'W/S الدفع · A/D ميلان · الماوس المقدمة · يمين قنبلة · E نزول' : 'W/S throttle · A/D bank · mouse nose · RMB bomb · E exit')}</div>`}`;
      vehHud.classList.toggle('gun', false);
      if (html !== vehHudText) { vehHudText = html; vehHud.innerHTML = html; }
      vehHud.classList.toggle('on', true);
      return;
    }
    if (emps.mine) {
      html = `<div class="veh-line"><b>M2 BROWNING</b><span dir="ltr">.50 BMG</span></div>${touchMode ? '' : `<div class="veh-help">${t('m2.help')}</div>`}`;
      vehHud.classList.toggle('gun', true);
    } else if (st) {
      const name = t(`veh.name.${st.kind}`), seat = t(st.seat === 'driver' ? 'veh.driver' : 'veh.gunner');
      const ammo = st.cls === 'tank' ? t('veh.cannon') : st.cls === 'pickup' ? 'M2 .50' : st.reload > 0 ? `${t('veh.reload')} ${st.reload.toFixed(1)}s` : `${t('veh.rockets')} ${st.rockets}/8`;
      const help = touchMode ? '' : `<div class="veh-help">${t(st.seat === 'driver' ? 'veh.help.driver' : st.cls === 'tank' ? 'veh.help.tank' : st.cls === 'pickup' ? 'veh.help.pickup' : 'veh.help.gunner')}</div>`;
      html = `<div class="veh-line"><b>${name}</b><span>${seat}</span><span dir="ltr">${Math.round(st.speed)} km/h</span>${st.seat === 'passenger' ? `<span>${ammo}</span>` : ''}</div>${help}`;
      vehHud.classList.toggle('gun', st.seat === 'passenger');
    } else if (motorPool.canEnter(player.x, player.z) && !health.dead) html = `<div class="veh-hint">${t(touchMode ? 'veh.enterTouch' : 'veh.enter')}</div>`;
    else if (!player.riding && !health.dead && emps.nearest(player.x, player.y, player.z)) html = `<div class="veh-hint">${t(touchMode ? 'm2.manTouch' : 'm2.man')}</div>`;
    else if (!player.riding && !health.dead && outposts.pickupAt(player.x, player.z)) { const w = outposts.pickupAt(player.x, player.z)!; const k = (w === 'lmg2' || w === 'lmg3' ? 'lmg' : w) as 'lmg' | 'rpg' | 'supply'; html = `<div class="veh-hint">${t(touchMode ? `wh.takeTouch.${k}` : `wh.take.${k}`)}</div>`; }
    else if (!player.riding && !health.dead && outposts.warehouses.some(w => !w.broken && Math.hypot(player.x - w.doorX, player.z - w.doorZ) < 18)) { const w = outposts.warehouses.find(q => !q.broken && Math.hypot(player.x - q.doorX, player.z - q.doorZ) < 18)!; html = `<div class="veh-hint">${t('wh.door')} · ${Math.round(w.hpFrac * 100)}%</div>`; }
    else if (!player.riding && !health.dead && air.built && onlineOn && air.nearest(player.x, player.z)) html = `<div class="veh-hint">${ar ? (touchMode ? 'المس زر الركوب عشان تسوق ' : 'اضغط E عشان تسوق ') : (touchMode ? 'Tap the get-in button to fly the ' : 'Press E to fly the ')}${air.nearest(player.x, player.z)!.kind === 'heli' ? (ar ? 'الهليكوبتر' : 'helicopter') : (ar ? 'الطيارة' : 'jet')}</div>`;
    else if (!player.riding && !health.dead && armory.canTake(player.x, player.z) && !bazookaFull()) html = `<div class="veh-hint">${t(touchMode ? 'armory.takeTouch' : 'armory.take')}</div>`;
    else if (!player.riding && !health.dead && armory.root.visible && !armory.broken && Math.hypot(player.x - 122, player.z - 33) < 14) html = `<div class="veh-hint">${t('armory.door')} · ${Math.round(armory.hpFrac * 100)}%</div>`;
    if (html !== vehHudText) { vehHudText = html; vehHud.innerHTML = html; }
    vehHud.classList.toggle('on', !!html);
  };
  /** Messages that are not part of the mission: chat, lobby, vehicles. */
  const onlineExtra = (type: string, a: unknown[]) => {
    switch (type) {
      case 'hi': if (lobby.isOpen) lobby.set(true, true); break;
      case 'chat': {
        const text = String(a[0] ?? '').slice(0, 160);
        const from = coop?.isHost ? 2 : 1;
        lobby.chat.add(from, text); gameChat.add(from, text);
        audio.play('chat', 'ui', 0.6);
        break;
      }
      case 'vseat': { const i = a[0] as number; motorPool.setPartner(i < 0 ? null : { id: vId(i), seat: a[1] as 'driver' | 'passenger' }); break; }
      case 'vs': { const [i, x, z, yaw, speed, steer] = a as number[]; motorPool.remoteState(vId(i), { x, z, yaw, speed, steer }); break; }
      case 'va': { const [i, yaw, pitch] = a as number[]; motorPool.remoteAim(vId(i), yaw, pitch); break; }
      case 'vblast': { if (coop?.isHost) { const [x, y, z, r, d, sc] = a as number[]; realExplode(x, y, z, r, d, true, sc); } break; }
      // the armory door: the host owns its health
      case 'doorhit': { if (coop?.isHost && !armory.broken) armory.hurt(Number(a[0]) || 0, 0, 1); break; }
      case 'door': { if (!coop?.isHost) armory.setNet(Number(a[0]), !!a[1]); break; }
      case 'whh': { const w = outposts.warehouses[Number(a[0])]; if (coop?.isHost && w && !w.broken) w.hurt(Number(a[1]) || 0); break; }
      case 'whd': { const w = outposts.warehouses[Number(a[0])]; if (!coop?.isHost && w) w.setNet(Number(a[1]), !!a[2]); break; }
      case 'emp': { const [i, y, p, m] = a as number[]; emps.remote(i, y, p, !!m); break; }
      case 'bt': battle.applyNet(a[0] as unknown[]); break;
      case 'vsp': if (mode === 'client') motorPool.spawn(a[0] as VehicleKind, a[1] as number, a[2] as number, a[3] as number); break;
      case 'al': if (battle.active && battle.puppet) battle.allies.applySnapshot(a[0] as number[][]); break;
      case 'bts': { const [x, z, dx, dz, run = 900, en = 0] = a[0] as number[]; if (battle.puppet) battle.strike(x, z, dx, dz, run, !!en); break; }
      case 'bth': { const [i, d] = a[0] as number[]; if (coop?.isHost) battle.netHitBuilding(i, d); break; }
      case 'bstr': if (coop?.isHost) battle.strikeAt(a[0] as number, a[1] as number); break;
      case 'bcmd': if (coop?.isHost && battle.active) { try { applyCommand(JSON.parse(a[1] as string) as SquadSlot[], a[0] as Order); } catch { /* ignore */ } } break;
      case 'vfire': { const e = (a[0] as FireEvent).slice() as FireEvent; e[0] = vId(e[0]); if (e[0] >= 0) motorPool.remoteFire(e); break; }
    }
  };
  let adsBlend = 0;
  let lastCritAlert = 0;
  let heartbeat = 0;
  let hudT = 0;
  proj.onDanger = () => { hud.alert('alert.grenade', true); feel.vibrate(60, 0.4); };

  /** New game: everything back to the first moment of a fresh run. */
  // ---------------------------------------------------------------- the drive to base 2 (after wave 4)
  const drive = new DriveSequence(scene, physics, audio, input, shadows, () => (getLang() === 'ar' ? 'ar' : 'en'), {
    onArrive: () => {
      // everyone steps out inside NILE; the battle moves there (off any M2 too)
      emps.leave();
      if (player.riding) player.unride(ARRIVAL.x + 2, ARRIVAL.z + (coop && !coop.isHost ? 2.5 : -2.5), -Math.PI / 2);
      else player.teleport(ARRIVAL.x + 3, 0.05, ARRIVAL.z + (coop && !coop.isHost ? 3 : -3), -Math.PI / 2);
      touch.setDriving(false);
      setBase(2);
      stageHud.showBanner(getLang() === 'ar' ? 'قاعدة النيل' : 'FORWARD BASE NILE', getLang() === 'ar' ? 'استعد للموجة الخامسة' : 'Get ready for wave 5', '', 3);
      if (mode === 'solo' || mode === 'host') { director.begin(5); coop?.sendDrive('arrive'); }
    },
    subtitle: (text, lang) => stageHud.subtitle(text, lang),
    prompt: text => stageHud.prompt(text),
  });
  const startDrive = () => {
    world2.root.visible = true;
    drive.start(player.x, player.z, player.yaw);
  };
  /** Get in / out (E, d-pad up, the car button) and the seat follow, every tick. */
  const driveTick = (dt: number) => {
    if (drive.state === 'off') return;
    if (input.wasPressed('interact') && !health.dead && !health.downed) {
      const was = drive.seated;
      const seat = drive.toggleSeat(player.x, player.z, coop?.partnerSeat ?? null);
      if (was && !seat) { const ex = drive.vehicle!.exitPoint(was); player.unride(ex.x, ex.z); touch.setDriving(false); }
      if (!was && seat) { touch.setDriving(true); arsenal.ads && touch.clearAds(); }
      if (was !== seat) coop?.sendDrive('seat', seat);
    }
    const rv = coop?.remoteVehicle && coop.partnerSeat === 'driver' && performance.now() - coop.remoteVehicle.at < 1500 ? coop.remoteVehicle : null;
    drive.tick(dt, rv);
    if (player.riding || drive.seated) {
      const p = drive.seatPos();
      player.ride(p.x, p.y - player.eye + 0.05, p.z);
      if (drive.seated === 'driver' && drive.vehicle) { const v = drive.vehicle; coop?.sendVehicle(v.x, v.z, v.yaw, v.speed, v.steer); }
    }
  };

  const resetGame = () => {
    health.reset();                 // 100 health, 100 armour, alive
    enemies.clear();                // every enemy, body and attack token
    enemies.kills = 0;
    skirmish.reset();               // enemy waves start over
    proj.clear();                   // grenades, rockets, shells
    pickups.clear();
    fx.clear();                     // decals, scorches, tracers, casings, particles, markers
    feel.hitStop = 0; feel.shake = 0;
    input.releaseSource(Source.Touch); input.releaseSource(Source.KeyboardMouse); input.releaseSource(Source.Gamepad);
    input.consumeEdges();
    if (player.riding) player.unride(layout.playerSpawn.pos.x, layout.playerSpawn.pos.z);
    drive.reset(); touch.setDriving(false);
    setBase(1);
    if (onlineOn) { motorPool.exitAll(); drive.openGates(); resetBays(); motorPool.home(); air.reset(); }
    player.teleport(layout.playerSpawn.pos.x, layout.playerSpawn.pos.y, layout.playerSpawn.pos.z, layout.playerSpawn.yaw);
    player.pitch = 0;
    player.frozen = false;
    arsenal.reset();                // full magazines and reserves, grenades
    touch.clearAds();
    hud.setDead(false);
    hud.setKills(0, 0, true);
    player.speedMul = 1; player.slideCooldownMul = 1;
    pickups.clear();
    adsBlend = 0; heartbeat = 0;
    started = true;
    setPaused(false);               // the 60 Hz simulation runs again
    overlays.hide(overlays.pause);
    if (!touchMode && !DEBUG) kbm.requestLock();
    canvas.focus();
  };
  const restart = () => { if ((director.enabled || battle.active) && (mode === 'solo' || mode === 'host')) startMission(mode); else resetGame(); };

  // language: Arabic / English, switchable from the start and pause screens and in settings
  const switchLang = (l: 'ar' | 'en') => { if (l !== getLang()) setLang(l); };
  onLangChange(l => {
    settings.update({ lang: l });
    touch.relayout();
    hud.refreshText();
    panel.showLang(l);
  });
  overlays.onLanguage = () => switchLang(getLang() === 'ar' ? 'en' : 'ar');
  switchLangRef = switchLang;
  onLangChange(() => { stageHud.refreshText(); results.render(); menu.show(settings.value.difficulty, settings.value.fpsCap); });
  panel.onLang = switchLang;
  panel.showLang(getLang());
  hud.onRestart = restart;
  overlays.onMainMenu = () => toMenu();
  // audio may only start from a user gesture
  const unlockAudio = () => audio.unlock();
  window.addEventListener('pointerdown', unlockAudio, { capture: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });

  // ---------------------------------------------------------------- game state
  let started = false;
  let paused = true;
  /** Co-op pause: the menu shows but the shared world keeps running. */
  let pausedOverlayOnly = false;
  const lookScratch = new Float32Array(4);

  const portraitBlocked = () => touchMode && window.innerHeight > window.innerWidth;
  const setPaused = (p: boolean) => { paused = p; loop.paused = p; if (p) { input.releaseSource(Source.KeyboardMouse); touch.releaseAll(); } };

  const startGame = () => {
    started = true;
    overlays.hide(overlays.start); overlays.hide(overlays.pause);
    panel.close();
    if (portraitBlocked()) { overlays.show(overlays.rotate); setPaused(true); return; }
    setPaused(false);
    if (!touchMode && !DEBUG) kbm.requestLock();
    canvas.focus();
  };
  const tf = (k: I18nKey, v: Record<string, string | number>) => t(k).replace(/\{(\w+)\}/g, (_, n: string) => String(v[n] ?? ''));
  const pauseGame = () => {
    if (!started || paused || ended) return;
    if (cards.isOpen) return;
    overlays.setPauseInfo(tf('pause.info', { w: Math.max(1, director.wave), e: enemies.alive }));
    if (coop) { input.releaseSource(Source.KeyboardMouse); touch.releaseAll(); overlays.show(overlays.pause); pausedOverlayOnly = true; return; }
    setPaused(true);
    overlays.show(overlays.pause);
  };

  overlays.onStart = () => { requestImmersive(touchMode); startMission('solo'); };
  overlays.onResume = () => { pausedOverlayOnly = false; startGame(); };
  overlays.onSettings = () => panel.open();
  touch.onSettings = () => { pauseGame(); panel.open(); };
  touch.onFirstTouch = () => requestImmersive(true);
  panel.onClose = () => panel.close();
  panel.onTier = (t: Tier) => { storeTier(t); const u = new URL(location.href); u.searchParams.delete('tier'); location.href = u.toString(); };
  let chatUnlock = false;
  kbm.onUnlock = () => { if (chatUnlock) { chatUnlock = false; return; } if (!DEBUG && !health.dead && !cards.isOpen && !ended) pauseGame(); };
  // desktop: Enter (or T) opens the in-game chat; the mouse is freed without pausing, Enter sends,
  // Escape closes it and the mouse is captured again on the next click
  window.addEventListener('keydown', e => {
    if (chatHost.classList.contains('hidden') || e.target instanceof HTMLInputElement) return;
    if (e.code === 'Enter' || e.code === 'KeyT') {
      e.preventDefault();
      if (document.pointerLockElement) { chatUnlock = true; document.exitPointerLock(); }
      gameChat.toggle(true);
    }
  });
  chatHost.addEventListener('keydown', e => {
    if (e.code === 'Escape') { e.stopPropagation(); gameChat.toggle(false); canvas.focus(); }
  });
  canvas.addEventListener('click', () => { if (started && !paused && !touchMode && !kbm.locked && !health.dead) kbm.requestLock(); });

  // a touch anywhere switches to touch mode (e.g. a touchscreen laptop)
  window.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' && !touch.enabled) { document.body.classList.add('touch'); touch.setEnabled(true); }
  }, { capture: true });

  const checkOrientation = () => {
    applySize();
    touch.relayout();
    if (portraitBlocked()) {
      overlays.show(overlays.rotate);
      if (started && !paused) { setPaused(true); overlays.show(overlays.pause); }
    } else {
      overlays.hide(overlays.rotate);
    }
  };
  window.addEventListener('resize', checkOrientation);
  window.addEventListener('orientationchange', () => setTimeout(checkOrientation, 120));
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });

  const tracked: Tracked[] = [];

  // ---------------------------------------------------------------- perf
  let fps = 60, frameMs = 16.7;
  const perf = (): PerfSample => ({
    fps, frameMs, drawCalls: lastCalls, triangles: lastTris,
    pixelRatio: baseDpr, renderScale: dynres.scale,
    width: renderer.domElement.width, height: renderer.domElement.height,
  });
  let lastCalls = 0, lastTris = 0;
  const camPos = new THREE.Vector3();

  // ---------------------------------------------------------------- loop
  const loop = new GameLoop({
    frameStart(dt) {
      pads.poll(dt);
      if (input.wasPressed('pause')) {
        input.consumeEdges();
        if (started && !paused) { if (document.pointerLockElement) document.exitPointerLock(); pauseGame(); }
        else if (started && paused && !panel.isOpen) startGame();
      }
      input.takeLook(lookScratch);
      if (input.wasPressed('fury')) activateFury();
      if (pausedOverlayOnly) { lookScratch.fill(0); }
      if (!paused && !health.dead && !health.downed && !pausedOverlayOnly) {
        if (emps.mine) {
          emps.look(lookScratch[0] + lookScratch[2], lookScratch[1] + lookScratch[3]);
        } else if (air.mine) {
          airLook[0] += lookScratch[0] + lookScratch[2]; airLook[1] += lookScratch[1] + lookScratch[3];
        } else if (motorPool.mine?.seat === 'passenger' || motorPool.crew) {
          // on a gun mount: every look source turns the mount. Touch drags and the gamepad stick
          // arrive on the assisted channel ([2], [3]), which on foot goes through aim assist to the
          // soldier; the mount used to get only the mouse channel, so on a phone it never turned.
          motorPool.look(lookScratch[0] + lookScratch[2], lookScratch[1] + lookScratch[3]);
        } else {
          player.applyLook(lookScratch[0], lookScratch[1]);
          enemies.aimPoints(assist.points);
          const assisted = input.lastSource === Source.Touch || input.lastSource === Source.Gamepad;
          assist.apply(player, lookScratch[2], lookScratch[3], dt, settings.value.aimAssist && assisted && !realistic, arsenal.ads);
        }
      }
    },
    tick(dt, first) {
      // hit-stop: the world nearly freezes for a few frames on a kill
      if (feel.hitStop > 0) { feel.hitStop -= dt; dt *= 0.08; }
      ctx.time += dt;
      if (mode !== 'menu' && !ended) missionTime += dt;
      player.noSprint = arsenal.fireBlocksSprint;
      player.frozen = health.dead || health.downed || pausedOverlayOnly;
      if (!player.riding) player.tick(dt);
      // combat runs inside a guard: an error is shown on screen (phones have no console) and the
      // base stays playable
      try {
        arsenal.tick(dt, player.x, player.y + player.eye, player.z, player.yaw, player.pitch, started && !health.dead && !health.downed && !pausedOverlayOnly && !cards.isOpen && !player.riding);
        arsenal.update();
        if (started && !health.dead) skirmish.update(dt);
        if (started && !ended && hostPicked && clientPicked) director.update(dt);
        // between waves: next wave once both players picked their upgrade
        if (director.state === 'cleared' && hostPicked && clientPicked && !cards.isOpen && director.t > 2.4) {
          // after wave 4 the fight moves to base 2: the drive starts, wave 5 begins on arrival
          if (director.wave === 4 && base === 1) { if (drive.state === 'off') { startDrive(); coop?.sendDrive('start'); } }
          else if (director.wave < 10) director.begin(director.wave + 1);
        }
        const onGun = emps.mine ? empTick() : false;
        if (!onGun && !airTick() && !poolTick(dt) && !armoryTake() && !warehouseTake() && !empTick()) driveTick(dt);
        // firing from a vehicle, a gun mount or an aircraft: the engines dip so the gunfire stays on top
        audio.duckEngines(player.riding && input.isDown('fire') && !health.dead);
        if (air.built) {
          air.update(dt, air.mine && !health.dead && !pausedOverlayOnly ? airInput(air.mine.kind) : null);
          if (air.mine) { const a = air.mine; player.ride(a.x, a.y + 1.6, a.z); touch.setDriving(true, 'drive', true, false); }
        }
        // which bases' guns are live: KESTREL's always, NILE's when it is drawn, the towers online
        const grp = `${world.root.visible ? 1 : 0}${world2.root.visible ? 1 : 0}${onlineOn ? 1 : 0}`;
        if (grp !== empGroups) { empGroups = grp; emps.setGroup('kestrel', world.root.visible); emps.setGroup('nile', world2.root.visible); emps.setGroup('expanse', onlineOn); }
        if (emps.mine) {
          const sp = emps.seat(poolSeat);
          player.ride(sp.x, sp.y + 0.05, sp.z);
          touch.setDriving(true, 'gunner', false, false);
        }
        emps.tick(dt, !!emps.mine && input.isDown('fire') && !health.dead && !health.downed && !pausedOverlayOnly, camera.position.x, camera.position.z);
        if (started && !ended && onlineOn && mode !== 'client') armorSquad.update(dt);
        if (started && !ended && outposts.built) bayTick(dt);
        battle.tickAir(dt);
        sideTick();
        if (started && !ended && battle.active) {
          battle.update(dt);
          if (respawnAt > 0) { respawnAt -= dt; if (respawnAt <= 0) respawn(); }
          if (playerMedic && !health.dead && health.health < 100) health.heal(2.5 * dt, 0);
          battleHudT -= dt;
          if (battleHudT <= 0) { battleHudT = 0.25; battleHudUpdate(); }
        }
        armory.update(dt);
        outposts.update(dt);
        // parked vehicles far from the camera are not drawn (each is several draw calls)
        for (const v of motorPool.vehicles) v.object.visible = v.driver !== null || v.passenger !== null || Math.hypot(v.x - camera.position.x, v.z - camera.position.z) < 320;
        if (started && !ended) bot.update(dt, player.x, player.y, player.z, player.yaw, player.riding);
        heat.update(dt);
        // co-op: both players down = mission failed (host decides)
        if (coop && mode === 'host' && health.downed && coop.partner.downed && !ended) endMission(false);
        enemies.update(dt);
        proj.update(dt);
        explosiveProps.update(dt);
        pickups.update(dt);
        health.update(dt);
      } catch (e) { showError(e); }
      physics.world.step();
      if (first) input.consumeEdges();
    },
    afterTicks() { /* the director runs inside tick() */ },
    render(alpha, frameDt) {
      renderer.info.reset();
      // aiming down sights zooms the world camera
      adsBlend += ((arsenal.ads ? 1 : 0) - adsBlend) * Math.min(1, frameDt / WEAPONS[arsenal.current].adsTime * 2.2);
      rig.zoom = 1 - (1 - WEAPONS[arsenal.current].adsFov) * adsBlend;
      rig.shake = feel.shake;
      if (player.landedThisTick) vm.land(player.landingImpact);
      rig.update(alpha, frameDt);
      if (player.riding && drive.vehicle && drive.seated && !motorPool.mine) drive.vehicle.updateCamera(frameDt, camera);
      if (motorPool.active) motorPool.render(frameDt, camera);
      if (emps.mine) emps.updateCamera(frameDt, camera);
      if (air.mine) air.updateCamera(frameDt, camera);
      camPos.copy(camera.position);
      env.update(frameDt, camPos);
      dust.update(loop.frameCount / 60, camPos, env.params.dustColor, env.params.dustOpacity);
      shafts.update(loop.frameCount / 60, camPos, env.sunDirection, env.params.dustColor, env.params.dustOpacity);
      haze?.update(loop.frameCount / 60, camPos, env.sunDirection, env.params.dustColor, env.params.dustOpacity);
      vm.update(frameDt, {
        lookYaw: lookScratch[0] + lookScratch[2], lookPitch: lookScratch[1] + lookScratch[3],
        speed: Math.hypot(player.vx, player.vz), grounded: player.groundedStable, sprinting: player.sprinting,
        ads: arsenal.ads, adsTime: WEAPONS[arsenal.current].adsTime, crouched: player.crouched,
      });
      if (slowmo > 0) { slowmo -= frameDt; if (slowmo <= 0) loop.timeScale = 1; }
      try {
        coop?.update(frameDt);
        drive.render(frameDt, player.x, player.z, touchMode ? t('drive.promptTouch') : t('drive.prompt'));
        touch.setInteract(drive.canEnter(player.x, player.z) || motorPool.canEnter(player.x, player.z) || (!player.riding && armory.canTake(player.x, player.z) && !bazookaFull()) || (!player.riding && !!outposts.pickupAt(player.x, player.z)) || (!player.riding && !!emps.nearest(player.x, player.y, player.z)) || (!player.riding && air.built && onlineOn && !!air.nearest(player.x, player.z)));
        vehicleHud();
        enemies.render(frameDt);
        battle.render(frameDt);
        bot.render(frameDt);
        fx.setViewport(renderer.domElement.height, camera.fov);
        fx.update(frameDt);
      } catch (e) { showError(e); }
      feel.update(frameDt);
      hud.update(frameDt);
      camera.getWorldDirection(eyeRay);
      audio.setListener(camPos.x, camPos.y, camPos.z, eyeRay.x, eyeRay.y, eyeRay.z);
      // world pass, then the view model in its own pass on top
      renderer.autoClear = true;
      if (camOverride) { camera.position.copy(camOverride.p); camera.lookAt(camOverride.t); camera.updateMatrixWorld(); }
      renderer.render(scene, camera);
      sunV.copy(env.sun.position).sub(env.sun.target.position).normalize();
      vm.syncLights(camera, sunV, env.sun.color, env.sun.intensity, env.hemi.color, env.hemi.groundColor, env.hemi.intensity, scene.environment, scene.environmentIntensity);
      renderer.autoClear = false;
      renderer.clearDepth();
      if (started && !health.dead && !player.riding) { try { renderer.render(vm.scene, vm.camera); } catch (e) { showError(e); } }
      renderer.autoClear = true;
      lastCalls = renderer.info.render.calls;
      lastTris = renderer.info.render.triangles;
      // HUD
      hud.setVisible(started);
      hudT -= frameDt;
      if (hudT <= 0) { hudT = 0.1; hud.setVitals(health.health, health.armour); hud.setKills(enemies.kills, enemies.alive); }
      hud.setCrosshair(arsenal.spreadNow, camera.fov, window.innerHeight, adsBlend > 0.6, arsenal.onTarget || assist.closeness > 0.6);
      hud.setReload(arsenal.state === 'reloading' ? arsenal.reloadProgress : 0);
      // stage 3 HUD
      if (mode !== 'menu') {
        const boss = enemies.boss && !enemies.boss.defeated ? { name: t('boss.name'), frac: enemies.boss.phaseFrac, phase: enemies.boss.phase, warn: enemies.boss.beamWarning ? t('boss.beam') : enemies.boss.coreExposed ? t('boss.core') : '' } : null;
        stageHud.update(frameDt, heat, boss);
        stageHud.setWave(director.wave, mode === 'client' ? (coop?.clientRemaining ?? 0) : director.state === 'active' ? director.remaining : 0);
        tracked.length = 0;
        for (const e of enemies.enemies) {
          if (!e.alive) continue;
          if (e.type === 'skybreaker') tracked.push({ x: e.x, y: e.y, z: e.z, kind: 'boss' });
          else if (e.air) tracked.push({ x: e.x, y: e.y, z: e.z, kind: 'air' });
          else if (e.marked) tracked.push({ x: e.x, y: e.y + 2.2, z: e.z, kind: 'marked' });
        }
        if (pickups.crateActive) { const c = pickups.cratePos; tracked.push({ x: c.x, y: 1.5, z: c.z, kind: 'beacon' }); }
        if (drive.state === 'brief' && drive.vehicle && !player.riding) tracked.push({ x: drive.vehicle.x, y: 3.4, z: drive.vehicle.z, kind: 'beacon' });
        if (coop) tracked.push({ x: coop.partner.x, y: coop.partner.y + 2.1, z: coop.partner.z, kind: 'partner' });
        stageHud.updateTracked(tracked, camera, window.innerWidth, window.innerHeight);
        stageHud.setLock(arsenal.current === 'skylance' ? arsenal.lockTarget : null, arsenal.lockProgress, arsenal.locked, camera, window.innerWidth, window.innerHeight);
        if (coop) {
          if (health.downed) stageHud.setCoop('coop.youDown');
          else if (coop.partner.downed) stageHud.setCoop(coop.reviveT > 0 ? 'coop.reviving' : 'coop.partnerDown', coop.reviveT > 0 ? coop.reviveT / 3 : -1);
          else stageHud.setCoop('');
        }
        touch.setGrenades(arsenal.grenades, arsenal.grenadesLocked);
        touch.setSlideCooldown(Math.max(0, player.slideCooldown) / Math.max(0.01, 1.0 * player.slideCooldownMul));
        touch.setFury(heat.fury >= 100 && heat.furyActive <= 0, heat.furyActive > 0);
      }
      if (health.health <= 30 && !health.dead) { heartbeat -= frameDt; if (heartbeat <= 0) { heartbeat = 1.1; audio.play('heartbeat', 'ui', 0.6); } }
      const ms = frameDt * 1000;
      frameMs += (ms - frameMs) * 0.1;
      fps = 1000 / frameMs;
      if (dynres.update(ms, frameDt)) { applySize(); dust.setPixelRatio(renderer.getPixelRatio()); }
    },
  });
  // Rendering runs from the start so the airbase is visible behind the menus.
  loop.paused = true;
  loop.maxFps = settings.value.fpsCap;
  loop.start();

  if (DEBUG) {
    installDebug({
      renderer, input, player, env, nav, layout, tier, perf,
      isPaused: () => paused, setPaused, startGame, simTime: () => loop.simTime,
      combat: { enemies, health, arsenal, vm, physics, restart, skirmish, camera, audio: audio as unknown as { play: (...a: never[]) => void } },
      game: {
        director, heat, upgrades, cards, results, menu, coopScreen, stageHud, pickups,
        startMission: (m: 'solo' | 'host' | 'client') => startMission(m), toMenu: () => toMenu(), endMission: (v: boolean) => endMission(v),
        mode: () => mode, upgradeIds: UPGRADES.map(u => u.id), coop: () => coop, beginCoop: (l: Link) => beginCoop(l), Link, mods, env, loop,
        /** Phase 3 battle modes. */
        battle: {
          start: (m: BattleMode, over: Partial<BattleConfig> = {}) => { battleCfg = { ...defaultConfig('large', m, !!coop, getLang() === 'ar'), ...over }; practice = false; startMission(coop?.isHost ? 'host' : 'solo'); },
          active: () => battle.active,
          status: () => battle.status(),
          crews: () => battle.crewState(),
          zones: () => battle.zoneSpots,
          outposts: () => battle.outpostSpots,
          buildings: () => battle.buildingsLeft,
          allies: () => battle.allies.list.filter(a => a.alive).map(a => ({ role: a.role, x: Math.round(a.x), z: Math.round(a.z), riding: a.riding, kills: a.kills })),
          puppets: () => battle.allies.puppetCount,
          capture: (id: string) => battle.debugCapture(id),
          blowAll: () => battle.debugBlowAll(),
          strike: () => battle.debugStrike(),
          raid: () => battle.debugRaid(),
          realistic: () => ({ on: realistic, taken: health.takenMul, lethality: Enemy.lethality, lives: battle.playerLives, cross: getComputedStyle(document.querySelector('.hud-cross')!).opacity, mini: !miniBox.classList.contains('hidden') }),
          air: () => air.state(),
          airStats: () => ({ ...air.stats }),
          airTo: (k: 'heli' | 'jet') => { const a = air.list.find(q => q.kind === k); if (!a) return false; player.teleport(a.x + 4, 0.05, a.z + 2, 0); return true; },
          airSet: (y: number, speed: number, pitch = 0) => { const a = air.mine; if (!a) return false; a.y = y; a.pitch = pitch; if (a.kind === 'jet') { a.speed = speed; a.throttle = speed / 260; } else { a.vx = Math.sin(a.yaw) * speed; a.vz = Math.cos(a.yaw) * speed; } return true; },
          raids: () => battle.enemyRaids,
          convoy: () => ({ ...battle.convoyStats, crews: battle.crewState() }),
          battalion: () => battle.debugBattalion(),
          battalions: () => battle.battalionState(),
          lmgTaken: () => [...lmgTaken],
          grenades: () => ({ locked: arsenal.grenadesLocked, count: arsenal.grenades }),
          engineGain: () => +audio.engineGain.toFixed(3),
          audioDropped: () => ({ ...audio.dropped }),
          shots: () => arsenal.shotsFired,
          toPickup: (w: string) => { const [x, z] = outposts.pickupSpot(w as 'lmg'); player.teleport(x, 0.05, z, 0); },
          drivePlayer: (kind: string) => { const v = motorPool.vehicles.find(q => q.kind === kind && !motorPool.ai.has(q.id) && q.driver === null); if (!v) return false; player.teleport(v.x + 2.2, 0.05, v.z, 0); return v.id; },
          lives: () => battle.playerLives,
          respawnIn: () => respawnAt,
          medic: () => playerMedic,
          setup: () => ({ open: battleSetup.isOpen, map: battleSetup.cfg.map, mode: battleSetup.cfg.mode, squad: battleSetup.cfg.squad.length }),
          time: (s: number) => { battle.time = s; },
          enemiesOnField: () => enemies.enemies.filter(e => e.alive && !e.air).length,
          config: (m: BattleMode) => defaultConfig('large', m, true, getLang() === 'ar'),
          /** A real explosion on outpost i's bunker (explosives bring buildings down). */
          boomAt: (i: number) => {
            const o = battle.outpostSpots[i], b = battle.buildings[i * 3];
            if (!o || !b) return;
            const dx = o[0] - b.px, dz = o[1] - b.pz, l = Math.hypot(dx, dz) || 1;
            ctx.explode(b.px + dx / l * 5.5, 1.5, b.pz + dz / l * 5.5, 8, 600, true, 1.5);
          },
          die: () => { const g = health.god; health.god = false; health.damage(9999, player.x + 5, player.z); health.damage(9999, player.x + 5, player.z); health.god = g; },
          player: () => ({ x: Math.round(player.x), z: Math.round(player.z), dead: health.dead, hp: Math.round(health.health), riding: !!motorPool.mine, weapon: arsenal.current, lmg: arsenal.lmgUnlocked }),
          hud: () => { const el = document.getElementById('battle-hud'); return el && !el.classList.contains('hidden') ? el.textContent : null; },
          state: () => battle.state,
          compounds: () => battle.compounds.map(c => ({ x: Math.round(c.x), z: Math.round(c.z), h: c.h, gates: c.gates.length, zone: c.zone?.id ?? null })),
          garrison: () => ({ soldiers: battle.garrisoned, armor: battle.stationedArmor, guards: enemies.enemies.filter(e => e.alive && (e as unknown as { guard?: boolean }).guard).length, inBases: battle.compounds.map(c => enemies.enemies.filter(e => e.alive && Math.abs(e.x - c.x) < c.h + 4 && Math.abs(e.z - c.z) < c.h + 4).length) }),
          radioOpen: () => openRadio(),
          radioPick: (x: number, z: number) => tacMap.pick(x, z),
          radio: () => ({ open: tacMap.isOpen, calls: radioCalls, jets: battle.jetsInAir, cooldown: +Math.max(0, radioReadyAt - ctx.time).toFixed(1), strikes: battle.strikeCount, side: !side.classList.contains('hidden'), radioBtn: !side.querySelector('.bs-radio')!.classList.contains('hidden'), cmdBtn: !side.querySelector('.bs-cmd')!.classList.contains('hidden') }),
          cmdOpen: () => openCommand(),
          cmd: () => ({ open: battleSetup.isOpen && battleSetup.commandMode, order: battle.order, squad: battle.squadState() }),
          bays: () => ({ bays: bays.map(b => ({ kind: b.kind, x: Math.round(b.x), z: Math.round(b.z), vid: b.vid, home: b.home })), refills: bayRefills, vehicles: motorPool.vehicles.length, base: poolBase }),
        },
        /** Debug / tests: jump the battle to a base (player to its spawn). */
        toBase: (b: 1 | 2) => {
          if (player.riding) player.unride(player.x, player.z);
          if (b === 1 || drive.state === 'off') drive.reset();
          setBase(b); touch.setDriving(false);
          const L = b === 1 ? layout : layout2;
          player.teleport(L.playerSpawn.pos.x, L.playerSpawn.pos.y, L.playerSpawn.pos.z, L.playerSpawn.yaw);
        },
        base: () => base,
        layoutNow: () => (base === 2 ? layout2 : layout),
        navNow: () => (base === 2 ? nav2 : nav),
        /** Imported-model and graphics-tier state for the runtime tests. */
        models: () => {
          const slots = Object.fromEntries([...vm.slots.entries()].map(([id, sl]) => [id, (sl.root.userData.glb as string | undefined) ?? (sl.root.getObjectByName('grenade_glb') ? 'grenade' : 'code')]));
          const list = enemies.enemies;
          const air = list.filter(e => ['gnat', 'vulture', 'javelin', 'mule'].includes(e.type)).map(e => ({ type: e.type, glb: !!(e as unknown as { glb: unknown }).glb }));
          const tanks = list.filter(e => e.type === 'tank').map(e => ({ alive: e.alive, hp: Math.round(e.hp), x: +e.x.toFixed(1), z: +e.z.toFixed(1), state: (e as unknown as { state?: string }).state ?? '' }));
          const enemyGuns = list.filter(e => ['trooper', 'rusher'].includes(e.type)).map(e => !!(e as unknown as { rig?: { weapon: THREE.Object3D } }).rig?.weapon.children.some(c => c.name.startsWith('glb_')));
          return { slots, air, tanks, enemyGuns, fireballs: fx.fireballs.activeCount, crate: !!pickups.root.getObjectByName('supply_crate_glb') };
        },
        gfx: () => ({ geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, heapMB: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576), tier: tier.tier, shadows: renderer.shadowMap.enabled, shadowMap: tier.shadowMapSize, far: camera.far, dpr: +renderer.getPixelRatio().toFixed(2), antialias: tier.antialias, particles: particleDensity(tier.tier), dust: tier.dustCount, haze: tier.haze, shadowType: (['Basic', 'PCF', 'PCFSoft', 'VSM'] as const)[renderer.shadowMap.type] ?? String(renderer.shadowMap.type), toneMapping: renderer.toneMapping === THREE.ACESFilmicToneMapping ? 'ACES' : String(renderer.toneMapping), envMap: !!scene.environment }),
        /** What the melee ray would hit straight ahead (world collider id, enemy type, distance). */
        probe: (dist = 3) => {
          const hit: RayHit = { toi: 0, nx: 0, ny: 0, nz: 0, handle: -1 };
          const ok = physics.rayHit(player.x, player.y + player.eye, player.z, -Math.sin(player.yaw) * Math.cos(player.pitch), Math.sin(player.pitch), -Math.cos(player.yaw) * Math.cos(player.pitch), dist, GROUP_WORLD | GROUP_ENEMY, hit, player.body);
          if (!ok) return null;
          const t = ctx.hits.get(hit.handle), w = physics.worldColliders.get(hit.handle);
          return { toi: +hit.toi.toFixed(2), enemy: t ? (t.target as unknown as { type?: string }).type ?? 'target' : null, world: w ? (w.data?.id ?? w.mat) : null, player: { x: +player.x.toFixed(2), z: +player.z.toFixed(2), yaw: +player.yaw.toFixed(2), pitch: +player.pitch.toFixed(2) } };
        },
        freezeEnemies: (on: boolean) => { ctx.enemyTimeScale = on ? 0 : 1; },
        paused: () => ({ overlayOnly: pausedOverlayOnly, dead: health.dead, cam: [+camera.position.x.toFixed(2), +camera.position.y.toFixed(2), +camera.position.z.toFixed(2)], shake: +feel.shake.toFixed(3), weapon: arsenal.current, state: arsenal.state, paused, cards: cards.isOpen, started, ended, mode, menuHidden: menu.el.classList.contains('hidden'), resultsHidden: results.el.classList.contains('hidden') }),
        explode: (scale: number) => { const p = player; ctx.explode(p.x - Math.sin(p.yaw) * 12, 0.3, p.z - Math.cos(p.yaw) * 12, 3, 0, true, scale); },
        drive: {
          start: () => { startDrive(); coop?.sendDrive('start'); },
          state: () => ({ state: drive.state, seated: drive.seated, riding: player.riding, base, vehicle: drive.vehicle ? { x: +drive.vehicle.x.toFixed(2), z: +drive.vehicle.z.toFixed(2), speed: +drive.vehicle.speed.toFixed(2), yaw: +drive.vehicle.yaw.toFixed(2) } : null, touchDriving: touch.driving }),
          toVehicle: () => { const v = drive.vehicle; if (!v) return false; const e = v.exitPoint('driver'); player.teleport(e.x, 0.05, e.z); return true; },
          skip: () => drive.skip(),
        },
        online: {
          host: () => { menu.onOnline(); return onlineScreen.onCreate(); },
          join: (code: string) => { menu.onOnline(); onlineScreen.showJoin(code); joinRoom(code); },
          /** Tests: start straight away (the campaign, or a battle config) without the setup screen. */
          start: (cfg?: BattleConfig) => { if (coop?.isHost && coop.link.open) { battleCfg = cfg ?? null; startMission('host'); } },
          chat: (text: string) => chatSend(text),
          probe: async () => Promise.all(relaySpecs().map(sp => probeRelay(sp.name))),
          relays: () => room?.relays ?? [],
          state: () => {
            const vis = (el: Element | null) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
            const qr = onlineScreen.el.querySelector('.room-qr canvas');
            return {
              screen: !onlineScreen.el.classList.contains('hidden'), lobby: lobby.isOpen,
              code: onlineScreen.el.querySelector('.room-code')?.textContent ?? '', link: onlineScreen.el.querySelector('.room-link')?.textContent ?? '',
              status: onlineScreen.el.querySelector('.online-status')?.textContent ?? '',
              qr: vis(qr), qrBox: vis(onlineScreen.el.querySelector('.room-qr .qr-white')), card: vis(onlineScreen.el.querySelector('.tx-body')), view: { w: innerWidth, h: innerHeight },
              qrPixels: qr ? (qr as HTMLCanvasElement).width : 0,
              slots: [...lobby.el.querySelectorAll('.lobby-slot')].map(e => e.classList.contains('on')),
              startButton: !!lobby.el.querySelector('[data-act="start"]'), startEnabled: !!lobby.el.querySelector('[data-act="start"]:not([disabled])'),
              lobbyChat: [...lobby.el.querySelectorAll('.chat-line')].map(e => e.textContent), gameChat: [...chatHost.querySelectorAll('.chat-line')].map(e => e.textContent),
              toasts: chatHost.querySelectorAll('.chat-toast').length, chatVisible: !chatHost.classList.contains('hidden'),
              online, onlineOn, practice, serverCheck, practiceShown: !practiceCard.classList.contains('hidden') ? practiceCard.textContent : '', vehicles: motorPool.vehicles.length, vehicleAt: motorPool.vehicles.map(v => [Math.round(v.x), Math.round(v.z)]), playerAt: [Math.round(player.x), Math.round(player.z)], enemies: enemies.enemies.filter(e => !e.roaming).length, waves: director.enabled, mode, coop: !!coop, linkOpen: !!coop?.link.open, signal: [...signalLog],
            };
          },
        },
        world: () => ({ expanse: expanse?.stats ?? null, visible: !!expanse?.root.visible, far: camera.far, y: +player.y.toFixed(2), x: +player.x.toFixed(1), z: +player.z.toFixed(1), grounded: player.groundedStable }),
        pool: {
          state: () => ({ mine: motorPool.mine && { i: vIndex(motorPool.mine.id), seat: motorPool.mine.seat }, partner: motorPool.partner && { i: vIndex(motorPool.partner.id), seat: motorPool.partner.seat }, cam: motorPool.camMode, status: motorPool.status(), stats: { ...motorPool.weapons.stats }, riding: player.riding, touch: touch.vehicleMode, vehicles: motorPool.vehicles.map(v => ({ kind: v.kind, x: +v.x.toFixed(2), z: +v.z.toFixed(2), yaw: +v.yaw.toFixed(3), speed: +v.speed.toFixed(2), aimYaw: +v.aimYaw.toFixed(3) })) }),
          rig: (i: number) => motorPool.vehicles[i]?.rigState() ?? null,
          to: (i: number) => { const v = motorPool.vehicles[i]; if (!v) return false; const e = v.exitPoint('driver'); player.teleport(e.x, 0.05, e.z); return true; },
          aim: (dYaw: number, dPitch: number) => motorPool.look(dYaw, dPitch),
          /** Gunner: turns the mount onto the nearest live ground enemy's chest. */
          aimAtNearest: () => {
            const v = motorPool.myVehicle; if (!v) return null;
            const m = v.dushka.muzzle.getWorldPosition(new THREE.Vector3());
            let best: Enemy | null = null, bd = 1e9;
            for (const e of enemies.enemies) { if (!e.alive || e.air) continue; const d = Math.hypot(e.x - m.x, e.z - m.z); if (d < bd) { bd = d; best = e; } }
            if (!best) return null;
            const dx = best.x - m.x, dz = best.z - m.z, dy = best.y + 1.2 - m.y;
            let want = Math.atan2(dx, dz) - v.yaw - v.aimYaw; while (want > Math.PI) want -= Math.PI * 2; while (want < -Math.PI) want += Math.PI * 2;
            motorPool.look(want, Math.atan2(dy, Math.hypot(dx, dz)) - v.aimPitch);
            return { dist: +bd.toFixed(1), aimYaw: +v.aimYaw.toFixed(3), aimPitch: +v.aimPitch.toFixed(3) };
          },
          cam: () => ({ x: +camera.position.x.toFixed(2), y: +camera.position.y.toFixed(2), z: +camera.position.z.toFixed(2) }),
          spawnTarget: (dist: number) => {
            // a soldier in front of the gunner's mount, for the weapon checks
            const v = motorPool.myVehicle; if (!v) return false;
            const d = v.aimDir(new THREE.Vector3());
            enemies.add(enemies.makeGround('trooper', v.x + d.x * dist, v.z + d.z * dist));
            return true;
          },
        },
        bot: {
          on: (b: boolean) => { botWanted = b; menu.setBot(b); },
          state: () => ({ enabled: bot.enabled, kills: bot.kills, shots: bot.shots }),
          /** A trooper `dist` metres in front of the player (it is held still). */
          target: (dist: number) => { const e = enemies.add(enemies.makeGround('trooper', player.x - Math.sin(player.yaw) * dist, player.z - Math.cos(player.yaw) * dist)); (e as unknown as { holdStill?: boolean }).holdStill = true; return true; },
        },
        armor: {
          state: () => ({
            active: armorSquad.active, passive: armorSquad.passive, destroyed: armorSquad.destroyed,
            units: enemies.enemies.filter((e): e is Armor => e instanceof Armor).map(e => ({ id: e.netId, kind: e.kind, variant: e.variant, x: Math.round(e.x), z: Math.round(e.z), alive: e.alive, hp: +e.hpFrac.toFixed(3), engaged: e.engaged, gunYaw: +e.gunYaw.toFixed(3), gunPitch: +e.gunPitch.toFixed(3), heading: +e.heading.toFixed(3), shots: e.shotsFired, puppet: e.puppet, passive: e.passive, dist: Math.round(e.dist) })),
          }),
          /** An enemy vehicle `dist` m in front of the player, facing them (`hold`: stands still, holds fire). */
          spawn: (kind: 'tank' | 'truck', dist: number, hold = false) => {
            const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
            const x = player.x + fx * dist, z = player.z + fz * dist;
            const u = new Armor(enemies, kind, x, z, Math.atan2(player.x - x, player.z - z));
            u.passive = false; u.hold = hold;
            enemies.add(u);
            return u.netId;
          },
          spawnAt: (kind: 'tank' | 'truck', x: number, z: number, hold = false, variant = 0) => {
            const u = new Armor(enemies, kind, x, z, Math.atan2(player.x - x, player.z - z), variant);
            u.passive = false; u.hold = hold;
            enemies.add(u);
            return u.netId;
          },
          place: (id: number, x: number, z: number) => { const e = enemies.enemies.find(q => q.netId === id); if (!e) return false; e.x = x; e.z = z; return true; },
          hold: (id: number, on: boolean) => { const e = enemies.enemies.find(q => q.netId === id); if (e instanceof Armor) e.hold = on; return !!e; },
          /** Points the player's view at an enemy vehicle's hull. */
          lookAt: (id: number) => {
            const e = enemies.enemies.find(q => q.netId === id); if (!e) return null;
            const dx = e.x - player.x, dz = e.z - player.z, dy = 1.3 - (player.y + player.eye);
            player.yaw = Math.atan2(-dx, -dz); player.pitch = Math.atan2(dy, Math.hypot(dx, dz));
            return { dist: +Math.hypot(dx, dz).toFixed(1) };
          },
          /** The seated player's guns onto an enemy vehicle (gunner or crew driver). */
          gunAt: (id: number) => {
            const v = motorPool.myVehicle, e = enemies.enemies.find(q => q.netId === id); if (!v || !e) return null;
            const m = (v.cls === 'tank' ? v.cannonMuzzle : v.dushka.muzzle).getWorldPosition(new THREE.Vector3());
            const dx = e.x - m.x, dz = e.z - m.z, dy = 1.4 - m.y;
            let want = Math.atan2(dx, dz) - v.yaw - v.aimYaw; while (want > Math.PI) want -= Math.PI * 2; while (want < -Math.PI) want += Math.PI * 2;
            motorPool.look(want, Math.atan2(dy, Math.hypot(dx, dz)) - v.aimPitch);
            return { aimYaw: +v.aimYaw.toFixed(3), aimPitch: +v.aimPitch.toFixed(3), dist: +Math.hypot(dx, dz).toFixed(1) };
          },
          shots: () => ({ rpgFired: proj.rpgFired, rpgHits: proj.rpgHits, mounted: { ...motorPool.weapons.stats }, last: motorPool.weapons.lastShot }),
        },
        m2: {
          list: () => emps.list.map(e => ({ i: e.index, id: e.id, group: e.group, x: +e.x.toFixed(1), y: +e.y.toFixed(2), z: +e.z.toFixed(1), yaw: +e.yaw.toFixed(3), ladder: e.ladder, active: emps.isActive(e), visible: e.rig.root.visible, manned: e.manned })),
          /** Stands the player where they can man position i (at a tower's foot for the towers). */
          to: (i: number) => {
            const e = emps.list[i]; if (!e) return false;
            if (e.ladder) player.teleport(e.x - Math.sin(e.yaw) * 4, 0.05, e.z - Math.cos(e.yaw) * 4, e.yaw + Math.PI);
            else player.teleport(e.x - Math.sin(e.yaw) * 1.6, e.y + 0.05, e.z - Math.cos(e.yaw) * 1.6, e.yaw + Math.PI);
            return true;
          },
          state: () => {
            const e = emps.mine;
            return { mine: e ? e.index : -1, id: e?.id ?? null, aimYaw: e ? +e.aimYaw.toFixed(3) : 0, aimPitch: e ? +e.aimPitch.toFixed(3) : 0, nodeYaw: e ? +e.rig.yaw.rotation.y.toFixed(3) : 0, nodePitch: e ? +e.rig.pitch.rotation.x.toFixed(3) : 0, stats: { ...emps.stats }, last: emps.lastShot, riding: player.riding, playerY: +player.y.toFixed(2), touch: touch.vehicleMode };
          },
          /** Points the manned gun at an enemy (tests). */
          aimAt: (id: number) => {
            const e = emps.mine, t = enemies.enemies.find(q => q.netId === id); if (!e || !t) return null;
            const m = e.rig.muzzle.getWorldPosition(new THREE.Vector3());
            const dx = t.x - m.x, dz = t.z - m.z, dy = (t.y + t.aimHeight * 0.6) - m.y;
            let want = Math.atan2(dx, dz) - e.yaw - e.aimYaw; while (want > Math.PI) want -= Math.PI * 2; while (want < -Math.PI) want += Math.PI * 2;
            emps.look(want, Math.atan2(dy, Math.hypot(dx, dz)) - e.aimPitch);
            return { dist: +Math.hypot(dx, dz).toFixed(1) };
          },
        },
        gates: () => layout.spawnGates.map(g => ({ id: g.id, x: g.pos.x, z: g.pos.z, fx: g.facing.x, fz: g.facing.z })),
        /** Each weapon and the sound it fires with (they must all differ). */
        weaponSounds: () => ({
          'AK-47': 'carbine', Shotgun: 'shotgun', 'Skylance AA': 'missile', 'RPG-7 bazooka': 'rpg_launch', Grenade: 'grenade_blast',
          'Dushka (technical)': 'dushka', 'Rocket pods': 'rocket_whistle', 'Tank cannon': 'tank_fire', 'Tank coax 7.62': 'coax',
          'M2 Browning .50': 'm2', 'Teammate M4': 'bot_rifle', 'Enemy rifle': 'enemy_rifle', 'Enemy LMG': 'lmg', 'Enemy shotgun': 'enemy_shotgun',
          'Helicopter 30 mm': 'chaingun', 'M249 SAW': 'm249',
        }),
        outposts: {
          ready: () => outposts.built,
          stats: () => ({ ...outposts.stats(), vehicles: motorPool.vehicles.map(v => v.kind), visible: outposts.root.visible }),
          doors: () => outposts.warehouses.map(w => ({ id: w.def.id, broken: w.broken, hp: +w.hpFrac.toFixed(3), hits: w.hits, x: +w.doorX.toFixed(1), z: +w.doorZ.toFixed(1) })),
          /** 14 m in front of a warehouse door, looking at it. */
          toDoor: (id: string, dist = 14) => {
            const w = outposts.warehouses.find(q => q.def.id === id); if (!w) return false;
            const dx = w.doorX - w.def.x, dz = w.doorZ - w.def.z, l = Math.hypot(dx, dz);
            const px = w.doorX + dx / l * dist, pz = w.doorZ + dz / l * dist;
            player.teleport(px, 0.05, pz, Math.atan2(-(w.doorX - px), -(w.doorZ - pz)));
            player.pitch = Math.atan2(2.5 - (0.05 + player.eye), dist);
            return true;
          },
          hit: (id: string, amount: number) => { const w = outposts.warehouses.find(q => q.def.id === id); if (!w) return -1; w.hurt(amount); return w.hpFrac; },
          toPickup: (what: 'lmg' | 'rpg' | 'supply') => { const [x, z] = outposts.pickupSpot(what); player.teleport(x, 0.05, z, 0); player.pitch = 0; return outposts.pickupAt(player.x, player.z); },
          inside: () => outposts.warehouses.filter(w => w.inside(player.x, player.z)).map(w => w.def.id),
          /** A fixed camera for screenshots: the player hangs at (x, y, z) looking at (tx, ty, tz); land() ends it. */
          hover: (x: number, y: number, z: number, tx: number, ty: number, tz: number) => {
            player.teleport(x, 0.05, z, Math.atan2(-(tx - x), -(tz - z)));
            player.frozen = true;
            camOverride = { p: new THREE.Vector3(x, y, z), t: new THREE.Vector3(tx, ty, tz) };
            return true;
          },
          land: () => { camOverride = null; player.frozen = false; return true; },
          cam: () => { const d = camera.getWorldDirection(new THREE.Vector3()); const p = camera.getWorldPosition(new THREE.Vector3()); return { p: [+p.x.toFixed(1), +p.y.toFixed(1), +p.z.toFixed(1)], d: [+d.x.toFixed(2), +d.y.toFixed(2), +d.z.toFixed(2)], far: camera.far, override: !!camOverride }; },
          /** What a downward ray finds at (x, z): the ground's height and the collider's id. */
          probe: (x: number, z: number) => { const d = physics.rayDistance(x, 80, z, 0, -1, 0, 90, undefined, GROUP_WORLD); return { top: d < 0 ? null : +(80 - d).toFixed(2) }; },
          weapon: () => ({ current: arsenal.current, state: arsenal.state, lmg: arsenal.lmgUnlocked, ammo: { ...arsenal.ammo[arsenal.current] }, glb: (vm as unknown as { slots: Map<string, { root: THREE.Object3D }> }).slots.get(arsenal.current)?.root.userData.glb ?? null }),
          /** Every warehouse vehicle: kind, class, where it is parked, its rig. */
          vehicles: () => motorPool.vehicles.map((v, i) => ({ i, kind: v.kind, cls: v.cls, x: +v.x.toFixed(1), z: +v.z.toFixed(1), wheels: (v.rigState() as { wheels: string[] }).wheels.length, knuckles: (v.rigState() as { knuckles: string[] }).knuckles.length, turret: (v.rigState() as { nodes: { parts: { turret: boolean } } }).nodes.parts.turret, glb: !!v.object.getObjectByName('body') })),
        },
        /** How often each sound has played (every weapon has its own). */
        sounds: () => Object.fromEntries(audio.counts),
        armory: {
          state: () => ({ visible: armory.root.visible, broken: armory.broken, hp: +armory.hpFrac.toFixed(3), hits: armory.hits, canTake: armory.canTake(player.x, player.z), bazooka: arsenal.bazookaUnlocked, ammo: { ...arsenal.ammo.bazooka }, weapon: arsenal.current, state: arsenal.state }),
          /** In front of the door, looking at it. */
          toDoor: () => { player.teleport(122, 0.05, 25, Math.PI); player.pitch = Math.atan2(1.6 - (0.05 + player.eye), 9); return true; },
          /** Beside the bazooka crate inside. */
          toCrate: () => { player.teleport(122, 0.05, 41.4, Math.PI); player.pitch = 0; return true; },
          /** A hit on the door as if this player shot it (guest: goes to the host). */
          hit: (amount: number) => { armory.hurt(amount, 0, 1); return armory.hpFrac; },
        },
        map: {
          /** Downward rays over the whole online map: every point must land on something solid. */
          probe: (step = 40) => {
            let n = 0, miss = 0, high = 0;
            const lim = 840;
            for (let x = -lim; x <= lim; x += step) for (let z = -lim; z <= lim; z += step) {
              n++;
              const d = physics.rayDistance(x, 60, z, 0, -1, 0, 62, undefined, GROUP_WORLD);
              if (d < 0) miss++; else if (60 - d > 12) high++;
            }
            return { points: n, miss, high };
          },
          /**
           * Rays all round from (x, z) at knee and chest height: anything solid that cannot be seen
           * (an invisible collider that is not a base's fenced perimeter, or a collider of a base that
           * is not drawn) is an invisible wall.
           */
          blockers: (x: number, z: number, range = 450) => {
            const bad = new Map<string, number>();
            const hit: RayHit = { toi: 0, nx: 0, ny: 0, nz: 0, handle: -1 };
            let rays = 0;
            for (let a = 0; a < 360; a += 1.5) for (const h of [0.6, 1.4]) {
              rays++;
              const dx = Math.sin(a * Math.PI / 180), dz = Math.cos(a * Math.PI / 180);
              if (!physics.rayHit(x, h, z, dx, 0, dz, range, GROUP_WORLD, hit)) continue;
              const info = physics.worldColliders.get(hit.handle);
              const c = (info?.data ?? null) as Collider | null;
              const id = c?.id ?? '';
              const hiddenBase = id.startsWith('b2_') && !world2.root.visible;
              const invisible = c?.mat === 'invisible' && !/^(b2_)?bound_/.test(id);
              if (hiddenBase || invisible) bad.set(id, (bad.get(id) ?? 0) + 1);
            }
            return { rays, bad: [...bad.entries()] };
          },
          /** Puts my vehicle near the outer wall facing out. */
          vehicleTo: (x: number, z: number, yaw: number) => { const v = motorPool.myVehicle; if (!v) return false; v.teleport(x, z, yaw); return true; },
        },
        hud: {
          open: () => { panel.open(); panel.showTab('controls'); panel.onCustomize(); },
          drag: (id: string, fx: number, fy: number) => {
            // a real drag on the editor item, in screen fractions
            const el = hudEditor.el.querySelector(`.he-item[data-id="${id}"]`) as HTMLElement | null;
            if (!el) return false;
            const r = el.getBoundingClientRect(), x0 = r.x + r.width / 2, y0 = r.y + r.height / 2, x1 = fx * innerWidth, y1 = fy * innerHeight;
            const o = { bubbles: true, pointerId: 77, pointerType: 'touch', isPrimary: true } as PointerEventInit;
            el.dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: x0, clientY: y0 }));
            for (let k = 1; k <= 6; k++) el.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: x0 + (x1 - x0) * k / 6, clientY: y0 + (y1 - y0) * k / 6 }));
            el.dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: x1, clientY: y1 }));
            return true;
          },
          set: (k: 's' | 'o', pct: number) => { const r = hudEditor.el.querySelector(`[data-k="${k}"]`) as HTMLInputElement; r.value = String(pct); r.dispatchEvent(new Event('input', { bubbles: true })); },
          toggle: () => (hudEditor.el.querySelector('[data-act="vis"]') as HTMLElement).click(),
          save: () => (hudEditor.el.querySelector('[data-act="save"]') as HTMLElement).click(),
          reset: () => (hudEditor.el.querySelector('[data-act="reset"]') as HTMLElement).click(),
          draft: () => hudEditor.draftLayout,
          buttons: () => [...touch.root.querySelectorAll<HTMLElement>('.tbtn')].map(b => { const r = b.getBoundingClientRect(); return { id: b.dataset.id, cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2), size: Math.round(r.width), opacity: getComputedStyle(b).opacity }; }),
          saved: () => { try { return JSON.parse(localStorage.getItem('gd.hud.v1') ?? '{}'); } catch { return null; } },
        },
        music: () => ({ available: music.available, playing: music.playing, level: +music.level.toFixed(3), volume: settings.value.musicVolume, muted: settings.value.musicMuted }),
        setMusic: (v: number, muted: boolean) => settings.update({ musicVolume: v, musicMuted: muted }),
        voice: () => ({ native: hasNativeVoice(), web: typeof window.speechSynthesis !== 'undefined', spoken: [...spokenLines], introMs: introTimes.end && introTimes.start ? Math.round(introTimes.end - introTimes.start) : null }),
      },
    }, uiRoot);
    dynres.enabled = params.get('dynres') !== '0';
  }

  // compile the imported soldier / glove shaders now, not on the first spawn (no hitch mid-fight)
  {
    const warm = new THREE.Group();
    for (const ty of ['trooper', 'rusher', 'gunner'] as const) { const r = createSoldierRig(ty, shadows); r.mesh.position.set(0, -50, 0); warm.add(r.mesh); }
    scene.add(warm);
    try { renderer.compile(scene, camera); renderer.compile(vm.scene, vm.camera); } catch { /* compile is only a warm-up */ }
    scene.remove(warm);
  }
  overlays.progress(1, t('boot.ready'));
  overlays.hide(overlays.boot);
  const forceIntro = params.get('intro') === '1';
  const introTimes = { start: 0, end: 0 };
  if (DEBUG && !forceIntro && params.get('autostart') !== '0' && !touchMode) { mode = 'solo'; startGame(); }
  else if (DEBUG && !forceIntro) { menu.open(); music.start(); handleRoomLink(); }
  else {
    // SD GENESIS cinematic (cannot be skipped; debug / CI builds go straight to the game), then the main menu
    const intro = new Intro(uiRoot);
    intro.onDone = () => { introTimes.end = performance.now(); menu.open(); music.start(); handleRoomLink(); };
    intro.onCue = cue => audio.play(cue === 'bullet' ? 'intro_bullet' : cue === 'burn' ? 'intro_burn' : 'intro_reveal', 'ui', 1);
    intro.onVoice = () => speak(t('intro.voice'));
    const run = () => (introTimes.start = performance.now(), intro.play(() => { audio.unlock(); setTimeout(() => audio.play('intro_hum', 'ui', 1), 60); }));
    // a browser lets the page make sound and speak only after a tap: a one-tap gate before the
    // cinematic (the Android app needs none: its WebView and the TTS bridge play straight away)
    if (hasNativeVoice()) run();
    else {
      const gate = document.createElement('div');
      gate.className = 'intro-gate';
      gate.innerHTML = `<button type="button">${t('intro.tap')}</button>`;
      uiRoot.appendChild(gate);
      gate.addEventListener('click', () => { audio.unlock(); primeVoice(); gate.remove(); run(); }, { once: true });
    }
  }
  checkOrientation();

  // background work after the first frame
  requestAnimationFrame(() => {
    env.preloadAll();
    void props.loadAll();
  });

  // expose for the console in debug builds only
  if (DEBUG) (window as unknown as { __three: unknown }).__three = { scene, camera, renderer };
}

/** Fullscreen + landscape lock on phones, where the browser allows it. */
function requestImmersive(touch: boolean): void {
  if (!touch) return;
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    if (!document.fullscreenElement) {
      const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.();
      Promise.resolve(p).then(lockLandscape, () => {});
    } else lockLandscape();
  } catch { /* not supported (iPhone Safari) */ }
}

function lockLandscape(): void {
  const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  try { o?.lock?.('landscape')?.catch(() => {}); } catch { /* ignore */ }
}

function blockBrowserGestures(): void {
  const prevent = (e: Event) => e.preventDefault();
  document.addEventListener('contextmenu', prevent);
  document.addEventListener('selectstart', prevent);
  document.addEventListener('dragstart', prevent);
  document.addEventListener('gesturestart', prevent); // iOS pinch
  document.addEventListener('gesturechange', prevent);
  document.addEventListener('dblclick', prevent);
  // multi-finger pinch / pull-to-refresh: block default on touchmove outside form controls
  document.addEventListener('touchmove', e => {
    if ((e.target as HTMLElement).closest?.('input, .settings')) return;
    e.preventDefault();
  }, { passive: false });
  document.addEventListener('touchstart', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  document.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
}

boot().catch(err => {
  console.error(err);
  const pre = document.querySelector('#preload .status');
  if (pre) pre.textContent = `Failed to start: ${err instanceof Error ? err.message : String(err)}`;
  const s = document.querySelector('#boot .status');
  if (s) { s.textContent = `Failed to start: ${err instanceof Error ? err.message : String(err)}`; s.classList.add('error'); }
});
