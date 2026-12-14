#!/usr/bin/env node
// Measures frame rate, draw calls and triangles for LOW / MEDIUM / HIGH using the in-game
// benchmark (?debug=1&bench=1: 8 fixed viewpoints, 2.5 s each). Writes docs/perf-report.md.
//
// Headless Chrome renders with a software GPU, so its fps numbers are NOT representative.
// For real numbers run headed on a machine with a GPU:   npm run perf -- --headed
// For a phone: open http://<LAN-IP>:5173/?debug=1&bench=1&tier=MEDIUM on the phone
// (npm run dev -- --host) and read the result panel; it is also stored in localStorage.
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const headed = process.argv.includes('--headed');
const PORT = 5180;
const server = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('vite preview did not start — run `npm run build` first')), 30000);
  server.stdout.on('data', d => { if (String(d).includes('Local')) { clearTimeout(t); res(); } });
});

const profiles = [
  { name: 'desktop 1600x900', viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  { name: 'phone 844x390 @3x', viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
];
const rows = [];
const browser = await chromium.launch({ headless: !headed, args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-frame-rate-limit=false'] });
let gpu = '';
try {
  for (const prof of profiles) for (const tier of ['LOW', 'MEDIUM', 'HIGH']) {
    const ctx = await browser.newContext(prof);
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${PORT}/?debug=1&bench=1&dynres=0&tier=${tier}${prof.hasTouch ? '&touch=1' : ''}`);
    await page.waitForFunction(() => window.__gd && window.__gd.lastBench, null, { timeout: 120000 });
    const r = await page.evaluate(() => window.__gd.lastBench);
    if (!gpu) gpu = await page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); });
    rows.push({ profile: prof.name, tier, ...r.overall, views: r.views });
    console.log(`${prof.name.padEnd(20)} ${tier.padEnd(6)} avg ${r.overall.fpsAvg} fps, 5% low ${r.overall.fpsLow}, max ${r.overall.maxDrawCalls} draws, ${(r.overall.maxTriangles / 1000).toFixed(1)}k tris`);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.kill();
}
const md = [
  '# Performance report', '', `GPU: ${gpu}${/SwiftShader|llvmpipe|Software/i.test(gpu) ? ' — **software renderer: fps not representative, draw calls and triangles are**' : ''}`, '',
  '| profile | tier | avg fps | 5% low fps | max draw calls | max triangles |', '|---|---|---|---|---|---|',
  ...rows.map(r => `| ${r.profile} | ${r.tier} | ${r.fpsAvg} | ${r.fpsLow} | ${r.maxDrawCalls} | ${(r.maxTriangles / 1000).toFixed(1)}k |`),
  '', 'Budgets: 30 fps minimum (60 target) on a mid-range phone, < 150k triangles, < 120 draw calls, DPR ≤ 1.5 on phones.', '',
].join('\n');
await writeFile(resolve(root, 'docs/perf-report.md'), md);
console.log('\n→ docs/perf-report.md');
