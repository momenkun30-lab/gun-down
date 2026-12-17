// Asset registry: one place that lists every model in the game, what builds it today
// (procedural code), the imported model shipped with the game (`embedded`, see world/models.ts:
// the soldier for TROOPER / RUSHER / GUNNER, the gloved hands for every weapon and the karambit)
// and the optional GLB file that replaces it later.
//
// To swap in a finished model: put the .glb under public/models/ and set its `glb` path here.
// Nothing else changes. Procedural meshes stay as the fallback, so a missing or broken GLB
// never breaks the game.
//
// Rules for GLB replacements:
//  - soldiers / avatar: skinned, Mixamo bone names (Hips, Spine, Spine1, Neck, Head, LeftArm...),
//    1.8 m tall, facing +Z, feet at y = 0. The code-authored clips drive those bones.
//  - weapons (first person): barrel along -Z, grip at the origin, metres.
//  - aircraft / machines: facing +Z, centred, metres. Weak points stay code-side (named anchors kept).
import * as THREE from 'three';
import type { ModelKey } from './models';

export type AssetKind = 'character' | 'enemy' | 'aircraft' | 'boss' | 'weapon' | 'prop';

export interface AssetEntry {
  kind: AssetKind;
  /** The code that builds it today. */
  builder: string;
  /** Optional GLB replacement (relative URL). null = procedural model. */
  glb: string | null;
  /** Reference sheet it follows. */
  ref?: string;
  /** Imported model shipped inside the bundle (src/assets/models), used instead of the builder. */
  embedded?: ModelKey;
}

export const ASSETS = {
  trooper:   { kind: 'enemy', builder: 'enemies/soldier-rig.ts createSoldierRig("trooper")', glb: null, ref: 'docs/ref-stage2/trooper.jpg', embedded: 'soldier' },
  rusher:    { kind: 'enemy', builder: 'enemies/soldier-rig.ts createSoldierRig("rusher")', glb: null, ref: 'docs/ref-stage2/rusher.jpg', embedded: 'soldier' },
  gunner:    { kind: 'enemy', builder: 'enemies/soldier-rig.ts createSoldierRig("gunner")', glb: null, ref: 'docs/ref-stage2/gunner.jpg', embedded: 'soldier' },
  partner:   { kind: 'character', builder: 'net/avatar.ts Avatar (trooper rig, cyan tint)', glb: null },
  bulwark:   { kind: 'enemy', builder: 'enemies/machines.ts Bulwark', glb: null, ref: 'docs/ref-stage2/bulwark.jpg' },
  lobber:    { kind: 'enemy', builder: 'enemies/machines.ts Lobber', glb: null, ref: 'docs/ref-stage2/lobber.jpg' },
  pinwheel:  { kind: 'enemy', builder: 'enemies/machines.ts Pinwheel', glb: null, ref: 'docs/ref-stage2/pinwheel.jpg' },
  gnat:      { kind: 'aircraft', builder: 'enemies/air.ts Gnat', glb: null },
  vulture:   { kind: 'aircraft', builder: 'enemies/air.ts Vulture', glb: null },
  javelin:   { kind: 'aircraft', builder: 'enemies/air.ts Javelin', glb: null },
  mule:      { kind: 'aircraft', builder: 'enemies/air.ts Mule', glb: null },
  skybreaker:{ kind: 'boss', builder: 'enemies/boss.ts Skybreaker', glb: null },
  carbine:   { kind: 'weapon', builder: 'combat/vm-models.ts buildCarbine', glb: null, ref: 'docs/ref-stage2/carbine.jpg' },
  shotgun:   { kind: 'weapon', builder: 'combat/vm-models.ts buildShotgun', glb: null, ref: 'docs/ref-stage2/shotgun.jpg' },
  skylance:  { kind: 'weapon', builder: 'combat/vm-models.ts buildSkylance', glb: null },
  grenade:   { kind: 'weapon', builder: 'combat/vm-models.ts buildGrenadeMesh', glb: null, ref: 'docs/ref-stage2/grenade.jpg' },
  arms:      { kind: 'weapon', builder: 'combat/vm-models.ts (arms in each weapon rig); GLB gloves fitted by combat/vm-hands.ts', glb: null, ref: 'docs/ref-stage2/arms.jpg', embedded: 'hands' },
  karambit:  { kind: 'weapon', builder: 'combat/knife.ts KnifeRig (quick melee, GLB clips)', glb: null, embedded: 'hands' },
} satisfies Record<string, AssetEntry>;

export type AssetId = keyof typeof ASSETS;

const cache = new Map<string, Promise<THREE.Group | null>>();

/** Loads the GLB for an asset, or resolves null when it has none (or it fails to load). */
export function loadAsset(id: AssetId): Promise<THREE.Group | null> {
  const url = (ASSETS[id] as AssetEntry).glb;
  if (!url) return Promise.resolve(null);
  let p = cache.get(url);
  if (!p) {
    p = import('three/examples/jsm/loaders/GLTFLoader.js')
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url))
      .then(g => g.scene as THREE.Group)
      .catch(err => { console.warn(`[assets] ${id}: ${url} failed, keeping the procedural model`, err); return null; });
    cache.set(url, p);
  }
  return p.then(g => (g ? (g.clone(true) as THREE.Group) : null));
}

/**
 * Swaps a procedural model for its GLB when one is registered: hides the procedural meshes
 * (named anchors such as muzzles, weak points and hand sockets stay) and adds the GLB scene.
 */
export function swapWhenReady(id: AssetId, target: THREE.Object3D): void {
  if (!(ASSETS[id] as AssetEntry).glb) return;
  void loadAsset(id).then(model => {
    if (!model) return;
    target.traverse(o => { if ((o as THREE.Mesh).isMesh) o.visible = false; });
    model.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    model.name = `glb:${id}`;
    target.add(model);
  });
}

/** True when at least one GLB replacement is registered (used by the debug overlay). */
export const hasGlbSwaps = Object.values(ASSETS).some(a => (a as AssetEntry).glb !== null);
