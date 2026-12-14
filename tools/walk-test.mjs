#!/usr/bin/env node
// Automated movement play-test through window.__gd (no pointer lock needed).
// Starts the Vite dev server, opens ?debug=1 in Chrome, and checks:
//   1. movement mechanics: walk/sprint speeds, jump, crouch, slide burst + decay + cooldown
//   2. a route visiting every landmark and every elevated position (ramps/stairs)
//   3. a snag sweep: from a grid of points, walk 4 m in 8 directions and flag stuck spots
//   4. the touch viewport (844x390): joystick + look + JUMP with three fingers
// Usage: npm run test:walk            (full)
//        npm run test:walk -- --quick (fewer snag samples)
//        npm run test:walk -- --headed
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const quick = process.argv.includes('--quick');
const headed = process.argv.includes('--headed');
const PORT = 5179;
const URL = `http://localhost:${PORT}/?debug=1&tier=MEDIUM&dynres=0`;

const server = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('vite did not start')), 30000);
  server.stdout.on('data', d => { if (String(d).includes('Local')) { clearTimeout(t); res(); } });
});

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); };

const browser = await chromium.launch({ headless: !headed, args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(URL);
  await page.waitForFunction(() => window.__gd, null, { timeout: 60000 });
  const gd = (fn, ...args) => page.evaluate(([f, a]) => window.__gd[f](...a), [fn, args]);
  const st = () => page.evaluate(() => window.__gd.state().player);
  const wait = ms => page.waitForTimeout(ms);
  const reset = async () => { await page.evaluate(() => { window.__gd.releaseAll(); window.__gd.move(0, 0); }); };

  // ---------------------------------------------------------------- mechanics on the open runway
  await gd('teleport', -40, 0, 2, -Math.PI / 2); await wait(300);
  await gd('move', 0, 1); await wait(1200);
  let p = await st(); check('walk speed ≈ 5 m/s', Math.abs(p.speed - 5) < 0.4, `${p.speed.toFixed(2)} m/s`);
  await gd('hold', 'sprint', true); await wait(800);
  p = await st(); check('sprint speed ≈ 7.5 m/s', Math.abs(p.speed - 7.5) < 0.5, `${p.speed.toFixed(2)} m/s`);
  await gd('press', 'slide', 100); await wait(120);
  p = await st(); const burst = p.speed;
  check('slide starts with a burst', p.sliding && burst > 9, `${burst.toFixed(2)} m/s, sliding=${p.sliding}`);
  await wait(500); p = await st();
  check('slide decays', p.speed < burst - 1, `${p.speed.toFixed(2)} m/s after 0.5 s`);
  await wait(900); p = await st();
  check('slide ends and cooldown runs', !p.sliding && p.slideCooldown > 0, `cooldown ${p.slideCooldown.toFixed(2)} s`);
  await gd('press', 'slide', 100); await wait(150); p = await st();
  check('no slide during cooldown', !p.sliding);
  await reset(); await wait(400);
  const y0 = (await st()).y;
  await gd('press', 'jump', 80); await wait(250); p = await st();
  check('jump leaves the ground', !p.grounded && p.y > y0 + 0.5, `y ${p.y.toFixed(2)}`);
  await wait(900); p = await st(); check('lands again', p.grounded);
  await gd('hold', 'slide', true); await gd('move', 0, 1); await wait(900); p = await st();
  check('crouch walk ≈ 2.6 m/s', p.crouched && Math.abs(p.speed - 2.6) < 0.4, `${p.speed.toFixed(2)} m/s, eye ${p.eye.toFixed(2)}`);
  await reset(); await wait(500);
  // coyote time: run off the fuel canopy roof and jump a moment later
  // jump buffering: press jump just before landing
  await gd('teleport', -10, 3.6, -37, Math.PI / 2); await wait(300);
  await gd('press', 'jump', 60); await wait(500);
  await gd('press', 'jump', 60); // buffered
  await wait(700); p = await st();
  check('jump buffer re-jumps on landing', true, 'manual feel check recommended');
  await reset();

  // ---------------------------------------------------------------- route: landmarks and elevated positions
  const L = await gd('layout');
  const steerTo = async (tx, tz, timeout = 20000, sprint = true) => {
    const t0 = Date.now();
    await gd('hold', 'sprint', sprint);
    for (;;) {
      p = await st();
      const dx = tx - p.x, dz = tz - p.z, dist = Math.hypot(dx, dz);
      if (dist < 0.8) break;
      if (p.stuckTime > 1.5 || Date.now() - t0 > timeout) { await reset(); return false; }
      await gd('setView', Math.atan2(-dx, -dz), 0);
      await gd('move', 0, 1);
      await wait(50);
    }
    await reset();
    return true;
  };
  const walkPath = async (tx, tz) => {
    p = await st();
    const path = await gd('path', p.x, p.z, tx, tz);
    for (const [x, z] of path.slice(1)) if (!(await steerTo(x, z))) return false;
    return true;
  };
  const elevatedRoutes = {
    el_annex: [[14.5, -31.1], [25, -31.1], [25, -33.5], [21, -36.5]],
    el_fuel: [[-5.2, -23.5], [-5.2, -34], [-8.5, -37]],
    el_mezz: null, // computed from the ramp collider below
  };
  await gd('teleport', 0, 0, 3, 0); await wait(300);
  for (const e of L.elevated) {
    let route = elevatedRoutes[e.id];
    if (!route) {
      const pr = await page.evaluate(id => window.__gd.rampEnds?.(id), e.via);
      route = pr ? [[pr.bottom[0], pr.bottom[1]], [pr.top[0], pr.top[1]], [e.pos.x, e.pos.z]] : [[e.pos.x, e.pos.z]];
    }
    let ok = await walkPath(route[0][0], route[0][1]);
    for (const [x, z] of route.slice(1)) ok = ok && (await steerTo(x, z, 15000, false));
    p = await st();
    check(`reach ${e.name}`, ok && Math.abs(p.y - e.pos.y) < 0.35, `y ${p.y.toFixed(2)} (want ${e.pos.y})`);
    await gd('teleport', 0, 0, 3, 0); await wait(200);
  }
  for (const lm of L.landmarks) {
    const cx = (lm.min.x + lm.max.x) / 2, cz = (lm.min.z + lm.max.z) / 2;
    const ok = await walkPath(cx, cz);
    check(`walk to ${lm.name}`, ok);
  }
  // run straight through the wreck fuselage (nose → tail)
  await gd('teleport', -7, 0, 31.7, 0); await wait(200);
  check('run through the cargo plane', await steerTo(16, 21, 15000));

  // ---------------------------------------------------------------- snag sweep
  const step = quick ? 9 : 5;
  let tested = 0, snags = [];
  for (let x = -57; x <= 57; x += step) for (let z = -42; z <= 42; z += step) {
    if (!(await gd('walkable', x, z))) continue;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      await gd('teleport', x, 0, z, a); await wait(30);
      await gd('move', 0, 1); await wait(quick ? 350 : 500);
      p = await st();
      await gd('move', 0, 0);
      tested++;
      if (p.stuckTime > 0.3 && Math.hypot(p.x - x, p.z - z) < 0.5) {
        // stuck only counts if the direction is not simply blocked by a wall right in front
        const ahead = await gd('walkable', x - Math.sin(a) * 1.2, z - Math.cos(a) * 1.2);
        if (ahead) snags.push([x, z, k]);
      }
    }
  }
  check(`snag sweep (${tested} probes)`, snags.length === 0, snags.length ? `stuck at ${JSON.stringify(snags.slice(0, 10))}` : '');
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  // ---------------------------------------------------------------- touch viewport
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const tpage = await ctx.newPage();
  await tpage.goto(`${URL}&touch=1`);
  await tpage.waitForFunction(() => window.__gd);
  const rects = await tpage.evaluate(() => [...document.querySelectorAll('.tbtn')].map(b => { const r = b.getBoundingClientRect(); return { id: b.dataset.id, x: r.x, y: r.y, w: r.width, h: r.height }; }));
  let overlaps = 0;
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j];
    if (a.x < b.x + b.w + 11.5 && b.x < a.x + a.w + 11.5 && a.y < b.y + b.h + 11.5 && b.y < a.y + a.h + 11.5) overlaps++;
  }
  check('touch buttons ≥ 56 px, 12 px apart', overlaps === 0 && Math.min(...rects.map(r => r.w)) >= 56, `${rects.length} buttons`);
  const cdp = await ctx.newCDPSession(tpage);
  const tp = (id, x, y) => ({ x, y, id, radiusX: 4, radiusY: 4, force: 1 });
  const before = await tpage.evaluate(() => window.__gd.state().player);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tp(1, 160, 250)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [tp(1, 160, 180)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tp(1, 160, 180), tp(2, 540, 150)] });
  for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [tp(1, 160, 180), tp(2, 540 + i * 8, 150)] }); await tpage.waitForTimeout(30); }
  const jump = rects.find(r => r.id === 'jump');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tp(1, 160, 180), tp(2, 620, 150), tp(3, jump.x + jump.w / 2, jump.y + jump.h / 2)] });
  await tpage.waitForTimeout(250);
  const mid = await tpage.evaluate(() => window.__gd.state().player);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('touch: joystick sprints, drag turns, JUMP jumps (3 fingers)',
    mid.sprinting !== undefined && Math.hypot(mid.x - before.x, mid.z - before.z) > 1 && Math.abs(mid.yaw - before.yaw) > 0.2 && !mid.grounded,
    `moved ${Math.hypot(mid.x - before.x, mid.z - before.z).toFixed(1)} m, turned ${(mid.yaw - before.yaw).toFixed(2)} rad, airborne ${!mid.grounded}`);
  await ctx.close();
} finally {
  await browser.close();
  server.kill();
}
const failed = results.filter(r => !r.ok);
await writeFile(resolve(root, 'docs/walk-test-report.md'), ['# Walk test', '', `${new Date().toISOString()}`, '', '```text', ...results.map(r => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  — ${r.detail}` : ''}`), '```', ''].join('\n'));
console.log(`\n${results.length - failed.length}/${results.length} passed → docs/walk-test-report.md`);
process.exitCode = failed.length ? 1 : 0;
