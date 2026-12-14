// Layout validation and derived data (cover points). Pure TypeScript, run at bake time.
import {
  blocksGround, colliderAabb, footprintDistance, makeOccluder, pointFootprintDistance, segmentBlocked,
  type Occluder,
} from './geom';
import { NavGrid } from './nav';
import type { BoxCollider, Collider, CoverPoint, WorldLayout } from './layout-types';

/** Cover points along the faces of every collider tagged `cover`. Facing points from the soldier through the cover. */
export function generateCoverPoints(layout: WorldLayout, nav: NavGrid): CoverPoint[] {
  const pts: CoverPoint[] = [];
  const OFFSET = 0.75; // capsule radius + margin from the face
  const SPACING = 1.6;
  const tryAdd = (x: number, z: number, fx: number, fz: number, c: Collider) => {
    if (!nav.isWalkable(x, z)) return;
    for (const p of pts) if ((p.x - x) ** 2 + (p.z - z) ** 2 < 0.8 * 0.8) return;
    pts.push({ x: round2(x), z: round2(z), fx: round2(fx), fz: round2(fz), h: c.cover!, src: c.id });
  };
  for (const c of layout.colliders) {
    if (!c.cover) continue;
    if (c.kind === 'cyl') {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const nx = Math.cos(a), nz = Math.sin(a);
        tryAdd(c.c.x + nx * (c.r + OFFSET), c.c.z + nz * (c.r + OFFSET), -nx, -nz, c);
      }
      continue;
    }
    const b = c as BoxCollider;
    const ca = Math.cos(b.yaw), sa = Math.sin(b.yaw);
    // local axes in world: X → (ca, -sa), Z → (sa, ca)
    const faces: [number, number, number, number][] = [
      [ca, -sa, b.h.x, b.h.z], [-ca, sa, b.h.x, b.h.z], // ±X faces, run along Z
      [sa, ca, b.h.z, b.h.x], [-sa, -ca, b.h.z, b.h.x], // ±Z faces, run along X
    ];
    for (let f = 0; f < 4; f++) {
      const [nx, nz, off, halfLen] = faces[f];
      if (halfLen * 2 < 0.9) continue; // skip end caps of thin walls
      const tx = f < 2 ? sa : ca, tz = f < 2 ? ca : -sa; // tangent along the face
      const n = Math.max(1, Math.floor((halfLen * 2) / SPACING));
      for (let i = 0; i < n; i++) {
        const s = -halfLen + ((i + 0.5) / n) * halfLen * 2;
        const x = b.c.x + nx * (off + OFFSET) + tx * s;
        const z = b.c.z + nz * (off + OFFSET) + tz * s;
        tryAdd(x, z, -nx, -nz, c);
      }
    }
  }
  return pts;
}

function round2(v: number): number { return Math.round(v * 100) / 100; }

export interface ValidationReport {
  ok: boolean;
  lines: string[];
  stats: Record<string, number | string>;
}

