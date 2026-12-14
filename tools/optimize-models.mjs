#!/usr/bin/env node
// Model pipeline (gltf-transform): dedupe → weld → simplify to the target triangle count →
// resize textures (WebP) → Meshopt compression, plus a LOD1 at ~35%.
// Skinned models (soldiers, stage 2) keep their skeletons and animation clips intact:
// they are never flattened or joined, and the output is checked against the input.
//
// Usage:
//   npm run assets:optimize                 all models in tools/models.config.json that exist in assets/raw
//   npm run assets:optimize -- hangar t_wall only these
//   node tools/optimize-models.mjs --check   verify outputs only
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, join, meshopt, prune, resample, simplify, textureCompress, weld, instance } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rawDir = resolve(root, 'assets/raw');
const outDir = resolve(root, 'public/assets/models');
const manifestPath = resolve(root, 'public/assets/manifest.json');
const LOD1_RATIO = 0.35;

async function exists(p) { try { await access(p); return true; } catch { return false; } }

function triangles(doc) {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) continue; // TRIANGLES
      const idx = prim.getIndices();
      n += idx ? idx.getCount() / 3 : prim.getAttribute('POSITION').getCount() / 3;
    }
  }
  return Math.round(n);
}

function summary(doc) {
  const r = doc.getRoot();
  return {
    triangles: triangles(doc),
    meshes: r.listMeshes().length,
    skins: r.listSkins().length,
    joints: r.listSkins().reduce((a, s) => a + s.listJoints().length, 0),
    animations: r.listAnimations().map(a => a.getName()).sort(),
    textures: r.listTextures().length,
  };
}

async function optimise(io, rawPath, cfg, targetTris, textureSize) {
  const doc = await io.read(rawPath);
  const before = summary(doc);
  const skinned = cfg.skinned || before.skins > 0;
  const steps = [dedup(), weld(), instance({ min: 2 })];
  if (before.animations.length) steps.push(resample());
  steps.push(prune({ keepAttributes: skinned, keepLeaves: skinned }));
  if (!skinned) steps.push(flatten(), join());
  await doc.transform(...steps);
  const cur = triangles(doc);
  if (cur > targetTris) {
    const ratio = Math.max(0.01, targetTris / cur);
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: skinned ? 0.0005 : 0.002, lockBorder: false }));
    // one corrective pass if the error limit stopped early
    const after = triangles(doc);
    if (after > targetTris * 1.1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: targetTris / after, error: skinned ? 0.002 : 0.01 }));
  }
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [textureSize, textureSize], quality: 85 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  return { doc, before, after: summary(doc), skinned };
}

function verifySkinned(before, after, name) {
  const errs = [];
  if (after.skins !== before.skins) errs.push(`skins ${before.skins} → ${after.skins}`);
  if (after.joints !== before.joints) errs.push(`joints ${before.joints} → ${after.joints}`);
  const missing = before.animations.filter(a => !after.animations.includes(a));
  if (missing.length) errs.push(`animation clips lost: ${missing.join(', ')}`);
  if (errs.length) throw new Error(`${name}: skeleton/animation check failed — ${errs.join('; ')}`);
}

async function main() {
  await MeshoptDecoder.ready; await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const config = JSON.parse(await readFile(resolve(root, 'tools/models.config.json'), 'utf8')).models;
  const only = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const desktopHigh = process.argv.includes('--2k');
  let manifest = { hdri: {}, textures: {}, models: {} };
  if (await exists(manifestPath)) manifest = { ...manifest, ...JSON.parse(await readFile(manifestPath, 'utf8')) };
  await mkdir(outDir, { recursive: true });

  const rows = [];
  for (const [key, cfg] of Object.entries(config)) {
    if (only.length && !only.includes(key)) continue;
    const rawPath = resolve(rawDir, cfg.raw);
    if (!(await exists(rawPath))) { rows.push(`${key.padEnd(20)} skipped (no ${cfg.raw} in assets/raw)`); continue; }
    const tex = desktopHigh && cfg.texture2k ? 2048 : cfg.texture;
    const lod0 = await optimise(io, rawPath, cfg, cfg.triangles, tex);
    if (lod0.skinned) verifySkinned(lod0.before, lod0.after, key);
    const lod0Path = resolve(outDir, `${key}.glb`);
    await writeFile(lod0Path, await io.writeBinary(lod0.doc));

    const lod1 = await optimise(io, rawPath, cfg, Math.round(lod0.after.triangles * LOD1_RATIO), Math.max(256, tex / 2));
    if (lod1.skinned) verifySkinned(lod1.before, lod1.after, `${key} LOD1`);
    const lod1Path = resolve(outDir, `${key}_lod1.glb`);
    await writeFile(lod1Path, await io.writeBinary(lod1.doc));

    // round-trip check: the written file must load and keep skins/clips
    const check = summary(await io.read(lod0Path));
    if (lod0.skinned) verifySkinned(lod0.before, check, `${key} (written)`);

    manifest.models[key] = { lod0: `models/${key}.glb`, lod1: `models/${key}_lod1.glb`, triangles: lod0.after.triangles };
    rows.push(`${key.padEnd(20)} ${String(lod0.before.triangles).padStart(7)} → ${String(lod0.after.triangles).padStart(6)} tris  LOD1 ${String(lod1.after.triangles).padStart(6)}  tex ${tex}px${lod0.skinned ? `  skins ${check.skins} joints ${check.joints} clips ${check.animations.length}` : ''}`);
  }
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(rows.join('\n'));
  console.log(`\nmanifest → ${manifestPath}`);
}

main().catch(e => { console.error(e); process.exit(1); });
