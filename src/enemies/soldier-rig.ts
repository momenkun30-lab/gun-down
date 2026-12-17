// Soldier rig: a real THREE.Skeleton (Mixamo-style bone names, the names a Higgsfield rig
// carries) with a rigid-skinned body built from primitives, one SkinnedMesh per soldier
// (one draw call), and code-authored AnimationClips played through an AnimationMixer.
// Bodies follow the reference sheets: matte charcoal armour, red visor, chest rig (TROOPER),
// hood and slit visor (RUSHER), shoulder plates and ammo backpack (GUNNER).
import * as THREE from 'three';
import { enemyGun } from '../combat/vm-glb';
import { buildMocap, type MocapSet } from './mocap';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { model } from '../world/models';

export type SoldierType = 'trooper' | 'rusher' | 'gunner';

export const BONES = [
  'Hips', 'Spine', 'Spine1', 'Neck', 'Head',
  'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot',
] as const;
export type BoneName = (typeof BONES)[number];

const PARENT: Record<BoneName, BoneName | null> = {
  Hips: null, Spine: 'Hips', Spine1: 'Spine', Neck: 'Spine1', Head: 'Neck',
  LeftArm: 'Spine1', LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm',
  RightArm: 'Spine1', RightForeArm: 'RightArm', RightHand: 'RightForeArm',
  LeftUpLeg: 'Hips', LeftLeg: 'LeftUpLeg', LeftFoot: 'LeftLeg',
  RightUpLeg: 'Hips', RightLeg: 'RightUpLeg', RightFoot: 'RightLeg',
};
// bind offsets (1.8 m soldier, facing +Z, left = +X)
const OFFSET: Record<BoneName, [number, number, number]> = {
  Hips: [0, 0.98, 0], Spine: [0, 0.12, 0], Spine1: [0, 0.17, 0], Neck: [0, 0.24, 0], Head: [0, 0.09, 0],
  LeftArm: [0.2, 0.18, 0], LeftForeArm: [0, -0.29, 0], LeftHand: [0, -0.26, 0],
  RightArm: [-0.2, 0.18, 0], RightForeArm: [0, -0.29, 0], RightHand: [0, -0.26, 0],
  LeftUpLeg: [0.1, -0.06, 0], LeftLeg: [0, -0.44, 0], LeftFoot: [0, -0.43, 0],
  RightUpLeg: [-0.1, -0.06, 0], RightLeg: [0, -0.44, 0], RightFoot: [0, -0.43, 0],
};

export const SOLDIER_HEIGHT: Record<SoldierType, number> = { trooper: 1.8, rusher: 1.78, gunner: 1.95 };

// charcoal greys from the reference renders (not black): cloth, plates, webbing, pouches
const COL = { cloth: 0x4a4d51, clothDk: 0x3d4044, armour: 0x36393d, armourHi: 0x55595e, strap: 0x2a2c2f, pouch: 0x43464a, boot: 0x26272a, sole: 0x18191a, glove: 0x303235, mask: 0x2b2d30, hood: 0x313337, helmet: 0x4b4f53 };

// ------------------------------------------------------------------ geometry

interface Part { bone: BoneName; g: THREE.BufferGeometry; color: number; glow: number }

