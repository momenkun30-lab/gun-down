// Imported first-person hands (gloved, skinned GLB) fitted onto the code-built weapons.
// The procedural arm nodes (arm_r / arm_l) stay as the animation targets: every recoil, ADS,
// reload and pump track keeps driving them, and the GLB forearms ride on them. Per weapon the
// wrist is placed on the grip, the hand turned into a grip pose and every finger joint curled
// so the right hand closes on the pistol grip with the index on the trigger and the left hand
// supports the handguard / pump / fore-grip. No physics collider is involved (render only).
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { model } from '../world/models';

type V3 = [number, number, number];
type Finger = 'Thumb' | 'Index' | 'Middle' | 'Ring' | 'Pinky';

export interface HandPose {
  /** Wrist offset from the arm node origin (arm node space, metres). */
  wrist: V3;
  /** Wrist -> knuckles direction. */
  along: V3;
  /** Palm normal (the way the palm faces). */
  palm: V3;
  /** Elbow -> wrist direction (the forearm). */
  forearm: V3;
  /** Curl per joint (radians, toward the palm) for each finger; thumb as extra XYZ euler per joint. */
  curl: Partial<Record<Exclude<Finger, 'Thumb'>, V3>>;
  thumb: [V3, V3, V3];
  /** Spread of the first joint per finger (radians, + toward the index-finger side). */
  spread?: Partial<Record<Exclude<Finger, 'Thumb'>, number>>;
}

export interface WeaponHands { right: HandPose; left: HandPose; scale: number }

const HAND_SCALE = 0.42;
/** Right hand on the shared pistol grip (all three weapons use the same grip and wrist node). */
const RIGHT_GRIP: HandPose = {
  // fitted offline against the grip / receiver / trigger guard boxes (no finger inside the gun,
  // fingertips within ~1 cm of the grip's front and left faces): index straight along the frame
  // over the trigger guard, thumb on the left side of the grip head
  wrist: [0.016, 0.018, 0.022], along: [0, 0.35, -0.94], palm: [-1, 0.05, 0.0], forearm: [-0.3, 0.38, -0.88],
  curl: { Index: [0.05, 0.1, 0.05], Middle: [0.963, 1.0, 0.75], Ring: [1.05, 1.0, 0.9], Pinky: [1.3, 1.0, 0.6] },
  thumb: [[0.363, -0.6, 0.4], [0, 0, -0.15], [0, 0, -0.15]],
  spread: { Index: -0.25, Middle: 0.04, Ring: 0, Pinky: -0.12 },
};

/** Left hand cupping a round / square handguard from below, fingers up its right side, thumb on the left. */
const LEFT_HANDGUARD: HandPose = {
  wrist: [0.0, 0.056, 0.0], along: [0.45, 0.12, -0.88], palm: [0, 1, 0], forearm: [0.36, 0.44, -0.82],
  curl: { Index: [0.15, 0.8, 0.6], Middle: [0.1, 0.95, 0.8], Ring: [0.55, 0.95, 0.85], Pinky: [0.9, 1.1, 0.6] },
  thumb: [[-0.288, 0.8, -0.4], [0, 0, -0.09], [0, 0, -0.15]],
  spread: { Middle: -0.1, Ring: 0.1 },
};

/** Grip poses per weapon (arm_r / arm_l space, which is weapon space at rest). */
export const HAND_POSES = {
  carbine: {
    scale: HAND_SCALE,
    right: RIGHT_GRIP,
    left: LEFT_HANDGUARD,
  },
  shotgun: {
    scale: HAND_SCALE,
    right: RIGHT_GRIP,
    left: { ...LEFT_HANDGUARD, wrist: [0.0, 0.013, 0.0] }, // under the pump (the arm rides on the pump node)
  },
  skylance: {
    scale: HAND_SCALE,
    right: RIGHT_GRIP,
    left: {
      // vertical fore-grip: a second pistol-style grip, palm facing right, thumb over the top
      wrist: [0.007, -0.001, 0.08], along: [0, 0.35, -0.94], palm: [1, 0.05, 0], forearm: [0.3, 0.38, -0.88],
      curl: { Index: [0.75, 0.95, 0.08], Middle: [1.2, 0.78, 0.9], Ring: [1.1, 0.78, 0.95], Pinky: [1.3, 0.86, 1.0] },
      thumb: [[0.075, 0.525, 0.188], [0, 0, -0.15], [0, 0, -0.15]],
      spread: { Index: -0.2, Middle: 0.05, Pinky: -0.11 },
    },

  },
  frag: {
    scale: HAND_SCALE,
    // right hand cups the frag: palm on its right side, fingers round the front, thumb up to the spoon
    right: {
      wrist: [0.036, -0.012, 0.016], along: [-0.05, 0.95, -0.3], palm: [-1, 0.05, 0.1], forearm: [-0.3, 0.55, -0.78],
      curl: { Index: [0.9, 0.9, 0.5], Middle: [1.0, 0.9, 0.55], Ring: [1.05, 0.9, 0.55], Pinky: [1.1, 0.9, 0.5] },
      thumb: [[0.3, 0.2, 0.1], [0, 0, 0.1], [0, 0, 0.1]],
    },
    // left hand open, index crooked into a hook for the pull ring
    left: {
      wrist: [0.0, 0.0, 0.0], along: [0.6, 0.72, -0.36], palm: [0.25, -0.25, -0.93], forearm: [0.34, 0.5, -0.8],
      curl: { Index: [0.35, 0.95, 0.9], Middle: [0.9, 1.0, 0.6], Ring: [1.0, 1.0, 0.6], Pinky: [1.05, 1.0, 0.6] },
      thumb: [[0, 0.1, 0], [0, 0, 0.1], [0, 0, 0.1]],
    },
  },
} as Record<'carbine' | 'shotgun' | 'skylance' | 'bazooka' | 'lmg' | 'frag', WeaponHands>;
// the bazooka's grips sit where the Skylance's do
HAND_POSES.bazooka = HAND_POSES.skylance;
// the M249 is held like the rifle (pistol grip, left hand under the handguard)
HAND_POSES.lmg = HAND_POSES.carbine;

