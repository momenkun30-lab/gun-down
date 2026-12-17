// Motion-captured soldier clips (Mixamo: Rifle Walk, Firing Rifle, Rifle Crouch Walk To Kneel,
// Death From Right), retargeted at load time onto whichever soldier rig is in use (the imported
// GLB soldier or the code-built fallback; both have 17 bones with identity rest rotations).
//
// The asset holds world-space bone rotations per frame plus the bind pose (see
// tools/asset-pipeline/mocap-extract). Retargeting, per target bone b:
//   world(t) = srcWorld(t) * inverse(srcBind) * align
// where `align` swings the target's rest bone onto the source's rest bone (the source is in
// T-pose, the targets stand with their arms down), and leaf bones (hands, feet, head) keep
// their parent's alignment. Local rotations follow from the target hierarchy.
//
// Root motion: walking and kneeling are made in place (the AI moves the soldier), the death
// keeps its fall. Grounding: every frame the body is lowered or raised until the lowest joint
// sphere (ankles, knees, hips, spine, head, hands) touches the floor: no floating, no sinking.
import * as THREE from 'three';
import data from '../assets/anim/soldier-mocap.json';
import type { BoneName, SoldierRig } from './soldier-rig';

interface SrcClip { fps: number; frames: number; q: Record<string, number[]>; hip: number[] }
interface SrcData { bind: Record<string, { q: number[]; p: number[] }>; clips: Record<string, SrcClip> }
const SRC = data as unknown as SrcData;

/** Target bone → source bone whose motion it takes. */
const FROM: Record<BoneName, string> = {
  Hips: 'Hips', Spine: 'Spine1', Spine1: 'Spine2', Neck: 'Neck', Head: 'Head',
  LeftArm: 'LeftArm', LeftForeArm: 'LeftForeArm', LeftHand: 'LeftHand',
  RightArm: 'RightArm', RightForeArm: 'RightForeArm', RightHand: 'RightHand',
  LeftUpLeg: 'LeftUpLeg', LeftLeg: 'LeftLeg', LeftFoot: 'LeftFoot',
  RightUpLeg: 'RightUpLeg', RightLeg: 'RightLeg', RightFoot: 'RightFoot',
};
/** Rest-pose alignment: [target child, source from, source to]; null = keep the parent's alignment. */
const ALIGN: Record<BoneName, [BoneName, string, string] | null> = {
  Hips: ['Spine1', 'Hips', 'Spine2'], Spine: ['Spine1', 'Spine1', 'Spine2'], Spine1: ['Neck', 'Spine2', 'Neck'],
  Neck: ['Head', 'Neck', 'Head'], Head: null,
  LeftArm: ['LeftForeArm', 'LeftArm', 'LeftForeArm'], LeftForeArm: ['LeftHand', 'LeftForeArm', 'LeftHand'], LeftHand: null,
  RightArm: ['RightForeArm', 'RightArm', 'RightForeArm'], RightForeArm: ['RightHand', 'RightForeArm', 'RightHand'], RightHand: null,
  LeftUpLeg: ['LeftLeg', 'LeftUpLeg', 'LeftLeg'], LeftLeg: ['LeftFoot', 'LeftLeg', 'LeftFoot'], LeftFoot: null,
  RightUpLeg: ['RightLeg', 'RightUpLeg', 'RightLeg'], RightLeg: ['RightFoot', 'RightLeg', 'RightFoot'], RightFoot: null,
};
/** Joint radius (metres on a 1.8 m soldier) for grounding: the joint sphere may touch, not cross, the floor. */
const RADIUS: Partial<Record<BoneName, number>> = {
  Hips: 0.13, Spine: 0.14, Spine1: 0.14, Neck: 0.09, Head: 0.11,
  LeftArm: 0.08, RightArm: 0.08, LeftForeArm: 0.05, RightForeArm: 0.05, LeftHand: 0.045, RightHand: 0.045,
  LeftUpLeg: 0.1, RightUpLeg: 0.1, LeftLeg: 0.065, RightLeg: 0.065,
};

