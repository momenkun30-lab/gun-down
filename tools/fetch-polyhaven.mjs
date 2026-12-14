#!/usr/bin/env node
// Downloads the CC0 Poly Haven assets used by stage 1 and registers them in
// public/assets/manifest.json:
//   HDRIs (1K .hdr):  afternoon = goegap, dusk = kloppenheim_06, night = satara_night
//   Textures (1K + 2K, WebP): asphalt_02, concrete_floor_02, aerial_beach_01 (sand), corrugated_iron (metal)
// Usage: npm run assets:fetch            (needs internet; Node 18+)
//        npm run assets:fetch -- --force (re-download)
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pub = resolve(root, 'public/assets');
const force = process.argv.includes('--force');
const API = 'https://api.polyhaven.com';

const HDRIS = { afternoon: 'goegap', dusk: 'kloppenheim_06', night: 'satara_night' };
const TEXTURES = { asphalt: 'asphalt_02', concrete: 'concrete_floor_02', sand: 'aerial_beach_01', metal: 'corrugated_iron' };
const MAPS = { diff: ['Diffuse', 'diff'], nor: ['nor_gl'], rough: ['Rough', 'rough'] };

async function exists(p) { try { await access(p); return true; } catch { return false; } }

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'gun-down-asset-fetch/1.0 (SD Genesis)' } });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
}

async function download(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'gun-down-asset-fetch/1.0 (SD Genesis)' } });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

function pickMap(files, names, res) {
  for (const n of names) {
    const m = files[n]?.[res];
    const jpg = m?.jpg ?? m?.png;
    if (jpg?.url) return jpg.url;
  }
  return null;
}

async function main() {
  const manifestPath = resolve(pub, 'manifest.json');
  let manifest = { hdri: {}, textures: {}, models: {} };
  if (await exists(manifestPath)) manifest = { ...manifest, ...JSON.parse(await readFile(manifestPath, 'utf8')) };
  const credits = [];

  // HDRIs
  await mkdir(resolve(pub, 'hdri'), { recursive: true });
  for (const [state, id] of Object.entries(HDRIS)) {
    const rel = `hdri/${id}_1k.hdr`;
    const out = resolve(pub, rel);
    const info = await getJson(`${API}/info/${id}`);
    if (force || !(await exists(out))) {
      const files = await getJson(`${API}/files/${id}`);
      const url = files.hdri?.['1k']?.hdr?.url;
      if (!url) throw new Error(`no 1k hdr for ${id}`);
      await writeFile(out, await download(url));
      console.log(`hdri  ${state.padEnd(9)} ${id}`);
    }
    manifest.hdri[state] = rel;
    credits.push(`| HDRI (${state}) | ${info.name ?? id} | https://polyhaven.com/a/${id} | ${(info.authors && Object.keys(info.authors).join(', ')) || 'Poly Haven'} | CC0 |`);
  }

  // Textures
  for (const [key, id] of Object.entries(TEXTURES)) {
    const info = await getJson(`${API}/info/${id}`);
    const files = await getJson(`${API}/files/${id}`);
    const entry = {};
    for (const res of ['1k', '2k']) {
      const set = {};
      for (const [map, names] of Object.entries(MAPS)) {
        const url = pickMap(files, names, res);
        if (!url) continue;
        const rel = `textures/${key}/${map}_${res}.webp`;
        const out = resolve(pub, rel);
        if (force || !(await exists(out))) {
          await mkdir(dirname(out), { recursive: true });
          const buf = await download(url);
          const size = res === '1k' ? 1024 : 2048;
          await sharp(buf).resize(size, size, { fit: 'inside' }).webp({ quality: map === 'nor' ? 92 : 84 }).toFile(out);
          console.log(`tex   ${key.padEnd(9)} ${map} ${res}`);
        }
        set[map] = rel;
      }
      if (set.diff) entry[res] = set;
    }
    manifest.textures[key] = entry;
    credits.push(`| Texture (${key}) | ${info.name ?? id} | https://polyhaven.com/a/${id} | ${(info.authors && Object.keys(info.authors).join(', ')) || 'Poly Haven'} | CC0 |`);
  }

  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  // Update the Poly Haven table in CREDITS.md
  const creditsPath = resolve(root, 'CREDITS.md');
  let md = (await exists(creditsPath)) ? await readFile(creditsPath, 'utf8') : '# Credits\n';
  const start = '<!-- polyhaven:start -->', end = '<!-- polyhaven:end -->';
  const table = [start, '| Use | Asset | Source | Author | Licence |', '|---|---|---|---|---|', ...credits, end].join('\n');
  md = md.includes(start) ? md.replace(new RegExp(`${start}[\\s\\S]*${end}`), table) : `${md}\n## Poly Haven (CC0)\n\n${table}\n`;
  await writeFile(creditsPath, md);
  console.log(`\nmanifest → ${manifestPath}\ncredits  → ${creditsPath}`);
}

main().catch(e => { console.error(e); process.exit(1); });