function geometryFor(type: SoldierType, bones: Map<BoneName, THREE.Bone>): THREE.BufferGeometry {
  const P: Part[] = [];
  const push = (bone: BoneName, g: THREE.BufferGeometry, x: number, y: number, z: number, color: number, glow = 0, rx = 0, ry = 0, rz = 0) => {
    if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    g.translate(x, y, z);
    P.push({ bone, g, color, glow });
  };
  /** Box (webbing, pouches, plates). */
  const bx = (bone: BoneName, w: number, h: number, d: number, x: number, y: number, z: number, color: number, glow = 0, rx = 0) => push(bone, new THREE.BoxGeometry(w, h, d), x, y, z, color, glow, rx);
  /** Ellipsoid (pads, helmet shells, muscles under cloth). */
  const el = (bone: BoneName, rx: number, ry: number, rz: number, x: number, y: number, z: number, color: number, glow = 0) => push(bone, new THREE.SphereGeometry(1, 14, 10).scale(rx, ry, rz), x, y, z, color, glow);
  /** Capsule along the limb (Y). */
  const cap = (bone: BoneName, r: number, len: number, x: number, y: number, z: number, color: number, sx = 1, sz = 1) => push(bone, new THREE.CapsuleGeometry(r, len, 4, 12).scale(sx, 1, sz), x, y, z, color);
  const cyl = (bone: BoneName, r: number, h: number, x: number, y: number, z: number, color: number, rx = 0, rz = 0, glow = 0) => push(bone, new THREE.CylinderGeometry(r, r, h, 12), x, y, z, color, glow, rx, 0, rz);

  const G = type === 'gunner', R = type === 'rusher', T = type === 'trooper';
  const w = G ? 1.22 : R ? 0.92 : 1;      // torso width
  const limb = G ? 1.2 : R ? 0.93 : 1;    // limb thickness

  // ---- pelvis, belt, pouches
  el('Hips', 0.17 * w, 0.12, 0.12, 0, -0.03, 0, COL.cloth);
  bx('Hips', 0.36 * w, 0.055, 0.25, 0, 0.065, 0, COL.strap);
  bx('Hips', 0.06, 0.04, 0.02, 0, 0.065, 0.13, COL.armourHi);                                  // buckle
  for (const sx of [-1, 1]) { bx('Hips', 0.07, 0.085, 0.055, sx * 0.13 * w, 0.03, 0.1, COL.pouch); bx('Hips', 0.072, 0.02, 0.058, sx * 0.13 * w, 0.075, 0.1, COL.armour); }
  bx('Hips', 0.16, 0.1, 0.06, 0, 0.02, -0.13, COL.pouch);                                      // dump pouch
  // ---- abdomen and chest under the carrier
  el('Spine', 0.16 * w, 0.13, 0.115, 0, 0.07, 0, COL.cloth);
  el('Spine1', 0.19 * w, 0.17, 0.125, 0, 0.09, 0, COL.cloth);
  // ---- plate carrier
  if (!G) {
    bx('Spine1', 0.3 * w, 0.27, 0.06, 0, 0.1, 0.1, COL.armour);                                 // front plate
    bx('Spine1', 0.3 * w, 0.28, 0.06, 0, 0.1, -0.105, COL.armour);                              // back plate
    bx('Spine1', 0.4 * w, 0.11, 0.22, 0, -0.03, 0, COL.armour);                                 // cummerbund
    for (const sx of [-1, 1]) bx('Spine1', 0.055, 0.035, 0.25, sx * 0.1, 0.25, 0, COL.strap);    // shoulder straps
    bx('Spine1', 0.3 * w, 0.025, 0.065, 0, 0.235, 0.1, COL.armourHi);                           // plate top edge
    for (let i = 0; i < 6; i++) bx('Spine1', 0.28 * w, 0.008, 0.008, 0, -0.01 + i * 0.045, 0.133, COL.strap); // MOLLE rows
  }
  if (T) {
    for (const x of [-0.085, 0, 0.085]) { bx('Spine1', 0.07, 0.11, 0.05, x, -0.005, 0.155, COL.pouch); bx('Spine1', 0.072, 0.025, 0.054, x, 0.055, 0.155, COL.armourHi); } // magazine pouches
    bx('Spine1', 0.13, 0.06, 0.035, 0, 0.17, 0.145, COL.pouch);                                // admin pouch
    bx('Spine1', 0.06, 0.12, 0.05, 0.13, 0.11, 0.12, COL.pouch);                                // radio
    cyl('Spine1', 0.006, 0.16, 0.135, 0.23, 0.12, COL.strap);                                   // antenna
  }
  if (R) {
    bx('Spine1', 0.2, 0.16, 0.05, 0, 0.08, 0.15, COL.pouch);                                    // chest rig
    bx('Spine1', 0.055, 0.012, 0.01, 0, 0.19, 0.18, 0xff0303, 1);                               // red strobe
  }
  if (G) {
    // heavy armour: wrap-around chest plates, collar, belly plate, ammo backpack
    el('Spine1', 0.23 * 1.0, 0.18, 0.15, 0, 0.11, 0.03, COL.armour);
    bx('Spine1', 0.4, 0.3, 0.07, 0, 0.11, 0.135, COL.armourHi);
    bx('Spine1', 0.42, 0.12, 0.3, 0, 0.26, 0.0, COL.armour);                                    // collar
    bx('Spine1', 0.3, 0.12, 0.06, 0, -0.06, 0.16, COL.armour);                                  // belly plate
    for (let i = 0; i < 3; i++) bx('Spine1', 0.34, 0.008, 0.008, 0, 0.0 + i * 0.09, 0.172, COL.strap);
    bx('Spine1', 0.36, 0.44, 0.2, 0, 0.1, -0.25, COL.pouch);                                    // backpack
    bx('Spine1', 0.38, 0.08, 0.22, 0, 0.34, -0.25, COL.armour);                                 // backpack lid
    cyl('Spine1', 0.05, 0.36, 0, -0.14, -0.25, COL.strap, 0, Math.PI / 2);                      // bedroll
    bx('Spine1', 0.06, 0.24, 0.05, 0.13, 0.05, -0.08, COL.strap);                               // ammo feed
  }
  // ---- arms
  for (const side of ['Left', 'Right'] as const) {
    const s = side === 'Left' ? 1 : -1;
    const Arm = `${side}Arm` as BoneName, Fore = `${side}ForeArm` as BoneName, Hand = `${side}Hand` as BoneName;
    cap(Arm, 0.068 * limb, 0.17, 0, -0.14, 0, COL.cloth);
    if (G) { el(Arm, 0.12, 0.09, 0.12, s * 0.01, -0.02, 0, COL.armourHi); bx(Arm, 0.15, 0.14, 0.15, s * 0.005, -0.1, 0, COL.armour); }
    else el(Arm, 0.075 * limb, 0.05, 0.08, s * 0.012, -0.03, 0, R ? COL.cloth : COL.armourHi);  // shoulder pad
    cap(Fore, 0.058 * limb, 0.15, 0, -0.12, 0, COL.cloth);
    el(Fore, 0.05 * limb, 0.04, 0.05, 0, 0.0, -0.025, COL.armour);                              // elbow pad
    if (G) bx(Fore, 0.11, 0.15, 0.11, 0, -0.12, 0, COL.armour);                                 // vambrace
    cyl(Fore, 0.06 * limb, 0.04, 0, -0.23, 0, COL.strap);                                       // cuff
    el(Hand, 0.045, 0.06, 0.036, 0, -0.05, 0.012, COL.glove);
    bx(Hand, 0.05, 0.02, 0.03, 0, -0.03, 0.03, COL.armour);                                     // knuckle guard
  }
  // ---- legs
  for (const side of ['Left', 'Right'] as const) {
    const s = side === 'Left' ? 1 : -1;
    const Up = `${side}UpLeg` as BoneName, Leg = `${side}Leg` as BoneName, Foot = `${side}Foot` as BoneName;
    cap(Up, 0.094 * limb, 0.25, 0, -0.21, 0, COL.cloth);
    bx(Up, 0.07, 0.1, 0.065, s * 0.09, -0.2, 0.02, COL.pouch);                                 // cargo pocket
    if (side === 'Right' && !G) { bx(Up, 0.055, 0.15, 0.075, -0.085, -0.1, -0.01, COL.armour); bx(Up, 0.07, 0.025, 0.09, -0.085, -0.02, -0.01, COL.strap); } // drop holster
    if (G) bx(Up, 0.17, 0.22, 0.07, 0, -0.18, 0.06, COL.armour);                                // thigh plate
    cap(Leg, 0.074 * limb, 0.25, 0, -0.21, 0, COL.cloth);
    el(Leg, 0.078 * limb, 0.08, 0.055, 0, -0.01, 0.075, COL.armour);                             // knee pad
    bx(Leg, 0.15 * limb, 0.02, 0.13, 0, 0.03, 0.02, COL.strap);                                 // knee strap
    if (G) bx(Leg, 0.14, 0.24, 0.05, 0, -0.22, 0.065, COL.armourHi);                             // shin guard
    cap(Foot, 0.058, 0.05, 0, 0.02, 0, COL.boot);                                              // ankle
    bx(Foot, 0.11, 0.1, 0.25, 0, -0.04, 0.05, COL.boot);
    bx(Foot, 0.12, 0.03, 0.27, 0, -0.095, 0.05, COL.sole);
    for (let i = 0; i < 3; i++) bx(Foot, 0.115, 0.008, 0.008, 0, 0.0 + i * 0.025, 0.095, COL.strap); // laces
  }
  // ---- neck and head
  cap('Neck', 0.052, 0.05, 0, 0.04, 0, COL.mask);
  if (R) {
    el('Head', 0.088, 0.105, 0.095, 0, 0.1, 0, COL.mask);
    el('Head', 0.14, 0.15, 0.14, 0, 0.115, -0.02, COL.hood);                                    // hood
    bx('Head', 0.16, 0.12, 0.05, 0, 0.06, 0.1, COL.mask);                                       // face wrap
    bx('Head', 0.13, 0.02, 0.02, 0, 0.115, 0.125, 0xff0303, 1);                                 // slit visor
  } else {
    el('Head', 0.088, 0.108, 0.098, 0, 0.1, 0, COL.mask);                                        // balaclava
    const hr = G ? 0.142 : 0.128;
    push('Head', new THREE.SphereGeometry(hr, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), 0, 0.13, -0.008, COL.helmet); // helmet shell
    push('Head', new THREE.TorusGeometry(hr * 0.98, 0.012, 6, 24), 0, 0.125, -0.008, COL.armour, 0, Math.PI / 2);      // rim
    for (const sx of [-1, 1]) { cyl('Head', 0.045, 0.04, sx * hr * 0.92, 0.1, 0.0, COL.armour, 0, Math.PI / 2); bx('Head', 0.012, 0.03, 0.1, sx * hr * 0.98, 0.17, 0.0, COL.strap); } // ear cups, rails
    bx('Head', 0.045, 0.04, 0.03, 0, 0.215, hr * 0.85, COL.strap);                              // NVG mount
    if (G) {
      bx('Head', 0.17, 0.055, 0.03, 0, 0.115, 0.125, 0xff0303, 1);                              // full visor band
      bx('Head', 0.19, 0.1, 0.06, 0, 0.05, 0.1, COL.armour);                                    // jaw guard
    } else {
      bx('Head', 0.15, 0.05, 0.03, 0, 0.115, 0.095, COL.mask);                                  // goggle frame
      for (const sx of [-1, 1]) el('Head', 0.032, 0.022, 0.012, sx * 0.037, 0.115, 0.112, 0xff0303, 1); // red lenses
      el('Head', 0.07, 0.05, 0.055, 0, 0.045, 0.07, COL.mask);                                  // mask
      cyl('Head', 0.022, 0.03, 0, 0.04, 0.125, COL.armour, Math.PI / 2);                        // filter
    }
  }
  // flatten into one rigid-skinned geometry
  const geos: THREE.BufferGeometry[] = [];
  for (const p of P) {
    const bone = bones.get(p.bone)!;
    const g = p.g.toNonIndexed().applyMatrix4(bone.matrixWorld);
    const n = g.attributes.position.count;
    const c = new THREE.Color(p.color);
    const col = new Float32Array(n * 3), glow = new Float32Array(n), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    const idx = BONES.indexOf(p.bone);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; glow[i] = p.glow; si[i * 4] = idx; sw[i * 4] = 1; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('glow', new THREE.BufferAttribute(glow, 1));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    g.deleteAttribute('uv');
    geos.push(g);
  }
  return mergeGeometries(geos, false)!;
}

