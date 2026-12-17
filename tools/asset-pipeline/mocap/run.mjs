import { createRequire } from 'module';
const require = createRequire('/home/claude/.npm-global/lib/node_modules/');
const { chromium } = require('playwright');
import http from 'http'; import fs from 'fs'; import path from 'path';
const root = '/tmp/fbx';
const srv = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(d); }); }).listen(8777);
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('pageerror', e => console.log('ERR', e.message));
await page.goto('http://localhost:8777/extract.html');
await page.waitForFunction(() => window.ready === true);
const all = {};
for (const [k, f] of [['walk', 'Rifle_Walk.fbx'], ['fire', 'Firing_Rifle.fbx'], ['crouch', 'Crouch_fixed.fbx'], ['death', 'Death_From_Right.fbx']]) {
  const d = await page.evaluate(u => window.extract(u), '/' + f);
  all[k] = d;
  console.log(k, 'missingInv', JSON.stringify(d.missingInverse), d.name, 'dur', d.duration, 'frames', d.frames, 'bones', Object.keys(d.bones).length, 'chain', d.rootChain.join(' < '));
  const H = d.bones.Hips; console.log('  hips bind', H.bindP, 'frame0', H.p.slice(0, 3), 'last', H.p.slice(-3));
  console.log('  L arm bind', d.bones.LeftArm.bindP, 'forearm', d.bones.LeftForeArm.bindP, 'Lfoot', d.bones.LeftFoot.bindP, 'head', d.bones.Head.bindP);
}
fs.writeFileSync('/tmp/fbx/mocap-raw.json', JSON.stringify(all));
await browser.close(); srv.close();
