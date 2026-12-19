// Runtime test of the real game (three.js + Rapier) in headless Chrome, run in CI after the
// single-file build. Writes test-report.md and screenshots to test-out/.
//   1. boot with no console errors
//   2. Arabic UI (start, pause, HUD, death screen) and back to English
//   3. jitter: camera and weapon while sliding along a post and a wall, against open ground
//   4. audio isolation: what plays while holding fire at a wall
//   5. scripted playtest (kills, errors)
//   6. death -> "New game" with a mouse click (desktop) and with a finger tap (phone, touch layer on)
//   7. stage 3: main menu, waves, air units + Skylance lock, FURY, upgrade cards, boss phases,
//      results screen buttons, Arabic menu, and a two-page Wi-Fi co-op session
//   8. stage 4: imported AK-47 / shotgun / frag / crate, every weapon (switch, fire, recoil, ADS,
//      reload), enemy guns, animated explosions, the wave-4 drive to base 2, the PzH 2000 tank,
//      AH-64 / F-15 aircraft, collider audits on both bases, memory, graphics tiers, co-op riding
import http from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const OUT = 'test-out';
mkdirSync(OUT, { recursive: true });
const html = readFileSync('dist/index.html');
const server = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(html); }).listen(8787);
const report = [];
const log = (...a) => { const l = a.join(' '); console.log(l); report.push(l); };
const results = {};
const fail = (k, why) => { results[k] = `FAIL ${why}`; };
const pass = (k, note = '') => { results[k] = `PASS ${note}`; };
// the report is written even if a step throws (a crashed step shows up as INCOMPLETE)
let finished = false;
process.on('exit', () => {
  if (!finished) results.incomplete = 'FAIL the test stopped early, see the log';
  const lines = ['# GUN DOWN runtime test', '', '| check | result |', '|---|---|', ...Object.entries(results).map(([k, v]) => `| ${k} | ${v.replace(/\|/g, '/')} |`), '', '## Log', '', '```', ...report, '```'];
  writeFileSync(`${OUT}/test-report.md`, lines.join('\n'));
  console.log(lines.slice(0, 30).join('\n'));
});

const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });

// every page this run opens; a section that throws leaves its page running (software WebGL eats the
// runner's CPU), so the later sections first close whatever is still open
const live = new Set();
async function closeAll() { for (const c of [...live]) { live.delete(c); await c.close().catch(() => {}); } }
async function open(opts, hash = '#debug') {
  const ctx = await browser.newContext(opts);
  live.add(ctx); ctx.on('close', () => live.delete(ctx));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  // a public room relay being down shows up as a console line; it is expected (the other relays carry
  // the room), so it is logged, not counted as an error of the game
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/WebSocket connection to 'wss:|ntfy\.sh|firebaseio|firebasedatabase|EventSource|relay\.|nos\.lol|shiftr|hivemq|emqx|mosquitto/.test(t)) { report.push(`relay note: ${t.slice(0, 160)}`); return; }
    errors.push(`console: ${t.slice(0, 300)}`);
  });
  // screenshots wait for a frame; with software rendering a busy page can take long, and a missed
  // screenshot must not end the run
  const shoot = page.screenshot.bind(page);
  page.screenshot = o => shoot({ timeout: 90000, ...o }).catch(e => { report.push(`screenshot skipped ${o?.path}: ${String(e).split('\n')[0].slice(0, 100)}`); });
  await page.goto(`http://localhost:8787/${hash}`, { timeout: 120000 }); // the game file is ~10 MB with the models
  await page.waitForFunction(() => !!window.__gd, null, { timeout: 120000 });
  await page.waitForTimeout(1500);
  return { ctx, page, errors };
}