const v3 = (a: V3) => new THREE.Vector3(a[0], a[1], a[2]).normalize();

/** World-space-free frame: maps the GLB hand axes (+Y along, -X palm) onto the target axes. */
function handQuat(along: V3, palm: V3): THREE.Quaternion {
  const y = v3(along);
  const x = v3(palm).negate();               // hand +X is the back of the hand
  x.addScaledVector(y, -x.dot(y)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

const FINGERS: Exclude<Finger, 'Thumb'>[] = ['Index', 'Middle', 'Ring', 'Pinky'];

function poseHand(side: 'Right' | 'Left', bones: Map<string, THREE.Bone>, pose: HandPose, armNode: THREE.Object3D, scale: number): void {
  const fore = bones.get(`${side}ForeArm`)!, hand = bones.get(`${side}Hand`)!;
  // target orientations (arm node space)
  const qHand = handQuat(pose.along, pose.palm);
  const handY = new THREE.Vector3(0, 1, 0).applyQuaternion(qHand);
  const qFore = new THREE.Quaternion().setFromUnitVectors(handY, v3(pose.forearm)).multiply(qHand); // minimal wrist bend
  armNode.add(fore);
  fore.quaternion.copy(qFore);
  fore.scale.setScalar(scale);
  hand.quaternion.copy(qFore.clone().invert().multiply(qHand));
  // place the forearm so that the wrist (hand joint) lands on the arm node's origin + offset
  const handOff = hand.position.clone().multiplyScalar(scale).applyQuaternion(qFore);
  fore.position.set(pose.wrist[0], pose.wrist[1], pose.wrist[2]).sub(handOff);
  // fingers
  const e = new THREE.Euler(0, 0, 0, 'XYZ');
  for (const f of FINGERS) {
    const c = pose.curl[f] ?? [0.3, 0.3, 0.3];
    for (let j = 1; j <= 3; j++) {
      const b = bones.get(`${side}Hand${f}${j}`);
      if (!b) continue;
      e.setFromQuaternion(b.userData.bindQ as THREE.Quaternion, 'XYZ');
      e.z = c[j - 1];
      if (j === 1 && pose.spread?.[f] !== undefined) e.x += pose.spread[f]! * (side === 'Left' ? -1 : 1); // toward the index side
      b.quaternion.setFromEuler(e);
    }
  }
  for (let j = 1; j <= 3; j++) {
    const b = bones.get(`${side}HandThumb${j}`);
    if (!b) continue;
    const t = pose.thumb[j - 1];
    b.quaternion.copy(b.userData.bindQ as THREE.Quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(t[0], t[1], t[2], 'XYZ')));
  }
}

/**
 * Fits the GLB hands onto a weapon root that carries arm_r / arm_l nodes. Returns false when the
 * model is not available (the procedural arms then stay visible).
 */
export function attachGloveHands(id: keyof typeof HAND_POSES, root: THREE.Object3D): boolean {
  const glb = model('hands');
  const armR = root.getObjectByName('arm_r') ?? root.getObjectByName('hand_r'), armL = root.getObjectByName('arm_l') ?? root.getObjectByName('hand_l');
  if (!glb || !armR || !armL) return false;
  const scene = cloneSkinned(glb.scene);
  let skinned: THREE.SkinnedMesh | null = null;
  const bones = new Map<string, THREE.Bone>();
  scene.traverse(o => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = o as THREE.SkinnedMesh;
    if ((o as THREE.Bone).isBone) { bones.set(o.name, o as THREE.Bone); o.userData.bindQ = o.quaternion.clone(); }
  });
  if (!skinned || !bones.get('RightForeArm') || !bones.get('LeftForeArm')) return false;
  const mesh = skinned as THREE.SkinnedMesh;
  scene.getObjectByName('CS2_Karambit')?.removeFromParent();   // the knife lives in the melee slot
  const spec = HAND_POSES[id];
  poseHand('Right', bones, spec.right, armR, spec.scale);
  poseHand('Left', bones, spec.left, armL, spec.scale);
  // the skinned mesh renders from its bones wherever it sits; keep it in the weapon rig
  mesh.removeFromParent();
  mesh.name = 'glove_hands';
  mesh.frustumCulled = false;
  mesh.castShadow = false; mesh.receiveShadow = false;
  root.add(mesh);
  for (const n of ['arm_r_mesh', 'arm_l_mesh', 'hand_r_mesh', 'hand_l_mesh']) { const m = root.getObjectByName(n); if (m) m.visible = false; }
  return true;
}

/** Tip of the glove's left index finger in hand_l space (where the frag's pull ring hooks on). */
export function gloveIndexTip(root: THREE.Object3D): THREE.Vector3 | null {
  const tip = root.getObjectByName('LeftHandIndex3'), hand = root.getObjectByName('hand_l');
  if (!tip || !hand || !root.getObjectByName('glove_hands')) return null;
  root.updateMatrixWorld(true);
  const p = new THREE.Vector3(0, 0.045, 0).applyMatrix4(tip.matrixWorld);
  return hand.worldToLocal(p);
}
