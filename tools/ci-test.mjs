// Runtime test of the real game (three.js + Rapier) in headless Chrome, run in CI after the
// single-file build. Writes test-report.md and screenshots to test-out/.
//   1. boot with no console errors
//   2. Arabic UI (start, pause, HUD, death screen) and back to English
//   3. jitter: camera and weapon while sliding along a post and a wall, against open ground
//   4. audio isolation: what plays while holding fire at a wall
//   5. scripted playtest (kills, errors)
//   6. death -> "New game" with a mouse click (desktop) and with a finger tap (phone, touch layer on)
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

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });

async function open(opts, hash = '#debug') {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(`http://localhost:8787/${hash}`);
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

await browser.close();
server.close();
const lines = ['# GUN DOWN runtime test', '', '| check | result |', '|---|---|', ...Object.entries(results).map(([k, v]) => `| ${k} | ${v.replace(/\|/g, '/')} |`), '', '## Log', '', '```', ...report, '```'];
writeFileSync(`${OUT}/test-report.md`, lines.join('\n'));
console.log(lines.slice(0, 20).join('\n'));