/** Adds a per-vertex "glow" attribute to a standard material (red visors and sensors). */
export function withGlow<T extends THREE.MeshStandardMaterial>(m: T, strength = 3.5): T {
  m.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uFlash = { value: 0 };
    shader.uniforms.uTell = { value: 0 };
    m.userData.shader = shader;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uFlash;\nuniform float uTell;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vGlow * (${strength.toFixed(2)} + uTell * 7.0) + vec3(uFlash);
float gdRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
totalEmissiveRadiance += vec3(0.62, 0.7, 0.8) * gdRim * 0.22; // cool rim light: separates dark armour from the background`);
  };
  m.customProgramCacheKey = () => `glow${strength}`;
  return m;
}

/** Hit flash: briefly brightens the whole body (works once the shader compiled). */
export function setFlash(m: THREE.Material, v: number): void {
  const sh = m.userData.shader as { uniforms: { uFlash: { value: number } } } | undefined;
  if (sh) sh.uniforms.uFlash.value = v;
}

/** Attack tell: makes visors / sensors flare (0..1). */
export function setTell(m: THREE.Material, v: number): void {
  const sh = m.userData.shader as { uniforms: { uTell: { value: number } } } | undefined;
  if (sh) sh.uniforms.uTell.value = v;
}

// ------------------------------------------------------------------ rig factory