const until = async (pg, fn, arg, ms = 15000, step = 250) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await pg.evaluate(fn, arg); if (v) return v; await pg.waitForTimeout(step); }
  return null;
};
const hidden = (pg, id) => pg.evaluate(i => document.getElementById(i)?.classList.contains('hidden') ?? true, id);
/** A real finger drag on the touch layer (pointer events, as a phone sends them). */
const drag = (pg, x0, y0, x1, y1, steps = 8) => pg.evaluate(([x0, y0, x1, y1, steps]) => {
  const el = document.querySelector('.touch-layer');
  const ev = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 77, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true }));
  ev('pointerdown', x0, y0);
  for (let i = 1; i <= steps; i++) ev('pointermove', x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps);
  ev('pointerup', x1, y1);
}, [x0, y0, x1, y1, steps]);
/** Presses an on-screen touch button the way a finger does (pointer events on the button itself). */
const touchBtn = (pg, id, ms = 250) => pg.evaluate(async ([id, ms]) => {
  const b = document.querySelector(`.touch-layer .tbtn[data-id="${id}"]`);
  if (!b) return 'missing';
  const r = b.getBoundingClientRect();
  if (!r.width || getComputedStyle(b).display === 'none') return 'hidden';
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const ev = t => b.dispatchEvent(new PointerEvent(t, { pointerId: 91, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
  ev('pointerdown');
  await new Promise(res => setTimeout(res, ms));
  ev('pointerup');
  return 'ok';
}, [id, ms]);
/** Angle between a shot direction and a yaw / pitch. */
const offAim = (s, yaw, pitch) => Math.acos(Math.max(-1, Math.min(1, s.dx * Math.sin(yaw) * Math.cos(pitch) + s.dy * Math.sin(pitch) + s.dz * Math.cos(yaw) * Math.cos(pitch))));
// GD_ONLY=new runs only the online / intro / AI-teammate checks (quick iteration from the Actions tab)
const ONLY_NEW = process.env.GD_ONLY === 'new';
// GD_ONLY=p2 runs only the phase 2 checks (warehouses, vehicles, districts, jets, M249 / RPG-7)
const ONLY_P2 = process.env.GD_ONLY === 'p2';
// GD_ONLY=p3 runs only the phase 3 checks (battle setup, Operations / Capture / Full War, co-op battle)
const ONLY_P3 = process.env.GD_ONLY === 'p3';
// GD_ONLY=p4 runs only the phase 4 checks (aircraft, enemy raids, minimap, realistic mode, AI movement)
const ONLY_P4 = process.env.GD_ONLY === 'p4';
const ONLY_P5 = process.env.GD_ONLY === 'p5';
/** Play Solo now opens the battle setup; its default (the small base) is the campaign. */
async function clickSolo(pg, opts) {
  await pg.click('#menu [data-act="solo"]', opts);
  await pg.waitForSelector('#battle-setup:not(.hidden) [data-act="start"]', { timeout: 15000 });
  await pg.click('#battle-setup [data-act="start"]');
}
if (!ONLY_NEW && !ONLY_P2 && !ONLY_P3 && !ONLY_P4 && !ONLY_P5) {
// -------------------------------------------------------------- desktop run
const { page, errors } = await open({ viewport: { width: 1280, height: 720 } });
log('## Boot');
log(`errors after boot: ${errors.length}`, errors.slice(0, 5).join(' | '));
errors.length ? fail('boot', errors[0]) : pass('boot');

// ---- Arabic UI
log('## Arabic UI');
await page.evaluate(() => { document.querySelector('#settings [data-lang="ar"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
await page.waitForTimeout(300);
const arState = await page.evaluate(() => ({ lang: document.documentElement.lang, rtl: document.body.classList.contains('rtl'), health: document.querySelector('.hud .bar.hp em')?.textContent, death: document.querySelector('#death [data-act="restart"]')?.textContent, start: document.querySelector('#start [data-act="start"] .only-desktop')?.textContent }));
log('arabic state', JSON.stringify(arState));
arState.lang === 'ar' && arState.health === 'الصحة' && arState.death?.includes('جيم جديد') ? pass('arabic', JSON.stringify(arState)) : fail('arabic', JSON.stringify(arState));
await page.evaluate(() => { const p = document.getElementById('pause'); p?.classList.remove('hidden'); });
await page.screenshot({ path: `${OUT}/ar-pause.png` });
await page.evaluate(() => { document.getElementById('pause')?.classList.add('hidden'); });
await page.screenshot({ path: `${OUT}/ar-hud.png` });

// ---- jitter
log('## Jitter (camera and weapon, second differences per frame)');
const metric = s => {
  // rms of the 2nd difference of camera (cm) and weapon root (mm) positions, per frame
  let c = 0, w = 0, n = 0;
  for (let i = 1; i < s.length - 1; i++) {
    for (const k of [1, 2, 3]) { const d = s[i + 1][k] - 2 * s[i][k] + s[i - 1][k]; c += d * d; }
    for (const k of [4, 5, 6]) { const d = s[i + 1][k] - 2 * s[i][k] + s[i - 1][k]; w += d * d; }
    n++;
  }
  return { frames: s.length, camCm: +(Math.sqrt(c / n) * 100).toFixed(3), weaponMm: +(Math.sqrt(w / n) * 1000).toFixed(3) };
};
const pillars = await page.evaluate(() => window.__gd.pillars());
const post = pillars.find(p => p.id.startsWith('fuel_post')) ?? pillars[0];
log('post', JSON.stringify(post));
const open1 = metric(await page.evaluate(() => window.__gd.walkSample(0, 6, 0, 0.3, 1, 2500)));
// start 2.5 m south-west of the post, walk north with a little right strafe: brushes the post and slides past
const postRun = metric(await page.evaluate(p => window.__gd.walkSample(p.x - 0.42, p.z + 2.5, 0, 0.25, 1, 2500), post));
// push diagonally into the post and keep pushing (worst case: stuck on a corner)
const postPush = metric(await page.evaluate(p => window.__gd.walkSample(p.x - 0.6, p.z + 0.9, -0.6, 0.6, 1, 2500), post));
log('open ground', JSON.stringify(open1));
log('slide past post', JSON.stringify(postRun));
log('push into post', JSON.stringify(postPush));
const worst = Math.max(postRun.weaponMm, postPush.weaponMm);
worst <= Math.max(1.5, open1.weaponMm * 2.5) ? pass('jitter', `weapon ${worst} mm vs open ${open1.weaponMm} mm`) : fail('jitter', `weapon ${worst} mm vs open ${open1.weaponMm} mm`);

// ---- audio isolation: fire at a wall with no enemies
log('## Audio while firing');
await page.evaluate(() => { window.__gd.killAll(); window.__gd.takeSounds(); window.__gd.teleport(0, 0.05, 6, 0); window.__gd.hold('fire', true); });
await page.waitForTimeout(1200);
await page.evaluate(() => window.__gd.release('fire'));
await page.waitForTimeout(800);
const sounds = await page.evaluate(() => window.__gd.takeSounds());
const counts = sounds.reduce((m, s) => (m[s] = (m[s] || 0) + 1, m), {});
log('sounds while holding fire 1.2 s:', JSON.stringify(counts));
const extra = Object.keys(counts).filter(k => !['carbine', 'mag_out', 'mag_in', 'bolt', 'draw'].includes(k));
extra.length ? fail('audio', `extra sounds: ${extra.join(', ')}`) : pass('audio', JSON.stringify(counts));

// ---- playtest
log('## Playtest');
const pt = await page.evaluate(() => window.__gd.playtest(12, 150));
log('playtest', JSON.stringify(pt));
pt.kills >= 12 && pt.errors.length === 0 ? pass('playtest', `${pt.kills} kills in ${pt.seconds}s`) : fail('playtest', JSON.stringify(pt));
await page.screenshot({ path: `${OUT}/combat.png` });

// ---- death and restart, mouse
log('## Death -> new game (mouse)');
await page.evaluate(() => window.__gd.die());
await page.waitForTimeout(700);
await page.screenshot({ path: `${OUT}/death-ar.png` });
await page.click('#death [data-act="restart"]');
await page.waitForTimeout(700);
const after = await page.evaluate(() => ({ ...window.__gd.combat(), paused: window.__gd.state().paused, deathShown: document.getElementById('death').classList.contains('on') }));
log('after restart', JSON.stringify({ health: after.health, armour: after.armour, dead: after.dead, kills: after.kills, alive: after.alive, paused: after.paused, deathShown: after.deathShown, grenades: after.grenades }));
after.health === 100 && after.armour === 100 && !after.dead && after.kills === 0 && !after.paused && !after.deathShown ? pass('restartMouse') : fail('restartMouse', JSON.stringify(after));
// game keeps running after the restart
const t1 = await page.evaluate(() => window.__gd.state().t); await page.waitForTimeout(800); const t2 = await page.evaluate(() => window.__gd.state().t);
t2 > t1 ? pass('loopResumes', `${(t2 - t1).toFixed(2)} s simulated`) : fail('loopResumes', `${t1} -> ${t2}`);
// back to English, screenshot
await page.evaluate(() => { document.querySelector('#settings [data-lang="en"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/en-hud.png` });
const finalErrors = errors.slice();
log(`desktop errors total: ${finalErrors.length}`, finalErrors.slice(0, 8).join(' | '));
finalErrors.length ? fail('consoleErrors', finalErrors.slice(0, 3).join(' | ')) : pass('consoleErrors');

// -------------------------------------------------------------- phone run (touch layer on top)
log('## Death -> new game (phone tap)');
const phone = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, '#debug');
await phone.page.evaluate(() => window.__gd.start());
await phone.page.waitForTimeout(800);
await phone.page.evaluate(() => window.__gd.die());
await phone.page.waitForTimeout(700);
await phone.page.screenshot({ path: `${OUT}/phone-death.png` });
// which element is on top where the button is?
const topEl = await phone.page.evaluate(() => { const b = document.querySelector('#death [data-act="restart"]').getBoundingClientRect(); const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return e ? (e.closest('#death') ? 'death-button' : (e.className || e.tagName)) : 'none'; });
log('element under the button centre:', topEl);
await phone.page.tap('#death [data-act="restart"]');
await phone.page.waitForTimeout(700);
const pAfter = await phone.page.evaluate(() => ({ ...window.__gd.combat(), deathShown: document.getElementById('death').classList.contains('on') }));
log('phone after tap', JSON.stringify({ health: pAfter.health, dead: pAfter.dead, deathShown: pAfter.deathShown }));
topEl === 'death-button' && pAfter.health === 100 && !pAfter.dead && !pAfter.deathShown ? pass('restartTap') : fail('restartTap', `${topEl} ${JSON.stringify(pAfter)}`);
await phone.page.screenshot({ path: `${OUT}/phone-after.png` });
log(`phone errors: ${phone.errors.length}`, phone.errors.slice(0, 5).join(' | '));

// -------------------------------------------------------------- stage 3
// free the CPU: the desktop and phone pages keep rendering otherwise
for (const c of [page.context(), phone.ctx]) await c.close().catch(() => {});
log('## Stage 3: main menu');
const s3 = await open({ viewport: { width: 1280, height: 720 } }, '?debug=1&autostart=0');
await s3.page.waitForTimeout(800);
await s3.page.screenshot({ path: `${OUT}/s3-menu-en.png` });
const menuShown = !(await hidden(s3.page, 'menu'));
await clickSolo(s3.page);
const wave1 = await until(s3.page, () => { const d = window.__gd.director(); return d.wave >= 1 && window.__gd.mode() === 'solo' ? d : null; });
log('menu shown', menuShown, 'after Play Solo', JSON.stringify(wave1));
menuShown && wave1 ? pass('menuSolo', JSON.stringify(wave1)) : fail('menuSolo', `menu ${menuShown} director ${JSON.stringify(wave1)}`);
await s3.page.waitForTimeout(3500);
await s3.page.screenshot({ path: `${OUT}/s3-wave1.png` });

log('## Stage 3: wave clear -> upgrade cards');
await s3.page.evaluate(() => { window.__gd.god?.(true); });
const cardsOpen = await until(s3.page, () => { window.__gd.killAll(); return !document.getElementById('cards').classList.contains('hidden'); }, null, 60000, 500);
await s3.page.screenshot({ path: `${OUT}/s3-cards.png` });
const modsBefore = await s3.page.evaluate(() => JSON.stringify(window.__gd.mods()) + JSON.stringify(window.__gd.combat().grenades));
const picked = await s3.page.evaluate(() => window.__gd.pickCard(0));
await s3.page.waitForTimeout(600);
const cardsClosed = await hidden(s3.page, 'cards');
log('cards open', !!cardsOpen, 'picked', picked, 'closed after pick', cardsClosed, 'mods before', modsBefore);
cardsOpen && picked && cardsClosed ? pass('cards') : fail('cards', `open ${!!cardsOpen} picked ${picked} closed ${cardsClosed}`);

log('## Stage 3: HEAT and FURY');
await s3.page.evaluate(() => window.__gd.fillFury());
// a short tap can fall between two ticks when software rendering drops to a few fps: retry
let fury = null;
for (let i = 0; i < 3 && !fury?.furyActive; i++) {
  await s3.page.evaluate(() => window.__gd.press('fury', 300));
  await s3.page.waitForTimeout(700);
  fury = await s3.page.evaluate(() => window.__gd.heat());
}
log('heat', JSON.stringify(fury));
await s3.page.screenshot({ path: `${OUT}/s3-fury.png` });
fury.furyActive ? pass('fury', JSON.stringify(fury)) : fail('fury', JSON.stringify(fury));

log('## Stage 3: aircraft and Skylance lock');
await until(s3.page, () => !window.__gd.heat().furyActive, null, 90000, 500);
await s3.page.evaluate(() => { window.__gd.wave(5); });
await s3.page.waitForTimeout(500);
await s3.page.evaluate(() => { window.__gd.killAll(); window.__gd.spawn('vulture', 1); window.__gd.unlockSkylance(); });
await s3.page.waitForTimeout(400);
await s3.page.evaluate(() => window.__gd.press('weapon3'));
await s3.page.waitForTimeout(1200);
await s3.page.evaluate(() => window.__gd.hold('ads', true));
const lock = await until(s3.page, () => { window.__gd.aimAtAir(); const l = window.__gd.lockState(); return l.locked ? l : null; }, null, 8000, 100);
const lockLast = await s3.page.evaluate(() => window.__gd.lockState());
await s3.page.screenshot({ path: `${OUT}/s3-skylance-lock.png` });
log('lock', JSON.stringify(lock ?? lockLast));
lock ? pass('skylanceLock', JSON.stringify(lock)) : fail('skylanceLock', JSON.stringify(lockLast));
const skyBefore = await s3.page.evaluate(() => window.__gd.combat().ammo.skylance);
await s3.page.evaluate(() => window.__gd.press('fire', 150));
await s3.page.waitForTimeout(2500);
await s3.page.evaluate(() => window.__gd.release('ads'));
const sky = await s3.page.evaluate(() => ({ ...window.__gd.combat(), lock: window.__gd.lockState(), airKills: window.__gd.heat().score }));
sky.ammo.skylance.mag + sky.ammo.skylance.reserve < skyBefore.mag + skyBefore.reserve ? pass('skylanceFire', JSON.stringify(sky.ammo.skylance)) : fail('skylanceFire', JSON.stringify(sky.ammo.skylance));
log('after missile', JSON.stringify({ weapon: sky.weapon, ammo: sky.ammo, alive: sky.alive, errors: sky.errors.length }));
await s3.page.screenshot({ path: `${OUT}/s3-missile.png` });

log('## Stage 3: SKYBREAKER boss');
await s3.page.evaluate(() => window.__gd.wave(10));
// CI renders with a software GPU at a few frames per second, so game time runs slower than real time
const boss0 = await until(s3.page, () => window.__gd.boss(), null, 120000, 500);
await s3.page.waitForTimeout(1500);
await s3.page.screenshot({ path: `${OUT}/s3-boss.png` });
const phases = [boss0?.phase ?? null];
let bossDefeated = false, sawCore = false;
const tBoss = Date.now();
while (boss0 && !bossDefeated && Date.now() - tBoss < 240000) {
  const b = await s3.page.evaluate(() => window.__gd.hurtBoss(3000));
  if (b && b.phase !== phases[phases.length - 1]) phases.push(b.phase);
  if (b?.core && !sawCore) { sawCore = true; await s3.page.screenshot({ path: `${OUT}/s3-boss-core.png` }); }
  if (b?.defeated) bossDefeated = true;
  await s3.page.waitForTimeout(800);
}
log('boss phases seen', JSON.stringify(phases), 'core exposed seen', sawCore, 'defeated', bossDefeated, `${((Date.now() - tBoss) / 1000).toFixed(0)} s`);
const resultsAfterBoss = bossDefeated ? await until(s3.page, () => !document.getElementById('results').classList.contains('hidden'), null, 120000, 500) : null;
await s3.page.screenshot({ path: `${OUT}/s3-results-en.png` });
boss0 && bossDefeated && resultsAfterBoss ? pass('boss', `phases ${phases.join(' > ')}, victory screen shown`) : fail('boss', `spawned ${!!boss0} phases ${JSON.stringify(phases)} defeated ${bossDefeated} results ${!!resultsAfterBoss}`);
if (!resultsAfterBoss) { await s3.page.evaluate(() => window.__gd.end(true)); await s3.page.waitForTimeout(1500); }

log('## Stage 3: results buttons');
await s3.page.click('#results [data-act="restart"]', { timeout: 15000 }).catch(e => log('restart click failed', String(e).slice(0, 120)));
const restarted = await until(s3.page, () => document.getElementById('results').classList.contains('hidden') && window.__gd.mode() === 'solo' && window.__gd.director().wave >= 1, null, 10000);
await s3.page.evaluate(() => window.__gd.end(false));
await until(s3.page, () => !document.getElementById('results').classList.contains('hidden'), null, 20000);
await s3.page.waitForTimeout(600); // the result buttons ignore a second click within 350 ms (double-tap guard)
await s3.page.click('#results [data-act="menu"]', { timeout: 15000 }).catch(e => log('menu click failed', String(e).slice(0, 120)));
const backToMenu = await until(s3.page, () => !document.getElementById('menu').classList.contains('hidden') && window.__gd.mode() === 'menu', null, 8000);
log('restart from results', !!restarted, 'main menu from results', !!backToMenu, 'flow', JSON.stringify(await s3.page.evaluate(() => window.__gd.flow())));
restarted && backToMenu ? pass('results') : fail('results', `restart ${!!restarted} menu ${!!backToMenu}`);

log('## Stage 3: Arabic menu');
await s3.page.click('#menu [data-act="lang"]', { timeout: 15000 }).catch(e => log('lang click failed', String(e).slice(0, 120)));
await s3.page.waitForTimeout(400);
const arMenu = await s3.page.evaluate(() => ({ lang: document.documentElement.lang, solo: document.querySelector('#menu [data-act="solo"]')?.textContent }));
await s3.page.screenshot({ path: `${OUT}/s3-menu-ar.png` });
log('arabic menu', JSON.stringify(arMenu));
arMenu.lang === 'ar' && /[؀-ۿ]/.test(arMenu.solo ?? '') ? pass('arabicMenu', arMenu.solo) : fail('arabicMenu', JSON.stringify(arMenu));
log(`stage 3 errors: ${s3.errors.length}`, s3.errors.slice(0, 6).join(' | '));
s3.errors.length ? fail('stage3Errors', s3.errors.slice(0, 3).join(' | ')) : pass('stage3Errors');


// -------------------------------------------------------------- imported models (GLB soldier, glove hands, karambit)
log('## Imported models');
const am = await open({ viewport: { width: 1280, height: 720 } }, '#debug');
await am.page.waitForTimeout(1500);
const a0 = await am.page.evaluate(() => window.__gd.assets());
log('assets', JSON.stringify(a0));
a0.soldier && a0.hands && a0.knife && ['carbine', 'shotgun', 'skylance', 'frag'].every(w => a0.gloves.includes(w)) ? pass('glbLoaded', `gloves on ${a0.gloves.join(', ')}`) : fail('glbLoaded', JSON.stringify(a0));
await am.page.evaluate(() => { window.__gd.god?.(true); window.__gd.spawnInFront('trooper', 3.2); window.__gd.spawnInFront('gunner', 5.5); });
await am.page.waitForTimeout(2500);
const a1 = await am.page.evaluate(() => window.__gd.assets());
await am.page.screenshot({ path: `${OUT}/glb-soldiers.png` });
await am.page.waitForTimeout(1500);
await am.page.screenshot({ path: `${OUT}/glb-soldiers-2.png` });
log('enemy rigs', JSON.stringify(a1.enemyRigs));
a1.enemyRigs.length && a1.enemyRigs.every(r => r === 'model') ? pass('glbSoldier', `${a1.enemyRigs.length} soldiers on the imported body`) : fail('glbSoldier', JSON.stringify(a1.enemyRigs));
await am.page.evaluate(() => window.__gd.killAll());
await am.page.waitForTimeout(800);
for (const w of ['weapon2', 'weapon1']) { await am.page.evaluate(k => window.__gd.press(k), w); await am.page.waitForTimeout(1500); await am.page.screenshot({ path: `${OUT}/hands-${w === 'weapon1' ? 'carbine' : 'shotgun'}.png` }); }
log('## Karambit melee');
await am.page.evaluate(() => window.__gd.freezeEnemies(true)); // the target must not step out of reach
const target = await am.page.evaluate(() => window.__gd.spawnInFront('trooper', 1.5));
await am.page.waitForTimeout(300);
log('melee ray ahead', JSON.stringify(await am.page.evaluate(() => window.__gd.probe(3))), 'flow', JSON.stringify(await am.page.evaluate(() => window.__gd.flow())));
await am.page.evaluate(() => window.__gd.takeSounds());
await am.page.evaluate(() => window.__gd.press('melee'));
await am.page.waitForTimeout(450);
await am.page.screenshot({ path: `${OUT}/knife-stab.png` });
const meleeRes = await until(am.page, i => { const e = window.__gd.enemy(i); return e && (!e.alive || e.hp < 100) ? e : null; }, target?.index, 15000, 250);
const meleeAfter = await am.page.evaluate(i => window.__gd.enemy(i), target?.index);
const back = await until(am.page, () => window.__gd.assets().meleeState === 'ready', null, 15000, 250);
log('target', JSON.stringify(target), 'after melee', JSON.stringify(meleeAfter), 'weapon back', !!back, 'sounds', JSON.stringify(await am.page.evaluate(() => window.__gd.takeSounds())));
await am.page.evaluate(() => window.__gd.freezeEnemies(false));
meleeRes && back && (!meleeAfter.alive || meleeAfter.hp < target.hp) ? pass('melee', `trooper ${target.hp} hp -> ${meleeAfter.alive ? meleeAfter.hp + ' hp' : 'down'}, weapon redrawn`) : fail('melee', `target ${JSON.stringify(target)} after ${JSON.stringify(meleeAfter)} back ${!!back}`);
log(`imported-model page errors: ${am.errors.length}`, am.errors.slice(0, 5).join(' | '));
am.errors.length ? fail('modelErrors', am.errors.slice(0, 3).join(' | ')) : pass('modelErrors');

// free the CPU before two more game pages start (software rendering on a shared runner)
for (const pg of [am, s3]) await pg.ctx.close().catch(() => {});

// -------------------------------------------------------------- stage 4: new models, weapons QA, drive to base 2, tank, tiers
log('## Stage 4: imported weapons, grenade, crate');
const s4 = await open({ viewport: { width: 1280, height: 720 } }, '?debug=1&autostart=0&tier=MEDIUM');
const S = s4.page;
await clickSolo(S);
await until(S, () => window.__gd.director().wave >= 1, null, 30000);
// director off: clearing the field must not open the upgrade cards (they pause a solo game)
await S.evaluate(() => { window.__gd.directorOn(false); window.__gd.god(true); window.__gd.killAll(); });
await S.waitForTimeout(500);
await S.evaluate(() => { if (!document.getElementById('cards').classList.contains('hidden')) window.__gd.pickCard(0); });
log('flow', JSON.stringify(await S.evaluate(() => window.__gd.flow())));
const m0 = await S.evaluate(() => window.__gd.models());
log('models', JSON.stringify(m0));
m0.slots.carbine === 'ak47' && m0.slots.shotgun === 'shotgun' && m0.slots.frag === 'grenade' && m0.crate ? pass('glbWeapons', `AK-47, pump shotgun, frag, crate`) : fail('glbWeapons', JSON.stringify(m0));

log('## Stage 4: every weapon (switch, fire, recoil, ADS, reload)');
const wq = [];
for (const [key, id] of [['weapon2', 'shotgun'], ['weapon1', 'carbine']]) {
  await S.evaluate(k => window.__gd.press(k), key);
  const sw = await until(S, i => { const c = window.__gd.combat(); return c.weapon === i && c.state === 'ready' ? c : null; }, id, 15000, 200);
  const before = await S.evaluate(() => window.__gd.combat());
  await S.evaluate(() => window.__gd.hold('fire', true));
  // recoil peaks for a moment after each shot: watch every frame for a second
  const peakRecoil = await S.evaluate(() => new Promise(res => { let m = 0; const t0 = performance.now(); const f = () => { m = Math.max(m, window.__gd.combat().recoil); if (performance.now() - t0 < 1200) requestAnimationFrame(f); else res(m); }; requestAnimationFrame(f); }));
  await S.evaluate(() => window.__gd.release('fire'));
  await S.waitForTimeout(600);
  const after = await S.evaluate(() => window.__gd.combat());
  await S.screenshot({ path: `${OUT}/s4-${id}-fire.png` });
  const fired = after.ammo[id].mag < before.ammo[id].mag;
  await S.evaluate(() => window.__gd.hold('ads', true));
  const ads = await until(S, () => window.__gd.combat().ads, null, 5000, 150);
  await S.waitForTimeout(700);
  await S.screenshot({ path: `${OUT}/s4-${id}-ads.png` });
  await S.evaluate(() => window.__gd.release('ads'));
  await S.waitForTimeout(400);
  const magBefore = (await S.evaluate(() => window.__gd.combat())).ammo[id].mag;
  await S.evaluate(() => window.__gd.press('reload'));
  const reloaded = await until(S, ([i, m]) => { const c = window.__gd.combat(); return c.state === 'ready' && c.ammo[i].mag > m ? c.ammo[i] : null; }, [id, magBefore], 30000, 250);
  const r = { id, switched: !!sw, fired, recoil: peakRecoil, ads: !!ads, reloaded: !!reloaded, mag: `${before.ammo[id].mag}->${after.ammo[id].mag}->${reloaded?.mag}` };
  log('weapon', JSON.stringify(r), 'flow', JSON.stringify(await S.evaluate(() => window.__gd.flow())));
  wq.push(r);
}
await S.evaluate(() => { window.__gd.unlockSkylance(); window.__gd.press('weapon3'); });
const sky3 = await until(S, () => { const c = window.__gd.combat(); return c.weapon === 'skylance' && c.state === 'ready' ? c : null; }, null, 15000, 200);
await S.evaluate(() => window.__gd.press('weapon1'));
await until(S, () => { const c = window.__gd.combat(); return c.weapon === 'carbine' && c.state === 'ready'; }, null, 15000, 200); // a throw is ignored while the gun is still being drawn
await S.evaluate(() => window.__gd.unlockGrenades()); // wave 1 keeps frags locked by design
const g0 = (await S.evaluate(() => window.__gd.combat())).grenades;
await S.evaluate(() => window.__gd.press('grenade'));
await S.waitForTimeout(700);
await S.screenshot({ path: `${OUT}/s4-frag-throw.png` });
const g1r = await until(S, n => { const c = window.__gd.combat(); return c.grenades < n ? { left: c.grenades } : null; }, g0, 15000, 200);
const g1 = g1r ? g1r.left : null;
log('skylance switch', !!sky3, 'grenades', g0, '->', g1);
wq.every(r => r.switched && r.fired && r.recoil > 0 && r.ads && r.reloaded) && sky3 && g1 !== null ? pass('weaponsQA', wq.map(r => `${r.id} mag ${r.mag}, recoil ${r.recoil}`).join('; ') + `; skylance ok; frag ${g0}->${g1}`) : fail('weaponsQA', JSON.stringify({ wq, sky: !!sky3, g0, g1 }));

log('## Stage 4: enemy guns and explosions');
log('errors', s4.errors.length, JSON.stringify(s4.errors.slice(-1)).slice(0, 200), 'flow', JSON.stringify(await S.evaluate(() => window.__gd.flow())));
await S.waitForTimeout(2500);
await S.evaluate(() => { window.__gd.killAll(); window.__gd.spawnInFront('trooper', 4); window.__gd.spawnInFront('rusher', 6); });
await S.waitForTimeout(1500);
const eg = await S.evaluate(() => window.__gd.models());
await S.screenshot({ path: `${OUT}/s4-enemy-guns.png` });
eg.enemyGuns.length >= 2 && eg.enemyGuns.every(Boolean) ? pass('enemyGuns', `${eg.enemyGuns.length} soldiers with the AK-47 / shotgun`) : fail('enemyGuns', JSON.stringify(eg.enemyGuns));
await S.evaluate(() => { window.__gd.killAll(); window.__gd.explode(0.7); });
await S.waitForTimeout(250);
const fb1 = await S.evaluate(() => window.__gd.models().fireballs);
await S.screenshot({ path: `${OUT}/s4-explosion-small.png` });
await S.waitForTimeout(2500);
await S.evaluate(() => window.__gd.explode(3));
await S.waitForTimeout(250);
const fb2 = await S.evaluate(() => window.__gd.models().fireballs);
await S.screenshot({ path: `${OUT}/s4-explosion-big.png` });
log('fireballs after grenade-size blast', fb1, 'after big blast', fb2);
fb1 > 0 && fb2 > 0 ? pass('explosionFx', `animated fireball active (${fb1} / ${fb2})`) : fail('explosionFx', `${fb1} / ${fb2}`);

log('## Stage 4: collider audit, base 1');
log('errors', s4.errors.length, JSON.stringify(s4.errors.slice(-1)).slice(0, 200), 'flow', JSON.stringify(await S.evaluate(() => window.__gd.flow())));
log('flow before audit', JSON.stringify(await S.evaluate(() => window.__gd.flow())));
const au1 = await S.evaluate(() => window.__gd.audit(10, 11));
log('audit base 1', JSON.stringify(au1));

log('## Stage 4: wave 4 complete -> drive to base 2');
log('errors', s4.errors.length, JSON.stringify(s4.errors.slice(-1)).slice(0, 200), 'flow', JSON.stringify(await S.evaluate(() => window.__gd.flow())));
await S.evaluate(() => { window.__gd.killAll(); window.__gd.toBase(1); window.__gd.drive('start'); });
await S.waitForTimeout(1200);
const d0 = await S.evaluate(() => ({ st: window.__gd.drive('state'), sub: document.querySelector('.h3-sub')?.textContent ?? '' }));
await S.screenshot({ path: `${OUT}/s4-drive-brief.png` });
log('brief', JSON.stringify(d0));
await S.evaluate(() => window.__gd.drive('toVehicle'));
await S.waitForTimeout(500);
await S.evaluate(() => window.__gd.press('interact', 200));
const seated = await until(S, () => { const d = window.__gd.drive('state'); return d.riding ? d : null; }, null, 10000, 200);
log('seated', JSON.stringify(seated));
const v0 = await S.evaluate(() => window.__gd.drive('state').vehicle);
await S.evaluate(() => window.__gd.hold('gas', true));
const t0d = Date.now();
let vMax = null;
while (Date.now() - t0d < 25000) { await S.waitForTimeout(500); vMax = await S.evaluate(() => window.__gd.drive('state')); if (vMax.vehicle && vMax.vehicle.x - v0.x > 25) break; }
await S.screenshot({ path: `${OUT}/s4-driving.png` });
await S.evaluate(() => window.__gd.release('gas'));
log('vehicle from', JSON.stringify(v0), 'to', JSON.stringify(vMax?.vehicle), 'state', vMax?.state);
const drove = vMax?.vehicle && vMax.vehicle.x - v0.x > 10;
await S.evaluate(() => window.__gd.drive('skip'));
const arrived = await until(S, () => { const d = window.__gd.drive('state'); return d.base === 2 && !d.riding ? d : null; }, null, 20000, 250);
const w5 = await until(S, () => { const d = window.__gd.director(); return d.wave >= 5 ? d : null; }, null, 30000, 250);
await S.waitForTimeout(1500);
await S.screenshot({ path: `${OUT}/s4-base2.png` });
log('arrived', JSON.stringify(arrived), 'wave', JSON.stringify(w5));
d0.st.state === 'brief' && d0.st.vehicle && /Sir|سيدي/.test(d0.sub) && seated && drove && arrived && w5 ? pass('driveToBase2', `order shown, seated, drove ${(vMax.vehicle.x - v0.x).toFixed(1)} m, arrived, wave ${w5.wave} started`) : fail('driveToBase2', JSON.stringify({ brief: d0, seated: !!seated, drove, arrived: !!arrived, w5 }));

log('## Stage 4: tank and aircraft models at base 2');
log('errors', s4.errors.length, JSON.stringify(s4.errors.slice(-1)).slice(0, 200), 'flow', JSON.stringify(await S.evaluate(() => window.__gd.flow())));
await S.evaluate(() => { window.__gd.killAll(); window.__gd.spawn('tank', 1); window.__gd.spawn('vulture', 1); window.__gd.spawn('mule', 1); window.__gd.spawn('javelin', 1); });
await S.waitForTimeout(1500);
const tk0 = await S.evaluate(() => window.__gd.models());
log('spawned', JSON.stringify({ air: tk0.air, tanks: tk0.tanks }));
await S.evaluate(() => window.__gd.takeSounds());
const fired = await until(S, () => window.__gd.takeSounds().includes('tank_fire'), null, 150000, 1000);
await S.screenshot({ path: `${OUT}/s4-tank.png` });
const tk1 = await S.evaluate(() => window.__gd.models());
await S.evaluate(() => window.__gd.killAll());
const tankDead = await until(S, () => { const t = window.__gd.models().tanks; return t.length && t.every(k => !k.alive) ? t : (t.length ? null : 'removed'); }, null, 15000, 250);
await S.waitForTimeout(300);
await S.screenshot({ path: `${OUT}/s4-tank-dead.png` });
log('tank', JSON.stringify(tk1.tanks), 'fired', !!fired, 'dead', JSON.stringify(tankDead));
tk0.tanks.length === 1 && fired && tankDead ? pass('tank', `PzH 2000 drove in, fired a shell, destroyed`) : fail('tank', JSON.stringify({ spawned: tk0.tanks, fired: !!fired, dead: tankDead }));
tk0.air.length >= 3 && tk0.air.every(a => a.glb) ? pass('aircraftModels', tk0.air.map(a => a.type).join(', ') + ' on the AH-64 / F-15 models') : fail('aircraftModels', JSON.stringify(tk0.air));

log('## Stage 4: collider audit, base 2');
const au2 = await S.evaluate(() => window.__gd.audit(10, 23));
log('audit base 2', JSON.stringify(au2));
const uniq = errs => [...new Set(errs.map(e => e.slice(0, 160)))];
log('stage 4 distinct errors so far', JSON.stringify(uniq(s4.errors).slice(0, 8)));
const auOk = a => !a.stalled && a.points >= 8 && a.floating.length === 0 && a.trapped.length === 0;
auOk(au1) && auOk(au2) ? pass('colliders', `base 1: ${au1.points} points, base 2: ${au2.points} points, none floating or trapped`) : fail('colliders', JSON.stringify({ au1, au2 }));

log('## Stage 4: motion-captured soldier animations');
// waits count game (simulation) time: software rendering runs the game at a fraction of real time
const waitSim = async (sec, cap = 240000) => { const t0 = await S.evaluate(() => window.__gd.simTime()), r0 = Date.now(); while (Date.now() - r0 < cap) { await S.waitForTimeout(400); if ((await S.evaluate(() => window.__gd.simTime())) - t0 >= sec) return true; } return false; };
// out in the open at base 2's spawn (the audit leaves the player against a berm, with no line of sight)
await S.evaluate(() => { window.__gd.killAll(); window.__gd.toBase(2); });
await waitSim(0.5, 20000);
await S.evaluate(() => { window.__gd.freezeEnemies(false); window.__gd.god(true); window.__gd.spawn('trooper', 1); window.__gd.spawnInFront('trooper', 14); window.__gd.spawnInFront('rusher', 22); window.__gd.spawnInFront('gunner', 12); });
// one trooper held on the spot (it keeps aiming and shooting) for the stance checks
// the GUNNER is held: it stands, lays its laser and fires long bursts, so stance changes are easy to see
const holdIdx = await S.evaluate(() => { let best = null; for (const a of window.__gd.soldierAnims()) if (a.type === 'gunner' && a.alive && (!best || a.dist < best.dist)) best = a; return best ? best.index : -1; });
log('held gunner index', holdIdx);
await S.evaluate(i => window.__gd.holdEnemy(i, true), holdIdx);
const seen = new Set(), walkErr = [], feet = [];
const simStart = await S.evaluate(() => window.__gd.simTime());
const r0s = Date.now();
while (Date.now() - r0s < 180000) {
  await S.waitForTimeout(300);
  const list = await S.evaluate(() => window.__gd.soldierAnims());
  for (const a of list) {
    if (!a.alive) continue;
    seen.add(a.state);
    if (a.state === 'walk' && a.speed > 0.5 && a.speed < a.walkSpeed * 2.4) walkErr.push(Math.abs(Math.abs(a.walkRate) - Math.min(2.6, Math.max(0.35, a.speed / a.walkSpeed))));
    if (a.state === 'walk' || a.state === 'aim' || a.state === 'shoot') feet.push(a.feet);
  }
  const simNow = await S.evaluate(() => window.__gd.simTime());
  if (simNow - simStart > 14 && seen.has('shoot') && walkErr.length > 3) break;
  if (simNow - simStart > 30) break;
}
await S.screenshot({ path: `${OUT}/s4-soldiers-moving.png` });
// hurt the held trooper below 60 %: standing still, it drops to a kneel (and fires from it)
await S.evaluate(() => { const a = window.__gd.soldierAnims().find(x => x.held); window.__gd.hurtHeld(a.hp * 0.7); }); // the GUNNER armour takes 0.8x: this leaves ~44 %
let knelt = null;
for (let k = 0; k < 60 && !knelt; k++) { await waitSim(0.5, 20000); const a = await S.evaluate(() => window.__gd.soldierAnims().find(x => x.held)); if (a && a.alive && a.state.startsWith('kneel')) knelt = a; }
let kneelFire = null;
for (let k = 0; k < 80 && knelt && !kneelFire; k++) { await waitSim(0.3, 20000); const a = await S.evaluate(() => window.__gd.soldierAnims().find(x => x.held)); if (a && a.state === 'kneel_fire') kneelFire = a; }
await S.screenshot({ path: `${OUT}/s4-soldier-kneel.png` });
await S.evaluate(() => window.__gd.hurtHeld(9999));
await waitSim(0.05, 10000);
const dying = await S.evaluate(i => window.__gd.soldierAnims().find(x => x.held));
await waitSim(3.4, 60000);
const lying = await S.evaluate(i => window.__gd.soldierAnims().find(x => x.held));
await S.screenshot({ path: `${OUT}/s4-soldier-dead.png` });
const avg = a => a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3) : null;
const feetMin = feet.length ? Math.min(...feet) : null, feetMax = feet.length ? Math.max(...feet) : null;
log('soldier anim states seen', JSON.stringify([...seen]), 'walk rate error avg', avg(walkErr), 'n', walkErr.length, 'feet', feetMin, feetMax);
log('knelt', JSON.stringify(knelt), 'kneel fire', !!kneelFire, 'dying', JSON.stringify(dying), 'lying', JSON.stringify(lying));
const animOk = seen.has('walk') && (seen.has('shoot') || kneelFire) && walkErr.length > 0 && avg(walkErr) < 0.2
  && feetMin !== null && feetMin > -0.06 && feetMax < 0.25 && knelt && dying?.state === 'death' && dying.colliders === 0 && lying && lying.hips < 0.5;
animOk ? pass('soldierAnims', `states ${[...seen].join('/')}${kneelFire ? '/kneel_fire' : ''}; walk rate matches speed (err ${avg(walkErr)}); feet ${feetMin}..${feetMax} m; kneel at ${knelt.hp} hp; death clip, colliders off, lying (hips ${lying.hips} m)`) : fail('soldierAnims', JSON.stringify({ seen: [...seen], walkErr: avg(walkErr), n: walkErr.length, feetMin, feetMax, knelt, kneelFire: !!kneelFire, dying, lying }));
await S.evaluate(() => window.__gd.killAll());

log('## Stage 4: memory');
const mem0 = await S.evaluate(() => window.__gd.gfx());
for (let i = 0; i < 3; i++) { await S.evaluate(() => { window.__gd.spawn('trooper', 3); window.__gd.spawn('vulture', 1); }); await S.waitForTimeout(1500); await S.evaluate(() => { window.__gd.killAll(); window.__gd.explode(2); }); await S.waitForTimeout(1500); }
await S.waitForTimeout(8000);
const mem1 = await S.evaluate(() => window.__gd.gfx());
log('memory before', JSON.stringify(mem0), 'after 3 fight cycles', JSON.stringify(mem1));
mem1.geometries - mem0.geometries < 60 && mem1.textures - mem0.textures < 20 ? pass('memory', `geometries ${mem0.geometries}->${mem1.geometries}, textures ${mem0.textures}->${mem1.textures}, heap ${mem0.heapMB}->${mem1.heapMB} MB`) : fail('memory', JSON.stringify({ mem0, mem1 }));
log(`stage 4 errors: ${s4.errors.length}`, s4.errors.slice(0, 6).join(' | '));
s4.errors.length ? fail('stage4Errors', s4.errors.slice(0, 3).join(' | ')) : pass('stage4Errors');
await s4.ctx.close().catch(() => {});

log('## Stage 4: graphics tiers');
const tiers = {};
for (const t of ['LOW', 'HIGH', 'ULTRA']) {
  const tp = await open({ viewport: { width: 1280, height: 720 } }, `?debug=1&tier=${t}&dynres=0`);
  await tp.page.waitForTimeout(2500);
  tiers[t] = await tp.page.evaluate(() => window.__gd.gfx());
  await tp.page.screenshot({ path: `${OUT}/s4-tier-${t.toLowerCase()}.png` });
  log('tier', t, JSON.stringify(tiers[t]), 'errors', tp.errors.length);
  await tp.ctx.close().catch(() => {});
}
const L = tiers.LOW, H = tiers.HIGH;
const U = tiers.ULTRA;
U && H && U.haze && U.far > H.far && U.particles > H.particles && U.shadowMap >= H.shadowMap && /Soft/i.test(String(U.shadowType)) ? pass('ultraTier', `ULTRA: shadow map ${U.shadowMap} ${U.shadowType}, far ${U.far}, particles ${U.particles}, haze + sun shafts, tone ${U.toneMapping}, env ${U.envMap}`) : fail('ultraTier', JSON.stringify(U));
L && H && !L.shadows && H.shadows && H.far > L.far && H.particles > L.particles && H.dust > L.dust && H.antialias && !L.antialias ? pass('graphicsTiers', `LOW: no shadows, far ${L.far}, particles ${L.particles}; HIGH: shadows ${H.shadowMap}, far ${H.far}, particles ${H.particles}, AA`) : fail('graphicsTiers', JSON.stringify(tiers));

// -------------------------------------------------------------- co-op: two pages, one browser
log('## Co-op (two pages, WebRTC on the local machine)');
const hostP = await open({ viewport: { width: 960, height: 540 } }, '?debug=1&autostart=0');
const joinP = await open({ viewport: { width: 960, height: 540 } }, '?debug=1&autostart=0');
let coopNote = '';
try {
  const offer = await hostP.page.evaluate(() => window.__gd.coopHost());
  const answer = await joinP.page.evaluate(o => window.__gd.coopJoin(o), offer);
  await hostP.page.evaluate(a => window.__gd.coopAccept(a), answer);
  log('offer chars', offer.length, 'answer chars', answer.length);
  const hostOpen = await until(hostP.page, () => window.__gd.coopState()?.open, null, 20000);
  const joinOpen = await until(joinP.page, () => window.__gd.coopState()?.open, null, 20000);
  log('channel open host', !!hostOpen, 'join', !!joinOpen);
  await hostP.page.evaluate(() => window.__gd.mission('host'));
  const clientMode = await until(joinP.page, () => window.__gd.mode() === 'client', null, 15000);
  // two software-rendered pages share the CI machine, so give the host time, and add enemies directly too
  await until(hostP.page, () => window.__gd.director().wave >= 1, null, 30000, 500);
  await hostP.page.evaluate(() => { window.__gd.spawn('trooper', 2); window.__gd.spawn('rusher', 1); });
  const puppets = await until(joinP.page, () => { const c = window.__gd.coopState(); return c && c.puppets > 0 ? c : null; }, null, 90000, 500);
  // the guest moves: the host must see its partner there
  await joinP.page.evaluate(() => window.__gd.teleport(6, 0.05, 6, 0));
  const seen = await until(hostP.page, () => { const c = window.__gd.coopState(); return c && Math.hypot(c.partner.x - 6, c.partner.z - 6) < 1.5 ? c.partner : null; }, null, 30000, 500);
  log('host sees the guest at', JSON.stringify(seen && { x: seen.x, z: seen.z }));
  // and the guest must see the host (it stands at the spawn, the guest 2.2 m to its side)
  await hostP.page.evaluate(() => window.__gd.teleport(-4, 0.05, 8, 0));
  const seenHost = await until(joinP.page, () => { const c = window.__gd.coopState(); return c && Math.hypot(c.partner.x + 4, c.partner.z - 8) < 1.5 ? c.partner : null; }, null, 30000, 500);
  log('guest sees the host at', JSON.stringify(seenHost && { x: seenHost.x, z: seenHost.z }));
  log('messages host', JSON.stringify((await hostP.page.evaluate(() => window.__gd.coopState()))?.rx), JSON.stringify((await hostP.page.evaluate(() => window.__gd.coopState()))?.tx));
  log('messages guest', JSON.stringify((await joinP.page.evaluate(() => window.__gd.coopState()))?.rx), JSON.stringify((await joinP.page.evaluate(() => window.__gd.coopState()))?.tx));
  const hostState = await hostP.page.evaluate(() => window.__gd.coopState());
  await hostP.page.screenshot({ path: `${OUT}/coop-host.png` });
  await joinP.page.screenshot({ path: `${OUT}/coop-client.png` });
  log('client mode', !!clientMode, 'client view', JSON.stringify(puppets), 'host view', JSON.stringify(hostState));
  coopNote = `client puppets ${puppets?.puppets ?? 0}, host enemies ${hostState?.enemies ?? 0}`;
  hostOpen && joinOpen && clientMode && puppets && seen && seenHost ? pass('coop', coopNote + ', both players see each other move') : fail('coop', `open ${!!hostOpen}/${!!joinOpen} client ${!!clientMode} partner host-side ${!!seen} guest-side ${!!seenHost} ${coopNote}`);
  // the drive to base 2 together: host starts it, drives; the guest sees the order and the truck move, then both arrive
  await hostP.page.evaluate(() => { window.__gd.god(true); window.__gd.killAll(); window.__gd.drive('start'); });
  const guestBrief = await until(joinP.page, () => { const d = window.__gd.drive('state'); return d.state !== 'off' && d.vehicle ? d : null; }, null, 30000, 500);
  await hostP.page.evaluate(() => window.__gd.drive('toVehicle'));
  await hostP.page.waitForTimeout(500);
  await hostP.page.evaluate(() => window.__gd.press('interact', 200));
  const hostSeated = await until(hostP.page, () => window.__gd.drive('state').riding, null, 15000, 250);
  const gv0 = await joinP.page.evaluate(() => window.__gd.drive('state').vehicle);
  await hostP.page.evaluate(() => window.__gd.hold('gas', true));
  const guestSeesMove = await until(joinP.page, x0 => { const v = window.__gd.drive('state').vehicle; return v && v.x - x0 > 4 ? v : null; }, gv0?.x ?? 0, 40000, 500);
  await hostP.page.evaluate(() => { window.__gd.release('gas'); window.__gd.drive('skip'); });
  const guestBase2 = await until(joinP.page, () => window.__gd.drive('state').base === 2, null, 30000, 500);
  await joinP.page.screenshot({ path: `${OUT}/coop-client-base2.png` });
  log('co-op drive: guest brief', !!guestBrief, 'host seated', !!hostSeated, 'guest sees truck move', JSON.stringify(guestSeesMove), 'guest at base 2', !!guestBase2);
  guestBrief && hostSeated && guestSeesMove && guestBase2 ? pass('coopVehicle', 'guest saw the order, the host drove, the guest saw the truck move and arrived at base 2') : fail('coopVehicle', JSON.stringify({ guestBrief: !!guestBrief, hostSeated: !!hostSeated, guestSeesMove, guestBase2: !!guestBase2 }));
} catch (e) { fail('coop', String(e).slice(0, 200)); log('coop error', String(e)); }
log(`co-op errors host ${hostP.errors.length} client ${joinP.errors.length}`, [...hostP.errors, ...joinP.errors].slice(0, 6).join(' | '));

} // end of the full run

if (!ONLY_P2 && !ONLY_P3 && !ONLY_P4 && !ONLY_P5) {
// -------------------------------------------------------------- online room over the internet, the big base, vehicles
log('## Online: room through the public relays, link join, lobby, chat');
const oh = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');   // host on a phone in landscape
{
  // each relay on its own: a message from one address to another
  const probes = await oh.page.evaluate(() => window.__gd.online.probe()).catch(e => [{ name: 'probe', ok: false, error: String(e) }]);
  log('relay probes', JSON.stringify(probes));
  const okNames = probes.filter(p => p.ok).map(p => p.name);
  const ok443 = okNames.filter(n => ['damus', 'noslol', 'primal', 'snort', 'shiftr', 'firebase'].includes(n));
  okNames.length >= 4 && ok443.length >= 3 ? pass('relayProbe', `relays delivering: ${probes.filter(p => p.ok).map(p => `${p.name} ${p.ms} ms`).join(', ')}; failing: ${probes.filter(p => !p.ok).map(p => `${p.name} (${p.error})`).join(', ') || 'none'}`) : fail('relayProbe', JSON.stringify(probes));
}
let og = null;
try {
  await oh.page.evaluate(() => window.__gd.online.host());
  const room = await until(oh.page, () => { const s = window.__gd.online.state(); return s.code ? s : null; }, null, 40000, 400);
  await oh.page.waitForTimeout(400);
  await oh.page.screenshot({ path: `${OUT}/online-room-phone.png` });
  log('room', JSON.stringify(room));
  const q = room?.qr, b = room?.qrBox, v = room?.view;
  const qrOk = !!(q && b && v && q.w >= 120 && Math.abs(q.w - q.h) <= 1 && q.x >= b.x && q.y >= b.y && q.x + q.w <= b.x + b.w && q.y + q.h <= b.y + b.h && b.x >= 0 && b.y >= 0 && b.x + b.w <= v.w && b.y + b.h <= v.h);
  const codeOk = /^GD-\d{4}$/.test(room?.code ?? '') && (room?.link ?? '').includes(`?room=${room?.code}`);
  codeOk ? pass('onlineRoomCode', `${room.code}, link ${room.link}`) : fail('onlineRoomCode', JSON.stringify(room));
  qrOk ? pass('onlineQrVisible', `QR ${q.w}x${q.h}px fully inside its white card, card fully on a 844x390 screen`) : fail('onlineQrVisible', JSON.stringify({ q, b, v }));
  // the guest opens the shared link
  og = await open({ viewport: { width: 1280, height: 720 } }, `?debug=1&autostart=0&room=${room?.code}`);
  const lobbyH = await until(oh.page, () => { const s = window.__gd.online.state(); return s.lobby && s.slots[1] && s.startEnabled ? s : null; }, null, 60000, 500);
  const lobbyG = await until(og.page, () => { const s = window.__gd.online.state(); return s.lobby && s.slots[0] ? s : null; }, null, 30000, 500);
  log('signal host', JSON.stringify((await oh.page.evaluate(() => window.__gd.online.state())).signal));
  log('signal guest', JSON.stringify((await og.page.evaluate(() => window.__gd.online.state())).signal));
  log('lobby host', JSON.stringify(lobbyH && { slots: lobbyH.slots, start: lobbyH.startButton }), 'guest', JSON.stringify(lobbyG && { slots: lobbyG.slots, start: lobbyG.startButton }), 'guest status', await og.page.evaluate(() => window.__gd.online.state().status));
  const lobbyShown = await oh.page.evaluate(() => getComputedStyle(document.getElementById('lobby')).opacity === '1');
  lobbyH && lobbyG && !lobbyG.startButton && lobbyShown ? pass('onlineLobby', 'joined from the share link; both slots live; only Player 1 has Start') : fail('onlineLobby', JSON.stringify({ host: !!lobbyH, guest: !!lobbyG, guestStart: lobbyG?.startButton, lobbyShown }));
  // lobby chat both ways (Arabic and English)
  await og.page.evaluate(() => window.__gd.online.chat('السلام عليكم، جاهز؟'));
  await oh.page.evaluate(() => window.__gd.online.chat('Ready — starting now'));
  const chatH = await until(oh.page, () => { const c = window.__gd.online.state().lobbyChat; return c.some(l => l.includes('جاهز')) && c.some(l => l.includes('Ready')) ? c : null; }, null, 10000, 300);
  const chatG = await until(og.page, () => { const c = window.__gd.online.state().lobbyChat; return c.some(l => l.includes('جاهز')) && c.some(l => l.includes('Ready')) ? c : null; }, null, 10000, 300);
  log('phone lobby element', JSON.stringify(await oh.page.evaluate(() => { const l = document.getElementById('lobby'); if (!l) return null; const cs = getComputedStyle(l); const r = l.getBoundingClientRect(); const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2); return { cls: l.className, vis: cs.visibility, op: cs.opacity, disp: cs.display, z: cs.zIndex, r: [r.x, r.y, r.width, r.height], parentHidden: l.parentElement?.className, top: top ? `${top.tagName}#${top.id}.${String(top.className).slice(0, 40)}` : null, mode: window.__gd.online.state().mode }; })));
  await oh.page.waitForTimeout(500);
  await oh.page.screenshot({ path: `${OUT}/online-lobby-host-phone.png` });
  await og.page.screenshot({ path: `${OUT}/online-lobby-guest.png` });
  chatH && chatG ? pass('onlineLobbyChat', 'Arabic and English lines on both sides') : fail('onlineLobbyChat', JSON.stringify({ chatH, chatG }));
  // the guest cannot start; the host can
  await og.page.evaluate(() => window.__gd.online.start());
  await og.page.waitForTimeout(600);
  const guestStillLobby = await og.page.evaluate(() => window.__gd.online.state().lobby);
  await oh.page.evaluate(() => window.__gd.online.start());
  const goH = await until(oh.page, () => { const s = window.__gd.online.state(); return s.mode === 'host' && s.onlineOn ? s : null; }, null, 20000, 300);
  const goG = await until(og.page, () => { const s = window.__gd.online.state(); return s.mode === 'client' && s.onlineOn ? s : null; }, null, 20000, 300);
  goH && goG && guestStillLobby ? pass('onlineStart', 'host started; guest followed; the guest could not start it') : fail('onlineStart', JSON.stringify({ host: !!goH, guest: !!goG, guestStillLobby }));

  log('## Online: the 3 km² base');
  await oh.page.evaluate(() => window.__gd.god(true));
  await og.page.evaluate(() => window.__gd.god(true));
  await oh.page.waitForTimeout(3000);
  const wH = await oh.page.evaluate(() => window.__gd.world());
  const wG = await og.page.evaluate(() => window.__gd.world());
  log('world host', JSON.stringify(wH), 'guest', JSON.stringify(wG));
  // walk out through the open east gate onto the base and check nobody falls through
  await og.page.evaluate(() => window.__gd.teleport(300, 0.05, -300, 0));
  await og.page.waitForTimeout(2500);
  const far = await og.page.evaluate(() => window.__gd.world());
  await og.page.screenshot({ path: `${OUT}/online-base-guest.png` });
  wH?.expanse && wH.visible && wG?.visible && far.y > -0.5 && far.grounded ? pass('onlineBase', `${JSON.stringify(wH.expanse)}, camera far ${wH.far}; standing at (300, -300) y ${far.y}`) : fail('onlineBase', JSON.stringify({ wH, wG, far }));

  // enemy armour and the armory door, as both phones see them
  try {
    await oh.page.waitForTimeout(1500);
    const aH = await oh.page.evaluate(() => window.__gd.armor.state());
    const aG = await until(og.page, n => { const s = window.__gd.armor.state(); return s.units.filter(u => u.alive).length >= n ? s : null; }, aH.units.filter(u => u.alive).length, 12000, 400);
    const live = u => u.filter(x => x.alive);
    log('armour host', JSON.stringify(aH.units.map(u => [u.kind, u.x, u.z, u.puppet])), 'guest', JSON.stringify(aG?.units.map(u => [u.kind, u.x, u.z, u.puppet])));
    const same = aG && live(aG.units).length === live(aH.units).length && live(aG.units).every(u => u.puppet) && live(aH.units).every(u => !u.puppet)
      && live(aG.units).every(g => live(aH.units).some(h => h.id === g.id && Math.hypot(h.x - g.x, h.z - g.z) < 25));
    same && live(aH.units).length === 5 ? pass('armorSync', `host runs ${live(aH.units).length} enemy vehicles (${aH.units.filter(u => u.kind === 'tank').length} tanks); the guest sees the same ones in the same places`) : fail('armorSync', JSON.stringify({ host: aH.units.length, guest: aG?.units.length }));
    // the guest shoots the door: the host's door takes it, both phones see it break
    for (let i = 0; i < 12; i++) { await og.page.evaluate(() => window.__gd.armory.hit(40)); await og.page.waitForTimeout(120); }
    const dH = await until(oh.page, () => { const s = window.__gd.armory.state(); return s.broken ? s : null; }, null, 8000, 300);
    const dG = await until(og.page, () => { const s = window.__gd.armory.state(); return s.broken ? s : null; }, null, 8000, 300);
    dH && dG ? pass('armoryDoorSync', 'the guest\'s shots broke the host\'s door; it is open on both phones') : fail('armoryDoorSync', JSON.stringify({ host: await oh.page.evaluate(() => window.__gd.armory.state()), guest: await og.page.evaluate(() => window.__gd.armory.state()) }));
  } catch (e) { fail('armorSync', String(e).slice(0, 200)); }

  log('## Online: vehicles (driver + gunner across the two devices)');
  await og.page.evaluate(() => window.__gd.teleport(70, 0.05, 0, 0));
  await oh.page.evaluate(() => window.__gd.pool.to(0));
  await oh.page.waitForTimeout(400);
  await oh.page.evaluate(() => window.__gd.press('interact', 200));
  const hostIn = await until(oh.page, () => { const p = window.__gd.pool.state(); return p.mine ? p : null; }, null, 8000, 200);
  await og.page.evaluate(() => window.__gd.pool.to(0));
  await og.page.waitForTimeout(800);
  await og.page.evaluate(() => window.__gd.press('interact', 200));
  const guestIn = await until(og.page, () => { const p = window.__gd.pool.state(); return p.mine ? p : null; }, null, 8000, 200);
  const hostSeesGunner = await until(oh.page, () => { const p = window.__gd.pool.state(); return p.partner?.seat === 'passenger' ? p.partner : null; }, null, 8000, 200);
  log('seats host', JSON.stringify(hostIn?.mine), 'touch', hostIn?.touch, 'guest', JSON.stringify(guestIn?.mine), 'host sees', JSON.stringify(hostSeesGunner));
  hostIn?.mine?.seat === 'driver' && guestIn?.mine?.seat === 'passenger' && hostSeesGunner && hostIn.touch === 'drive' ? pass('vehicleSeats', 'host drives the combat vehicle, guest mans the Dushka / rockets, both phones agree') : fail('vehicleSeats', JSON.stringify({ host: hostIn?.mine, guest: guestIn?.mine, hostSeesGunner, touch: hostIn?.touch }));
  // drive and steer right: knuckles turn, wheels spin, steering wheel turns, the guest's copy moves
  const g0 = (await og.page.evaluate(() => window.__gd.pool.state())).vehicles[0];
  await oh.page.evaluate(() => { window.__gd.hold('gas', true); window.__gd.hold('steerR', true); });
  await oh.page.waitForTimeout(1500);
  const rig1 = await oh.page.evaluate(() => window.__gd.pool.rig(0));
  await oh.page.screenshot({ path: `${OUT}/vehicle-chase.png` });
  await oh.page.waitForTimeout(600);
  const rig2 = await oh.page.evaluate(() => window.__gd.pool.rig(0));
  await oh.page.evaluate(() => window.__gd.release('steerR'));
  // auto-centre: wait (simulation time runs slower than the clock on a loaded runner)
  const rig3 = await until(oh.page, lim => { const r = window.__gd.pool.rig(0); return r && Math.abs(r.steerDeg) < lim ? r : null; }, Math.abs(rig1?.steerDeg ?? 30) * 0.3, 20000, 250) ?? await oh.page.evaluate(() => window.__gd.pool.rig(0));
  await oh.page.evaluate(() => window.__gd.release('gas'));
  const g1 = await until(og.page, x0 => { const v = window.__gd.pool.state().vehicles[0]; return Math.hypot(v.x - x0.x, v.z - x0.z) > 3 ? v : null; }, g0, 10000, 300);
  log('rig steering', JSON.stringify(rig1), 'later', JSON.stringify(rig2), 'released', JSON.stringify(rig3), 'guest copy', JSON.stringify(g0), '->', JSON.stringify(g1));
  const knOk = rig1 && rig1.knuckles.join() === 'steer_FL,steer_FR' && rig1.wheels.join() === 'wheel_FL,wheel_FR,wheel_RL,wheel_RR' && Math.abs(rig1.steerDeg) > 4 && Math.abs(rig1.steerDeg) <= 32.01 && rig1.knuckleY.every(k => Math.abs(k) > 0.05);
  const spinOk = rig1 && rig2 && rig1.wheelSpin !== rig2.wheelSpin;
  const wheelOk = rig1 && Math.abs(rig1.steeringWheel ?? 0) > 0.2;
  const centreOk = rig3 && Math.abs(rig3.steerDeg) < Math.abs(rig1?.steerDeg ?? 0) * 0.3;
  knOk && spinOk && wheelOk && centreOk ? pass('vehiclePivots', `steer ${rig1.steerDeg}° on steer_FL/FR (max 32), wheels spin, steering wheel ${rig1.steeringWheel} rad, auto-centre to ${rig3.steerDeg}°, body pitch ${rig1.bodyPitch}`) : fail('vehiclePivots', JSON.stringify({ rig1, rig2, rig3 }));
  g1 ? pass('vehicleSync', 'the gunner\'s phone sees the truck move as the driver drives') : fail('vehicleSync', JSON.stringify({ g0, g1 }));
  // cockpit camera: inside the cab, close to the driver's seat
  await oh.page.evaluate(() => window.__gd.hold('cam', true));
  await until(oh.page, () => window.__gd.pool.state().cam === 'cockpit' ? 1 : null, null, 8000, 100);
  await oh.page.evaluate(() => window.__gd.release('cam'));
  await oh.page.waitForTimeout(700);
  const ck = await oh.page.evaluate(() => { const p = window.__gd.pool.state(); const c = window.__gd.pool.cam(); const v = p.vehicles[0]; return { cam: p.cam, c, d: Math.hypot(c.x - v.x, c.z - v.z), y: c.y }; });
  await oh.page.screenshot({ path: `${OUT}/vehicle-cockpit.png` });
  // held until the game sees it (a short press can fall between two frames on a slow page)
  await oh.page.evaluate(() => window.__gd.hold('cam', true));
  await until(oh.page, () => window.__gd.pool.state().cam === 'chase' ? 1 : null, null, 8000, 100);
  await oh.page.evaluate(() => window.__gd.release('cam'));
  await oh.page.waitForTimeout(500);
  const ch = await oh.page.evaluate(() => { const p = window.__gd.pool.state(); const c = window.__gd.pool.cam(); const v = p.vehicles[0]; return { cam: p.cam, d: Math.hypot(c.x - v.x, c.z - v.z) }; });
  log('cockpit', JSON.stringify(ck), 'chase', JSON.stringify(ch));
  ck.cam === 'cockpit' && ck.d < 2.2 && ck.y > 1.2 && ck.y < 2.6 && ch.cam === 'chase' && ch.d > 4 ? pass('cockpitCamera', `cockpit eye ${ck.d.toFixed(2)} m from the hull centre at ${ck.y} m; chase ${ch.d.toFixed(1)} m behind`) : fail('cockpitCamera', JSON.stringify({ ck, ch }));
  // gunner: aim, the driver's phone follows; Dushka hits a soldier; rockets explode
  await og.page.evaluate(() => window.__gd.pool.aim(0.4, 0.02));
  await og.page.waitForTimeout(700);
  const gAim = (await og.page.evaluate(() => window.__gd.pool.state())).vehicles[0].aimYaw;
  const hAim = await until(oh.page, a => { const v = window.__gd.pool.state().vehicles[0]; return Math.abs(v.aimYaw - a) < 0.08 ? v.aimYaw : null; }, gAim, 6000, 200);
  hAim != null ? pass('gunnerAimSync', `gunner ${gAim} rad, driver's phone ${hAim} rad`) : fail('gunnerAimSync', JSON.stringify({ gAim, hAim }));
  // the host owns the enemies: a soldier 22 m out along the gunner's aim, then the gunner lays the gun on it
  await oh.page.evaluate(() => { window.__gd.killAll(); window.__gd.pool.spawnTarget(22); });
  const lay = await until(og.page, () => { const r = window.__gd.pool.aimAtNearest(); return r && r.dist < 40 ? r : null; }, null, 10000, 300);
  await og.page.waitForTimeout(500);
  await og.page.evaluate(() => window.__gd.pool.aimAtNearest());
  log('gunner laid on target', JSON.stringify(lay));
  await og.page.evaluate(() => window.__gd.hold('fire', true));
  for (let i = 0; i < 6; i++) { await og.page.waitForTimeout(300); await og.page.evaluate(() => window.__gd.pool.aimAtNearest()); }
  await og.page.screenshot({ path: `${OUT}/vehicle-gunner-dushka.png` });
  await og.page.evaluate(() => window.__gd.release('fire'));
  await og.page.evaluate(() => window.__gd.hold('ads', true));
  // a busy software-rendered page runs game time slower than the clock: wait for two launches
  await until(og.page, () => window.__gd.pool.state().stats.rockets >= 2 ? 1 : null, null, 9000, 300);
  await og.page.screenshot({ path: `${OUT}/vehicle-gunner-rockets.png` });
  await og.page.evaluate(() => window.__gd.release('ads'));
  await og.page.waitForTimeout(2500);
  const gs = await og.page.evaluate(() => window.__gd.pool.state());
  const hs = await oh.page.evaluate(() => window.__gd.pool.state());
  const rxH = (await oh.page.evaluate(() => window.__gd.coopState()))?.rx ?? {};
  log('gunner stats', JSON.stringify(gs.stats), 'status', JSON.stringify(gs.status), 'driver side', JSON.stringify(hs.stats), 'host rx', JSON.stringify(rxH));
  gs.stats.mg >= 4 && gs.stats.hits >= 1 ? pass('dushka', `${gs.stats.mg} rounds, ${gs.stats.hits} hits`) : fail('dushka', JSON.stringify(gs.stats));
  gs.stats.rockets >= 2 && gs.stats.blasts >= 1 && (rxH.vfire ?? 0) > 0 ? pass('rockets', `${gs.stats.rockets} rockets, ${gs.stats.blasts} blasts; the driver's phone got ${rxH.vfire} fire events`) : fail('rockets', JSON.stringify({ gs: gs.stats, vfire: rxH.vfire }));
  // in-game chat: toasts on the closed drawer
  await og.page.evaluate(() => window.__gd.online.chat('دبابة جاية من الشمال!'));
  const toast = await until(oh.page, () => { const s = window.__gd.online.state(); return s.toasts > 0 && s.gameChat.some(l => l.includes('دبابة')) ? s : null; }, null, 8000, 200);
  await oh.page.screenshot({ path: `${OUT}/online-chat-toast-phone.png` });
  toast?.chatVisible ? pass('matchChat', 'Arabic message reached the other phone as a toast with the drawer closed') : fail('matchChat', JSON.stringify(toast));
  // the tank: both get out, the host takes the tank
  // (presses are retried: on a slow runner a short press can fall between two simulation ticks)
  const pressUntil = async (pg, fn, tries = 4) => { for (let i = 0; i < tries; i++) { await pg.evaluate(() => window.__gd.press('interact', 300)); const r = await until(pg, fn, null, 3000, 200); if (r) return r; } return null; };
  await og.page.evaluate(() => window.__gd.press('interact', 300));
  const hostOut = await pressUntil(oh.page, () => !window.__gd.pool.state().mine);
  await oh.page.evaluate(() => window.__gd.pool.to(1));
  await oh.page.waitForTimeout(600);
  const tank = hostOut && await pressUntil(oh.page, () => { const p = window.__gd.pool.state(); return p.mine?.i === 1 ? p : null; });
  await oh.page.evaluate(() => window.__gd.hold('gas', true));
  await oh.page.waitForTimeout(1500);
  await oh.page.evaluate(() => window.__gd.release('gas'));
  const tr = await oh.page.evaluate(() => window.__gd.pool.rig(1));
  await oh.page.screenshot({ path: `${OUT}/vehicle-tank.png` });
  log('tank', JSON.stringify(tank?.mine), JSON.stringify(tank?.status), JSON.stringify(tr));
  tank?.mine?.seat === 'driver' && tr?.kind === 'tank' ? pass('tankSeat', `host drives the tank (${tank.status?.speed?.toFixed?.(1)} km/h)`) : fail('tankSeat', JSON.stringify({ tank: tank?.mine, tr }));
} catch (e) { fail('online', String(e).slice(0, 200)); log('online error', String(e)); }
// the two big-map pages are done: close them first, so the next pages get the runner's CPU
const ohErrors = oh.errors, ogErrors = og?.errors ?? [];
await oh.ctx.close().catch(() => {});
await og?.ctx.close().catch(() => {});
// the same room through one set of relays only: the port-443 relays (as on a mobile network that
// blocks other ports), then the game's own Firebase database alone
for (const [R, label] of [['relays=damus,noslol,primal,snort,shiftr', 'online443'], ['relays=firebase', 'onlineFirebase']]) try {
  const qh = await open({ viewport: { width: 1280, height: 720 } }, `?debug=1&autostart=0&${R}`);
  await qh.page.evaluate(() => window.__gd.online.host());
  const qr = await until(qh.page, () => { const s = window.__gd.online.state(); return s.code ? s : null; }, null, 40000, 400);
  await qh.page.waitForTimeout(2500);
  const relaysH = await qh.page.evaluate(() => window.__gd.online.relays());
  const qg = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, `?debug=1&autostart=0&${R}&room=${qr?.code}`);
  const seen = new Set();
  const t0 = Date.now();
  let lob = null;
  while (Date.now() - t0 < 120000) {
    const st = await qg.page.evaluate(() => window.__gd.online.state()).catch(() => null);
    if (st?.status) seen.add(st.status);
    if (st?.lobby) { lob = st; break; }
    await qg.page.waitForTimeout(200);
  }
  const lobH = await until(qh.page, () => { const s = window.__gd.online.state(); return s.lobby && s.slots[1] ? s : null; }, null, 20000, 300);
  await qg.page.evaluate(() => window.__gd.online.chat('تجربة من شبكة الجوال'));
  const chat443 = await until(qh.page, () => window.__gd.online.state().lobbyChat.some(l => l.includes('تجربة')), null, 10000, 300);
  await qg.page.screenshot({ path: `${OUT}/online-443-guest.png` });
  log(`${label}: host relays`, JSON.stringify(relaysH), 'guest statuses', JSON.stringify([...seen]), 'signal guest', JSON.stringify((await qg.page.evaluate(() => window.__gd.online.state())).signal.slice(-12)));
  const gaveUp = [...seen].some(x => /Could not connect|تعذر الاتصال/.test(x));
  lob && lobH && chat443 && !gaveUp ? pass(label, `joined from the link over ${relaysH.join(', ')} only; guest saw: ${[...seen].join(' → ')}`) : fail(label, JSON.stringify({ lob: !!lob, lobH: !!lobH, chat443, gaveUp, seen: [...seen] }));
  log(`${label} errors host ${qh.errors.length} guest ${qg.errors.length}`, [...qh.errors, ...qg.errors].slice(0, 5).join(' | '));
  await qh.ctx.close().catch(() => {}); await qg.ctx.close().catch(() => {});
} catch (e) { fail(label, String(e).slice(0, 200)); }
log(`online errors host ${ohErrors.length} guest ${ogErrors.length}`, [...ohErrors, ...ogErrors].slice(0, 8).join(' | '));
(ohErrors.length + ogErrors.length) === 0 ? pass('onlineErrors') : fail('onlineErrors', [...ohErrors, ...ogErrors][0]);
await oh.ctx.close().catch(() => {});
await og?.ctx.close().catch(() => {});

// -------------------------------------------------------------- the 20-second intro with the English narration
await closeAll();
log('## Intro (20 s, logo, narration)');
try {
  const ip = await open({ viewport: { width: 1280, height: 720 } }, '?debug=1&intro=1');
  const gate = await ip.page.evaluate(() => !!document.querySelector('.intro-gate button'));
  await ip.page.click('.intro-gate button').catch(() => {});
  const t0 = Date.now();
  await ip.page.waitForTimeout(6000);
  const logo = await ip.page.evaluate(() => { const i = document.querySelector('.intro-logo img'); return i ? { w: i.naturalWidth, src: i.src.slice(0, 22) } : null; });
  await ip.page.screenshot({ path: `${OUT}/intro-6s.png` });
  await ip.page.waitForTimeout(8000);
  await ip.page.screenshot({ path: `${OUT}/intro-14s.png` });
  const before = await ip.page.evaluate(() => !document.getElementById('menu')?.classList.contains('hidden'));
  const menuAt = await until(ip.page, () => !document.getElementById('menu')?.classList.contains('hidden'), null, 20000, 200);
  const secs = (Date.now() - t0) / 1000;
  const voice = await ip.page.evaluate(() => window.__gd.voice());
  log('intro gate', gate, 'menu after', secs.toFixed(1), 's', 'menu before 14 s', before, 'voice', JSON.stringify(voice), 'logo', JSON.stringify(logo));
  await ip.page.screenshot({ path: `${OUT}/intro-menu.png` });
  const ms = voice.introMs;
  menuAt && ms >= 19500 && ms < 22500 && voice.spoken.some(l => l.includes('first Sudanese war game')) && logo?.w > 100 ? pass('intro20s', `menu after ${(ms / 1000).toFixed(1)} s of intro (cannot be skipped), narration sent to the ${voice.spoken[0].split(':')[0]} voice, official logo ${logo.w}px`) : fail('intro20s', JSON.stringify({ menuAt, before, secs, ms, voice, logo }));
  await ip.ctx.close().catch(() => {});
} catch (e) { fail('intro20s', String(e).slice(0, 200)); }

// -------------------------------------------------------------- solo with the AI teammate
await closeAll();
log('## Solo with AI teammate');
try {
  const bp = await open({ viewport: { width: 1280, height: 720 } }, '?debug=1&autostart=0');
  await bp.page.evaluate(() => window.__gd.bot.on(true));
  await bp.page.screenshot({ path: `${OUT}/menu-three-options.png` });
  await clickSolo(bp.page);
  await bp.page.waitForTimeout(1500);
  await bp.page.evaluate(() => { window.__gd.god(true); window.__gd.killAll(); window.__gd.teleport(0, 0.05, 6, 0); });
  await bp.page.waitForTimeout(1500);
  await bp.page.evaluate(() => window.__gd.bot.target(16));
  const shots = await until(bp.page, () => { const b = window.__gd.bot.state(); return b.enabled && (b.kills > 0 || b.shots > 8) ? b : null; }, null, 60000, 400);
  await bp.page.screenshot({ path: `${OUT}/solo-bot.png` });
  const bs = await bp.page.evaluate(() => window.__gd.bot.state());
  log('bot', JSON.stringify(bs), 'errors', bp.errors.length);
  shots ? pass('aiTeammate', `AI teammate fired ${bs.shots} rounds, ${bs.kills} kills`) : fail('aiTeammate', JSON.stringify(bs));
  await bp.ctx.close().catch(() => {});
} catch (e) { fail('aiTeammate', String(e).slice(0, 200)); }


// -------------------------------------------------------------- stage 5 screens, HUD editor, music settings
await closeAll();
log('## Screens (phone landscape), HUD editor, music settings');
try {
  const ph = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  const shot = async name => { await ph.page.waitForTimeout(450); await ph.page.screenshot({ path: `${OUT}/ui-${name}.png` }); };
  const inView = r => r && r.x >= 0 && r.y >= 0 && r.x + r.w <= 844 + 0.5 && r.y + r.h <= 390 + 0.5;
  const rect = sel => ph.page.evaluate(q => { const e = document.querySelector(q); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, sel);
  await shot('menu');
  const menuOk = await ph.page.evaluate(() => ['solo', 'coop', 'online', 'bot'].every(a => { const b = document.querySelector(`#menu [data-act="${a}"]`); if (!b) return false; const r = b.getBoundingClientRect(); return r.width > 40 && r.bottom <= innerHeight && r.top >= 0; }) && document.querySelectorAll('#menu [data-diff]').length === 3 && document.querySelectorAll('#menu [data-fps]').length === 2);
  // Wi-Fi: choose, then host (the QR must be whole and inside its white card)
  await ph.page.click('#menu [data-act="coop"]');
  await shot('wifi-choose');
  await ph.page.click('#coop [data-act="host"]');
  await ph.page.waitForSelector('#coop .qr-white canvas', { timeout: 15000 }).catch(() => {});
  const wq = await rect('#coop .qr-white canvas'), ww = await rect('#coop .qr-white');
  await shot('wifi-host');
  const wifiQr = wq && ww && wq.w >= 140 && wq.x >= ww.x && wq.y >= ww.y && wq.x + wq.w <= ww.x + ww.w + 0.5 && wq.y + wq.h <= ww.y + ww.h + 0.5 && inView(ww);
  await ph.page.click('#coop [data-act="back"]');
  await ph.page.click('#menu [data-act="coop"]');
  await ph.page.click('#coop [data-act="join"]');
  await shot('wifi-join');
  await ph.page.click('#coop [data-act="back"]');
  // online: choose and join form (the room screen is checked in the online run)
  await ph.page.click('#menu [data-act="online"]', { timeout: 120000 });
  await shot('online-choose');
  await ph.page.click('#online [data-act="join"]');
  await shot('online-join');
  const joinOk = inView(await rect('#online .tx-input')) && inView(await rect('#online [data-act="scan"]')) && inView(await rect('#online [data-act="back"]'));
  await ph.page.click('#online [data-act="back"]');
  // settings: every tab fits without scrolling
  await ph.page.click('#menu [data-act="settings"]');
  const tabs = {};
  for (const tb of ['basic', 'sens', 'controls', 'display']) {
    await ph.page.click(`#settings [data-tab="${tb}"]`);
    await shot(`settings-${tb}`);
    tabs[tb] = await ph.page.evaluate(() => { const p = document.querySelector('#settings .set-page.on'); const d = document.querySelector('#settings .set-done'); if (!p || !d) return false; const r = p.getBoundingClientRect(); const kids = [...p.children].map(c => c.getBoundingClientRect()); return kids.every(k => k.bottom <= d.getBoundingClientRect().top + 2 || k.right <= d.getBoundingClientRect().left) && r.width > 200; });
  }
  // the soundtrack is playing (the taps above count as the first gesture), loops, and follows the volume
  await ph.page.click('#settings [data-tab="basic"]');
  await ph.page.waitForTimeout(3000);
  const m0 = await ph.page.evaluate(() => window.__gd.music());
  await ph.page.evaluate(() => window.__gd.setMusic(0.2, false));
  const m1 = await ph.page.evaluate(() => window.__gd.music());
  log('soundtrack', JSON.stringify(m0), 'at 20 %', JSON.stringify(m1));
  m0.available && m0.playing && m0.level > 0.3 && Math.abs(m1.level - 0.2) < 0.02 ? pass('soundtrack', `playing at ${Math.round(m0.level * 100)} % after the menu taps, follows the volume slider at once (${Math.round(m1.level * 100)} %)`) : fail('soundtrack', JSON.stringify({ m0, m1 }));
  // music volume / mute in settings, kept across a reload
  await ph.page.evaluate(() => { const r = document.querySelector('#settings [data-key="musicVolume"]'); r.value = '0.35'; r.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#settings [data-bool="musicMuted"]').click(); });
  const mus = await ph.page.evaluate(() => window.__gd.music());
  log('menu', menuOk, 'wifi QR', JSON.stringify({ wq, ww }), 'online join fits', joinOk, 'settings tabs fit', JSON.stringify(tabs), 'music', JSON.stringify(mus));
  menuOk ? pass('menuScreen', 'three play cards, AI teammate switch, difficulty and frame-rate toggles all on a 844x390 screen') : fail('menuScreen');
  wifiQr ? pass('wifiQrVisible', `Wi-Fi host QR ${Math.round(wq.w)}px, whole and inside its white card on 844x390`) : fail('wifiQrVisible', JSON.stringify({ wq, ww }));
  joinOk ? pass('onlineJoinScreen') : fail('onlineJoinScreen');
  Object.values(tabs).every(Boolean) ? pass('settingsTabs', 'Basic / Sensitivity / Controls / Graphics & display fit without scrolling') : fail('settingsTabs', JSON.stringify(tabs));
  // the HUD editor: move FIRE to the top middle at 140 %, 40 % opacity; hide JUMP; save
  await ph.page.click('#settings [data-tab="controls"]');
  await ph.page.click('#settings [data-act="customize"]');
  await ph.page.waitForTimeout(400);
  const before = await ph.page.evaluate(() => window.__gd.hud.buttons());
  await ph.page.evaluate(() => { window.__gd.hud.drag('fire', 0.5, 0.3); window.__gd.hud.set('s', 140); window.__gd.hud.set('o', 40); window.__gd.hud.drag('jump', 0.62, 0.78); window.__gd.hud.toggle(); window.__gd.hud.drag('joystick', 0.2, 0.5); });
  await shot('hud-editor');
  const draft = await ph.page.evaluate(() => window.__gd.hud.draft());
  await ph.page.evaluate(() => window.__gd.hud.save());
  await ph.page.click('#settings [data-act="close"]');
  await clickSolo(ph.page);
  await ph.page.waitForTimeout(1500);
  const after = await ph.page.evaluate(() => window.__gd.hud.buttons());
  await shot('hud-live');
  const f0 = before.find(b => b.id === 'fire'), f1 = after.find(b => b.id === 'fire');
  const live = f1 && Math.abs(f1.cx - 422) < 6 && Math.abs(f1.cy - 117) < 6 && Math.abs(f1.size - Math.round(f0.size * 1.4)) <= 2 && Math.abs(Number(f1.opacity) - 0.4) < 0.02 && !after.some(b => b.id === 'jump');
  // kept after a reload
  await ph.page.reload({ timeout: 120000 });
  await ph.page.waitForFunction(() => !!window.__gd, null, { timeout: 120000 }).catch(() => {});
  await ph.page.waitForTimeout(1500);
  await clickSolo(ph.page).catch(() => {});
  await ph.page.waitForTimeout(1500);
  const reloaded = await ph.page.evaluate(() => window.__gd.hud.buttons());
  const f2 = reloaded.find(b => b.id === 'fire');
  const mus2 = await ph.page.evaluate(() => window.__gd.music());
  log('HUD draft', JSON.stringify(draft), 'fire before', JSON.stringify(f0), 'after', JSON.stringify(f1), 'after reload', JSON.stringify(f2), 'jump shown', after.some(b => b.id === 'jump'), 'music after reload', JSON.stringify(mus2));
  live ? pass('hudEditor', `FIRE moved to the top middle (${f1.cx},${f1.cy}), ${f1.size}px (140 %), opacity ${f1.opacity}; JUMP hidden; joystick placed`) : fail('hudEditor', JSON.stringify({ f0, f1, draft }));
  f2 && Math.abs(f2.cx - f1.cx) < 3 && !reloaded.some(b => b.id === 'jump') ? pass('hudEditorSaved', 'the custom layout is kept after a reload (localStorage)') : fail('hudEditorSaved', JSON.stringify(f2));
  Math.abs(mus2.volume - 0.35) < 0.01 && mus2.muted ? pass('musicSettings', `music volume ${Math.round(mus2.volume * 100)} %, muted, kept after a reload; soundtrack ${mus2.available ? 'loaded' : 'missing'}`) : fail('musicSettings', JSON.stringify(mus2));
  log('ui errors', ph.errors.length, ph.errors.slice(0, 5).join(' | '));
  ph.errors.length === 0 ? pass('uiErrors') : fail('uiErrors', ph.errors[0]);
  await ph.ctx.close().catch(() => {});
} catch (e) { fail('stage5ui', String(e).slice(0, 200)); log('stage5 error', String(e)); }


// -------------------------------------------------------------- practice ground (key button on the online screen)
await closeAll();
log('## Practice ground');
try {
  const pr = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  await pr.page.click('#menu [data-act="online"]', { timeout: 120000 });
  await pr.page.waitForTimeout(500);
  await pr.page.screenshot({ path: `${OUT}/practice-button.png` });
  await pr.page.click('#online [data-act="practice"]');
  const st = await until(pr.page, () => { const s = window.__gd.online.state(); return s.serverCheck ? s : null; }, null, 40000, 500);
  await pr.page.waitForTimeout(800);
  await pr.page.screenshot({ path: `${OUT}/practice-check.png` });
  const w = await pr.page.evaluate(() => window.__gd.world());
  // it starts on the big map, in front of the truck and the tank, with no enemy waves
  await pr.page.waitForTimeout(6000);
  const at = await pr.page.evaluate(() => window.__gd.online.state());
  await pr.page.screenshot({ path: `${OUT}/practice-start.png` });
  const near = at.vehicleAt.slice(0, 2).map(([x, z]) => Math.hypot(x - at.playerAt[0], z - at.playerAt[1]));
  const onMap = at.playerAt[0] > 62 && near.length === 2 && near.every(d => d < 35);
  log('practice start', JSON.stringify({ playerAt: at.playerAt, vehicleAt: at.vehicleAt, near: near.map(Math.round), enemies: at.enemies, waves: at.waves }));
  onMap && at.enemies === 0 && !at.waves
    ? pass('practiceSpawn', `starts on the big map at (${at.playerAt}) with the truck ${Math.round(near[0])} m and the tank ${Math.round(near[1])} m away; no enemy waves`)
    : fail('practiceSpawn', JSON.stringify({ playerAt: at.playerAt, vehicleAt: at.vehicleAt, near, enemies: at.enemies, waves: at.waves }));
  // the vehicles work here too: walk to the truck, get in, drive
  await pr.page.evaluate(() => { window.__gd.god(true); window.__gd.pool.to(0); });
  await pr.page.waitForTimeout(500);
  let inTruck = null;
  for (let i = 0; i < 4 && !inTruck; i++) { await pr.page.evaluate(() => window.__gd.press('interact', 300)); inTruck = await until(pr.page, () => window.__gd.pool.state().mine, null, 3000, 200); }
  // the engine starts first (a second or two of cranking), then it drives
  await pr.page.evaluate(() => window.__gd.hold('gas', true));
  await until(pr.page, () => Math.abs(window.__gd.pool.state().vehicles[0].speed) > 1.5 ? 1 : null, null, 15000, 200);
  const moved = await pr.page.evaluate(() => window.__gd.pool.state().vehicles[0].speed);
  await pr.page.evaluate(() => window.__gd.release('gas'));
  await pr.page.screenshot({ path: `${OUT}/practice-drive.png` });
  log('practice', JSON.stringify({ mode: st?.mode, practice: st?.practice, onlineOn: st?.onlineOn, vehicles: st?.vehicles, check: st?.serverCheck && { ok: st.serverCheck.ok, n: st.serverCheck.n }, card: st?.practiceShown, expanse: w.expanse, inTruck, speed: moved }), 'errors', pr.errors.length, pr.errors.slice(0, 3).join(' | '));
  st && st.mode === 'solo' && st.practice && st.onlineOn && st.vehicles >= 3 && w.visible && st.serverCheck.ok >= 1 && inTruck && Math.abs(moved) > 1 && pr.errors.length === 0
    ? pass('practiceGround', `key button → the online base alone (expanse, truck + tank); server check ${st.serverCheck.ok}/${st.serverCheck.n} relays working; got in the truck and drove`)
    : fail('practiceGround', JSON.stringify({ st: st && { mode: st.mode, practice: st.practice, onlineOn: st.onlineOn, vehicles: st.vehicles, check: st.serverCheck }, visible: w.visible, inTruck, moved, errors: pr.errors.slice(0, 2) }));
  await pr.ctx.close().catch(() => {});
} catch (e) { fail('practiceGround', String(e).slice(0, 200)); }


// -------------------------------------------------------------- online map: armour, turret aim, armory + bazooka, map audit
await closeAll();
log('## Online map: enemy armour, turret aim, armory, bazooka');
try {
  const ar = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  const P = ar.page;
  await P.click('#menu [data-act="online"]', { timeout: 120000 });
  await P.waitForTimeout(500);
  await P.click('#online [data-act="practice"]');
  await until(P, () => window.__gd.online.state().practice ? 1 : null, null, 30000, 300);
  await P.evaluate(() => window.__gd.god(true));
  await P.waitForTimeout(2500);

  // ---- map audit: every point of the 3 km² map lands on something solid
  const probe = await P.evaluate(() => window.__gd.map.probe(40));
  log('map probe', JSON.stringify(probe));
  // no invisible walls: rays all round from spots across both bases and the open map
  const spots = [[98, 1], [130, -60], [150, 60], [240, -80], [240, 80], [340, 0], [0, -80], [0, 80], [-100, 0], [0, 3], [240, 0], [200, 0]];
  const scans = [];
  for (const [x, z] of spots) scans.push([x, z, await P.evaluate(([x, z]) => window.__gd.map.blockers(x, z), [x, z])]);
  const walls = scans.filter(([, , r]) => r.bad.length);
  log('blocker scans', JSON.stringify(scans.map(([x, z, r]) => [x, z, r.rays, r.bad])));
  !walls.length ? pass('noInvisibleWalls', `${scans.reduce((n, [, , r]) => n + r.rays, 0)} rays from ${spots.length} spots (both bases, the road, the open map): nothing solid that is not drawn`) : fail('noInvisibleWalls', JSON.stringify(walls));
  probe.miss === 0 && probe.points > 1500 ? pass('mapNoHoles', `${probe.points} downward probes over the whole map, none fell through (${probe.high} land on buildings / walls)`) : fail('mapNoHoles', JSON.stringify(probe));

  // ---- roaming armour on the practice ground
  const s0 = await P.evaluate(() => window.__gd.armor.state());
  const outside = s0.units.every(u => !(u.x > -145 && u.x < 350 && u.z > -135 && u.z < 135));
  log('armour at start', JSON.stringify(s0));
  s0.active && s0.units.length === 3 && s0.units.every(u => u.alive && u.passive) && outside ? pass('armorRoaming', `practice ground: ${s0.units.map(u => u.kind).join(', ')} roaming outside the bases, holding fire until provoked`) : fail('armorRoaming', JSON.stringify(s0));

  // ---- a live technical hunts the player: turns its gun on them and fires
  const techId = await P.evaluate(() => { window.__gd.teleport(98, 0.05, -40, 0); return window.__gd.armor.spawn('truck', 75, false); });
  // game time on a busy software-rendered page runs behind the clock: wait for its first burst
  await until(P, id => (window.__gd.armor.state().units.find(u => u.id === id)?.shots ?? 0) > 3 ? 1 : null, techId, 70000, 500);
  await P.evaluate(id => window.__gd.armor.lookAt(id), techId);
  await P.waitForTimeout(400);
  await P.screenshot({ path: `${OUT}/armor-technical.png` });
  const t1 = (await P.evaluate(() => window.__gd.armor.state())).units.find(u => u.id === techId);
  const pl = await P.evaluate(() => window.__gd.world());
  const wantYaw = Math.atan2(pl.x - t1.x, pl.z - t1.z);
  let gunErr = wantYaw - (t1.heading + t1.gunYaw); while (gunErr > Math.PI) gunErr -= Math.PI * 2; while (gunErr < -Math.PI) gunErr += Math.PI * 2;
  log('technical', JSON.stringify(t1), 'gun error', gunErr.toFixed(3));
  t1 && t1.engaged && t1.shots > 0 && Math.abs(gunErr) < 0.35 ? pass('armorAI', `enemy technical engaged at ${t1.dist} m, gun on the player (error ${Math.abs(gunErr).toFixed(2)} rad), ${t1.shots} rounds fired`) : fail('armorAI', JSON.stringify({ t1, gunErr }));
  await P.evaluate(id => window.__gd.armor.hold(id, true), techId);

  // ---- my tank: the driver alone works the turret (crew mode), 360° and up / down
  await P.evaluate(() => window.__gd.pool.to(1));
  await P.waitForTimeout(400);
  let inTank = null;
  for (let i = 0; i < 4 && !inTank; i++) { await P.evaluate(() => window.__gd.press('interact', 300)); inTank = await until(P, () => window.__gd.pool.state().mine, null, 3000, 200); }
  const camMode = (await P.evaluate(() => window.__gd.pool.state())).cam;
  const yaws = [];
  for (let i = 0; i < 5; i++) { await P.evaluate(() => window.__gd.pool.aim(0.9, 0)); await P.waitForTimeout(120); yaws.push((await P.evaluate(() => window.__gd.pool.rig(1))).aimYaw); }
  let swept = 0; for (let i = 1; i < yaws.length; i++) { let d = yaws[i] - yaws[i - 1]; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; swept += d; }
  await P.evaluate(() => window.__gd.pool.aim(0, 2)); await P.waitForTimeout(100);
  const up = (await P.evaluate(() => window.__gd.pool.rig(1))).aimPitch;
  await P.evaluate(() => window.__gd.pool.aim(0, -3)); await P.waitForTimeout(100);
  const down = (await P.evaluate(() => window.__gd.pool.rig(1))).aimPitch;
  const touchMode = (await P.evaluate(() => window.__gd.pool.state())).touch;
  const btns = await P.evaluate(() => window.__gd.hud.buttons().filter(b => b.size > 0).map(b => b.id));
  log('tank crew', JSON.stringify({ inTank, camMode, yaws, swept, up, down, touchMode, btns }));
  inTank?.seat === 'driver' && camMode === 'aim' && swept > 3.3 && up > 0.4 && down < -0.12 && btns.includes('fire') && btns.includes('rocket')
    ? pass('turretAim', `tank driver alone aims the turret: swept ${(swept * 57.3).toFixed(0)}° round, elevation ${(up * 57.3).toFixed(0)}° up / ${(down * 57.3).toFixed(0)}° down; camera follows the turret; FIRE + cannon buttons on the drive layout`)
    : fail('turretAim', JSON.stringify({ inTank, camMode, swept, up, down, btns }));

  // ---- a real finger drag, tank parked sideways: the hull stays put, the turret and barrel turn,
  //      the shell leaves along the turret (not the hull)
  {
    const tk = (await P.evaluate(() => window.__gd.pool.state())).vehicles[1];
    await P.evaluate(([x, z]) => window.__gd.map.vehicleTo(x, z, 2.2), [tk.x, tk.z]);
    await P.waitForTimeout(600);
    const r0 = await P.evaluate(() => window.__gd.pool.rig(1));
    await drag(P, 300, 210, 470, 175);
    await P.waitForTimeout(500);
    const r1 = await P.evaluate(() => window.__gd.pool.rig(1));
    const n0 = (await P.evaluate(() => window.__gd.armor.shots())).mounted.shells;
    // held until it fires (a short tap can fall between two frames on a slow test page)
    await P.evaluate(() => window.__gd.hold('ads', true));
    await until(P, n => window.__gd.armor.shots().mounted.shells > n ? 1 : null, n0, 8000, 100);
    await P.evaluate(() => window.__gd.release('ads'));
    const last = (await P.evaluate(() => window.__gd.armor.shots())).last;
    await P.screenshot({ path: `${OUT}/turret-sideways.png` });
    const turned = Math.abs(r1.aimYaw - r0.aimYaw), hullMoved = Math.abs(r1.hullYaw - r0.hullYaw);
    const nodeOk = Math.abs(r1.nodes.turretY - r1.aimYaw) < 0.02 && Math.abs(r1.nodes.barrelX + r1.aimPitch) < 0.02;
    const err = last ? offAim(last, last.hullYaw + last.aimYaw, last.aimPitch) : 9;
    const offHull = last ? Math.acos(Math.max(-1, Math.min(1, last.dx * Math.sin(last.hullYaw) + last.dz * Math.cos(last.hullYaw)))) : 0;
    log('tank drag', JSON.stringify({ r0: { aim: r0.aimYaw, hull: r0.hullYaw }, r1: { aim: r1.aimYaw, pitch: r1.aimPitch, hull: r1.hullYaw, nodes: r1.nodes }, last, err, offHull }));
    turned > 0.15 && hullMoved < 0.003 && nodeOk && last?.gun === 'cannon' && err < 0.02 && offHull > 0.15
      ? pass('turretTouch', `finger drag on the screen turned the turret ${(turned * 57.3).toFixed(0)}° with the hull parked sideways (hull moved ${(hullMoved * 57.3).toFixed(2)}°); turret / barrel nodes follow; the shell left along the turret (${(err * 57.3).toFixed(2)}° off the aim, ${(offHull * 57.3).toFixed(0)}° off the hull)`)
      : fail('turretTouch', JSON.stringify({ turned, hullMoved, nodes: r1.nodes, aim: r1.aimYaw, last, err, offHull }));
  }

  // ---- tank cannon against an enemy tank
  const eTank = await P.evaluate(() => window.__gd.pool.state().vehicles[1]);
  // an enemy tank 70 m east of my tank, standing still
  const tankId = await P.evaluate(([x, z]) => window.__gd.armor.spawnAt('tank', x + 70, z, true), [eTank.x, eTank.z]);
  let shells = 0, tankDead = false;
  // one shell at a time (each waits for the reload in game time: slow pages run behind the clock)
  for (let i = 0; i < 14 && !tankDead; i++) {
    await P.evaluate(id => window.__gd.armor.gunAt(id), tankId);
    await P.waitForTimeout(200);
    await P.evaluate(() => window.__gd.hold('ads', true));
    await until(P, n => window.__gd.armor.shots().mounted.shells > n ? 1 : null, shells, 20000, 150);
    await P.evaluate(() => window.__gd.release('ads'));
    await P.waitForTimeout(700);
    shells = (await P.evaluate(() => window.__gd.armor.shots())).mounted.shells;
    tankDead = !(await P.evaluate(id => window.__gd.armor.state().units.find(u => u.id === id)?.alive ?? false, tankId));
  }
  await P.waitForTimeout(500);
  await P.screenshot({ path: `${OUT}/armor-tank-kill.png` });
  tankDead ? pass('tankKillsTank', `my tank's cannon destroyed an enemy tank with ${shells} shells (explosion, debris, burning wreck)`) : fail('tankKillsTank', JSON.stringify({ shells, st: await P.evaluate(id => window.__gd.armor.state().units.find(u => u.id === id), tankId) }));

  // ---- the technical's rockets + Dushka against an enemy technical
  await P.evaluate(() => window.__gd.press('interact', 300));
  await P.waitForTimeout(600);
  await P.evaluate(() => window.__gd.pool.to(0));
  await P.waitForTimeout(400);
  let inTruck = null;
  for (let i = 0; i < 4 && !inTruck; i++) { await P.evaluate(() => window.__gd.press('interact', 300)); inTruck = await until(P, () => { const m = window.__gd.pool.state().mine; return m && m.i === 0 ? m : null; }, null, 3000, 200); }
  // ---- the same on the combat vehicle: Dushka and rocket launcher follow a finger drag, the hull stays
  {
    const t0 = (await P.evaluate(() => window.__gd.pool.state())).vehicles[0];
    await P.evaluate(([x, z]) => window.__gd.map.vehicleTo(x, z, -1.0), [t0.x, t0.z]);
    await P.waitForTimeout(600);
    const r0 = await P.evaluate(() => window.__gd.pool.rig(0));
    await drag(P, 300, 220, 160, 190);
    await P.waitForTimeout(2600);   // the heavy launcher slews after the Dushka
    const r1 = await P.evaluate(() => window.__gd.pool.rig(0));
    const m0 = (await P.evaluate(() => window.__gd.armor.shots())).mounted.mg;
    await P.evaluate(() => window.__gd.hold('fire', true));
    await until(P, n => window.__gd.armor.shots().mounted.mg > n ? 1 : null, m0, 6000, 100);
    await P.evaluate(() => window.__gd.release('fire'));
    const mg = (await P.evaluate(() => window.__gd.armor.shots())).last;
    const k0 = (await P.evaluate(() => window.__gd.armor.shots())).mounted.rockets;
    await P.evaluate(() => window.__gd.hold('ads', true));
    await until(P, n => window.__gd.armor.shots().mounted.rockets > n ? 1 : null, k0, 6000, 100);
    await P.evaluate(() => window.__gd.release('ads'));
    const rk = (await P.evaluate(() => window.__gd.armor.shots())).last;
    await P.screenshot({ path: `${OUT}/dushka-sideways.png` });
    const turned = Math.abs(r1.aimYaw - r0.aimYaw), hullMoved = Math.abs(r1.hullYaw - r0.hullYaw);
    const nodes = r1.nodes;
    const nodeOk = Math.abs(nodes.dushkaY - r1.aimYaw) < 0.02 && Math.abs(nodes.dushkaX + r1.aimPitch) < 0.02 && nodes.launcherY !== null && Math.abs(nodes.launcherY - r1.aimYaw) < 0.08;
    const mgErr = mg ? offAim(mg, mg.hullYaw + mg.aimYaw, mg.aimPitch) : 9;
    const rkErr = rk ? offAim(rk, rk.hullYaw + rk.launcherYaw, rk.aimPitch + 0.04) : 9;
    log('truck drag', JSON.stringify({ turned, hullMoved, nodes, aim: r1.aimYaw, mg, rk, mgErr, rkErr }));
    turned > 0.15 && hullMoved < 0.003 && nodeOk && mg?.gun === 'mg' && mgErr < 0.05 && rk?.gun === 'rocket' && rkErr < 0.02 && Math.abs(rk.launcherYaw - rk.aimYaw) < 0.08
      ? pass('dushkaTouch', `finger drag turned the Dushka ${(turned * 57.3).toFixed(0)}° and the rocket launcher with it, hull parked sideways (moved ${(hullMoved * 57.3).toFixed(2)}°); Dushka rounds ${(mgErr * 57.3).toFixed(1)}° and the rocket ${(rkErr * 57.3).toFixed(2)}° off the aim`)
      : fail('dushkaTouch', JSON.stringify({ turned, hullMoved, nodes, aim: r1.aimYaw, mg, rk, mgErr, rkErr }));
  }
  const tr = (await P.evaluate(() => window.__gd.pool.state())).vehicles[0];
  await P.evaluate(([id, x, z]) => window.__gd.armor.place(id, x + 60, z), [techId, tr.x, tr.z]);
  let techDead = false, rk = 0;
  for (let i = 0; i < 24 && !techDead; i++) {
    await P.evaluate(id => window.__gd.armor.gunAt(id), techId);
    await P.evaluate(() => { window.__gd.hold('fire', true); window.__gd.press('ads', 120); });
    await P.waitForTimeout(700);
    techDead = !(await P.evaluate(id => window.__gd.armor.state().units.find(u => u.id === id)?.alive ?? false, techId));
  }
  await P.evaluate(() => window.__gd.release('fire'));
  rk = (await P.evaluate(() => window.__gd.armor.shots())).mounted.rockets;
  techDead ? pass('truckKillsTechnical', `combat vehicle (driver alone on the guns) destroyed an enemy technical: ${rk} rockets + Dushka`) : fail('truckKillsTechnical', JSON.stringify({ inTruck, rk, st: await P.evaluate(id => window.__gd.armor.state().units.find(u => u.id === id), techId) }));

  // ---- down the road from the practice spot into NILE (once a block of invisible walls)
  await P.evaluate(() => window.__gd.map.vehicleTo(100, 0, Math.PI / 2));
  await P.evaluate(() => window.__gd.hold('gas', true));
  const intoNile = await until(P, () => { const v = window.__gd.pool.state().vehicles[0]; return v.x > 192 ? v : null; }, null, 80000, 300);
  await P.evaluate(() => window.__gd.release('gas'));
  await P.waitForTimeout(600);
  await P.screenshot({ path: `${OUT}/road-into-nile.png` });
  const atNile = intoNile ?? (await P.evaluate(() => window.__gd.pool.state())).vehicles[0];
  intoNile ? pass('roadIntoNile', `drove from the practice spot down the road through NILE's gate to x ${atNile.x.toFixed(0)}: no invisible wall`) : fail('roadIntoNile', JSON.stringify(atNile));
  // and off the road, north across open ground
  await P.evaluate(() => window.__gd.map.vehicleTo(75, -14, Math.PI));
  await P.evaluate(() => window.__gd.hold('gas', true));
  const north = await until(P, () => { const v = window.__gd.pool.state().vehicles[0]; return v.z < -170 ? v : null; }, null, 80000, 300);
  await P.evaluate(() => window.__gd.release('gas'));
  north ? pass('openGroundDrive', `drove 170 m north from the motor pool across open ground (z ${north.z.toFixed(0)})`) : fail('openGroundDrive', JSON.stringify((await P.evaluate(() => window.__gd.pool.state())).vehicles[0]));

  // ---- vehicles cannot leave the map: drive at the outer wall
  await P.evaluate(() => window.__gd.map.vehicleTo(828, 0, Math.PI / 2));
  await P.evaluate(() => window.__gd.hold('gas', true));
  await P.waitForTimeout(3500);
  await P.evaluate(() => window.__gd.release('gas'));
  const atWall = (await P.evaluate(() => window.__gd.pool.state())).vehicles[0];
  log('at wall', JSON.stringify(atWall));
  atWall.x < 848 && atWall.x > 820 ? pass('mapWall', `drove into the outer wall at full throttle: stopped at x ${atWall.x} (wall at 848.5)`) : fail('mapWall', JSON.stringify(atWall));
  await P.evaluate(() => window.__gd.press('interact', 300));
  await P.waitForTimeout(600);

  // ---- the armory: shoot the door open, take the bazooka
  await P.evaluate(() => { window.__gd.refill(); window.__gd.armory.toDoor(); });
  await P.waitForTimeout(800);
  const d0 = await P.evaluate(() => window.__gd.armory.state());
  await P.screenshot({ path: `${OUT}/armory-door.png` });
  // short bursts, back on the door between them (as a player holds the recoil down)
  let d1 = null;
  for (let i = 0; i < 50 && !d1; i++) {
    await P.evaluate(() => { const a = window.__gd.combat().ammo.carbine; if (a && a.mag + a.reserve < 10) window.__gd.refill(); window.__gd.armory.toDoor(); window.__gd.hold('fire', true); });
    await P.waitForTimeout(450);
    await P.evaluate(() => window.__gd.release('fire'));
    await P.waitForTimeout(250);
    d1 = await P.evaluate(() => { const s = window.__gd.armory.state(); return s.broken ? s : null; });
  }
  await P.waitForTimeout(900);
  await P.screenshot({ path: `${OUT}/armory-open.png` });
  log('armory door', JSON.stringify({ d0, d1 }));
  d0.visible && !d0.broken && d1 && d1.hits >= 5 ? pass('armoryDoor', `the steel door took ${d1.hits} rifle hits (sparks, dents, cracks) and burst open`) : fail('armoryDoor', JSON.stringify({ d0, d1: d1 ?? await P.evaluate(() => window.__gd.armory.state()) }));
  await P.evaluate(() => window.__gd.armory.toCrate());
  await P.waitForTimeout(500);
  const can = (await P.evaluate(() => window.__gd.armory.state())).canTake;
  await P.evaluate(() => window.__gd.press('interact', 300));
  const got = await until(P, () => { const s = window.__gd.armory.state(); return s.bazooka && s.weapon === 'bazooka' && s.state === 'ready' ? s : null; }, null, 6000, 200);
  await P.waitForTimeout(300);
  await P.screenshot({ path: `${OUT}/bazooka.png` });
  got && can && got.ammo.mag + got.ammo.reserve === 218 ? pass('bazookaPickup', `took the RPG-7 from the crate: ${got.ammo.mag} loaded + ${got.ammo.reserve} spare = 218 rockets`) : fail('bazookaPickup', JSON.stringify({ can, got: got ?? await P.evaluate(() => window.__gd.armory.state()) }));

  // ---- bazooka against an enemy tank: a few direct hits
  await P.evaluate(() => { window.__gd.teleport(100, 0.05, -26, -Math.PI / 2); });
  await P.waitForTimeout(400);
  const bzId = await P.evaluate(() => window.__gd.armor.spawn('tank', 55, true));
  let bzDead = false, fired = 0;
  for (let i = 0; i < 6 && !bzDead; i++) {
    await P.evaluate(id => window.__gd.armor.lookAt(id), bzId);
    await until(P, () => window.__gd.armory.state().state === 'ready' && window.__gd.armory.state().ammo.mag > 0 ? 1 : null, null, 5000, 100);
    await P.evaluate(() => window.__gd.press('fire', 120));
    await P.waitForTimeout(1600);
    if (i === 0) await P.screenshot({ path: `${OUT}/bazooka-shot.png` });
    bzDead = !(await P.evaluate(id => window.__gd.armor.state().units.find(u => u.id === id)?.alive ?? false, bzId));
  }
  const sh = await P.evaluate(() => window.__gd.armor.shots());
  fired = sh.rpgFired;
  const left = (await P.evaluate(() => window.__gd.armory.state())).ammo;
  log('bazooka', JSON.stringify({ sh, left, bzDead }));
  bzDead && fired <= 4 ? pass('bazookaKillsTank', `${fired} bazooka rockets (${sh.rpgHits} direct hits) destroyed an enemy tank; ${left.mag + left.reserve} rockets left`) : fail('bazookaKillsTank', JSON.stringify({ sh, left, st: await P.evaluate(id => window.__gd.armor.state().units.find(u => u.id === id), bzId) }));

  log('armour page errors', ar.errors.length, ar.errors.slice(0, 4).join(' | '));
  ar.errors.length === 0 ? pass('armorErrors') : fail('armorErrors', ar.errors[0]);
  await ar.ctx.close().catch(() => {});
} catch (e) { fail('onlineArmor', String(e).slice(0, 300)); log('armour error', String(e)); }


// -------------------------------------------------------------- phase 1: M2 Browning, the Hilux, engines, sounds
await closeAll();
log('## M2 Browning, Hilux pickup, engine start-up, weapon sounds');
try {
  const mp = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  const P = mp.page;
  await P.click('#menu [data-act="online"]', { timeout: 120000 });
  await P.waitForTimeout(500);
  await P.click('#online [data-act="practice"]');
  await until(P, () => window.__gd.online.state().practice ? 1 : null, null, 30000, 300);
  await P.evaluate(() => window.__gd.god(true));
  await P.waitForTimeout(2000);

  // ---- every weapon has its own sound
  const table = await P.evaluate(() => window.__gd.weaponSounds());
  const vals = Object.values(table);
  log('weapon sounds', JSON.stringify(table));
  new Set(vals).size === vals.length ? pass('weaponSounds', `${vals.length} weapons, ${vals.length} different sounds: ${Object.entries(table).map(([k, v]) => `${k} = ${v}`).join(', ')}`) : fail('weaponSounds', JSON.stringify(table));

  // ---- the Hilux: an unarmed pickup, so it carries an M2; wheels spin and steer; engine starts first
  const veh = (await P.evaluate(() => window.__gd.pool.state())).vehicles;
  const pk = veh[2];
  const rig0 = await P.evaluate(() => window.__gd.pool.rig(2));
  log('pickup', JSON.stringify({ pk, rig0 }));
  pk?.kind === 'pickup' && rig0.wheels.length === 4 && rig0.knuckles.length === 2 && rig0.nodes.dushkaY !== undefined ? pass('pickupM2', `Hilux on the map at (${pk.x.toFixed(0)}, ${pk.z.toFixed(0)}): 4 wheels (2 steering knuckles), M2 Browning on a pintle in the bed`) : fail('pickupM2', JSON.stringify({ pk, rig0 }));
  await P.evaluate(() => window.__gd.pool.to(2));
  await P.waitForTimeout(400);
  let inPk = null;
  for (let i = 0; i < 4 && !inPk; i++) { await P.evaluate(() => window.__gd.press('interact', 300)); inPk = await until(P, () => { const m = window.__gd.pool.state().mine; return m && m.i === 2 ? m : null; }, null, 3000, 150); }
  // throttle at once: it must not move until the engine has caught
  await P.evaluate(() => window.__gd.hold('gas', true));
  const early = await P.evaluate(() => ({ rig: window.__gd.pool.rig(2), v: window.__gd.pool.state().vehicles[2], snd: window.__gd.sounds() }));
  await P.waitForTimeout(400);
  const cranking = await P.evaluate(() => ({ rig: window.__gd.pool.rig(2), v: window.__gd.pool.state().vehicles[2] }));
  const moving = await until(P, () => { const v = window.__gd.pool.state().vehicles[2]; return Math.abs(v.speed) > 3 ? v : null; }, null, 15000, 200);
  await P.evaluate(() => window.__gd.hold('steerL', true));
  await P.waitForTimeout(900);
  const steering = await P.evaluate(() => window.__gd.pool.rig(2));
  await P.evaluate(() => { window.__gd.release('steerL'); window.__gd.release('gas'); });
  await P.screenshot({ path: `${OUT}/hilux-drive.png` });
  const snd1 = await P.evaluate(() => window.__gd.sounds());
  log('pickup engine', JSON.stringify({ early: early.rig.starting, crank: cranking.rig.starting, crankSpeed: cranking.v.speed, moving: moving?.speed, steer: steering.knuckleY, spin: [rig0.wheelSpin, steering.wheelSpin], engineOn: steering.engineOn, ignite: snd1.ignite_petrol }));
  inPk && (early.rig.starting > 0 || cranking.rig.starting > 0) && Math.abs(cranking.v.speed) < 0.05 && moving && steering.engineOn && (snd1.ignite_petrol ?? 0) > 0
    ? pass('engineStart', `getting in starts the engine (starter, ${Math.max(early.rig.starting, cranking.rig.starting).toFixed(1)} s): no movement while it cranks, then it drives (${moving.speed.toFixed(1)} m/s) on the Hilux's own petrol note`)
    : fail('engineStart', JSON.stringify({ inPk, early: early.rig.starting, crank: cranking.v.speed, moving, engineOn: steering.engineOn, snd: snd1.ignite_petrol }));
  Math.abs(steering.knuckleY[0]) > 0.15 && steering.wheelSpin !== rig0.wheelSpin
    ? pass('wheels', `front wheels steer on their knuckles (${(steering.knuckleY[0] * 57.3).toFixed(0)}°) and all wheels roll with the speed`) : fail('wheels', JSON.stringify({ steering, rig0 }));
  // stop, then the M2 in the bed: the driver alone works it; a real finger drag turns it
  await P.evaluate(() => window.__gd.hold('brake', true)); await P.waitForTimeout(1500); await P.evaluate(() => window.__gd.release('brake'));
  const a0 = await P.evaluate(() => window.__gd.pool.rig(2));
  await drag(P, 300, 220, 180, 190);
  await P.waitForTimeout(400);
  const a1 = await P.evaluate(() => window.__gd.pool.rig(2));
  const m0 = (await P.evaluate(() => window.__gd.armor.shots())).mounted.mg;
  await P.evaluate(() => window.__gd.hold('fire', true));
  await until(P, n => window.__gd.armor.shots().mounted.mg > n + 3 ? 1 : null, m0, 8000, 100);
  await P.evaluate(() => window.__gd.release('fire'));
  const pkShot = (await P.evaluate(() => window.__gd.armor.shots())).last;
  const snd2 = await P.evaluate(() => window.__gd.sounds());
  await P.screenshot({ path: `${OUT}/hilux-m2.png` });
  const pkErr = pkShot ? offAim(pkShot, pkShot.hullYaw + pkShot.aimYaw, pkShot.aimPitch) : 9;
  log('pickup m2', JSON.stringify({ a0: [a0.aimYaw, a0.hullYaw], a1: [a1.aimYaw, a1.hullYaw, a1.nodes.dushkaY], pkShot, pkErr, m2: snd2.m2, dushka: snd2.dushka }));
  Math.abs(a1.aimYaw - a0.aimYaw) > 0.15 && Math.abs(a1.hullYaw - a0.hullYaw) < 0.003 && Math.abs(a1.nodes.dushkaY - a1.aimYaw) < 0.02 && pkShot?.gun === 'mg' && pkErr < 0.05 && (snd2.m2 ?? 0) > 0 && !(snd2.dushka > 0)
    ? pass('pickupM2Fire', `finger drag turned the Hilux's M2 ${((a1.aimYaw - a0.aimYaw) * 57.3).toFixed(0)}° (hull still); it fires along the gun (${(pkErr * 57.3).toFixed(1)}° off) with the M2's own report (${snd2.m2} shots, no Dushka sound)`)
    : fail('pickupM2Fire', JSON.stringify({ a0: a0.aimYaw, a1: a1.aimYaw, hull: [a0.hullYaw, a1.hullYaw], node: a1.nodes.dushkaY, pkShot, pkErr, snd: [snd2.m2, snd2.dushka] }));
  await P.evaluate(() => window.__gd.press('interact', 300));
  await P.waitForTimeout(800);

  // ---- fixed M2 positions: gates, strong points, perimeter towers
  const list = await P.evaluate(() => window.__gd.m2.list());
  const by = g => list.filter(e => e.group === g);
  log('m2 positions', JSON.stringify({ n: list.length, kestrel: by('kestrel').map(e => e.id), nile: by('nile').map(e => e.id), towers: by('expanse').length }));
  by('kestrel').length >= 7 && by('nile').length >= 4 && by('expanse').length >= 36 && list.every(e => e.active)
    ? pass('m2Positions', `${list.length} M2 positions: KESTREL ${by('kestrel').length} (${by('kestrel').map(e => e.id.replace('m2_', '')).join(', ')}), NILE ${by('nile').length} gates, ${by('expanse').length} perimeter watchtowers`)
    : fail('m2Positions', JSON.stringify({ n: list.length, k: by('kestrel').length, n2: by('nile').length, t: by('expanse').length }));
  // man the KESTREL east-gate M2, drag to aim, fire at an enemy technical
  const gate = list.find(e => e.id === 'm2_gate_e') ?? by('kestrel')[0];
  await P.evaluate(i => window.__gd.m2.to(i), gate.i);
  await P.waitForTimeout(500);
  await P.evaluate(() => window.__gd.press('interact', 300));
  const manned = await until(P, i => window.__gd.m2.state().mine === i ? window.__gd.m2.state() : null, gate.i, 4000, 150);
  const g0 = await P.evaluate(() => window.__gd.m2.state());
  await drag(P, 330, 230, 210, 205);
  const g1 = await until(P, a => { const s = window.__gd.m2.state(); return Math.abs(s.aimYaw - a) > 0.05 ? s : null; }, g0.aimYaw, 8000, 150) ?? await P.evaluate(() => window.__gd.m2.state());
  // a target 35 m out of the gate, seen through the gap
  const gw = await P.evaluate(() => window.__gd.gates?.() ?? null);
  const gp = gw?.find(g => g.id === 'gate_e') ?? { x: 58, z: 0, fx: -1, fz: 0 };
  const tgt = await P.evaluate(([x, z]) => window.__gd.armor.spawnAt('truck', x, z, true), [gp.x - gp.fx * 35, gp.z - gp.fz * 35]);
  await P.waitForTimeout(500);
  await P.evaluate(id => window.__gd.m2.aimAt(id), tgt);
  await P.waitForTimeout(300);
  await P.evaluate(() => window.__gd.hold('fire', true));
  await until(P, () => window.__gd.m2.state().stats.hits >= 5 ? 1 : null, null, 30000, 150);
  await P.evaluate(() => window.__gd.release('fire'));
  const g2 = await P.evaluate(() => window.__gd.m2.state());
  await P.screenshot({ path: `${OUT}/m2-gate.png` });
  const gErr = g2.last ? offAim(g2.last, g2.last.yaw, g2.last.pitch) : 9;
  log('gate m2', JSON.stringify({ manned, g0, g1, g2, gErr }));
  manned && g0.touch === 'gunner' && Math.abs(g1.aimYaw - g0.aimYaw) > 0.15 && Math.abs(g1.nodeYaw - g1.aimYaw) < 0.02 && g2.stats.hits >= 5 && gErr < 0.03
    ? pass('m2Gate', `manned the M2 at KESTREL's east gate: finger drag turned it ${((g1.aimYaw - g0.aimYaw) * 57.3).toFixed(0)}°, ${g2.stats.shots} rounds, ${g2.stats.hits} hits on a technical 35 m out of the gate (${(gErr * 57.3).toFixed(1)}° off the aim)`)
    : fail('m2Gate', JSON.stringify({ manned, g0, g1, g2, gErr }));
  await P.evaluate(() => window.__gd.press('interact', 300));
  const off1 = await until(P, () => !window.__gd.m2.state().riding ? window.__gd.m2.state() : null, null, 3000, 150);
  // a perimeter watchtower: up from its foot, down again
  const tw = by('expanse')[0];
  await P.evaluate(i => window.__gd.m2.to(i), tw.i);
  await P.waitForTimeout(500);
  await P.evaluate(() => window.__gd.press('interact', 300));
  const up = await until(P, i => window.__gd.m2.state().mine === i ? window.__gd.m2.state() : null, tw.i, 4000, 150);
  await P.waitForTimeout(600);
  await P.screenshot({ path: `${OUT}/m2-tower.png` });
  await P.evaluate(() => window.__gd.press('interact', 300));
  const down = await until(P, () => !window.__gd.m2.state().riding ? window.__gd.m2.state() : null, null, 3000, 150);
  log('tower m2', JSON.stringify({ tw, up, down, off1 }));
  off1 && up && up.playerY > tw.y - 0.5 && down && down.playerY < 1
    ? pass('m2Tower', `perimeter watchtower ${tw.id.replace('m2_wt_', '')}: climbed from its foot to the M2 on the roof (${up.playerY.toFixed(1)} m up) and back down`) : fail('m2Tower', JSON.stringify({ off1, up, down, tw }));

  log('phase 1 page errors', mp.errors.length, mp.errors.slice(0, 4).join(' | '));
  mp.errors.length === 0 ? pass('phase1Errors') : fail('phase1Errors', mp.errors[0]);
  await mp.ctx.close().catch(() => {});
} catch (e) { fail('phase1', String(e).slice(0, 300)); log('phase 1 error', String(e)); }
} // end of !ONLY_P2

// -------------------------------------------------------------- phase 2: warehouses, the supplied vehicles, districts, jets, M249 / RPG-7
await closeAll();
if (!ONLY_P3 && !ONLY_P4 && !ONLY_P5) {
log('## Phase 2: warehouses, vehicles, districts, jets, M249, RPG-7');
try {
  const wp = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  const P = wp.page;
  await P.click('#menu [data-act="online"]', { timeout: 120000 });
  await P.waitForTimeout(500);
  await P.click('#online [data-act="practice"]');
  await until(P, () => window.__gd.online.state().practice ? 1 : null, null, 30000, 300);
  await P.evaluate(() => window.__gd.god(true));
  const ready = await until(P, () => window.__gd.outposts.ready() && window.__gd.outposts.stats().vehicles.length >= 13 ? 1 : null, null, 120000, 500);
  const st = await P.evaluate(() => window.__gd.outposts.stats());
  log('outposts', JSON.stringify(st));
  const kinds = ['police', 'hilux16', 'lc79', 'lc200', 'novator', 'spartan', 'challenger', 'arx', 'bogdana', 'antelope'];
  ready && st.warehouses === 4 && st.jets === 20 && st.helis === 2 && st.districts.length === 3 && kinds.every(k => st.vehicles.includes(k))
    ? pass('p2World', `4 warehouses, districts ${st.districts.join(' / ')}, ${st.jets} parked jets, ${st.helis} helicopters, ${st.colliders} colliders; vehicles: ${st.vehicles.join(', ')}`)
    : fail('p2World', JSON.stringify({ ready, st }));

  // ---- every supplied vehicle: its own model, wheels that spin (front ones on knuckles), a turret on the tanks
  const vs = await P.evaluate(() => window.__gd.outposts.vehicles());
  log('vehicles', JSON.stringify(vs));
  const bad = vs.filter(v => kinds.includes(v.kind)).filter(v => !v.glb || (v.kind === 'challenger' ? !v.turret : v.wheels < 4 || ((v.kind === 'arx' || v.kind === 'bogdana') && !v.turret) || v.knuckles < 2));
  bad.length === 0 && vs.filter(v => kinds.includes(v.kind)).length === 10
    ? pass('p2VehicleRigs', vs.filter(v => kinds.includes(v.kind)).map(v => `${v.kind} ${v.wheels}w/${v.knuckles}k${v.turret ? '+turret' : ''}`).join(', ')) : fail('p2VehicleRigs', JSON.stringify(bad.length ? bad : vs));

  // ---- the vehicles warehouse: shoot the roller door open with the rifle
  const look = async (x, y, z, tx, ty, tz) => P.evaluate(a => window.__gd.outposts.hover(...a), [x, y, z, tx, ty, tz]);
  await P.evaluate(() => { window.__gd.refill(); window.__gd.outposts.toDoor('vehicles', 12); });
  await P.waitForTimeout(800);
  await P.screenshot({ path: `${OUT}/warehouse-door.png` });
  let d1 = null;
  for (let i = 0; i < 90 && !d1; i++) {
    await P.evaluate(() => { const a = window.__gd.combat().ammo.carbine; if (a && a.mag + a.reserve < 20) window.__gd.refill(); window.__gd.outposts.toDoor('vehicles', 12); window.__gd.hold('fire', true); });
    await P.waitForTimeout(500);
    await P.evaluate(() => window.__gd.release('fire'));
    await P.waitForTimeout(200);
    d1 = await P.evaluate(() => window.__gd.outposts.doors().find(d => d.id === 'vehicles' && d.broken) ?? null);
  }
  await P.waitForTimeout(1500);
  await P.screenshot({ path: `${OUT}/warehouse-open.png` });
  log('warehouse door', JSON.stringify(d1 ?? await P.evaluate(() => window.__gd.outposts.doors())));
  d1 && d1.hits >= 10 ? pass('warehouseDoor', `the vehicles warehouse's roller door took ${d1.hits} rifle hits and fell in`) : fail('warehouseDoor', JSON.stringify(await P.evaluate(() => window.__gd.outposts.doors())));

  // ---- the police Hilux drives out of the warehouse (start-up, then it moves)
  const vi = vs.find(v => v.kind === 'police')?.i ?? 3;
  await P.evaluate(i => window.__gd.pool.to(i), vi);
  await P.waitForTimeout(400);
  let inV = null;
  for (let i = 0; i < 4 && !inV; i++) { await P.evaluate(() => window.__gd.press('interact', 300)); inV = await until(P, i2 => { const m = window.__gd.pool.state().mine; return m && m.i === i2 ? m : null; }, vi, 3000, 150); }
  const v0 = await P.evaluate(i => window.__gd.pool.state().vehicles[i], vi);
  await P.evaluate(() => window.__gd.hold('gas', true));
  const vMoved = await until(P, a => { const v = window.__gd.pool.state().vehicles[a[0]]; return Math.hypot(v.x - a[1], v.z - a[2]) > 4 ? v : null; }, [vi, v0.x, v0.z], 30000, 200);
  await P.evaluate(() => window.__gd.release('gas'));
  await P.waitForTimeout(500);
  await P.screenshot({ path: `${OUT}/warehouse-drive.png` });
  // out of the vehicle (held until the game sees it: short presses fall between frames on a slow page)
  const getOut = async () => { for (let i = 0; i < 6; i++) { if (!(await P.evaluate(() => window.__gd.pool.state().mine))) return true; await P.evaluate(() => window.__gd.hold('interact', true)); await until(P, () => !window.__gd.pool.state().mine ? 1 : null, null, 2500, 100); await P.evaluate(() => window.__gd.release('interact')); await P.waitForTimeout(300); } return !(await P.evaluate(() => window.__gd.pool.state().mine)); };
  await getOut();
  log('warehouse vehicle', JSON.stringify({ vi, inV, v0, vMoved }));
  inV && vMoved ? pass('warehouseVehicle', `got into the police Hilux in the warehouse and drove it ${Math.hypot(vMoved.x - v0.x, vMoved.z - v0.z).toFixed(1)} m`) : fail('warehouseVehicle', JSON.stringify({ inV, v0, vMoved }));

  // ---- the tanks warehouse (door blown by the debug hook): the Challenger 2 fires its cannon
  await P.evaluate(() => window.__gd.outposts.hit('tanks', 5000));
  const ci = vs.find(v => v.kind === 'challenger')?.i;
  await P.evaluate(i => window.__gd.pool.to(i), ci);
  await P.waitForTimeout(400);
  let inT = null;
  for (let i = 0; i < 4 && !inT; i++) { await P.evaluate(() => window.__gd.press('interact', 300)); inT = await until(P, i2 => { const m = window.__gd.pool.state().mine; return m && m.i === i2 ? m : null; }, ci, 3000, 150); }
  await until(P, i => !window.__gd.pool.rig(i).starting ? 1 : null, ci, 15000, 200);
  const sh0 = (await P.evaluate(() => window.__gd.armor.shots())).mounted.shells;
  await P.evaluate(() => window.__gd.hold('ads', true));
  const fired = await until(P, n => window.__gd.armor.shots().mounted.shells > n ? 1 : null, sh0, 20000, 150);
  await P.evaluate(() => window.__gd.release('ads'));
  await P.waitForTimeout(600);
  await P.screenshot({ path: `${OUT}/challenger.png` });
  const snd = await P.evaluate(() => window.__gd.sounds());
  await getOut();
  log('challenger', JSON.stringify({ ci, inT, fired, tankEngine: snd.tank_engine, ignite: snd.ignite_tank }));
  inT && fired ? pass('p2Tank', 'the Challenger 2 in the tanks warehouse: got in, the engine started, the cannon fired') : fail('p2Tank', JSON.stringify({ ci, inT, fired }));

  // ---- weapons warehouse: the M249 (own model, own sound) and the RPG-7 model
  await P.evaluate(() => window.__gd.outposts.hit('weapons', 5000));
  await P.waitForTimeout(600);
  const atL = await P.evaluate(() => window.__gd.outposts.toPickup('lmg'));
  await P.waitForTimeout(300);
  await P.evaluate(() => window.__gd.press('interact', 300));
  const lmg = await until(P, () => { const w = window.__gd.outposts.weapon(); return w.current === 'lmg' && w.state === 'ready' ? w : null; }, null, 10000, 200);
  await P.waitForTimeout(800);
  await P.screenshot({ path: `${OUT}/m249-hip.png` });
  const m0 = (await P.evaluate(() => window.__gd.sounds())).m249 ?? 0;
  await P.evaluate(() => window.__gd.hold('fire', true));
  await P.waitForTimeout(1200);
  await P.evaluate(() => window.__gd.release('fire'));
  const m1 = (await P.evaluate(() => window.__gd.sounds())).m249 ?? 0;
  const lmgAfter = await P.evaluate(() => window.__gd.outposts.weapon());
  await P.screenshot({ path: `${OUT}/m249.png` });
  log('m249', JSON.stringify({ atL, lmg, m0, m1, lmgAfter }));
  atL === 'lmg' && lmg && lmg.glb === 'm249' && m1 > m0 && lmgAfter.ammo.mag < 100
    ? pass('m249', `took the M249 SAW from the weapons warehouse (its own model), fired ${100 - lmgAfter.ammo.mag} rounds on its own sound`) : fail('m249', JSON.stringify({ atL, lmg, m0, m1, lmgAfter }));
  const atR = await P.evaluate(() => window.__gd.outposts.toPickup('rpg'));
  await P.waitForTimeout(300);
  await P.evaluate(() => window.__gd.press('interact', 300));
  const rpg = await until(P, () => { const w = window.__gd.outposts.weapon(); return w.current === 'bazooka' && w.state === 'ready' ? w : null; }, null, 10000, 200);
  await P.screenshot({ path: `${OUT}/rpg7.png` });
  log('rpg7', JSON.stringify({ atR, rpg }));
  atR === 'rpg' && rpg && rpg.glb === 'rpg7' ? pass('rpg7Model', `the RPG-7 from the weapons warehouse is the supplied model (${rpg.ammo.mag} loaded + ${rpg.ammo.reserve})`) : fail('rpg7Model', JSON.stringify({ atR, rpg }));

  // ---- supply warehouse: ammo, armour and health back to full
  await P.evaluate(() => window.__gd.outposts.hit('supply', 5000));
  await P.evaluate(() => { window.__gd.god(false); });
  const before = await P.evaluate(() => window.__gd.combat());
  const atS = await P.evaluate(() => window.__gd.outposts.toPickup('supply'));
  await P.waitForTimeout(300);
  await P.evaluate(() => window.__gd.press('interact', 300));
  await P.waitForTimeout(800);
  const after = await P.evaluate(() => window.__gd.combat());
  await P.evaluate(() => window.__gd.god(true));
  log('supply', JSON.stringify({ atS, before: { h: before.health, a: before.armour, g: before.grenades }, after: { h: after.health, a: after.armour, g: after.grenades, ammo: after.ammo } }));
  atS === 'supply' && after.health >= 100 && after.armour >= 100 && after.ammo.lmg?.reserve === 400 ? pass('supply', 'resupplied in the supply warehouse: health, armour, every magazine and the M249 belt full') : fail('supply', JSON.stringify({ atS, after }));

  // ---- enemy armour drives the supplied models too
  const ids = await P.evaluate(() => [window.__gd.armor.spawnAt('tank', -120, -300, true, 1), window.__gd.armor.spawnAt('tank', -100, -300, true, 2), window.__gd.armor.spawnAt('truck', -80, -300, true, 1), window.__gd.armor.spawnAt('truck', -60, -300, true, 2)]);
  await P.waitForTimeout(500);
  const units = (await P.evaluate(() => window.__gd.armor.state())).units.filter(u => ids.includes(u.id));
  log('enemy variants', JSON.stringify(units));
  units.length === 4 && units.map(u => u.variant).join() === '1,2,1,2' ? pass('enemyVariants', 'enemy tanks drive the Challenger 2 and the ARX, technicals the Land Cruiser 79 and the Hilux 2016') : fail('enemyVariants', JSON.stringify(units));
  await P.evaluate(() => window.__gd.killAll());

  // ---- views (and the draw calls they cost on this software renderer)
  const views = [
    ['p2-warehouses', -225, 2, 0, -225, 6, -48],
    ['p2-warehouse-inside', -190, 1, -32, -190, 3, -60],
    ['p2-tanks-inside', -262, 1, -32, -262, 3, -60],
    ['p2-weapons-inside', -190, 1, 32, -190, 2, 60],
    ['p2-jets', -300, 12, -560, -120, 2, -600],
    ['p2-helipads', -300, 6, -10, -330, 1, -45],
    ['p2-area51', 400, 40, 140, 470, 5, 240],
    ['p2-airbase', -700, 20, 60, -745, 5, 0],
    ['p2-village', -700, 22, -770, -745, 0, -745],
    ['p2-towers', 700, 14, 820, 850, 8, 850],
  ];
  const drawn = {};
  for (const [name, x, y, z, tx, ty, tz] of views) {
    await look(x, y, z, tx, ty, tz);
    await P.waitForTimeout(1200);
    drawn[name] = (await P.evaluate(() => window.__gd.perf())).drawCalls;
    log('view', name, JSON.stringify(await P.evaluate(() => window.__gd.outposts.cam())));
    await P.screenshot({ path: `${OUT}/${name}.png` });
  }
  await P.evaluate(() => window.__gd.outposts.land());
  log('p2 draw calls', JSON.stringify(drawn), 'ground probes', JSON.stringify(await P.evaluate(() => [[-700, -700], [-745, -745], [-745, 0], [470, 240], [-190, -48]].map(([x, z]) => [x, z, window.__gd.outposts.probe(x, z)]))));
  Math.max(...Object.values(drawn)) < 700 ? pass('p2DrawCalls', Object.entries(drawn).map(([k, v]) => `${k} ${v}`).join(', ')) : fail('p2DrawCalls', JSON.stringify(drawn));

  log('phase 2 page errors', wp.errors.length, wp.errors.slice(0, 4).join(' | '));
  wp.errors.length === 0 ? pass('phase2Errors') : fail('phase2Errors', wp.errors[0]);
  await wp.ctx.close().catch(() => {});
} catch (e) { fail('phase2', String(e).slice(0, 300)); log('phase 2 error', String(e)); }
} // end of !ONLY_P3
await closeAll();

// ============================================================== phase 3: battle modes on the large map
if (!ONLY_P4 && !ONLY_P5) {
log('## Phase 3: battle setup, Military Operations, Capture, Full War');
try {
  const bp = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  const P = bp.page;
  const B = (f, a) => P.evaluate(f, a);
  // ---- the setup screen, in Arabic: map → mode → forces → roles & vehicles
  await P.click('#menu [data-act="lang"]', { timeout: 120000 });
  await P.waitForTimeout(400);
  await P.click('#menu [data-act="solo"]');
  await P.waitForSelector('#battle-setup:not(.hidden)', { timeout: 15000 });
  await P.screenshot({ path: `${OUT}/p3-setup-map-ar.png` });
  await P.click('#battle-setup [data-map="large"]');
  await P.waitForTimeout(400);
  await P.click('#battle-setup [data-mode="capture"]');
  await P.waitForTimeout(300);
  await P.screenshot({ path: `${OUT}/p3-setup-capture-ar.png` });
  const before = await B(() => window.__gd.battle.setup());
  await P.click('#battle-setup [data-role="2"]');
  await P.waitForTimeout(200);
  await P.click('#battle-setup [data-veh="2"]');
  await P.waitForTimeout(200);
  await P.click('#battle-setup [data-step="enemies"][data-d="1"]');
  await P.waitForTimeout(200);
  const ui = await B(() => ({ text: document.querySelector('#battle-setup')?.textContent ?? '', rtl: document.body.classList.contains('rtl'), slots: document.querySelectorAll('#battle-setup .bs-slot').length, enemies: document.querySelector('#battle-setup .bs-step:nth-child(2) b')?.textContent }));
  await P.evaluate(() => document.querySelector('#battle-setup .bs-roster')?.scrollIntoView());
  await P.waitForTimeout(200);
  await P.screenshot({ path: `${OUT}/p3-setup-roles-ar.png` });
  log('setup', JSON.stringify(before), JSON.stringify({ ...ui, text: ui.text.slice(0, 160) }));
  before.open && before.map === 'large' && before.mode === 'capture' && ui.rtl && ui.slots === 10 && ui.text.includes('توزيع الأدوار والمركبات') && ui.text.includes('القاعدة الكبيرة') && ui.enemies === '170'
    ? pass('battleSetup', 'Arabic setup: small / large base, three modes, forces steppers, a 10-slot roles & vehicles roster')
    : fail('battleSetup', JSON.stringify({ before, ui: { ...ui, text: ui.text.slice(0, 300) } }));

  // ---- Capture: from the setup's Start
  await P.click('#battle-setup [data-act="start"]');
  const cap = await until(P, () => { const b = window.__gd.battle; return b.active() && b.status().zones.length === 5 && b.status().allies >= 8 ? b.status() : null; }, null, 120000, 500);
  await B(() => window.__gd.god(true));
  log('capture start', JSON.stringify(cap), 'zones', JSON.stringify(await B(() => window.__gd.battle.zones())), 'crews', JSON.stringify(await B(() => window.__gd.battle.crews())));
  await P.waitForTimeout(1500);
  await P.screenshot({ path: `${OUT}/p3-capture-start.png` });
  const hudText = await B(() => window.__gd.battle.hud());
  cap && cap.mode === 'capture' && cap.zones.every(z => z.owner === 'enemy') && hudText && hudText.includes('المنطقة')
    ? pass('captureStart', `5 enemy zones, ${cap.allies} squad mates, objective “${cap.objectiveAr}”, battle HUD up`) : fail('captureStart', JSON.stringify({ cap, hudText }));
  // AI drivers: the crews board their vehicles and drive off toward the objective
  const crews0 = await B(() => window.__gd.battle.crews());
  const moved = await until(P, c0 => { const cs = window.__gd.battle.crews(); const m = cs.filter((c, i) => c0[i] && Math.hypot(c.x - c0[i].x, c.z - c0[i].z) > 40); return m.length ? cs : null; }, crews0, 200000, 1000);
  log('crews', JSON.stringify(moved ?? await B(() => window.__gd.battle.crews())));
  await P.screenshot({ path: `${OUT}/p3-capture-crews.png` });
  crews0.length >= 2 && moved ? pass('aiDrivers', moved.map(c => `${c.kind} ${c.state} (${c.x}, ${c.z}) ${c.riders} aboard`).join('; ')) : fail('aiDrivers', JSON.stringify({ crews0, now: await B(() => window.__gd.battle.crews()) }));
  // enemies arrive in squads; allies fight
  for (const sh of ['p3-capture-road']) { await B(() => { const c = window.__gd.battle.crews()[0]; if (c) window.__gd.teleport(c.x - 14, 0.05, c.z - 10, Math.atan2(14, 10)); }); await P.waitForTimeout(1200); await P.screenshot({ path: `${OUT}/${sh}.png` }); }
  const fight = await until(P, () => window.__gd.battle.enemiesOnField() >= 20 ? window.__gd.battle.enemiesOnField() : null, null, 30000, 500);
  fight ? pass('enemyBatches', `${fight} enemy soldiers on the field`) : fail('enemyBatches', String(await B(() => window.__gd.battle.enemiesOnField())));
  // air support
  await B(() => window.__gd.battle.strike());
  await P.waitForTimeout(4000);
  const st1 = await B(() => window.__gd.battle.status());
  await P.screenshot({ path: `${OUT}/p3-airstrike.png` });
  st1.strikes >= 1 ? pass('airSupport', `${st1.strikes} F-15 pass(es) on the objective`) : fail('airSupport', JSON.stringify(st1));
  // the player takes the objective zone: stand in it with no enemy inside
  const z = await B(() => { const s = window.__gd.battle.status(); const id = (s.objective.match(/ZONE ([A-E])/) || [])[1]; return window.__gd.battle.zones().find(q => q.id === id); });
  let owned = null;
  for (let i = 0; i < 110 && !owned && z; i++) {
    await B(q => { window.__gd.teleport(q.x, 0.05, q.z, 0); window.__gd.killAll(); }, z);
    await P.waitForTimeout(1000);
    owned = await B(id => window.__gd.battle.status().zones.find(q => q.id === id && q.owner === 'ally') ?? null, z.id);
  }
  await P.screenshot({ path: `${OUT}/p3-zone-captured.png` });
  owned ? pass('zoneCapture', `zone ${z.id} at (${z.x}, ${z.z}) turned green`) : fail('zoneCapture', JSON.stringify({ z, st: await B(() => window.__gd.battle.status()) }));
  // win: every zone ours
  await B(() => { for (const id of ['A', 'B', 'C', 'D', 'E']) window.__gd.battle.capture(id); });
  const won = await until(P, () => window.__gd.battle.state() === 'won' && !document.getElementById('results')?.classList.contains('hidden') ? 1 : null, null, 15000, 300);
  won ? pass('captureWin', 'all five zones held: victory screen') : fail('captureWin', String(await B(() => window.__gd.battle.state())));

  // ---- Military Operations: outposts with buildings that explosives bring down; respawn at the base
  await B(() => { window.__gd.menu(); window.__gd.battle.start('ops'); });
  const ops = await until(P, () => { const b = window.__gd.battle; return b.active() && b.buildings() === 18 ? b.status() : null; }, null, 60000, 500);
  await B(() => window.__gd.god(true));
  const posts = await B(() => window.__gd.battle.outposts());
  log('ops', JSON.stringify(ops), 'outposts', JSON.stringify(posts));
  await B(p => { window.__gd.teleport(p[0] - 30, 0.05, p[1], -Math.PI / 2); }, posts[0]);
  await P.waitForTimeout(1500);
  await P.screenshot({ path: `${OUT}/p3-ops-outpost.png` });
  for (let k = 0; k < 4; k++) { await B(() => window.__gd.battle.boomAt(0)); await P.waitForTimeout(400); }
  await until(P, () => window.__gd.battle.buildings() < 18 ? 1 : null, null, 10000, 300);
  await P.waitForTimeout(2500);
  const after = await B(() => window.__gd.battle.buildings());
  await P.screenshot({ path: `${OUT}/p3-ops-destroyed.png` });
  ops && ops.allies === 4 && ops.outposts === 6 && after < 18 ? pass('opsOutposts', `6 outposts / 18 buildings, 4 AI squad mates; two charges brought ${18 - after} building(s) down`) : fail('opsOutposts', JSON.stringify({ ops, after }));
  // death → back at the base with a life less
  const lives0 = await B(() => window.__gd.battle.lives());
  await B(() => window.__gd.battle.die());
  await P.waitForTimeout(800);
  const dead = await B(() => window.__gd.battle.player());
  const back = await until(P, () => { const p = window.__gd.battle.player(); return !p.dead && p.x < -150 ? p : null; }, null, 60000, 300);
  const lives1 = await B(() => window.__gd.battle.lives());
  log('respawn', JSON.stringify({ lives0, dead, back, lives1 }));
  dead.dead && back && lives1 === lives0 - 1 ? pass('battleRespawn', `went down at the outpost, back at the base (${back.x}, ${back.z}) 4 s later, lives ${lives0} → ${lives1}`) : fail('battleRespawn', JSON.stringify({ lives0, dead, back, lives1 }));
  await B(() => { window.__gd.battle.blowAll(); window.__gd.killAll(); });
  const opsWon = await until(P, () => { window.__gd.killAll(); return window.__gd.battle.state() === 'won' ? 1 : null; }, null, 20000, 500);
  opsWon ? pass('opsWin', 'every outpost down and the field clear: victory') : fail('opsWin', JSON.stringify(await B(() => window.__gd.battle.status())));

  // ---- Full War: clock, commanders, big pools; time runs out → the side with more zones wins
  await B(() => { window.__gd.menu(); window.__gd.battle.start('war', { minutes: 10 }); });
  const war = await until(P, () => { const b = window.__gd.battle; return b.active() && b.status().allies >= 12 ? b.status() : null; }, null, 60000, 500);
  await B(() => window.__gd.god(true));
  await P.waitForTimeout(6000);
  const war2 = await B(() => window.__gd.battle.status());
  await B(() => window.__gd.teleport(-150, 0.05, 160, -Math.PI / 2));
  await P.waitForTimeout(1200);
  await P.screenshot({ path: `${OUT}/p3-war.png` });
  log('war', JSON.stringify(war), JSON.stringify(war2), 'allies', JSON.stringify((await B(() => window.__gd.battle.allies())).slice(0, 6)));
  war && war.timeLeft > 590 && war.timeLeft <= 600 && war.allyPool >= 100 && war2.objective.startsWith('COMMANDER') ? pass('warStart', `10:00 on the clock, ${war.allies} on the field + ${war.allyPool} reinforcements, “${war2.objectiveAr}”`) : fail('warStart', JSON.stringify({ war, war2 }));
  await B(() => { window.__gd.battle.capture('A'); window.__gd.battle.capture('B'); window.__gd.battle.time(599.8); });
  const warEnd = await until(P, () => window.__gd.battle.state() !== 'running' ? window.__gd.battle.state() : null, null, 45000, 300);
  await until(P, () => !document.getElementById('results')?.classList.contains('hidden') ? 1 : null, null, 30000, 300);
  await P.screenshot({ path: `${OUT}/p3-war-results.png` });
  warEnd === 'won' ? pass('warClock', 'time ran out holding 2 zones to 0: victory') : fail('warClock', String(warEnd));
  log('phase 3 page errors', bp.errors.length, bp.errors.slice(0, 4).join(' | '));
  bp.errors.length === 0 ? pass('phase3Errors') : fail('phase3Errors', bp.errors[0]);
  await bp.ctx.close().catch(() => {});
} catch (e) { fail('phase3', String(e).slice(0, 300)); log('phase 3 error', String(e)); }
await closeAll();

// ---- the fixes brief: scrolling setup, Command button, seats, warehouse bays, enemy compounds, ground guns, radio airstrike, roads
log('## Phase 3 fixes');
try {
  const fp = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  const P = fp.page;
  const B = (f, a) => P.evaluate(f, a);
  await P.click('#menu [data-act="lang"]', { timeout: 120000 });
  await P.waitForTimeout(300);
  // ---- 1. the setup screen scrolls down to the forces and the roster (finger drag and mouse wheel)
  await P.click('#menu [data-act="solo"]');
  await P.waitForSelector('#battle-setup:not(.hidden)', { timeout: 15000 });
  await P.click('#battle-setup [data-map="large"]');
  await P.waitForTimeout(400);
  await P.click('#battle-setup [data-mode="ops"]');
  await P.waitForTimeout(900);
  const sc0 = await B(() => { const m = document.querySelector('#battle-setup .bs-main'); m.scrollTop = 0; return { top: m.scrollTop, max: m.scrollHeight - m.clientHeight }; });
  // a finger drag upward on the list
  await B(() => {
    const m = document.querySelector('#battle-setup .bs-main'), r = m.getBoundingClientRect();
    const x = r.left + r.width / 2, y0 = r.bottom - 30, y1 = r.top + 30;
    const ev = (t, y) => m.dispatchEvent(new PointerEvent(t, { pointerId: 61, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
    ev('pointerdown', y0); for (let i = 1; i <= 10; i++) ev('pointermove', y0 + (y1 - y0) * i / 10); ev('pointerup', y1);
  });
  await P.waitForTimeout(700);
  const sc1 = await B(() => document.querySelector('#battle-setup .bs-main').scrollTop);
  const stepVis = await B(() => { const b = document.querySelector('#battle-setup [data-step="enemies"]'); const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  await P.screenshot({ path: `${OUT}/p3f-setup-scrolled.png` });
  await P.click('#battle-setup [data-step="enemies"][data-d="1"]');
  await P.waitForTimeout(250);
  const en = await B(() => document.querySelector('#battle-setup .bs-step:nth-child(2) b')?.textContent);
  await B(() => { document.querySelector('#battle-setup .bs-main').scrollTop = 0; });
  await P.mouse.move(420, 250); await P.mouse.wheel(0, 900); await P.waitForTimeout(500);
  const sc2 = await B(() => document.querySelector('#battle-setup .bs-main').scrollTop);
  log('setup scroll', JSON.stringify({ sc0, sc1, sc2, stepVis, en }));
  sc0.max > 40 && sc1 > 40 && sc2 > 40 && stepVis && en === '220'
    ? pass('setupScroll', `finger drag scrolled the list ${sc1}px (wheel ${sc2}px); the enemy count was reached and raised to ${en}`) : fail('setupScroll', JSON.stringify({ sc0, sc1, sc2, stepVis, en }));
  await P.click('#battle-setup [data-act="back"]');
  await P.waitForTimeout(400);

  // ---- a Capture battle for the rest
  await B(() => window.__gd.battle.start('capture'));
  const st = await until(P, () => { const b = window.__gd.battle; return b.active() && b.crews().length >= 2 && b.compounds().length === 5 ? b.status() : null; }, null, 120000, 500);
  await B(() => window.__gd.god(true));
  await P.waitForTimeout(1500);
  // ---- 2. the Command button: on screen from the start; orders and reassignment apply in the battle
  const rad0 = await until(P, () => { const r = window.__gd.battle.radio(); return r.cmdBtn && r.radioBtn ? r : null; }, null, 10000, 200) ?? await B(() => window.__gd.battle.radio());
  await P.click('#battle-side .bs-cmd');
  await P.waitForTimeout(500);
  const c0 = await B(() => window.__gd.battle.cmd());
  await P.screenshot({ path: `${OUT}/p3f-command.png` });
  await P.click('#battle-setup [data-order="follow"]');
  await P.waitForTimeout(250);
  await P.click('#battle-setup [data-veh="3"]');
  await P.waitForTimeout(250);
  const vehAfter = await B(() => document.querySelector('#battle-setup [data-veh="3"]')?.textContent);
  await P.click('#battle-setup [data-act="start"]');
  await P.waitForTimeout(800);
  const c1 = await B(() => window.__gd.battle.cmd());
  log('command', JSON.stringify({ rad0, c0: { open: c0.open, order: c0.order, n: c0.squad.length }, c1: { open: c1.open, order: c1.order, s3: c1.squad[2] }, vehAfter }));
  rad0.cmdBtn && rad0.radioBtn && c0.open && !c1.open && c1.order === 'follow'
    ? pass('commandButton', `القيادة on screen from the start; opened the squad screen mid-battle, gave “follow me” and moved a soldier to “${vehAfter}”`) : fail('commandButton', JSON.stringify({ rad0, c0, c1 }));
  await B(() => window.__gd.battle.start('capture'));
  await until(P, () => { const b = window.__gd.battle; return b.active() && b.crews().length >= 2 ? 1 : null; }, null, 60000, 500);
  await B(() => window.__gd.god(true));
  // ---- 3. seats: 4 in armour and technicals, 2 in the two-door car; riders seen in open beds
  await P.waitForTimeout(3000);
  const crews = await B(() => window.__gd.battle.crews());
  const tech = crews.find(c => c.visible >= 2);
  if (tech) { await B(c => window.__gd.outposts.hover(c.x - 9, 5, c.z + 7, c.x, 1.5, c.z), tech); await P.waitForTimeout(1200); await P.screenshot({ path: `${OUT}/p3f-riders.png` }); await B(() => window.__gd.outposts.land()); }
  const seatsOk = crews.every(c => c.riders <= c.seats);
  log('seats', JSON.stringify(crews));
  seatsOk && tech ? pass('vehicleSeats', crews.map(c => `${c.kind} ${c.riders}/${c.seats}${c.visible ? ` (${c.visible} seen)` : ''}`).join(', ')) : fail('vehicleSeats', JSON.stringify(crews));
  // ---- 4. warehouse bays: the tank, the rocket launcher and the red Hilux are in; a taken vehicle is replaced by the same model
  const bays0 = await B(() => window.__gd.battle.bays());
  const refill = await until(P, () => { const b = window.__gd.battle.bays(); return b.refills >= 1 ? b : null; }, null, 150000, 1000);
  const bayKinds = bays0.bays.map(b => b.kind);
  const refilled = (refill?.bays ?? []).filter(b => b.vid !== b.home);
  log('bays', JSON.stringify({ kinds: bayKinds, refill: refill && { refills: refill.refills, vehicles: refill.vehicles, base: refill.base, refilled } }));
  ['tank', 'truck', 'pickup'].every(k => bayKinds.includes(k)) && refill && refilled.length >= 1
    ? pass('warehouseBays', `bays hold ${bayKinds.join(', ')}; ${refill.refills} replacement(s) rolled into emptied bays (${refilled.map(b => b.kind).join(', ')})`) : fail('warehouseBays', JSON.stringify({ bayKinds, refill }));
  // ---- 5. enemy bases: walled compounds, manned from the start
  const comps = await B(() => window.__gd.battle.compounds());
  const gar = await B(() => window.__gd.battle.garrison());
  const c0b = comps[0];
  await B(c => window.__gd.outposts.hover(c.x - c.h - 26, 22, c.z - c.h - 20, c.x, 0, c.z), c0b);
  await P.waitForTimeout(1500);
  await P.screenshot({ path: `${OUT}/p3f-enemy-base.png` });
  await B(c => window.__gd.outposts.hover(c.x - 6, 2.2, c.z + c.h + 12, c.x, 2, c.z), c0b);
  await P.waitForTimeout(1200);
  await P.screenshot({ path: `${OUT}/p3f-enemy-gate.png` });
  await B(() => window.__gd.outposts.land());
  log('compounds', JSON.stringify({ comps, gar }));
  comps.length === 5 && comps.every(c => c.gates === 2) && gar.soldiers >= 25 && gar.armor === 5 && gar.inBases.every(n => n >= 3)
    ? pass('enemyBases', `5 walled bases (2 gates, 2 towers, barracks, bunker each); ${gar.soldiers} soldiers and ${gar.armor} stationed tanks/technicals inside from the start (${gar.inBases.join('/')} per base)`) : fail('enemyBases', JSON.stringify({ comps, gar }));
  // ---- 6. the radio: map, tap a target, jets over it
  await P.click('#battle-side .bs-radio');
  await P.waitForTimeout(700);
  const r1 = await B(() => window.__gd.battle.radio());
  await P.screenshot({ path: `${OUT}/p3f-radio-map.png` });
  const cv = await P.$('#tac-map canvas');
  const box = await cv.boundingBox();
  const tx = box.x + (c0b.x + 866) / 1732 * box.width, ty = box.y + (c0b.z + 866) / 1732 * box.height;
  await P.mouse.click(tx, ty);
  await P.waitForTimeout(400);
  const r2 = await B(() => window.__gd.battle.radio());
  await P.waitForTimeout(1500);
  const r3 = await B(() => window.__gd.battle.radio());
  await B(c => window.__gd.outposts.hover(c.x - 120, 60, c.z - 120, c.x, 30, c.z), c0b);
  await P.waitForTimeout(3500);
  await P.screenshot({ path: `${OUT}/p3f-radio-jets.png` });
  await B(() => window.__gd.outposts.land());
  log('radio', JSON.stringify({ r1, r2, r3 }));
  r1.open && r2.calls === 1 && r3.jets >= 2 && !r3.open && r3.cooldown > 0
    ? pass('radioStrike', `radio → map → tap on base A: map closed, ${r3.jets} jets in the air for it, radio rearming (${r3.cooldown} s)`) : fail('radioStrike', JSON.stringify({ r1, r2, r3 }));
  // ---- 7. a ground-mounted gun the way a phone works it: the on-screen buttons and a finger drag
  const guns = await B(() => window.__gd.m2.list());
  const gun = guns.find(e => e.id === 'm2_gate_e') ?? guns.find(e => e.group === 'kestrel' && e.y < 0.5);
  await B(i => window.__gd.m2.to(i), gun.i);
  await P.waitForTimeout(800);
  const inter = await touchBtn(P, 'interact', 200);
  const g0 = await until(P, i => window.__gd.m2.state().mine === i ? window.__gd.m2.state() : null, gun.i, 6000, 150);
  // a real finger: the drag spans many frames (the bug only showed then)
  await P.evaluate(async () => {
    const el = document.querySelector('.touch-layer');
    const ev = (t, x, y) => el.dispatchEvent(new PointerEvent(t, { pointerId: 78, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
    ev('pointerdown', 600, 200);
    for (let i = 1; i <= 12; i++) { await new Promise(r => setTimeout(r, 80)); ev('pointermove', 600 - i * 11, 200 - i * 3.5); }
    ev('pointerup', 468, 158);
  });
  await P.waitForTimeout(400);
  const g1 = await B(() => window.__gd.m2.state());
  await P.screenshot({ path: `${OUT}/p3f-ground-gun.png` });
  const fireBtn = await touchBtn(P, 'fire', 1500);
  const g2 = await B(() => window.__gd.m2.state());
  await B(i => { const e = window.__gd.m2.list()[i]; window.__gd.outposts.hover(e.x + 5, e.y + 3, e.z + 5, e.x, e.y + 1, e.z); }, gun.i);
  await P.waitForTimeout(900);
  await P.screenshot({ path: `${OUT}/p3f-ground-gun-3p.png` });
  await B(() => window.__gd.outposts.land());
  log('ground gun', JSON.stringify({ gun, inter, fireBtn, g0, g1, g2 }));
  g0 && Math.abs(g1.aimYaw - g0.aimYaw) > 0.1 && Math.abs(g1.nodeYaw - g1.aimYaw) < 0.02 && g2.stats.shots > g1.stats.shots
    ? pass('groundGunTouch', `${gun.id}: the on-screen button manned it, a finger drag turned it ${((g1.aimYaw - g0.aimYaw) * 57.3).toFixed(0)}° (pitch ${(g1.aimPitch * 57.3).toFixed(0)}°), the FIRE button fired ${g2.stats.shots - g1.stats.shots} rounds`) : fail('groundGunTouch', JSON.stringify({ inter, fireBtn, g0, g1, g2 }));
  await touchBtn(P, 'exit', 200);
  // ---- 8. roads: a long look down the runway and the ring road (the depth layers are what flickered)
  await B(() => window.__gd.outposts.hover(-300, 3, -640, 300, 0, -640));
  await P.waitForTimeout(1200);
  await P.screenshot({ path: `${OUT}/p3f-road-ring.png` });
  await B(() => window.__gd.outposts.hover(-600, 4, -540, 200, 0, -520));
  await P.waitForTimeout(1200);
  await P.screenshot({ path: `${OUT}/p3f-road-runway.png` });
  await B(() => window.__gd.outposts.hover(-400, 2.5, 0, 0, 0, 0));
  await P.waitForTimeout(1200);
  await P.screenshot({ path: `${OUT}/p3f-road-west.png` });
  await B(() => window.__gd.outposts.land());
  pass('roadShots', 'road views saved (p3f-road-*.png)');
  log('phase 3 fixes errors', fp.errors.length, fp.errors.slice(0, 4).join(' | '));
  fp.errors.length === 0 ? pass('phase3FixErrors') : fail('phase3FixErrors', fp.errors[0]);
  await fp.ctx.close().catch(() => {});
} catch (e) { fail('phase3fixes', String(e).slice(0, 300)); log('phase 3 fixes error', String(e)); }
await closeAll();

// ---- co-op battle over the online room: the guest gets the config, mirrored zones and allies
log('## Phase 3: co-op battle');
try {
  const h = await open({ viewport: { width: 1280, height: 720 } }, '?debug=1&autostart=0');
  await h.page.evaluate(() => window.__gd.online.host());
  const room = await until(h.page, () => { const s = window.__gd.online.state(); return s.code ? s : null; }, null, 40000, 400);
  const g = await open({ viewport: { width: 1280, height: 720 } }, `?debug=1&autostart=0&room=${room?.code}`);
  await until(h.page, () => { const s = window.__gd.online.state(); return s.lobby && s.slots[1] && s.startEnabled ? s : null; }, null, 60000, 500);
  await h.page.evaluate(() => window.__gd.online.start(window.__gd.battle.config('war')));
  const hs = await until(h.page, () => window.__gd.battle.active() && window.__gd.battle.status().allies >= 8 ? window.__gd.battle.status() : null, null, 90000, 500);
  const gs = await until(g.page, () => { const b = window.__gd.battle; return b.active() && b.status().puppet && b.puppets() >= 5 && b.status().zones.length === 5 ? { ...b.status(), puppets: b.puppets() } : null; }, null, 60000, 500);
  await h.page.evaluate(() => { window.__gd.god(true); window.__gd.battle.capture('C'); });
  await g.page.evaluate(() => window.__gd.god(true));
  const mirrored = await until(g.page, () => window.__gd.battle.status().zones.find(z => z.id === 'C')?.owner === 'ally' ? 1 : null, null, 10000, 300);
  await g.page.waitForTimeout(1000);
  await g.page.screenshot({ path: `${OUT}/p3-coop-guest.png` });
  log('co-op battle host', JSON.stringify(hs), 'guest', JSON.stringify(gs));
  hs && gs && mirrored ? pass('coopBattle', `guest got the Full War config; ${gs.puppets} allies mirrored; zone C turned green on both`) : fail('coopBattle', JSON.stringify({ hs, gs, mirrored }));
  log('co-op battle errors', h.errors.length + g.errors.length, [...h.errors, ...g.errors].slice(0, 4).join(' | '));
  h.errors.length + g.errors.length === 0 ? pass('coopBattleErrors') : fail('coopBattleErrors', [...h.errors, ...g.errors][0]);
} catch (e) { fail('coopBattle', String(e).slice(0, 300)); log('co-op battle error', String(e)); }
} // end of !ONLY_P4
await closeAll();

// ============================================================== phase 4: aircraft, enemy raids, minimap, realistic mode, AI movement
if (!ONLY_P5) {
log('## Phase 4');
try {
  const q = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  const P = q.page;
  const B = (f, a) => P.evaluate(f, a);
  await P.click('#menu [data-act="lang"]', { timeout: 120000 });
  await P.waitForTimeout(300);
  // ---- realistic Capture: options applied, the minimap on screen
  await B(() => window.__gd.battle.start('capture', { realistic: true }));
  await until(P, () => { const b = window.__gd.battle; return b.active() && b.crews().length >= 2 ? 1 : null; }, null, 120000, 500);
  await B(() => window.__gd.god(true));
  await P.waitForTimeout(1500);
  const real = await until(P, () => { const r = window.__gd.battle.realistic(); return r.on && r.cross === '0' ? r : null; }, null, 8000, 300) ?? await B(() => window.__gd.battle.realistic());
  await P.screenshot({ path: `${OUT}/p4-realistic-hud.png` });
  log('realistic', JSON.stringify(real));
  real.on && real.taken === 2 && real.lethality === 1.8 && real.lives === 3 && real.cross === '0' && real.mini
    ? pass('realisticMode', 'realistic mode: rounds twice as deadly for you and 1.8× for the enemy, no crosshair, no aim assist, 3 lives; minimap on screen') : fail('realisticMode', JSON.stringify(real));
  // ---- the minimap opens the big map
  await P.click('#mini-map');
  await P.waitForTimeout(600);
  const mm = await B(() => window.__gd.battle.radio());
  await P.click('#tac-map [data-act="close"]');
  await P.waitForTimeout(400);
  const mm2 = await B(() => window.__gd.battle.radio());
  mm.open && !mm2.open ? pass('minimap', 'minimap in the corner; a tap opens the full map, ✕ closes it') : fail('minimap', JSON.stringify({ mm, mm2 }));
  // ---- AI on foot keeps moving (round walls, not stuck on them)
  // the squad waits in its vehicles for the player for 18 s (game time), then sets off on its own
  await until(P, () => window.__gd.battle.crews().some(c => c.state !== 'wait') ? 1 : null, null, 240000, 1000);
  const a0 = await B(() => window.__gd.battle.allies());
  await P.waitForTimeout(60000);
  const a1 = await B(() => window.__gd.battle.allies());
  const foot = a0.filter(a => a.riding === null);
  const moved = foot.filter(a => { const b = a1.find(q => Math.abs(q.x - a.x) + Math.abs(q.z - a.z) > 0 && q.role === a.role); return b; }).length;
  const dists = a0.map((a, i) => a1[i] ? Math.hypot(a1[i].x - a.x, a1[i].z - a.z) : 0);
  const going = dists.filter(d => d > 12).length;
  log('ai movement', JSON.stringify({ n0: a0.length, n1: a1.length, dists: dists.map(d => Math.round(d)), foot: foot.length, moved }));
  const crews = await B(() => window.__gd.battle.crews());
  // (the vehicles wait in their row for the player for 18 s, then go on their own)
  const crewMoved = crews.filter(c => c.state !== 'wait' && (c.speed > 2 || Math.hypot(c.x + 228, c.z + 14) > 12)).length;
  log('crews after a minute', JSON.stringify(crews));
  (going >= Math.ceil(a0.length * 0.6) || crewMoved >= 2) && crewMoved >= 1 ? pass('aiMovement', `${going}/${a0.length} soldiers covered over 12 m in a minute; ${crewMoved} vehicle crew(s) well on their way`) : fail('aiMovement', JSON.stringify({ dists, crews }));
  // ---- stationed enemy vehicles come out when someone closes in; enemy soldiers and armour move
  const g0 = await B(() => window.__gd.battle.garrison());
  const comps = await B(() => window.__gd.battle.compounds());
  const tgt = comps[0];
  const e0 = await B(() => window.__gd.armor.state ? window.__gd.armor.state() : null);
  await B(c => window.__gd.teleport(c.x - c.h - 60, 0.05, c.z, -Math.PI / 2), tgt);
  const g1 = await until(P, n => { const g = window.__gd.battle.garrison(); return g.guards < n ? g : null; }, g0.guards, 60000, 1000);
  await P.waitForTimeout(8000);
  const e1 = await B(() => window.__gd.armor.state ? window.__gd.armor.state() : null);
  await P.screenshot({ path: `${OUT}/p4-enemy-sally.png` });
  log('enemy vehicles', JSON.stringify({ g0, g1, e0: e0 && e0.slice ? e0.slice(0, 6) : e0, e1: e1 && e1.slice ? e1.slice(0, 6) : e1 }));
  g1 ? pass('enemyVehiclesMove', `${g0.guards - g1.guards} stationed enemy vehicle(s) left their post to fight when we came within ~115 m`) : fail('enemyVehiclesMove', JSON.stringify({ g0, g1 }));
  // ---- enemy air raid: siren, then bombs
  const r0 = await B(() => window.__gd.battle.raids());
  await B(() => window.__gd.battle.raid());
  const r1 = await until(P, n => window.__gd.battle.raids() > n ? window.__gd.battle.raids() : null, r0, 30000, 300);
  await P.waitForTimeout(1500);
  await P.screenshot({ path: `${OUT}/p4-enemy-raid.png` });
  r1 ? pass('enemyAirRaid', 'enemy jets announced (siren) and flew a bombing run over our position') : fail('enemyAirRaid', String(r1));
  await B(() => window.__gd.god(true));

  // ---- the helicopter: get in with the button, climb, shoot, rockets, land, get out
  await B(() => window.__gd.battle.start('ops'));
  await until(P, () => window.__gd.battle.active() ? 1 : null, null, 60000, 500);
  await B(() => window.__gd.god(true));
  await B(() => window.__gd.battle.airTo('heli'));
  await P.waitForTimeout(800);
  const hint = await B(() => document.querySelector('.veh-hud')?.textContent ?? '');
  await touchBtn(P, 'interact', 200);
  const h0 = await until(P, () => window.__gd.battle.air().mine === 'heli' ? window.__gd.battle.air() : null, null, 8000, 200);
  await B(() => window.__gd.hold('gas', true));
  const h1 = await until(P, () => { const s = window.__gd.battle.air(); return s.y > 18 ? s : null; }, null, 60000, 300);
  await B(() => window.__gd.release('gas'));
  await B(() => window.__gd.battle.airSet(window.__gd.battle.air().y, 30, -0.25));
  const st0 = await B(() => window.__gd.battle.airStats());
  await B(() => window.__gd.hold('fire', true)); await P.waitForTimeout(2500); await B(() => window.__gd.release('fire'));
  await B(() => window.__gd.hold('ads', true)); await P.waitForTimeout(2500); await B(() => window.__gd.release('ads'));
  await P.waitForTimeout(2000);
  const st1 = await B(() => window.__gd.battle.airStats());
  const h2 = await B(() => window.__gd.battle.air());
  await P.screenshot({ path: `${OUT}/p4-heli.png` });
  await B(() => window.__gd.battle.airSet(window.__gd.battle.air().y, 0, 0));
  await B(() => window.__gd.hold('brake', true));
  const h3 = await until(P, () => { const s = window.__gd.battle.air(); return s.grounded && s.speed < 3 ? s : null; }, null, 90000, 400);
  await B(() => window.__gd.release('brake'));
  await P.waitForTimeout(500);
  await touchBtn(P, 'exit', 200);
  const out = await until(P, () => !window.__gd.battle.air().mine ? window.__gd.battle.player() : null, null, 6000, 200);
  log('heli', JSON.stringify({ hint, h0, h1, h2, h3, st0, st1, out }));
  h0 && h1 && h2.x !== h0.x && st1.shots > st0.shots && st1.rockets > st0.rockets && h3 && out && !out.riding && st1.crashes === 0
    ? pass('heliFlight', `“${hint.trim()}” → got in with the button; climbed to ${h1.y} m; flew ${Math.round(st1.flown)} m; ${st1.shots - st0.shots} cannon rounds, ${st1.rockets - st0.rockets} rockets; landed and got out`) : fail('heliFlight', JSON.stringify({ hint, h0, h1, h2, h3, st1, out }));
  // ---- the jet: throttle up on the runway, airborne, a bomb; a crash kills the pilot (respawn at base)
  await B(() => window.__gd.battle.airTo('jet'));
  await P.waitForTimeout(800);
  await touchBtn(P, 'interact', 200);
  const j0 = await until(P, () => window.__gd.battle.air().mine === 'jet' ? window.__gd.battle.air() : null, null, 8000, 200);
  await B(() => window.__gd.hold('gas', true));
  const j1 = await until(P, () => { const s = window.__gd.battle.air(); return s.speed > 25 ? s : null; }, null, 90000, 300);
  await B(() => window.__gd.release('gas'));
  await B(() => window.__gd.battle.airSet(160, 170, 0.05));
  await P.waitForTimeout(3000);
  const j2 = await B(() => window.__gd.battle.air());
  const sb0 = await B(() => window.__gd.battle.airStats());
  await B(() => window.__gd.hold('ads', true)); await P.waitForTimeout(1500); await B(() => window.__gd.release('ads'));
  await P.waitForTimeout(1500);
  await P.screenshot({ path: `${OUT}/p4-jet.png` });
  const sb1 = await B(() => window.__gd.battle.airStats());
  // (god mode stays on: a crash kills the pilot regardless)
  await until(P, () => window.__gd.battle.air().mine === 'jet' ? 1 : null, null, 5000, 200);
  let crash = null;
  for (let k = 0; k < 4 && !crash; k++) {
    const setOk = await B(() => window.__gd.battle.airSet(12, 180, -0.6));
    await P.waitForTimeout(300);
    log('jet dive', k, JSON.stringify({ setOk, air: await B(() => window.__gd.battle.air()), p: await B(() => window.__gd.battle.player()), err: await B(() => document.getElementById('error-banner')?.textContent?.slice(0, 200) ?? '') }));
    crash = await until(P, () => window.__gd.battle.airStats().crashes > 0 ? window.__gd.battle.player() : null, null, 8000, 200);
  }
  const back = crash ? await until(P, () => { const p = window.__gd.battle.player(); return !p.dead && Math.hypot(p.x + 214, p.z) < 12 && !p.riding ? p : null; }, null, 90000, 500) : null;
  await B(() => window.__gd.god(true));
  log('jet', JSON.stringify({ j0, j1, j2, sb0, sb1, crash, back }));
  j0 && j1 && j2.y > 120 && !j2.grounded && sb1.bombs > sb0.bombs && crash && back
    ? pass('jetFlight', `F-15 on the runway: throttle to ${j1.speed} m/s; in the air at ${j2.y} m / ${j2.speed} m/s; ${sb1.bombs - sb0.bombs} bomb(s); a dive into the ground crashed it and the pilot respawned at the base`) : fail('jetFlight', JSON.stringify({ j0, j1, j2, sb1, crash, back }));
  log('phase 4 errors', q.errors.length, q.errors.slice(0, 4).join(' | '));
  q.errors.length === 0 ? pass('phase4Errors') : fail('phase4Errors', q.errors[0]);
  await q.ctx.close().catch(() => {});
} catch (e) { fail('phase4', String(e).slice(0, 300)); log('phase 4 error', String(e)); }
} // end of !ONLY_P5
await closeAll();

// ============================================================== phase 5 fixes: audio, convoy, enemy battalions, warehouse guns, grenades
log('## Phase 5 fixes');
try {
  const q = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  const P = q.page;
  const B = (f, a) => P.evaluate(f, a);
  await P.click('#menu [data-act="solo"]', { timeout: 120000 });
  await P.waitForSelector('#battle-setup:not(.hidden) [data-act="start"]', { timeout: 15000 });
  await P.click('#battle-setup [data-act="start"]');
  await P.waitForTimeout(3000);
  const gC = await B(() => window.__gd.battle.grenades());
  await B(() => window.__gd.battle.start('capture'));
  await until(P, () => { const b = window.__gd.battle; return b.active() && b.crews().length >= 2 ? 1 : null; }, null, 120000, 500);
  await B(() => window.__gd.god(true));
  const gB = await B(() => window.__gd.battle.grenades());
  // (the rifle may still be coming up after the start: press again until the throw goes)
  let gB2 = gB;
  for (let k = 0; k < 6 && gB2.count >= gB.count; k++) { await B(() => window.__gd.press('grenade', 400)); await P.waitForTimeout(2000); gB2 = await B(() => window.__gd.battle.grenades()); }
  log('grenades', JSON.stringify({ gC, gB, gB2 }));
  !gC.locked && gC.count > 0 && !gB.locked && gB.count > 0 && gB2.count < gB.count ? pass('grenadesUnlocked', `grenades in hand from the start (campaign ${gC.count}, battle ${gB.count}); one thrown → ${gB2.count}`) : fail('grenadesUnlocked', JSON.stringify({ gC, gB, gB2 }));
  // ---- continuous fire in a crowded battle: every shot sounds, none dropped
  await B(() => window.__gd.battle.raid());
  const d0 = await B(() => window.__gd.battle.audioDropped());
  const s0 = await B(() => window.__gd.battle.shots());
  await B(() => window.__gd.hold('fire', true)); await P.waitForTimeout(6000); await B(() => window.__gd.release('fire'));
  const s1 = await B(() => window.__gd.battle.shots());
  const d1 = await B(() => window.__gd.battle.audioDropped());
  log('rapid fire', JSON.stringify({ s0, s1, d0, d1 }));
  s1 - s0 >= 5 && d1.weapons === 0 ? pass('rapidFireAudio', `${s1 - s0} rounds held down in a busy battle: every one played (others gave way: ${d1.enemies - d0.enemies} enemy / ${d1.world - d0.world} world sounds skipped)`) : fail('rapidFireAudio', JSON.stringify({ s0, s1, d1 }));
  // ---- the convoy: crews wait in their row; when I drive off they follow, one leads
  const c0 = await B(() => window.__gd.battle.convoy());
  const vid = await B(() => window.__gd.battle.drivePlayer('police'));
  await P.waitForTimeout(600);
  await B(() => window.__gd.press('interact', 200));
  await P.waitForTimeout(1500);
  const eg0 = await B(() => window.__gd.battle.engineGain());
  await B(() => window.__gd.hold('gas', true));
  const c1 = await until(P, () => { const c = window.__gd.battle.convoy(); return c.started ? c : null; }, null, 60000, 500);
  await P.waitForTimeout(20000);
  await B(() => window.__gd.hold('fire', true)); await P.waitForTimeout(700);
  const eg1 = await B(() => window.__gd.battle.engineGain());
  await B(() => window.__gd.release('fire')); await P.waitForTimeout(3000);
  const eg2 = await B(() => window.__gd.battle.engineGain());
  await B(() => window.__gd.release('gas'));
  const c2 = await B(() => window.__gd.battle.convoy());
  await P.screenshot({ path: `${OUT}/p5-convoy.png` });
  log('convoy', JSON.stringify({ c0: c0.crews.map(c => [c.kind, c.state, c.x, c.z]), vid, c1: c1 && { lead: c1.lead }, c2: c2.crews.map(c => [c.kind, c.state, c.x, c.z]), eg: [eg0, eg1, eg2] }));
  const lined = c0.crews.every(c => c.state === 'wait') && new Set(c0.crews.map(c => c.z)).size <= 2;
  const following = c2.crews.filter(c => c.state === 'convoy').length;
  lined && c1 && following >= 1 && c2.crews.some(c => c.state === 'drive' || c.state === 'deploy' || c.state === 'hold')
    ? pass('convoy', `vehicles waited lined up (${c0.crews.length}); when I drove off ${following} followed in column behind me and the lead vehicle went ahead to the objective`) : fail('convoy', JSON.stringify({ c0: c0.crews, c1, c2: c2.crews }));
  eg1 < eg0 * 0.75 && eg2 > eg1 ? pass('engineDuck', `engines ${eg0} → ${eg1} while firing from the vehicle → ${eg2} after; gunfire bus above the engines`) : fail('engineDuck', JSON.stringify({ eg0, eg1, eg2 }));
  await B(() => window.__gd.press('interact', 200));
  await P.waitForTimeout(800);
  // ---- enemy battalion behind its commander, then free fire on contact
  await B(() => window.__gd.battle.battalion());
  await P.waitForTimeout(12000);
  const bt0 = await B(() => window.__gd.battle.battalions());
  const bb = bt0[bt0.length - 1];
  await B(b => window.__gd.teleport(b.cx - 80, 0.05, b.cz, -Math.PI / 2), bb);
  const bt1 = await until(P, () => { const l = window.__gd.battle.battalions(); const b = l[l.length - 1]; return b && b.engaged ? l : null; }, null, 30000, 500);
  await P.screenshot({ path: `${OUT}/p5-battalion.png` });
  log('battalion', JSON.stringify({ bt0, bt1 }));
  bb && bb.cmdr && bb.units >= 5 && bb.armor === 2 && bb.spread < 60 && bt1 ? pass('enemyBattalion', `commander + ${bb.units} troops + ${bb.armor} vehicles moved together (spread ${bb.spread} m); contact broke the formation into free fire`) : fail('enemyBattalion', JSON.stringify({ bt0, bt1 }));
  // ---- the two back machine guns in the weapons warehouse
  const got = [];
  for (const w of ['lmg2', 'lmg3']) {
    await B(x => window.__gd.battle.toPickup(x), w);
    await P.waitForTimeout(700);
    await B(() => window.__gd.press('interact', 200));
    await P.waitForTimeout(4000);   // the gun comes up (draw) before it fires
    const sA = await B(() => window.__gd.battle.shots());
    await B(() => window.__gd.hold('fire', true)); await P.waitForTimeout(1500); await B(() => window.__gd.release('fire'));
    const sB = await B(() => window.__gd.battle.shots());
    got.push({ w, taken: (await B(() => window.__gd.battle.lmgTaken())).includes(w), weapon: (await B(() => window.__gd.battle.player())).weapon, shots: sB - sA });
  }
  log('back guns', JSON.stringify(got));
  got.every(g => g.taken && g.weapon === 'lmg' && g.shots > 0) ? pass('warehouseBackGuns', got.map(g => `${g.w}: taken, equipped, ${g.shots} rounds`).join('; ')) : fail('warehouseBackGuns', JSON.stringify(got));
  log('phase 5 errors', q.errors.length, q.errors.slice(0, 4).join(' | '));
  q.errors.length === 0 ? pass('phase5Errors') : fail('phase5Errors', q.errors[0]);
  await q.ctx.close().catch(() => {});
} catch (e) { fail('phase5', String(e).slice(0, 300)); log('phase 5 error', String(e)); }

await browser.close();
server.close();
finished = true;
