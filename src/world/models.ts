// Embedded GLB models (shipped inside the game bundle, so they work offline and in the APK).
// Parsed once at boot; every user clones what it needs. Until a model is ready (or if it fails
// to parse) the game keeps its procedural fallback, so nothing ever waits on a model.
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import soldierGlb from '../assets/models/soldier.glb';
import handsGlb from '../assets/models/hands.glb';

export type ModelKey = 'soldier' | 'hands';

const DATA: Record<ModelKey, Uint8Array> = { soldier: soldierGlb, hands: handsGlb };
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