const geoCache = new Map<SoldierType, THREE.BufferGeometry>();
let rifleGeo: THREE.BufferGeometry | null = null;
let shotgunGeo: THREE.BufferGeometry | null = null;
let lmgGeo: THREE.BufferGeometry | null = null;

function makeBones(scale: number): { root: THREE.Bone; map: Map<BoneName, THREE.Bone>; list: THREE.Bone[] } {
  const map = new Map<BoneName, THREE.Bone>();
  const list: THREE.Bone[] = [];
  for (const n of BONES) {
    const b = new THREE.Bone();
    b.name = n;
    const o = OFFSET[n];
    b.position.set(o[0] * scale, o[1] * scale, o[2] * scale);
    map.set(n, b);
    list.push(b);
    const p = PARENT[n];
    if (p) map.get(p)!.add(b);
  }
  return { root: map.get('Hips')!, map, list };
}

export interface SoldierRig {
  mesh: THREE.SkinnedMesh;
  bones: Map<BoneName, THREE.Bone>;
  weapon: THREE.Mesh;
  muzzle: THREE.Object3D;
  material: THREE.MeshStandardMaterial;
  scale: number;
  /** Clip scale and hip height for this body (the GLB body is scaled as a whole, so its clips are not). */
  clipScale: number;
  hipY: number;
  /** 'model' = the imported GLB soldier, 'procedural' = the code-built fallback. */
  source: 'model' | 'procedural';
}

