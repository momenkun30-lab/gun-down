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
// GD_ONLY=new runs only the online / intro / AI-teammate checks (quick iteration from the Actions tab)
const ONLY_NEW = process.env.GD_ONLY === 'new';
if (!ONLY_NEW) {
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
U && H && U.haze && !H.haze && U.far > H.far && U.particles > H.particles && U.shadowMap >= H.shadowMap && /Soft/i.test(String(U.shadowType)) ? pass('ultraTier', `ULTRA: shadow map ${U.shadowMap} ${U.shadowType}, far ${U.far}, particles ${U.particles}, haze + sun shafts, tone ${U.toneMapping}, env ${U.envMap}`) : fail('ultraTier', JSON.stringify(U));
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
  const rig3 = await until(oh.page, lim => { const r = window.__gd.pool.rig(0); return r && Math.abs(r.steerDeg) < lim ? r : null; }, Math.abs(rig1?.steerDeg ?? 30) * 0.3, 8000, 250) ?? await oh.page.evaluate(() => window.__gd.pool.rig(0));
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
  await oh.page.evaluate(() => window.__gd.press('cam', 150));
  await oh.page.waitForTimeout(700);
  const ck = await oh.page.evaluate(() => { const p = window.__gd.pool.state(); const c = window.__gd.pool.cam(); const v = p.vehicles[0]; return { cam: p.cam, c, d: Math.hypot(c.x - v.x, c.z - v.z), y: c.y }; });
  await oh.page.screenshot({ path: `${OUT}/vehicle-cockpit.png` });
  await oh.page.evaluate(() => window.__gd.press('cam', 150));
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
  await og.page.waitForTimeout(2200);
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
log(`online errors host ${oh.errors.length} guest ${og?.errors.length ?? '-'}`, [...oh.errors, ...(og?.errors ?? [])].slice(0, 8).join(' | '));
(oh.errors.length + (og?.errors.length ?? 0)) === 0 ? pass('onlineErrors') : fail('onlineErrors', [...oh.errors, ...(og?.errors ?? [])][0]);
await oh.ctx.close().catch(() => {});
await og?.ctx.close().catch(() => {});

// -------------------------------------------------------------- the 20-second intro with the English narration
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
log('## Solo with AI teammate');
try {
  const bp = await open({ viewport: { width: 1280, height: 720 } }, '?debug=1&autostart=0');
  await bp.page.evaluate(() => window.__gd.bot.on(true));
  await bp.page.screenshot({ path: `${OUT}/menu-three-options.png` });
  await bp.page.click('#menu [data-act="solo"]');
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
  await ph.page.click('#menu [data-act="online"]');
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
  await ph.page.click('#menu [data-act="solo"]');
  await ph.page.waitForTimeout(1500);
  const after = await ph.page.evaluate(() => window.__gd.hud.buttons());
  await shot('hud-live');
  const f0 = before.find(b => b.id === 'fire'), f1 = after.find(b => b.id === 'fire');
  const live = f1 && Math.abs(f1.cx - 422) < 6 && Math.abs(f1.cy - 117) < 6 && Math.abs(f1.size - Math.round(f0.size * 1.4)) <= 2 && Math.abs(Number(f1.opacity) - 0.4) < 0.02 && !after.some(b => b.id === 'jump');
  // kept after a reload
  await ph.page.reload();
  await ph.page.waitForFunction(() => !!window.__gd, null, { timeout: 120000 }).catch(() => {});
  await ph.page.waitForTimeout(1500);
  await ph.page.click('#menu [data-act="solo"]').catch(() => {});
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
log('## Practice ground');
try {
  const pr = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, '?debug=1&autostart=0');
  await pr.page.click('#menu [data-act="online"]');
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
  const near = at.vehicleAt.map(([x, z]) => Math.hypot(x - at.playerAt[0], z - at.playerAt[1]));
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
  await pr.page.evaluate(() => window.__gd.hold('gas', true));
  await pr.page.waitForTimeout(1500);
  await pr.page.evaluate(() => window.__gd.release('gas'));
  const moved = await pr.page.evaluate(() => window.__gd.pool.state().vehicles[0].speed);
  await pr.page.screenshot({ path: `${OUT}/practice-drive.png` });
  log('practice', JSON.stringify({ mode: st?.mode, practice: st?.practice, onlineOn: st?.onlineOn, vehicles: st?.vehicles, check: st?.serverCheck && { ok: st.serverCheck.ok, n: st.serverCheck.n }, card: st?.practiceShown, expanse: w.expanse, inTruck, speed: moved }), 'errors', pr.errors.length, pr.errors.slice(0, 3).join(' | '));
  st && st.mode === 'solo' && st.practice && st.onlineOn && st.vehicles === 2 && w.visible && st.serverCheck.ok >= 3 && inTruck && Math.abs(moved) > 1 && pr.errors.length === 0
    ? pass('practiceGround', `key button → the online base alone (expanse, truck + tank); server check ${st.serverCheck.ok}/${st.serverCheck.n} relays working; got in the truck and drove`)
    : fail('practiceGround', JSON.stringify({ st: st && { mode: st.mode, practice: st.practice, onlineOn: st.onlineOn, vehicles: st.vehicles, check: st.serverCheck }, visible: w.visible, inTruck, moved, errors: pr.errors.slice(0, 2) }));
  await pr.ctx.close().catch(() => {});
} catch (e) { fail('practiceGround', String(e).slice(0, 200)); }

await browser.close();
server.close();
finished = true;