export function validateLayout(layout: WorldLayout, nav: NavGrid): ValidationReport {
  const lines: string[] = [];
  const stats: Record<string, number | string> = {};
  let ok = true;
  const fail = (msg: string) => { ok = false; lines.push(`FAIL  ${msg}`); };
  const pass = (msg: string) => lines.push(`PASS  ${msg}`);
  const info = (msg: string) => lines.push(`INFO  ${msg}`);

  const solid = layout.colliders.filter(c => blocksGround(c));

  // 1. Connectivity of the walkable ground
  const { ids, sizes } = nav.components();
  const spawnCell = nav.nearestWalkable(layout.playerSpawn.pos.x, layout.playerSpawn.pos.z);
  const main = ids[spawnCell];
  const total = sizes.reduce((a, b) => a + b, 0);
  const orphan = total - sizes[main];
  stats.walkableCells = total;
  stats.orphanCells = orphan;
  if (orphan === 0) pass(`walkable ground is one connected region (${total} cells of 0.5 m)`);
  else {
    const big = sizes.map((s, i) => ({ s, i })).filter(o => o.i !== main && o.s >= 4);
    if (big.length) fail(`${orphan} walkable cells unreachable from spawn (${big.length} pockets ≥ 1 m²)`);
    else info(`${orphan} isolated slivers (< 1 m² each, unreachable by agents) — harmless`);
  }
  for (const g of layout.spawnGates) {
    const i = nav.nearestWalkable(g.pos.x, g.pos.z, 2);
    if (i < 0 || ids[i] !== main) fail(`spawn gate ${g.id} not on connected ground`);
  }
  for (const d of layout.supplyDrops) {
    const i = nav.nearestWalkable(d.pos.x, d.pos.z, 2);
    if (i < 0 || ids[i] !== main) fail(`supply drop ${d.id} not on connected ground`);
  }
  pass(`spawn gates (${layout.spawnGates.length}) and supply drops (${layout.supplyDrops.length}) on connected ground`);

  // 2. Snag gaps: two ground blockers closer than a capsule can pass, but not touching
  let snags = 0;
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i], b = solid[j];
      const aa = colliderAabb(a), bb = colliderAabb(b);
      if (aa.minX > bb.maxX + 1.2 || bb.minX > aa.maxX + 1.2 || aa.minZ > bb.maxZ + 1.2 || bb.minZ > aa.maxZ + 1.2) continue;
      const d = footprintDistance(a, b);
      if (d > 0.02 && d < 1.0) {
        snags++;
        if (snags <= 12) lines.push(`FAIL  snag gap ${d.toFixed(2)} m between ${a.id} and ${b.id}`);
      }
    }
  }
  stats.snagGaps = snags;
  if (snags) { ok = false; if (snags > 12) lines.push(`FAIL  ... ${snags - 12} more snag gaps`); }
  else pass('no snag gaps: every pair of obstacles either touches or leaves ≥ 1.0 m');

  // 3. Cover spacing: distance from open ground to the nearest obstacle ≥ 1 m tall
  const coverish = layout.colliders.filter(c => c.mat !== 'invisible' && !c.ramp && colliderAabb(c).maxY >= 1.0 && colliderAabb(c).minY < 0.5);
  let maxD = 0, worst = { x: 0, z: 0 }, over5 = 0, n = 0;
  for (let cz = 0; cz < nav.h; cz += 2) {
    for (let cx = 0; cx < nav.w; cx += 2) {
      const i = cz * nav.w + cx;
      if (!nav.walk[i] || ids[i] !== main) continue;
      const x = nav.worldX(cx), z = nav.worldZ(cz);
      let d = Infinity;
      for (const c of coverish) { const e = pointFootprintDistance(c, x, z); if (e < d) d = e; if (d === 0) break; }
      n++;
      if (d > 5) over5++;
      if (d > maxD) { maxD = d; worst = { x, z }; }
    }
  }
  stats.coverMaxDistance = +maxD.toFixed(2);
  stats.coverOver5mPct = +((over5 / n) * 100).toFixed(2);
  // "cover every 8-10 m" ⇒ no open spot more than ~5 m from cover
  if (maxD <= 5.0) pass(`cover spacing: farthest open spot is ${maxD.toFixed(2)} m from cover (≤ 5 m ⇒ cover every ≤ 10 m)`);
  else fail(`cover spacing: open spot at (${worst.x.toFixed(1)}, ${worst.z.toFixed(1)}) is ${maxD.toFixed(2)} m from cover`);

  // 4. Elevated positions
  const elev = layout.colliders.filter(c => c.elevated && colliderAabb(c).maxY >= 2.5);
  stats.elevatedPositions = layout.elevated.length;
  if (layout.elevated.length >= 3 && elev.length >= 3) pass(`${layout.elevated.length} elevated positions: ${layout.elevated.map(e => `${e.name} (${e.pos.y} m)`).join(', ')}`);
  else fail('fewer than 3 elevated positions');
  for (const e of layout.elevated) {
    const r = layout.colliders.find(c => c.id === e.via);
    if (!r || !r.ramp) fail(`elevated ${e.id} has no ramp ${e.via}`);
    else {
      const a = colliderAabb(r);
      if (Math.abs(a.maxY - e.pos.y) > 0.25) fail(`ramp ${e.via} top ${a.maxY.toFixed(2)} does not meet ${e.id} at ${e.pos.y}`);
    }
  }

  // 5. Sightlines: fraction of the arena's open ground visible from each spot
  const occ: Occluder[] = layout.colliders.filter(c => !c.seeThrough && c.mat !== 'invisible').map(makeOccluder);
  const samples: { x: number; y: number; z: number }[] = [];
  const STEP = 6; // cells (3 m)
  for (let cz = 1; cz < nav.h; cz += STEP) for (let cx = 1; cx < nav.w; cx += STEP) {
    const i = cz * nav.w + cx;
    if (nav.walk[i] && ids[i] === main) samples.push({ x: nav.worldX(cx), y: 0, z: nav.worldZ(cz) });
  }
  const viewers = samples.map(s => ({ ...s, y: 1.6, label: 'ground' }));
  for (const e of layout.elevated) viewers.push({ x: e.pos.x, y: e.pos.y + 1.6, z: e.pos.z, label: e.name });
  let maxFrac = 0, worstV = viewers[0], sum = 0, over60 = 0;
  const fracByLabel: Record<string, number> = {};
  for (const v of viewers) {
    let vis = 0;
    for (const t of samples) {
      const tx = t.x, ty = 1.2, tz = t.z;
      let blocked = false;
      for (let k = 0; k < occ.length; k++) {
        if (segmentBlocked(occ[k], v.x, v.y, v.z, tx, ty, tz)) { blocked = true; break; }
      }
      if (!blocked) vis++;
    }
    const f = vis / samples.length;
    sum += f;
    if (f > 0.6) over60++;
    if (v.label !== 'ground') fracByLabel[v.label] = f;
    if (f > maxFrac) { maxFrac = f; worstV = v; }
  }
  stats.sightSamples = samples.length;
  stats.sightMaxPct = +(maxFrac * 100).toFixed(1);
  stats.sightMeanPct = +((sum / viewers.length) * 100).toFixed(1);
  stats.sightSpotsOver60 = over60;
  for (const [k, f] of Object.entries(fracByLabel)) info(`sightline from ${k}: sees ${(f * 100).toFixed(1)}% of open ground`);
  const msg = `sightlines: worst spot (${worstV.x.toFixed(1)}, ${worstV.y.toFixed(1)}, ${worstV.z.toFixed(1)}) sees ${(maxFrac * 100).toFixed(1)}% of the arena; mean ${(stats.sightMeanPct as number).toFixed(1)}%`;
  if (maxFrac <= 0.62) pass(msg); else fail(msg + ' (target ≤ ~60%)');

  stats.colliders = layout.colliders.length;
  stats.coverPoints = layout.coverPoints.length;
  return { ok, lines, stats };
}