const clipCache = new Map<string, Record<string, THREE.AnimationClip>>();
/** Shared code-built clips for a rig (one set per body proportion). */
export function clipsFor(rig: SoldierRig): Record<string, THREE.AnimationClip> {
  const key = `${rig.clipScale.toFixed(3)}:${rig.hipY.toFixed(3)}`;
  let c = clipCache.get(key);
  if (!c) { c = soldierClips(rig.clipScale, rig.hipY); clipCache.set(key, c); }
  return c;
}
const mocapCache = new Map<string, MocapSet>();
/** Motion-captured walk / fire / kneel / death retargeted to this body (see mocap.ts), shared per proportion. */
export function mocapFor(rig: SoldierRig): MocapSet {
  const key = `${rig.source}:${rig.clipScale.toFixed(3)}:${rig.hipY.toFixed(3)}`;
  let c = mocapCache.get(key);
  if (!c) { c = buildMocap(rig); mocapCache.set(key, c); }
  return c;
}

const baseMat = withGlow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.25 }), 1.6);
const gunMat = withGlow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 }));

// soft contact shadow under the feet (cheap: one textured quad, no extra shadow-map cost)
let blobMat: THREE.MeshBasicMaterial | null = null;
const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
export function contactShadow(size: number, opacity = 0.55): THREE.Mesh {
  if (!blobMat) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d')!;
    const gr = x.createRadialGradient(32, 32, 2, 32, 32, 31);
    gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    blobMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  const m = new THREE.Mesh(blobGeo, blobMat.clone());
  (m.material as THREE.MeshBasicMaterial).opacity = opacity;
  m.scale.setScalar(size);
  m.position.y = 0.02;
  m.renderOrder = 1;
  m.name = 'contactShadow';
  return m;
}

export function createSoldierRig(type: SoldierType, shadows: boolean, procedural = false): SoldierRig {
  const scale = SOLDIER_HEIGHT[type] / 1.8;
  const glb = procedural ? null : model('soldier');
  if (glb) { const r = modelRig(type, shadows, glb, scale); if (r) return r; }
  const { root, map, list } = makeBones(scale);
  root.updateMatrixWorld(true);
  let geo = geoCache.get(type);
  if (!geo) { geo = geometryFor(type, map); geoCache.set(type, geo); }
  const material = baseMat.clone() as THREE.MeshStandardMaterial;
  withGlow(material, 1.6);
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.add(root);
  mesh.bind(new THREE.Skeleton(list));
  mesh.castShadow = shadows;
  mesh.frustumCulled = false;
  // weapon in the right hand
  const { weapon, muzzle } = makeGun(type, shadows);
  map.get('RightHand')!.add(weapon);
  mesh.add(contactShadow(type === 'gunner' ? 1.25 : 1.0));
  return { mesh, bones: map, weapon, muzzle, material, scale, clipScale: scale, hipY: OFFSET.Hips[1] * scale, source: 'procedural' };
}

// ------------------------------------------------------------------ imported GLB soldier

/** Per-type look on the shared GLB body: the rusher darker, the gunner olive and bigger. */
const MODEL_TINT: Record<SoldierType, number> = { trooper: 0xffffff, rusher: 0x9a9590, gunner: 0xc7cbb4 };

