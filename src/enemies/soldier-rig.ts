// Soldier rig: a real THREE.Skeleton (Mixamo-style bone names, the names a Higgsfield rig
// carries) with a rigid-skinned body built from primitives, one SkinnedMesh per soldier
// (one draw call), and code-authored AnimationClips played through an AnimationMixer.
// Bodies follow the reference sheets: matte charcoal armour, red visor, chest rig (TROOPER),
// hood and slit visor (RUSHER), shoulder plates and ammo backpack (GUNNER).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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

const COL = { armour: 0x2a2c2f, armourHi: 0x34373a, cloth: 0x1f2124, strap: 0x17181a, boot: 0x1a1a1b, glove: 0x232426, hood: 0x1c1d1f, pack: 0x25272a };

// ------------------------------------------------------------------ geometry

interface Part { bone: BoneName; g: THREE.BufferGeometry; color: number; glow: number }

function geometryFor(type: SoldierType, bones: Map<BoneName, THREE.Bone>): THREE.BufferGeometry {
  const P: Part[] = [];
  const bx = (bone: BoneName, w: number, h: number, d: number, x: number, y: number, z: number, color: number, glow = 0, rx = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    P.push({ bone, g, color, glow });
  };
  const sp = (bone: BoneName, r: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, color: number) => {
    const g = new THREE.SphereGeometry(r, 10, 8);
    g.scale(sx, sy, sz); g.translate(x, y, z);
    P.push({ bone, g, color, glow: 0 });
  };
  const wide = type === 'gunner' ? 1.22 : type === 'rusher' ? 0.9 : 1;
  const limb = type === 'gunner' ? 1.18 : type === 'rusher' ? 0.92 : 1;
  // pelvis, belt, pouches
  bx('Hips', 0.34 * wide, 0.2, 0.22, 0, -0.03, 0, COL.cloth);
  bx('Hips', 0.36 * wide, 0.05, 0.24, 0, 0.06, 0, COL.strap);
  for (const sx of [-1, 1]) bx('Hips', 0.07, 0.09, 0.06, sx * 0.13 * wide, 0.0, 0.12, COL.pack);
  // torso
  bx('Spine', 0.3 * wide, 0.18, 0.2, 0, 0.08, 0, COL.cloth);
  bx('Spine1', 0.4 * wide, 0.3, 0.26, 0, 0.12, 0, COL.armour);
  bx('Spine1', 0.3 * wide, 0.2, 0.04, 0, 0.14, 0.14, COL.armourHi);
  if (type === 'trooper') { for (let i = -2; i <= 2; i++) bx('Spine1', 0.065, 0.1, 0.06, i * 0.07, 0.0, 0.16, COL.pack); }
  if (type === 'rusher') { bx('Spine1', 0.24, 0.2, 0.05, 0, 0.1, 0.15, COL.strap); bx('Spine1', 0.06, 0.015, 0.01, 0, 0.21, 0.18, 0xff2020, 1); }
  if (type === 'gunner') {
    bx('Spine1', 0.36, 0.42, 0.2, 0, 0.12, -0.22, COL.pack);                 // ammo backpack
    bx('Spine1', 0.42, 0.12, 0.3, 0, 0.27, 0.0, COL.armourHi);              // collar
    bx('Spine1', 0.32, 0.12, 0.06, 0, -0.04, 0.16, COL.armour);             // abdomen plate
  }
  // shoulders
  for (const s of ['LeftArm', 'RightArm'] as const) {
    sp(s, 0.085 * limb * (type === 'gunner' ? 1.35 : 1), 1.1, 0.8, 1.1, 0, -0.02, 0, type === 'rusher' ? COL.cloth : COL.armourHi);
    bx(s, 0.11 * limb, 0.28, 0.11 * limb, 0, -0.15, 0, COL.cloth);
    if (type === 'gunner') bx(s, 0.17, 0.12, 0.17, 0, -0.04, 0, COL.armour);
  }
  for (const s of ['LeftForeArm', 'RightForeArm'] as const) { bx(s, 0.095 * limb, 0.25, 0.095 * limb, 0, -0.125, 0, COL.cloth); bx(s, 0.1 * limb, 0.12, 0.1 * limb, 0, -0.1, 0, COL.armour); }
  for (const s of ['LeftHand', 'RightHand'] as const) bx(s, 0.08, 0.1, 0.06, 0, -0.05, 0, COL.glove);
  // legs
  for (const s of ['LeftUpLeg', 'RightUpLeg'] as const) { bx(s, 0.15 * limb, 0.44, 0.16 * limb, 0, -0.22, 0, COL.cloth); bx(s, 0.07, 0.1, 0.05, (s === 'LeftUpLeg' ? 1 : -1) * 0.08, -0.18, 0.04, COL.pack); }
  for (const s of ['LeftLeg', 'RightLeg'] as const) { bx(s, 0.12 * limb, 0.44, 0.13 * limb, 0, -0.22, 0, COL.cloth); bx(s, 0.13 * limb, 0.13, 0.08, 0, -0.03, 0.06, COL.armourHi); bx(s, 0.13 * limb, 0.2, 0.05, 0, -0.3, 0.06, COL.armour); }
  for (const s of ['LeftFoot', 'RightFoot'] as const) bx(s, 0.12, 0.1, 0.27, 0, -0.04, 0.06, COL.boot);
  // neck + head
  bx('Neck', 0.11, 0.1, 0.11, 0, 0.04, 0, COL.cloth);
  if (type === 'rusher') {
    sp('Head', 0.14, 1.05, 1.18, 1.1, 0, 0.1, -0.015, COL.hood);              // hood
    bx('Head', 0.17, 0.13, 0.06, 0, 0.04, 0.115, COL.strap);                   // face mask
    bx('Head', 0.18, 0.022, 0.03, 0, 0.1, 0.14, 0xff2a20, 1);                  // slit visor
  } else {
    sp('Head', 0.13, 1.05, 1.0, 1.1, 0, 0.11, 0, COL.armourHi);              // helmet
    bx('Head', 0.2, 0.03, 0.2, 0, 0.16, 0, COL.armour);
    bx('Head', 0.15, 0.1, 0.08, 0, 0.03, 0.1, COL.armour);                    // mask
    bx('Head', 0.19, 0.05, 0.035, 0, 0.1, 0.125, 0xff2a20, 1);                // red visor
    if (type === 'gunner') { bx('Head', 0.26, 0.06, 0.26, 0, 0.05, -0.02, COL.armour); }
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
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vGlow * (${strength.toFixed(2)} + uTell * 7.0) + vec3(uFlash);`);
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
}

const baseMat = withGlow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.25 }));
const gunMat = withGlow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 }));

export function createSoldierRig(type: SoldierType, shadows: boolean): SoldierRig {
  const scale = SOLDIER_HEIGHT[type] / 1.8;
  const { root, map, list } = makeBones(scale);
  root.updateMatrixWorld(true);
  let geo = geoCache.get(type);
  if (!geo) { geo = geometryFor(type, map); geoCache.set(type, geo); }
  const material = baseMat.clone() as THREE.MeshStandardMaterial;
  withGlow(material);
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.add(root);
  mesh.bind(new THREE.Skeleton(list));
  mesh.castShadow = shadows;
  mesh.frustumCulled = false;
  // weapon in the right hand
  const wGeo = type === 'rusher' ? (shotgunGeo ??= gunGeometry('shotgun')) : type === 'gunner' ? (lmgGeo ??= gunGeometry('lmg')) : (rifleGeo ??= gunGeometry('rifle'));
  const weapon = new THREE.Mesh(wGeo, gunMat);
  weapon.castShadow = shadows;
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.03, type === 'gunner' ? 0.82 : type === 'rusher' ? 0.62 : 0.7);
  weapon.add(muzzle);
  map.get('RightHand')!.add(weapon);
  return { mesh, bones: map, weapon, muzzle, material, scale };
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
    b(0.012, 0.012, 0.012, 0, 0.12, 0.7, 0xff2020, 1); // laser emitter
  }
  return mergeGeometries(parts, false)!;
}

// ------------------------------------------------------------------ clips

type Pose = Partial<Record<BoneName, [number, number, number]>>;

function makeClip(name: string, duration: number, fps: number, fn: (t: number) => { pose: Pose; hipY?: number; hipZ?: number }, scale: number): THREE.AnimationClip {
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
    hip.push(0, OFFSET.Hips[1] * scale + hipY * scale, hipZ * scale);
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

export function soldierClips(scale: number): Record<string, THREE.AnimationClip> {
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
