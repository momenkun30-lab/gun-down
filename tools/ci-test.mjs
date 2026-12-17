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

async function open(opts, hash = '#debug') {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 300)}`); });
  // screenshots wait for a frame; with software rendering a busy page can take long, and a missed
  // screenshot must not end the run
  const shoot = page.screenshot.bind(page);
  page.screenshot = o => shoot({ timeout: 90000, ...o }).catch(e => { report.push(`screenshot skipped ${o?.path}: ${String(e).split('\n')[0].slice(0, 100)}`); });
  await page.goto(`http://localhost:8787/${hash}`, { timeout: 120000 }); // the game file is ~10 MB with the models
  await page.waitForFunction(() => !!window.__gd, null, { timeout: 120000 });
  await page.waitForTimeout(1500);
  return { ctx, page, errors };
}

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
const until = async (pg, fn, arg, ms = 15000, step = 250) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await pg.evaluate(fn, arg); if (v) return v; await pg.waitForTimeout(step); }
  return null;
};
const hidden = (pg, id) => pg.evaluate(i => document.getElementById(i)?.classList.contains('hidden') ?? true, id);
log('## Stage 3: main menu');
const s3 = await open({ viewport: { width: 1280, height: 720 } }, '?debug=1&autostart=0');
await s3.page.waitForTimeout(800);
await s3.page.screenshot({ path: `${OUT}/s3-menu-en.png` });
const menuShown = !(await hidden(s3.page, 'menu'));
await s3.page.click('#menu [data-act="solo"]');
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
await S.click('#menu [data-act="solo"]');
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
for (const t of ['LOW', 'HIGH']) {
  const tp = await open({ viewport: { width: 1280, height: 720 } }, `?debug=1&tier=${t}&dynres=0`);
  await tp.page.waitForTimeout(2500);
  tiers[t] = await tp.page.evaluate(() => window.__gd.gfx());
  await tp.page.screenshot({ path: `${OUT}/s4-tier-${t.toLowerCase()}.png` });
  log('tier', t, JSON.stringify(tiers[t]), 'errors', tp.errors.length);
  await tp.ctx.close().catch(() => {});
}
const L = tiers.LOW, H = tiers.HIGH;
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

await browser.close();
server.close();
finished = true;