/** Textured PBR material with the same hit flash / attack tell / rim light hooks as the procedural body. */
function withFlashPBR<T extends THREE.MeshStandardMaterial>(m: T): T {
  m.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uFlash = { value: 0 };
    shader.uniforms.uTell = { value: 0 };
    m.userData.shader = shader;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uFlash;\nuniform float uTell;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
float gdRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
totalEmissiveRadiance += vec3(uFlash) + vec3(0.62, 0.7, 0.8) * gdRim * 0.18 + vec3(1.0, 0.06, 0.03) * uTell * (0.25 + gdRim * 1.6);`);
  };
  m.customProgramCacheKey = () => 'soldierPBR';
  return m;
}

const modelMats = new Map<SoldierType, THREE.MeshStandardMaterial>();
function modelRig(type: SoldierType, shadows: boolean, glb: GLTF, scale: number): SoldierRig | null {
  let src: THREE.SkinnedMesh | null = null;
  glb.scene.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh && !src) src = o as THREE.SkinnedMesh; });
  if (!src) return null;
  const tpl = src as THREE.SkinnedMesh;
  // a fresh skeleton with the game's bone names; rest offsets and bind matrices from the file
  const byName = new Map(tpl.skeleton.bones.map((b, i) => [b.name, i] as const));
  const map = new Map<BoneName, THREE.Bone>();
  const list: THREE.Bone[] = [];
  const inverses: THREE.Matrix4[] = [];
  for (const n of BONES) {
    const i = byName.get(n);
    if (i === undefined) return null;
    const b = new THREE.Bone();
    b.name = n;
    b.position.copy(tpl.skeleton.bones[i].position);
    map.set(n, b); list.push(b); inverses.push(tpl.skeleton.boneInverses[i].clone());
    const p = PARENT[n];
    if (p) map.get(p)!.add(b);
  }
  let base = modelMats.get(type);
  if (!base) {
    base = (tpl.material as THREE.MeshStandardMaterial).clone();
    base.color.setHex(MODEL_TINT[type]);
    base.side = THREE.FrontSide;
    modelMats.set(type, base);
  }
  const material = withFlashPBR(base.clone());
  const mesh = new THREE.SkinnedMesh(tpl.geometry, material);
  const root = map.get('Hips')!;
  mesh.add(root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(list, inverses), new THREE.Matrix4());
  mesh.scale.setScalar(scale);
  mesh.castShadow = shadows;
  mesh.frustumCulled = false;
  const { weapon, muzzle } = makeGun(type, shadows);
  map.get('RightHand')!.add(weapon);
  mesh.add(contactShadow(1.05));
  return { mesh, bones: map, weapon, muzzle, material, scale, clipScale: 1, hipY: root.position.y, source: 'model' };
}

const emptyGeo = new THREE.BufferGeometry();
/**
 * The gun in the right hand: the imported AK-47 (TROOPER) and pump shotgun (RUSHER) when the
 * models are loaded, the code-built silhouettes otherwise (and for the GUNNER's LMG). The weapon
 * node stays a Mesh (aim code moves it, death fades it); with a GLB it draws nothing itself.
 */
function makeGun(type: SoldierType, shadows: boolean): { weapon: THREE.Mesh; muzzle: THREE.Object3D } {
  const muzzle = new THREE.Object3D();
  const glb = type === 'gunner' ? null : enemyGun(type === 'rusher' ? 'shotgun' : 'rifle', shadows);
  if (glb) {
    const weapon = new THREE.Mesh(emptyGeo, gunMat);
    weapon.add(glb.gun);
    muzzle.position.set(...glb.muzzle);
    weapon.add(muzzle);
    return { weapon, muzzle };
  }
  const wGeo = type === 'rusher' ? (shotgunGeo ??= gunGeometry('shotgun')) : type === 'gunner' ? (lmgGeo ??= gunGeometry('lmg')) : (rifleGeo ??= gunGeometry('rifle'));
  const weapon = new THREE.Mesh(wGeo, gunMat);
  weapon.castShadow = shadows;
  muzzle.position.set(0, 0.03, type === 'gunner' ? 0.82 : type === 'rusher' ? 0.62 : 0.7);
  weapon.add(muzzle);
  return { weapon, muzzle };
}

/** Enemy weapons (rifle = the VX-9 silhouette, also the player's carbine), pointing along +Z. */
function gunGeometry(kind: 'rifle' | 'shotgun' | 'lmg'): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const b = (w: number, h: number, d: number, x: number, y: number, z: number, color: number, glow = 0) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.translate(x, y, z);
    const n = g.attributes.position.count, c = new THREE.Color(color);
    const col = new Float32Array(n * 3), gl = new Float32Array(n);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; gl[i] = glow; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('glow', new THREE.BufferAttribute(gl, 1));
    g.deleteAttribute('uv');
    parts.push(g);
  };
  if (kind === 'rifle') {
    b(0.04, 0.06, 0.24, 0, 0.03, 0.1, 0x8a7856); b(0.045, 0.05, 0.3, 0, 0.06, 0.32, 0x2c2e30);
    b(0.02, 0.02, 0.2, 0, 0.06, 0.55, 0x2c2e30); b(0.03, 0.11, 0.05, 0, -0.06, 0.18, 0x1d1e1f);
    b(0.045, 0.07, 0.2, 0, 0.03, -0.1, 0x8a7856); b(0.03, 0.04, 0.06, 0, 0.11, 0.12, 0x1d1e1f);
  } else if (kind === 'shotgun') {
    b(0.045, 0.07, 0.22, 0, 0.04, 0.08, 0x2c2e30); b(0.025, 0.025, 0.42, 0, 0.065, 0.38, 0x34373a);
    b(0.05, 0.05, 0.16, 0, 0.03, 0.36, 0x1d1e1f); b(0.04, 0.1, 0.18, 0, 0.0, -0.1, 0x1d1e1f);
  } else {
    b(0.08, 0.1, 0.36, 0, 0.04, 0.12, 0x2c2e30); b(0.03, 0.03, 0.45, 0, 0.06, 0.55, 0x34373a);
    b(0.1, 0.14, 0.12, 0.06, -0.06, 0.08, 0x3d4232); b(0.05, 0.08, 0.24, 0, 0.03, -0.16, 0x1d1e1f);
    b(0.012, 0.012, 0.012, 0, 0.12, 0.7, 0xff0303, 1); // laser emitter
  }
  return mergeGeometries(parts, false)!;
}

// ------------------------------------------------------------------ clips

type Pose = Partial<Record<BoneName, [number, number, number]>>;

function makeClipBase(name: string, duration: number, fps: number, fn: (t: number) => { pose: Pose; hipY?: number; hipZ?: number }, scale: number, hipBase = OFFSET.Hips[1] * scale): THREE.AnimationClip {
  const n = Math.max(2, Math.round(duration * fps) + 1);
  const times: number[] = [];
  const quats = new Map<BoneName, number[]>();
  const hip: number[] = [];
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * duration;
    times.push(t);
    const { pose, hipY = 0, hipZ = 0 } = fn(t);
    for (const b of BONES) {
      const r = pose[b] ?? [0, 0, 0];
      e.set(r[0], r[1], r[2], 'YXZ');
      q.setFromEuler(e);
      let arr = quats.get(b);
      if (!arr) { arr = []; quats.set(b, arr); }
      arr.push(q.x, q.y, q.z, q.w);
    }
    hip.push(0, hipBase + hipY * scale, hipZ * scale);
  }
  const tracks: THREE.KeyframeTrack[] = [new THREE.VectorKeyframeTrack('Hips.position', times, hip)];
  for (const [b, arr] of quats) tracks.push(new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, times, arr));
  return new THREE.AnimationClip(name, duration, tracks);
}

/** Arms holding a long gun at the shoulder; "low" for running. */
function armsAim(low = 0, breathe = 0): Pose {
  return {
    RightArm: [-0.85 + low * 0.5, 0.1, 0.25 - low * 0.1],
    RightForeArm: [-1.25 - low * 0.2 + breathe, 0, 0],
    RightHand: [0.6 - low * 0.2, 0, 0],
    LeftArm: [-1.25 + low * 0.45, -0.15, -0.55],
    LeftForeArm: [-0.55 - low * 0.2, 0, 0],
    LeftHand: [0.2, 0, 0],
  };
}

function legs(phase: number, amp: number, knee: number, side = 0): Pose {
  const s = Math.sin(phase), c = Math.cos(phase);
  return {
    LeftUpLeg: [-s * amp * (1 - Math.abs(side)), 0, side * s * amp * 0.8],
    RightUpLeg: [s * amp * (1 - Math.abs(side)), 0, side * -s * amp * 0.8],
    LeftLeg: [Math.max(0, c) * knee, 0, 0],
    RightLeg: [Math.max(0, -c) * knee, 0, 0],
    LeftFoot: [s * amp * 0.3, 0, 0],
    RightFoot: [-s * amp * 0.3, 0, 0],
  };
}

const merge = (...ps: Pose[]): Pose => Object.assign({}, ...ps);

export function soldierClips(scale: number, hipBase = OFFSET.Hips[1] * scale): Record<string, THREE.AnimationClip> {
  const makeClip = (name: string, d: number, fps: number, fn: (t: number) => { pose: Pose; hipY?: number; hipZ?: number }, sc: number) => makeClipBase(name, d, fps, fn, sc, hipBase);
  const T = Math.PI * 2;
  const clips: Record<string, THREE.AnimationClip> = {};
  const add = (c: THREE.AnimationClip) => { clips[c.name] = c; };
  add(makeClip('aim_idle', 2.4, 20, t => ({ pose: merge(armsAim(0, Math.sin((t / 2.4) * T) * 0.03), { Spine1: [Math.sin((t / 2.4) * T) * 0.02, 0, 0], LeftUpLeg: [-0.1, 0, 0.05], RightUpLeg: [0.15, 0, -0.05], LeftLeg: [0.15, 0, 0], RightLeg: [0.1, 0, 0] }), hipY: -0.02 }), scale));
  add(makeClip('advance_fire', 0.9, 24, t => { const p = (t / 0.9) * T; return { pose: merge(armsAim(), legs(p, 0.45, 0.7), { Spine: [0.08, 0, 0] }), hipY: -0.03 - Math.abs(Math.sin(p)) * 0.025 }; }, scale));
  add(makeClip('retreat_fire', 1.0, 24, t => { const p = -(t / 1.0) * T; return { pose: merge(armsAim(), legs(p, 0.38, 0.6), { Spine: [-0.04, 0, 0] }), hipY: -0.03 - Math.abs(Math.sin(p)) * 0.02 }; }, scale));
  for (const [name, sgn] of [['strafe_l', 1], ['strafe_r', -1]] as const) {
    add(makeClip(name, 0.8, 24, t => { const p = (t / 0.8) * T; return { pose: merge(armsAim(), legs(p, 0.35, 0.45, sgn), { Hips: [0, sgn * 0.15, 0], Spine1: [0, -sgn * 0.15, 0] }), hipY: -0.04 - Math.abs(Math.sin(p)) * 0.02 }; }, scale));
  }
  add(makeClip('run', 0.66, 24, t => { const p = (t / 0.66) * T; return { pose: merge(armsAim(1), legs(p, 0.85, 1.4), { Spine: [0.28, 0, 0], Spine1: [0.08, Math.sin(p) * 0.12, 0] }), hipY: -0.04 - Math.abs(Math.cos(p)) * 0.06 }; }, scale));
  add(makeClip('crouch_move', 1.0, 24, t => { const p = (t / 1.0) * T; const l = legs(p, 0.35, 0.4); return { pose: merge(armsAim(), l, { LeftUpLeg: [-1.1 + (l.LeftUpLeg![0]), 0, 0], RightUpLeg: [-1.1 + (l.RightUpLeg![0]), 0, 0], LeftLeg: [1.7, 0, 0], RightLeg: [1.7, 0, 0], LeftFoot: [-0.5, 0, 0], RightFoot: [-0.5, 0, 0], Spine: [0.35, 0, 0] }), hipY: -0.38 }; }, scale));
  add(makeClip('crouch_idle', 2.0, 12, t => ({ pose: merge(armsAim(0.3, Math.sin(t * 3) * 0.02), { LeftUpLeg: [-1.2, 0, 0.1], RightUpLeg: [-0.6, 0, -0.1], LeftLeg: [1.9, 0, 0], RightLeg: [1.5, 0, 0], LeftFoot: [-0.6, 0, 0], RightFoot: [0.3, 0, 0], Spine: [0.3, 0, 0] }), hipY: -0.42 }), scale));
  add(makeClip('hit', 0.4, 30, t => { const k = Math.sin(Math.min(1, t / 0.4) * Math.PI); return { pose: merge(armsAim(0.3 * k), { Spine: [-0.35 * k, 0.2 * k, 0], Spine1: [-0.25 * k, 0, 0.1 * k], Head: [-0.4 * k, 0, 0] }), hipZ: -0.06 * k }; }, scale));
  add(makeClip('death_a', 1.0, 30, t => { const k = Math.min(1, t / 0.75); const e = k * k * (3 - 2 * k); return { pose: { Hips: [-1.45 * e, 0, 0], Spine: [-0.3 * e, 0, 0], Head: [-0.5 * e, 0, 0], LeftArm: [-0.3, 0, 1.0 * e], RightArm: [-0.4, 0, -1.2 * e], LeftUpLeg: [-0.6 * e, 0, 0], RightUpLeg: [-0.2 * e, 0, 0], LeftLeg: [0.9 * e, 0, 0], RightLeg: [0.4 * e, 0, 0] }, hipY: -0.82 * e, hipZ: -0.35 * e }; }, scale));
  add(makeClip('death_b', 1.1, 30, t => { const k = Math.min(1, t / 0.85); const e = k * k * (3 - 2 * k); const knees = Math.min(1, k * 1.8); return { pose: { Hips: [1.35 * Math.max(0, e - 0.3) / 0.7, 0.3 * e, 0], Spine: [0.4 * e, 0, 0], Head: [0.3 * e, 0, 0], LeftArm: [-1.2 * e, 0, 0.3], RightArm: [-0.9 * e, 0, -0.3], LeftUpLeg: [-1.3 * knees, 0, 0], RightUpLeg: [-1.1 * knees, 0, 0], LeftLeg: [2.0 * knees * (1 - e * 0.6), 0, 0], RightLeg: [1.8 * knees * (1 - e * 0.6), 0, 0] }, hipY: -0.55 * knees - 0.3 * e, hipZ: 0.4 * e }; }, scale));
  add(makeClip('death_blast', 1.0, 30, t => { const k = Math.min(1, t / 0.6); return { pose: { Hips: [-1.5 * k - 0.6 * Math.sin(k * Math.PI), 0.6 * k, 0.4 * k], Spine: [-0.5 * k, 0, 0], Head: [-0.6 * k, 0, 0], LeftArm: [-2.6 * k, 0, 0.8 * k], RightArm: [-2.4 * k, 0, -0.9 * k], LeftUpLeg: [-1.0 * k, 0, 0.3], RightUpLeg: [-0.5 * k, 0, -0.3], LeftLeg: [0.6 * k, 0, 0], RightLeg: [1.0 * k, 0, 0] }, hipY: -0.82 * k + Math.sin(k * Math.PI) * 0.4 }; }, scale));
  return clips;
}
