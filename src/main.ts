// GUN DOWN — stage 1 entry: Airbase KESTREL, player movement, lighting, touch controls.
import * as THREE from 'three';
import layoutJson from './world/kestrel-layout.json';
import type { WorldLayout } from './world/layout-types';
import { loadManifest } from './core/assets';
import { GameLoop } from './core/loop';
import { chooseTier, DynamicResolution, isTouchDevice, storeTier, tierSpec, type Tier } from './core/quality';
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
import { Player } from './player/player';
import { CameraRig } from './player/camera-rig';
import { Overlays } from './ui/overlays';
import { Hud } from './ui/hud';
import { detectLang, getLang, onLangChange, setLang, t } from './ui/i18n';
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
import { GROUP_WORLD } from './world/physics';
import type { Damageable } from './combat/types';
import { WEAPONS } from './combat/weapon-defs';
import { SettingsPanel } from './ui/settings-panel';

const layout = layoutJson as unknown as WorldLayout;
const params = new URLSearchParams(location.search);
// Hosted pages only pass a plain #name: #debug (overlay + __gd) and #bench (benchmark) work there too.
const HASH = location.hash.replace('#', '');
const DEBUG = (params.has('debug') && params.get('debug') !== '0') || HASH === 'debug' || HASH === 'bench';
const FORCE_TOUCH = params.get('touch') === '1';

blockBrowserGestures();

