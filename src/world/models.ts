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

export type ModelKey = 'soldier' | 'hands' | 'ak47' | 'shotgun' | 'grenade' | 'explosion' | 'ah64' | 'f15' | 'pzh' | 'toyota' | 'crate' | 'm2' | 'hilux';

const DATA: Record<ModelKey, Uint8Array> = {
  soldier: soldierGlb, hands: handsGlb, ak47: ak47Glb, shotgun: shotgunGlb, grenade: grenadeGlb, explosion: explosionGlb,
  ah64: ah64Glb, f15: f15Glb, pzh: pzhGlb, toyota: toyotaGlb, crate: crateGlb, m2: m2Glb, hilux: hiluxGlb,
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
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    p = new GLTFLoader().parseAsync(buf, '')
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
  return Promise.all((Object.keys(DATA) as ModelKey[]).map(loadModel)).then(() => undefined);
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
