// Top-down SVG map of the baked layout (docs/kestrel-map.svg) for design review.
// Run after bake: npx tsx tools/render-map.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { footprintCorners, colliderAabb } from '../src/world/geom';
import type { WorldLayout } from '../src/world/layout-types';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const L = JSON.parse(readFileSync(resolve(root, 'src/world/kestrel-layout.json'), 'utf8')) as WorldLayout;
const S = 8; // px per metre
const W = (L.bounds.max.x - L.bounds.min.x) * S, H = (L.bounds.max.z - L.bounds.min.z) * S;
const X = (x: number) => ((x - L.bounds.min.x) * S).toFixed(1);
const Z = (z: number) => ((z - L.bounds.min.z) * S).toFixed(1);
const col: Record<string, string> = {
  concrete: '#9aa0a6', tWall: '#c9c4b8', barrier: '#b8b2a6', sandbag: '#b59a6a', hangar: '#5f7380', metal: '#6c7a5a',
  container: '#8a5a3c', crate: '#9b7b4b', fuelTank: '#c8ccd0', wreck: '#7a7f86', glass: '#7fd6ff', invisible: 'none',
};
const out: string[] = [];
out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H + 40}" viewBox="0 0 ${W} ${H + 40}" font-family="Arial" font-size="12">`);
out.push(`<rect width="${W}" height="${H + 40}" fill="#d8c7a0"/>`);
const rect = (r: { min: { x: number; z: number }; max: { x: number; z: number } }, fill: string) =>
  out.push(`<rect x="${X(r.min.x)}" y="${Z(r.min.z)}" width="${(r.max.x - r.min.x) * S}" height="${(r.max.z - r.min.z) * S}" fill="${fill}"/>`);
for (const p of L.surfaces.pads) rect(p, '#b9b4a8');
for (const a of L.surfaces.aprons) rect(a, '#a9a59c');
rect(L.surfaces.runway, '#4a4c50');
const sorted = [...L.colliders].sort((a, b) => colliderAabb(a).maxY - colliderAabb(b).maxY);
for (const c of sorted) {
  if (c.mat === 'invisible') continue;
  const stroke = c.ramp ? '#ff2e3b' : c.elevated ? '#00e0ff' : '#222';
  if (c.kind === 'cyl') { out.push(`<circle cx="${X(c.c.x)}" cy="${Z(c.c.z)}" r="${c.r * S}" fill="${col[c.mat]}" stroke="${stroke}"/>`); continue; }
  const pts = footprintCorners(c).map(([x, z]) => `${X(x)},${Z(z)}`).join(' ');
  out.push(`<polygon points="${pts}" fill="${col[c.mat]}" fill-opacity="${c.mat === 'glass' ? 0.5 : 0.95}" stroke="${stroke}" stroke-width="${c.ramp || c.elevated ? 2 : 0.6}"/>`);
}
for (const p of L.coverPoints) out.push(`<circle cx="${X(p.x)}" cy="${Z(p.z)}" r="1.6" fill="${p.h === 'high' ? '#0a7' : '#7c0'}"/>`);
for (const g of L.spawnGates) out.push(`<circle cx="${X(g.pos.x)}" cy="${Z(g.pos.z)}" r="9" fill="#ff2e3b"/><text x="${X(g.pos.x)}" y="${Z(g.pos.z)}" dy="4" text-anchor="middle" fill="#fff" font-weight="bold">G</text>`);
for (const d of L.supplyDrops) out.push(`<rect x="${+X(d.pos.x) - 7}" y="${+Z(d.pos.z) - 7}" width="14" height="14" fill="#00c2ff" stroke="#fff"/>`);
for (const e of L.elevated) out.push(`<text x="${X(e.pos.x)}" y="${Z(e.pos.z)}" text-anchor="middle" fill="#003" font-weight="bold">▲ ${e.name}</text>`);
out.push(`<circle cx="${X(L.playerSpawn.pos.x)}" cy="${Z(L.playerSpawn.pos.z)}" r="7" fill="#fff" stroke="#000" stroke-width="2"/>`);
out.push(`<text x="10" y="${H + 26}" font-size="15" fill="#111">Airbase KESTREL — 120 x 90 m. Red G = spawn gate, blue = supply drop, red outline = ramp, cyan outline = elevated, dots = cover points (dark = high, light = low). North is up (−Z).</text>`);
out.push('</svg>');
writeFileSync(resolve(root, 'docs/kestrel-map.svg'), out.join('\n'));
console.log('wrote docs/kestrel-map.svg');