async function boot(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const uiRoot = document.getElementById('ui-root')!;
  const settings = new SettingsStore();
  setLang(detectLang(settings.value.lang));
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
  renderer.shadowMap.type = tier.tier === 'HIGH' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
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
  const camera = new THREE.PerspectiveCamera(settings.value.fov, window.innerWidth / window.innerHeight, 0.08, tier.farDistance);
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
  const startLight = (params.get('light') as LightingName | null) ?? 'afternoon';
  env.setLightingState(LIGHTING_STATES.includes(startLight) ? startLight : 'afternoon', 0);
  const props = new Props(layout, manifest, tier, world, shadows);
  scene.add(props.root);
  const nav = new NavGrid(layout, layout.colliders, 0.4);
  const dust = new Dust(tier.dustCount, renderer.getPixelRatio());
  scene.add(dust.points);

  // ---------------------------------------------------------------- player + input
  overlays.progress(0.7, t('boot.weapons'));
  const input = new ActionLayer();
  const player = new Player(physics, input, settings, layout.playerSpawn.pos, layout.playerSpawn.yaw);
  const rig = new CameraRig(camera, player, settings);
  const kbm = new KeyboardMouse(input, canvas, settings);
  const pads = new Gamepads(input, settings);
  const touch = new TouchControls(input, uiRoot, settings);
  touch.setEnabled(touchMode);
  const panel = new SettingsPanel(uiRoot, settings, tier.tier);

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
  const audio = new AudioMixer(tier.tier === 'HIGH');
  const fx = new Effects(shadows);
  scene.add(fx.root);
  // shell casings land silently: nothing plays alongside a shot but the shot itself
  const hud = new Hud(uiRoot);
  const feel = new Feel(settings);
  const targets = new Set<Damageable>();
  const soldierCap = tier.tier === 'LOW' ? 6 : tier.tier === 'MEDIUM' ? 8 : 12;
  const ctx = {
    physics, player, fx, audio, nav, layout, settings, camera, scene, feel, targets,
    hits: new HitRegistry(), tokens: new AttackTokens(3), time: 0, shadows: shadows && tier.tier === 'HIGH', tierSoldierCap: soldierCap,
  } as unknown as CombatCtx;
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
      hud.setDead(true, enemies.kills);
      touch.releaseAll();
      if (document.pointerLockElement) document.exitPointerLock();
      feel.vibrate(300, 1);
    },
  });
  ctx.health = health;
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
  ctx.onKill = (_t, _crit, kind) => {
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
    audio.play(scale >= 0.95 ? 'grenade_blast' : 'explosion_small', 'world', Math.min(1, 0.7 + scale * 0.3), scale > 1.6 ? 0.8 : 1, x, y, z);
    for (const t of [...targets]) {
      if (!t.alive) continue;
      const dx = t.px - x, dy = t.py - y, dz = t.pz - z;
      const d = Math.max(0, Math.hypot(dx, dy, dz) - t.radius * 0.5);
      if (d > radius) continue;
      let f = 1 - d / radius;
      const l = Math.hypot(dx, dy, dz) || 1;
      if (physics.rayDistance(x, y + 0.3, z, dx / l, (dy - 0.3) / l, dz / l, Math.max(0, l - t.radius), undefined, GROUP_WORLD) >= 0) f *= 0.35;
      const r = t.damage(damage * f, 'body', 'explosion', dx / l, dy / l, dz / l, fromPlayer);
      if (r.killed && fromPlayer && t.team === 'enemy') ctx.onKill(t, false, 'explosion');
    }
    const px = player.x - x, py = player.y + 1 - y, pz = player.z - z;
    const pd = Math.hypot(px, py, pz);
    if (pd < radius && !health.dead) {
      let f = 1 - pd / radius;
      eyeRay.set(px / pd, py / pd, pz / pd);
      if (physics.rayDistance(x, y + 0.2, z, eyeRay.x, eyeRay.y, eyeRay.z, pd - 0.4, undefined, GROUP_WORLD) >= 0) f *= 0.3;
      health.damage(damage * f * (fromPlayer ? 0.6 : 0.85), x, z);
    }
    const near = Math.max(0, 1 - pd / (radius * 5)) * Math.min(1, scale * 0.7);
    feel.addShake(near);
    if (near > 0.02 && pd > 0.01) {
      // directional jolt: the view is thrown away from the blast
      const fX = -Math.sin(player.yaw), fZ = -Math.cos(player.yaw), rX = Math.cos(player.yaw), rZ = -Math.sin(player.yaw);
      const bx = (x - player.x) / Math.max(0.01, Math.hypot(x - player.x, z - player.z)), bz = (z - player.z) / Math.max(0.01, Math.hypot(x - player.x, z - player.z));
      rig.jolt(bx * rX + bz * rZ, bx * fX + bz * fZ, Math.min(0.12, near * 0.14));
    }
    if (pd < radius * 3) feel.vibrate(80, 0.8);
    enemies.noise(x, z, 50);
    enemies.checkDeaths();
  };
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
  pickups.onPickup = kind => { if (kind === 'ammo') arsenal.addAmmo(); };
  scene.add(pickups.root);
  enemies.onDeath = e => {
    const soldier = e.type === 'trooper' || e.type === 'rusher' || e.type === 'gunner';
    pickups.maybeDrop(e.x, e.z, e.type === 'bulwark' ? 1 : soldier ? 0.55 : 0.4, e.type === 'bulwark' ? 2 : 1);
  };
  const explosiveProps = new ExplosiveProps(ctx, world);
  const assist = new AimAssist(physics);
  let adsBlend = 0;
  let lastCritAlert = 0;
  let heartbeat = 0;
  let hudT = 0;
  proj.onDanger = () => { hud.alert('alert.grenade', true); feel.vibrate(60, 0.4); };

  /** New game: everything back to the first moment of a fresh run. */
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
    player.teleport(layout.playerSpawn.pos.x, layout.playerSpawn.pos.y, layout.playerSpawn.pos.z, layout.playerSpawn.yaw);
    player.pitch = 0;
    player.frozen = false;
    arsenal.reset();                // full magazines and reserves, grenades
    touch.clearAds();
    hud.setDead(false);
    hud.setKills(0, 0, true);
    adsBlend = 0; heartbeat = 0;
    started = true;
    setPaused(false);               // the 60 Hz simulation runs again
    overlays.hide(overlays.pause);
    if (!touchMode && !DEBUG) kbm.requestLock();
    canvas.focus();
  };
  const restart = resetGame;

  // language: Arabic / English, switchable from the start and pause screens and in settings
  const switchLang = (l: 'ar' | 'en') => { if (l !== getLang()) setLang(l); };
  onLangChange(l => {
    settings.update({ lang: l });
    touch.relayout();
    hud.refreshText();
    panel.showLang(l);
  });
  overlays.onLanguage = () => switchLang(getLang() === 'ar' ? 'en' : 'ar');
  panel.onLang = switchLang;
  panel.showLang(getLang());
  hud.onRestart = restart;
  // audio may only start from a user gesture
  const unlockAudio = () => audio.unlock();
  window.addEventListener('pointerdown', unlockAudio, { capture: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });

  // ---------------------------------------------------------------- game state
  let started = false;
  let paused = true;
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
  const pauseGame = () => {
    if (!started || paused) return;
    setPaused(true);
    overlays.show(overlays.pause);
  };

  overlays.onStart = () => { requestImmersive(touchMode); startGame(); };
  overlays.onResume = () => startGame();
  overlays.onSettings = () => panel.open();
  touch.onSettings = () => { pauseGame(); panel.open(); };
  touch.onFirstTouch = () => requestImmersive(true);
  panel.onClose = () => panel.close();
  panel.onTier = (t: Tier) => { storeTier(t); const u = new URL(location.href); u.searchParams.delete('tier'); location.href = u.toString(); };
  kbm.onUnlock = () => { if (!DEBUG && !health.dead) pauseGame(); };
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
      if (!paused && !health.dead) {
        player.applyLook(lookScratch[0], lookScratch[1]);
        enemies.aimPoints(assist.points);
        const assisted = input.lastSource === Source.Touch || input.lastSource === Source.Gamepad;
        assist.apply(player, lookScratch[2], lookScratch[3], dt, settings.value.aimAssist && assisted, arsenal.ads);
      }
    },
    tick(dt, first) {
      // hit-stop: the world nearly freezes for a few frames on a kill
      if (feel.hitStop > 0) { feel.hitStop -= dt; dt *= 0.08; }
      ctx.time += dt;
      player.noSprint = arsenal.fireBlocksSprint;
      player.tick(dt);
      // combat runs inside a guard: an error is shown on screen (phones have no console) and the
      // base stays playable
      try {
        arsenal.tick(dt, player.x, player.y + player.eye, player.z, player.yaw, player.pitch, started && !health.dead);
        arsenal.update();
        if (started && !health.dead) skirmish.update(dt);
        enemies.update(dt);
        proj.update(dt);
        explosiveProps.update(dt);
        pickups.update(dt);
        health.update(dt);
      } catch (e) { showError(e); }
      physics.world.step();
      if (first) input.consumeEdges();
    },
    afterTicks() { /* stage 3: director / waves */ },
    render(alpha, frameDt) {
      renderer.info.reset();
      // aiming down sights zooms the world camera
      adsBlend += ((arsenal.ads ? 1 : 0) - adsBlend) * Math.min(1, frameDt / WEAPONS[arsenal.current].adsTime * 2.2);
      rig.zoom = 1 - (1 - WEAPONS[arsenal.current].adsFov) * adsBlend;
      rig.shake = feel.shake;
      if (player.landedThisTick) vm.land(player.landingImpact);
      rig.update(alpha, frameDt);
      camPos.copy(camera.position);
      env.update(frameDt, camPos);
      dust.update(loop.frameCount / 60, camPos, env.params.dustColor, env.params.dustOpacity);
      vm.update(frameDt, {
        lookYaw: lookScratch[0] + lookScratch[2], lookPitch: lookScratch[1] + lookScratch[3],
        speed: Math.hypot(player.vx, player.vz), grounded: player.groundedStable, sprinting: player.sprinting,
        ads: arsenal.ads, adsTime: WEAPONS[arsenal.current].adsTime, crouched: player.crouched,
      });
      try {
        enemies.render(frameDt);
        fx.setViewport(renderer.domElement.height, camera.fov);
        fx.update(frameDt);
      } catch (e) { showError(e); }
      feel.update(frameDt);
      hud.update(frameDt);
      camera.getWorldDirection(eyeRay);
      audio.setListener(camPos.x, camPos.y, camPos.z, eyeRay.x, eyeRay.y, eyeRay.z);
      // world pass, then the view model in its own pass on top
      renderer.autoClear = true;
      renderer.render(scene, camera);
      sunV.copy(env.sun.position).sub(env.sun.target.position).normalize();
      vm.syncLights(camera, sunV, env.sun.color, env.sun.intensity, env.hemi.color, env.hemi.groundColor, env.hemi.intensity, scene.environment, scene.environmentIntensity);
      renderer.autoClear = false;
      renderer.clearDepth();
      if (started && !health.dead) { try { renderer.render(vm.scene, vm.camera); } catch (e) { showError(e); } }
      renderer.autoClear = true;
      lastCalls = renderer.info.render.calls;
      lastTris = renderer.info.render.triangles;
      // HUD
      hud.setVisible(started);
      hudT -= frameDt;
      if (hudT <= 0) { hudT = 0.1; hud.setVitals(health.health, health.armour); hud.setKills(enemies.kills, enemies.alive); }
      hud.setCrosshair(arsenal.spreadNow, camera.fov, window.innerHeight, adsBlend > 0.6, arsenal.onTarget || assist.closeness > 0.6);
      hud.setReload(arsenal.state === 'reloading' ? arsenal.reloadProgress : 0);
      if (health.health <= 30 && !health.dead) { heartbeat -= frameDt; if (heartbeat <= 0) { heartbeat = 1.1; audio.play('heartbeat', 'ui', 0.6); } }
      const ms = frameDt * 1000;
      frameMs += (ms - frameMs) * 0.1;
      fps = 1000 / frameMs;
      if (dynres.update(ms, frameDt)) { applySize(); dust.setPixelRatio(renderer.getPixelRatio()); }
    },
  });
  // Rendering runs from the start so the airbase is visible behind the start screen.
  loop.paused = true;
  loop.start();

  if (DEBUG) {
    installDebug({
      renderer, input, player, env, nav, layout, tier, perf,
      isPaused: () => paused, setPaused, startGame, simTime: () => loop.simTime,
      combat: { enemies, health, arsenal, vm, physics, restart, skirmish, camera, audio: audio as unknown as { play: (...a: never[]) => void } },
    }, uiRoot);
    dynres.enabled = params.get('dynres') !== '0';
  }

  overlays.progress(1, t('boot.ready'));
  overlays.hide(overlays.boot);
  if (DEBUG && params.get('autostart') !== '0' && !touchMode) startGame();
  else overlays.show(overlays.start);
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
