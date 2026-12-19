// Embedded GLB models (shipped inside the game bundle, so they work offline and in the APK).
// Parsed once at boot; every user clones what it needs. Until a model is ready (or if it fails
// to parse) the game keeps its procedural fallback, so nothing ever waits on a model.
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import soldierGlb from '../assets/models/soldier.glb';
import handsGlb from '../assets/models/hands.glb';
import ak47Glb from '../assets/models/ak47.glb';
import shotgunGlb from '../assets/models/shotgun.glb';
import grenadeGlb from '../assets/models/grenade.glb';
import explosionGlb from '../assets/models/explosion.glb';
import ah64Glb from '../assets/models/ah64.glb';
import f15Glb from '../assets/models/f15.glb';
import pzhGlb from '../assets/models/pzh.glb';
import toyotaGlb from '../assets/models/toyota.glb';
import crateGlb from '../assets/models/crate.glb';
import m2Glb from '../assets/models/m2.glb';
import hiluxGlb from '../assets/models/hilux.glb';
// phase 2 (online map): parsed on demand, when the big map is first opened
import p2NovatorGlb from '../assets/models/p2_novator.glb';
import p2HiluxPoliceGlb from '../assets/models/p2_hilux_police.glb';
import p2AntelopeGlb from '../assets/models/p2_antelope.glb';
import p2SpartanGlb from '../assets/models/p2_spartan.glb';
import p2ArxGlb from '../assets/models/p2_arx.glb';
import p2BogdanaGlb from '../assets/models/p2_bogdana.glb';
import p2Hilux2016Glb from '../assets/models/p2_hilux2016.glb';
import p2Lc79Glb from '../assets/models/p2_lc79.glb';
import p2ChallengerGlb from '../assets/models/p2_challenger.glb';
import p2Lc28Glb from '../assets/models/p2_lc28.glb';
import p2Z10Glb from '../assets/models/p2_z10.glb';
import p2F15Glb from '../assets/models/p2_f15.glb';
import p2WatchtowerGlb from '../assets/models/p2_watchtower.glb';
import p2M63Glb from '../assets/models/p2_m63.glb';
import p2MilbuildingGlb from '../assets/models/p2_milbuilding.glb';
import p2AirbaseGlb from '../assets/models/p2_airbase.glb';
import p2Area51Glb from '../assets/models/p2_area51.glb';
import p2FfvillageGlb from '../assets/models/p2_ffvillage.glb';
import p2Rpg7Glb from '../assets/models/p2_rpg7.glb';
import p2M249BGlb from '../assets/models/p2_m249b.glb';
import p2LmgGlb from '../assets/models/p2_lmg.glb';
import p2M249DiyGlb from '../assets/models/p2_m249diy.glb';

export type CoreKey = 'soldier' | 'hands' | 'ak47' | 'shotgun' | 'grenade' | 'explosion' | 'ah64' | 'f15' | 'pzh' | 'toyota' | 'crate' | 'm2' | 'hilux';
export const P2_KEYS = ['p2_novator', 'p2_hilux_police', 'p2_antelope', 'p2_spartan', 'p2_arx', 'p2_bogdana', 'p2_hilux2016', 'p2_lc79', 'p2_challenger', 'p2_lc28', 'p2_z10', 'p2_f15', 'p2_watchtower', 'p2_m63', 'p2_milbuilding', 'p2_airbase', 'p2_area51', 'p2_ffvillage', 'p2_rpg7', 'p2_m249b', 'p2_lmg', 'p2_m249diy'] as const;
export type P2Key = typeof P2_KEYS[number];
export type ModelKey = CoreKey | P2Key;