export type MocapClip = 'mo_walk' | 'mo_fire' | 'mo_aim' | 'mo_kneel' | 'mo_death' | 'mo_kneel_low' | 'mo_upper_fire' | 'mo_upper_aim';
/** Bones driven by the upper-body layers (kneeling soldiers aim and fire with the captured firing arms). */
const UPPER = new Set(['Spine', 'Spine1', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand']);
const layer = (c: THREE.AnimationClip, name: string, upper: boolean) =>
  new THREE.AnimationClip(name, c.duration, c.tracks.filter(t => UPPER.has(t.name.split('.')[0]) === upper).map(t => t.clone()));

export interface MocapSet {
  clips: Record<MocapClip, THREE.AnimationClip>;
  /** Walking speed of mo_walk at timeScale 1, in the rig's units per second (before mesh scale). */
  walkSpeed: number;
}

const v3 = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);

export function buildMocap(rig: SoldierRig): MocapSet {
  const order = [...rig.bones.keys()] as BoneName[]; // parents come before children
  const parent = new Map<BoneName, BoneName | null>();
  for (const n of order) { const p = rig.bones.get(n)!.parent; parent.set(n, p && (p as THREE.Bone).isBone ? (p.name as BoneName) : null); }
  const offset = new Map<BoneName, THREE.Vector3>(order.map(n => [n, rig.bones.get(n)!.position.clone()]));
  // target rest world positions (identity rest rotations: just add the offsets)
  const restW = new Map<BoneName, THREE.Vector3>();
  for (const n of order) { const p = parent.get(n); restW.set(n, p ? restW.get(p)!.clone().add(offset.get(n)!) : offset.get(n)!.clone()); }
  const bindP = (n: string) => v3(SRC.bind[n].p);
  const bindQinv = new Map<BoneName, THREE.Quaternion>(order.map(n => { const q = SRC.bind[FROM[n]].q; return [n, new THREE.Quaternion(q[0], q[1], q[2], q[3]).invert()]; }));
  // rest alignment (world): swing the target bone onto the source bone direction
  const align = new Map<BoneName, THREE.Quaternion>();
  for (const n of order) {
    const a = ALIGN[n];
    if (!a) { align.set(n, align.get(parent.get(n)!)!.clone()); continue; }
    const dt = restW.get(a[0])!.clone().sub(restW.get(n)!).normalize();
    const ds = bindP(a[2]).sub(bindP(a[1])).normalize();
    align.set(n, new THREE.Quaternion().setFromUnitVectors(dt, ds));
  }
  // leg length ratio (target units per source unit) for the hips translation
  const legT = offset.get('LeftLeg')!.length() + offset.get('LeftFoot')!.length();
  const legS = bindP('LeftLeg').distanceTo(bindP('LeftUpLeg')) + bindP('LeftFoot').distanceTo(bindP('LeftLeg'));
  const r = legT / legS;
  const k = legT / 0.8; // body scale vs the 1.8 m reference
  const ankleR = Math.max(0.03 * k, restW.get('LeftFoot')!.y); // rest ankle height: the standing pose touches

  const qW = new Map<BoneName, THREE.Quaternion>(order.map(n => [n, new THREE.Quaternion()]));
  const pW = new Map<BoneName, THREE.Vector3>(order.map(n => [n, new THREE.Vector3()]));
  const tq = new THREE.Quaternion(), inv = new THREE.Quaternion();

  const make = (name: string, src: SrcClip, rootMotion: 'inPlace' | 'keep', f0 = 0, f1 = src.frames): THREE.AnimationClip => {
    const n = f1 - f0;
    const times: number[] = [];
    const quats = new Map<BoneName, number[]>(order.map(b => [b, []]));
    const hipPos: number[] = [];
    const lift: number[] = [];
    const h0 = v3(src.hip.slice(f0 * 3, f0 * 3 + 3));
    for (let i = 0; i < n; i++) {
      const f = f0 + i;
      times.push(i / src.fps);
      for (const b of order) {
        const a = src.q[FROM[b]];
        tq.set(a[f * 4], a[f * 4 + 1], a[f * 4 + 2], a[f * 4 + 3]);
        qW.get(b)!.copy(tq).multiply(bindQinv.get(b)!).multiply(align.get(b)!);
      }
      for (const b of order) {
        const p = parent.get(b);
        const local = p ? inv.copy(qW.get(p)!).invert().multiply(qW.get(b)!) : tq.copy(qW.get(b)!);
        const arr = quats.get(b)!;
        // keep successive quaternions on the same hemisphere (no flips when interpolating)
        const m = arr.length;
        if (m >= 4 && arr[m - 4] * local.x + arr[m - 3] * local.y + arr[m - 2] * local.z + arr[m - 1] * local.w < 0) local.set(-local.x, -local.y, -local.z, -local.w);
        arr.push(local.x, local.y, local.z, local.w);
      }
      // hips: source translation scaled to the target's legs
      const h = v3(src.hip.slice(f * 3, f * 3 + 3));
      const hx = rootMotion === 'keep' ? (h.x - h0.x) * r : 0;
      const hz = rootMotion === 'keep' ? (h.z - h0.z) * r : 0;
      const hy = h.y * r;
      // forward kinematics on the target to find the lowest joint
      for (const b of order) {
        const p = parent.get(b);
        if (!p) pW.get(b)!.set(hx, hy, hz);
        else pW.get(b)!.copy(offset.get(b)!).applyQuaternion(qW.get(p)!).add(pW.get(p)!);
      }
      let need = -Infinity;
      for (const b of order) {
        const rad = b === 'LeftFoot' || b === 'RightFoot' ? ankleR : (RADIUS[b] ?? 0.05) * k;
        need = Math.max(need, rad - pW.get(b)!.y);
      }
      hipPos.push(hx, hy, hz);
      lift.push(need);
    }
    // light smoothing of the grounding (3 taps; wraps for loops)
    const loop = rootMotion === 'inPlace' && name !== 'mo_kneel';
    for (let i = 0; i < n; i++) {
      const a = lift[loop ? (i - 1 + n) % n : Math.max(0, i - 1)], c = lift[loop ? (i + 1) % n : Math.min(n - 1, i + 1)];
      hipPos[i * 3 + 1] += lift[i] * 0.5 + (a + c) * 0.25;
    }
    const tracks: THREE.KeyframeTrack[] = [new THREE.VectorKeyframeTrack('Hips.position', times, hipPos)];
    for (const [b, arr] of quats) tracks.push(new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, times, arr));
    return new THREE.AnimationClip(name, (n - 1) / src.fps, tracks);
  };

  const C = SRC.clips;
  const walk = C.walk;
  // forward speed of the capture (source units/s) → target units/s
  const wz0 = walk.hip[2], wz1 = walk.hip[(walk.frames - 1) * 3 + 2];
  const walkSpeed = Math.abs(wz1 - wz0) / ((walk.frames - 1) / walk.fps) * r;
  const fire = make('mo_fire', C.fire, 'inPlace'), aim = make('mo_aim', C.fire, 'inPlace', 0, 2), kneel = make('mo_kneel', C.kneel, 'inPlace');
  return {
    clips: {
      mo_walk: make('mo_walk', walk, 'inPlace'),
      mo_fire: fire,
      mo_aim: aim,
      mo_kneel: kneel,
      mo_death: make('mo_death', C.death, 'keep'),
      // kneel = drop-down legs and hips + the captured firing (or aiming) torso and arms on top
      mo_kneel_low: layer(kneel, 'mo_kneel_low', false),
      mo_upper_fire: layer(fire, 'mo_upper_fire', true),
      mo_upper_aim: layer(aim, 'mo_upper_aim', true),
    },
    walkSpeed,
  };
}