/** Embedded bytes (game bundle / APK), or a URL when a build ships the models as separate files. */
const DATA: Record<ModelKey, Uint8Array | string> = {
  soldier: soldierGlb, hands: handsGlb, ak47: ak47Glb, shotgun: shotgunGlb, grenade: grenadeGlb, explosion: explosionGlb,
  ah64: ah64Glb, f15: f15Glb, pzh: pzhGlb, toyota: toyotaGlb, crate: crateGlb, m2: m2Glb, hilux: hiluxGlb,
  p2_novator: p2NovatorGlb,
  p2_hilux_police: p2HiluxPoliceGlb,
  p2_antelope: p2AntelopeGlb,
  p2_spartan: p2SpartanGlb,
  p2_arx: p2ArxGlb,
  p2_bogdana: p2BogdanaGlb,
  p2_hilux2016: p2Hilux2016Glb,
  p2_lc79: p2Lc79Glb,
  p2_challenger: p2ChallengerGlb,
  p2_lc28: p2Lc28Glb,
  p2_z10: p2Z10Glb,
  p2_f15: p2F15Glb,
  p2_watchtower: p2WatchtowerGlb,
  p2_m63: p2M63Glb,
  p2_milbuilding: p2MilbuildingGlb,
  p2_airbase: p2AirbaseGlb,
  p2_area51: p2Area51Glb,
  p2_ffvillage: p2FfvillageGlb,
  p2_rpg7: p2Rpg7Glb,
  p2_m249b: p2M249BGlb,
  p2_lmg: p2LmgGlb,
  p2_m249diy: p2M249DiyGlb,
};
const ready = new Map<ModelKey, GLTF>();
const pending = new Map<ModelKey, Promise<GLTF | null>>();
/** Off by `?models=0` (procedural characters, for comparison and low-end tests). */
const enabled = !/[?&]models=0\b/.test(typeof location !== 'undefined' ? location.search : '');

export function loadModel(key: ModelKey): Promise<GLTF | null> {
  if (!enabled) return Promise.resolve(null);
  let p = pending.get(key);
  if (!p) {
    const bytes = DATA[key];
    // a URL: the model file itself, or (web build) a script module holding it in base64
    const buf: Promise<ArrayBuffer> = typeof bytes === 'string'
      ? (bytes.endsWith('.js')
        ? import(/* @vite-ignore */ new URL(bytes, import.meta.url).href).then((m: { default: string }) => Uint8Array.from(atob(m.default), c => c.charCodeAt(0)).buffer)
        : fetch(new URL(bytes, import.meta.url)).then(r => r.arrayBuffer()))
      : Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    p = buf.then(b => new GLTFLoader().parseAsync(b, ''))
      .then(g => { prepare(g); ready.set(key, g); return g; })
      .catch(err => { console.warn(`[models] ${key} failed to parse, keeping the procedural model`, err); return null; });
    pending.set(key, p);
  }
  return p;
}

/** The parsed model, or null if it is not ready (callers fall back to procedural meshes). */
export function model(key: ModelKey): GLTF | null { return ready.get(key) ?? null; }

/** Starts parsing every embedded model; resolves when all are done (or failed). */
export function preloadModels(): Promise<void> {
  return Promise.all((Object.keys(DATA) as ModelKey[]).filter(k => !k.startsWith('p2_') || EAGER_P2.has(k)).map(loadModel)).then(() => undefined);
}

/** Small phase 2 models used outside the big map too (gate guns, perimeter towers). */
const EAGER_P2 = new Set<ModelKey>(['p2_m63', 'p2_watchtower']);

/** Parses a group of models (the online map's buildings, vehicles and weapons) when first needed. */
export function loadModels(keys: readonly ModelKey[]): Promise<void> {
  return Promise.all(keys.map(loadModel)).then(() => undefined);
}

/** Texture sampling tuned for the arena: anisotropy for sharp detail at grazing angles. */
function prepare(g: GLTF): void {
  g.scene.traverse(o => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (!m || !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) if (t) t.anisotropy = 4;
  });
}

/**
 * A copy of a model's scene that shares geometry and materials with the parsed original (cheap).
 * Node names are kept, so moving parts (rotor_main, turret, wheel_fl...) can be found by name.
 */
export function cloneModel(key: ModelKey): THREE.Group | null {
  const g = model(key);
  if (!g) return null;
  const c = g.scene.clone(true) as THREE.Group;
  c.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return c;
}

/** Texture detail for the graphics tier: anisotropy on every imported texture (1 on LOW). */
export function setModelAnisotropy(n: number): void {
  for (const g of ready.values()) g.scene.traverse(o => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (!m || !m.isMeshStandardMaterial) return;
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.emissiveMap]) if (t && t.anisotropy !== n) { t.anisotropy = n; t.needsUpdate = true; }
  });
}
