// View-model animation clips authored as keyframes on the rigid nodes (weapon, magazine,
// bolt / pump, arm_l, arm_r, shell, grenade) and baked to THREE.AnimationClips with eased
// curves (ease in-out, overshoot and settle; nothing linear). A Blender-exported GLB with the
// same node and clip names drops into the same slot.
import * as THREE from 'three';

export interface ClipEvent { t: number; name: string }
export interface ClipDef { clip: THREE.AnimationClip; events: ClipEvent[] }

type Ease = 'io' | 'out' | 'in' | 'back' | 'settle';
/** One key: time, position delta, rotation delta (euler XYZ, radians), easing INTO this key. */
interface Key { t: number; p?: [number, number, number]; r?: [number, number, number]; e?: Ease }

const easeFn: Record<Ease, (x: number) => number> = {
  io: x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  out: x => 1 - Math.pow(1 - x, 3),
  in: x => x * x * x,
  back: x => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
  settle: x => 1 - Math.exp(-6 * x) * Math.cos(x * 9),
};

const FPS = 60;

/** Bakes keys for one node into position + quaternion tracks relative to its rest pose. */
function bake(node: THREE.Object3D, keys: Key[], duration: number): THREE.KeyframeTrack[] {
  const restP = node.position.clone();
  const restQ = node.quaternion.clone();
  const all: Key[] = keys.length && keys[0].t === 0 ? [...keys] : [{ t: 0, p: [0, 0, 0], r: [0, 0, 0] }, ...keys];
  if (all[all.length - 1].t < duration) all.push({ ...all[all.length - 1], t: duration });
  const n = Math.max(2, Math.ceil(duration * FPS) + 1);
  const times = new Float32Array(n), pos = new Float32Array(n * 3), quat = new Float32Array(n * 4);
  const e = new THREE.Euler(), q = new THREE.Quaternion();
  for (let i = 0; i < n; i++) {
    const t = Math.min(duration, i / FPS);
    times[i] = t;
    let k = 1;
    while (k < all.length - 1 && all[k].t < t) k++;
    const a = all[k - 1], b = all[k];
    const span = Math.max(1e-6, b.t - a.t);
    const f = easeFn[b.e ?? 'io'](Math.min(1, Math.max(0, (t - a.t) / span)));
    const ap = a.p ?? [0, 0, 0], bp = b.p ?? ap, ar = a.r ?? [0, 0, 0], br = b.r ?? ar;
    pos[i * 3] = restP.x + ap[0] + (bp[0] - ap[0]) * f;
    pos[i * 3 + 1] = restP.y + ap[1] + (bp[1] - ap[1]) * f;
    pos[i * 3 + 2] = restP.z + ap[2] + (bp[2] - ap[2]) * f;
    e.set(ar[0] + (br[0] - ar[0]) * f, ar[1] + (br[1] - ar[1]) * f, ar[2] + (br[2] - ar[2]) * f);
    q.setFromEuler(e).premultiply(restQ);
    q.toArray(quat, i * 4);
  }
  return [
    new THREE.VectorKeyframeTrack(`${node.name}.position`, times as unknown as number[], pos as unknown as number[]),
    new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, times as unknown as number[], quat as unknown as number[]),
  ];
}

function vis(name: string, on: [number, boolean][]): THREE.KeyframeTrack {
  return new THREE.BooleanKeyframeTrack(`${name}.visible`, on.map(o => o[0]), on.map(o => o[1]) as unknown as boolean[]);
}

function clip(name: string, duration: number, tracks: THREE.KeyframeTrack[], events: ClipEvent[] = []): ClipDef {
  return { clip: new THREE.AnimationClip(name, duration, tracks), events };
}

function find(root: THREE.Object3D, name: string): THREE.Object3D {
  const o = root.getObjectByName(name);
  if (!o) throw new Error(`view model node "${name}" missing`);
  return o;
}

/** Adds magazine deltas that follow the left hand while it holds the magazine. */
function follow(handKeys: Key[], from: number, to: number, grip: [number, number, number]): Key[] {
  return handKeys.filter(k => k.t >= from && k.t <= to).map(k => ({
    t: k.t, e: k.e,
    p: [(k.p![0] - grip[0]), (k.p![1] - grip[1]), (k.p![2] - grip[2])] as [number, number, number],
    r: [((k.r ?? [0, 0, 0])[0]) * 0.6, 0, ((k.r ?? [0, 0, 0])[2]) * 0.6] as [number, number, number],
  }));
}

// ------------------------------------------------------------------ shared clips

function drawHolster(root: THREE.Object3D, draw: number, holster: number): Record<string, ClipDef> {
  const w = find(root, 'weapon');
  const low: Key = { t: 0, p: [0.05, -0.32, 0.1], r: [-0.9, 0.35, 0.5] };
  return {
    draw: clip('draw', draw, bake(w, [{ ...low, t: 0 }, { t: draw * 0.75, p: [0, 0.006, 0], r: [0.04, 0, 0], e: 'out' }, { t: draw, p: [0, 0, 0], r: [0, 0, 0], e: 'settle' }], draw), [{ t: 0.02, name: 'draw' }]),
    holster: clip('holster', holster, bake(w, [{ t: holster, p: low.p, r: low.r, e: 'in' }], holster)),
  };
}

function grenadeThrow(root: THREE.Object3D, armOnPump: boolean): ClipDef {
  const arm = find(root, 'arm_l'), w = find(root, 'weapon');
  const d = 0.78;
  const s = armOnPump ? 1 : 1;
  const armKeys: Key[] = [
    { t: 0.16, p: [-0.04 * s, -0.32, 0.22], r: [0.6, 0, -0.4], e: 'in' },        // drop off-screen to the belt
    { t: 0.36, p: [-0.12, 0.06, 0.16], r: [-0.4, 0.3, -0.5], e: 'out' },          // comes up holding the frag, pin pulled
    { t: 0.46, p: [-0.14, 0.1, 0.22], r: [-0.7, 0.4, -0.5], e: 'io' },            // wind-up
    { t: 0.56, p: [-0.02, 0.12, -0.3], r: [0.4, -0.1, -0.2], e: 'out' },          // throw forward
    { t: 0.66, p: [0.0, -0.2, -0.1], r: [0.6, 0, 0], e: 'in' },                   // follow through, down
    { t: d, p: [0, 0, 0], r: [0, 0, 0], e: 'back' },
  ];
  const wKeys: Key[] = [
    { t: 0.14, p: [0.05, -0.07, 0.04], r: [-0.12, 0.08, -0.25], e: 'io' },
    { t: 0.6, p: [0.06, -0.08, 0.05], r: [-0.14, 0.1, -0.28], e: 'io' },
    { t: d, p: [0, 0, 0], r: [0, 0, 0], e: 'back' },
  ];
  return clip('grenade_throw', d, [
    ...bake(arm, armKeys, d), ...bake(w, wKeys, d),
    vis('grenade', [[0, false], [0.26, true], [0.56, false]]),
  ], [{ t: 0.3, name: 'grenade_pin' }, { t: 0.56, name: 'release' }]);
}

// ------------------------------------------------------------------ VX-9 carbine

export function carbineClips(root: THREE.Object3D, reloadTactical: number, reloadEmpty: number, draw: number, holster: number): Record<string, ClipDef> {
  const w = find(root, 'weapon'), arm = find(root, 'arm_l'), mag = find(root, 'magazine'), bolt = find(root, 'bolt');
  const tune = (root.userData.clipTune ?? {}) as { grip?: [number, number, number]; charge?: [number, number, number] };
  // left hand path: handguard → magazine → pull → off-screen → fresh mag up → seat → back
  // (the imported AK sets its own magazine grab point; the path keeps its shape around it)
  const G0: [number, number, number] = [0.034, -0.05, 0.16];
  const grip: [number, number, number] = tune.grip ?? G0;
  const sh = (p: [number, number, number]): [number, number, number] => [p[0] + grip[0] - G0[0], p[1] + grip[1] - G0[1], p[2] + grip[2] - G0[2]];
  const handT: Key[] = [
    { t: 0.26, p: grip, r: [0.25, 0, 0.15], e: 'io' },
    { t: 0.5, p: sh([0.044, -0.16, 0.185]), r: [0.35, 0, 0.2], e: 'in' },
    { t: 0.8, p: sh([0.09, -0.42, 0.26]), r: [0.7, 0, 0.45], e: 'in' },
    { t: 1.02, p: sh([0.07, -0.26, 0.21]), r: [0.5, 0, 0.3], e: 'out' },
    { t: 1.28, p: sh([0.036, -0.075, 0.165]), r: [0.28, 0, 0.16], e: 'io' },
    { t: 1.36, p: grip, r: [0.25, 0, 0.15], e: 'back' },
    { t: 1.52, p: grip, r: [0.25, 0, 0.15] },
    { t: reloadTactical, p: [0, 0, 0], r: [0, 0, 0], e: 'back' },
  ];
  const magT = [{ t: 0.26, p: [0, 0, 0] as [number, number, number] }, ...follow(handT, 0.5, 1.28, grip), { t: 1.36, p: [0, 0, 0] as [number, number, number], e: 'back' as Ease }];
  const wT: Key[] = [
    { t: 0.24, p: [-0.025, 0.02, 0.01], r: [0.1, 0.06, 0.38], e: 'io' },          // cant right to show the magwell
    { t: 1.36, p: [-0.02, 0.028, 0.01], r: [0.14, 0.06, 0.4], e: 'io' },
    { t: 1.4, p: [-0.02, 0.012, 0.012], r: [0.06, 0.06, 0.36], e: 'out' },          // jolt as the mag seats
    { t: reloadTactical, p: [0, 0, 0], r: [0, 0, 0], e: 'settle' },
  ];
  const tactical = clip('reload_tactical', reloadTactical, [...bake(arm, handT, reloadTactical), ...bake(mag, magT, reloadTactical), ...bake(w, wT, reloadTactical)],
    [{ t: 0.48, name: 'mag_out' }, { t: 1.36, name: 'mag_in' }]);

  // empty: same magazine change, then the left hand racks the charging handle
  const charge: [number, number, number] = tune.charge ?? [0.026, 0.115, 0.25];
  const handE: Key[] = [
    ...handT.filter(k => k.t <= 1.36),
    { t: 1.62, p: charge, r: [-0.6, 0.3, 0.6], e: 'io' },
    { t: 1.8, p: [charge[0], charge[1], charge[2] + 0.075], r: [-0.6, 0.3, 0.6], e: 'in' },
    { t: 1.9, p: [charge[0] - 0.01, charge[1] + 0.02, charge[2] + 0.07], r: [-0.5, 0.3, 0.5], e: 'out' },
    { t: reloadEmpty, p: [0, 0, 0], r: [0, 0, 0], e: 'back' },
  ];
  const boltE: Key[] = [{ t: 1.62, p: [0, 0, 0] }, { t: 1.8, p: [0, 0, 0.075], e: 'in' }, { t: 1.86, p: [0, 0, 0], e: 'out' }];
  const wE: Key[] = [
    ...wT.filter(k => k.t <= 1.4),
    { t: 1.62, p: [-0.03, 0.01, 0.0], r: [0.02, 0.1, 0.25], e: 'io' },
    { t: 1.84, p: [-0.03, 0.0, 0.025], r: [-0.04, 0.1, 0.22], e: 'out' },
    { t: reloadEmpty, p: [0, 0, 0], r: [0, 0, 0], e: 'settle' },
  ];
  const empty = clip('reload_empty', reloadEmpty, [...bake(arm, handE, reloadEmpty), ...bake(mag, magT, reloadEmpty), ...bake(w, wE, reloadEmpty), ...bake(bolt, boltE, reloadEmpty)],
    [{ t: 0.48, name: 'mag_out' }, { t: 1.36, name: 'mag_in' }, { t: 1.8, name: 'bolt' }]);

  return { ...drawHolster(root, draw, holster), reload_tactical: tactical, reload_empty: empty, grenade_throw: grenadeThrow(root, false) };
}

// ------------------------------------------------------------------ Breaker-12 shotgun

export function shotgunClips(root: THREE.Object3D, start: number, shell: number, end: number, cycle: number, draw: number, holster: number): Record<string, ClipDef> {
  const w = find(root, 'weapon'), arm = find(root, 'arm_l'), pump = find(root, 'pump');
  const P0: [number, number, number] = [0.03, -0.012, 0.15];
  const port: [number, number, number] = (root.userData.clipTune as { port?: [number, number, number] } | undefined)?.port ?? P0; // left hand under the loading port (pump space)
  const sp = (p: [number, number, number]): [number, number, number] => [p[0] + port[0] - P0[0], p[1] + port[1] - P0[1], p[2] + port[2] - P0[2]];
  const tilt: Key = { t: start, p: [-0.02, 0.035, 0.0], r: [0.16, -0.05, 0.55], e: 'io' };
  const reloadStart = clip('reload_start', start, [
    ...bake(w, [tilt], start),
    ...bake(arm, [{ t: start, p: port, r: [0.2, 0, 0.3], e: 'io' }], start),
  ]);
  // one shell: hand drops off-screen, comes back with a shell, thumbs it into the port
  const shellKeys: Key[] = [
    { t: 0, p: port, r: [0.2, 0, 0.3] },
    { t: shell * 0.32, p: sp([0.06, -0.34, 0.26]), r: [0.6, 0, 0.5], e: 'in' },
    { t: shell * 0.62, p: sp([0.035, -0.05, 0.16]), r: [0.25, 0, 0.32], e: 'out' },
    { t: shell * 0.8, p: sp([0.03, -0.008, 0.12]), r: [0.2, 0, 0.3], e: 'io' },
    { t: shell, p: port, r: [0.2, 0, 0.3], e: 'out' },
  ];
  const tiltHold: Key[] = [{ t: 0, p: tilt.p, r: tilt.r }, { t: shell * 0.8, p: [tilt.p![0], tilt.p![1] + 0.008, tilt.p![2]], r: tilt.r, e: 'io' }, { t: shell, p: tilt.p, r: tilt.r, e: 'out' }];
  const reloadShell = clip('reload_shell', shell, [
    ...bakeAbs(arm, shellKeys, shell), ...bakeAbs(w, tiltHold, shell),
    vis('shell', [[0, false], [shell * 0.3, true], [shell * 0.8, false]]),
  ], [{ t: shell * 0.8, name: 'shell_in' }]);
  const reloadEnd = clip('reload_end', end, [
    ...bakeAbs(w, [{ t: 0, p: tilt.p, r: tilt.r }, { t: end, p: [0, 0, 0], r: [0, 0, 0], e: 'back' }], end),
    ...bakeAbs(arm, [{ t: 0, p: port, r: [0.2, 0, 0.3] }, { t: end * 0.8, p: [0, 0, 0], r: [0, 0, 0], e: 'back' }], end),
  ]);
  // pump: the shot recoils (springs), then the left hand racks the fore-end back and forward
  const pumpClip = clip('pump', cycle, [
    ...bake(pump, [{ t: cycle * 0.22, p: [0, 0, 0] }, { t: cycle * 0.42, p: [0, 0, 0.095], e: 'out' }, { t: cycle * 0.62, p: [0, 0, 0], e: 'out' }], cycle),
    ...bake(w, [{ t: cycle * 0.22, p: [0, 0, 0] }, { t: cycle * 0.42, p: [0.004, -0.008, 0.01], r: [-0.03, 0, -0.06], e: 'out' }, { t: cycle * 0.7, p: [0, 0, 0], r: [0, 0, 0], e: 'settle' }], cycle),
  ], [{ t: cycle * 0.24, name: 'pump' }, { t: cycle * 0.42, name: 'eject' }]);
  return { ...drawHolster(root, draw, holster), reload_start: reloadStart, reload_shell: reloadShell, reload_end: reloadEnd, pump: pumpClip, grenade_throw: grenadeThrow(root, true) };
}

/** Clips that start away from the rest pose: the first key must be at t = 0. */
const bakeAbs = bake;

// ------------------------------------------------------------------ grenade throw (4 steps)

/** Pull ring position in hand_r space, and the left index fingertip in hand_l space. */
export interface FragRigInfo { ring: THREE.Vector3; indexTip: THREE.Vector3 }

/**
 * The 4-step sequence from the reference sheet, one clip ("throw"), 1.3 s:
 *   1. Ready & hold   0.00-0.24  both hands rise into view, frag in the right hand
 *   2. Hook & pull    0.24-0.62  left index hooks the ring (0.40), pin out at 0.46, hand pulls away
 *   3. Cook / wind-up 0.62-0.88  spoon flips off (0.66), right arm draws back and up
 *   4. Release        0.88-1.30  snap forward, frag leaves the hand at 0.93, follow-through down
 * Events: grenade_pin 0.46, spoon 0.66, release 0.93.
 */
export function fragClips(root: THREE.Object3D, info: FragRigInfo): Record<string, ClipDef> {
  const handR = find(root, 'hand_r'), handL = find(root, 'hand_l'), spoon = find(root, 'spoon');
  const d = 1.3;
  // where hand_l must be (delta from its rest) for the fingertip to sit in the ring
  const ringLocal = info.ring.clone().add(handR.position);
  const hook = ringLocal.sub(info.indexTip).sub(handL.position);
  const hk: [number, number, number] = [hook.x, hook.y, hook.z];
  const rKeys: Key[] = [
    { t: 0, p: [0.03, -0.2, 0.06], r: [0.7, 0, 0.2] },
    { t: 0.24, p: [0, 0, 0], r: [0, 0, 0], e: 'out' },                  // 1 ready & hold
    { t: 0.58, p: [0, 0.002, 0], r: [0, 0, 0], e: 'io' },              // steady while the pin comes out
    { t: 0.66, p: [0.004, 0.012, 0], r: [-0.08, 0, -0.08], e: 'io' },   // grip tightens, spoon lets go
    { t: 0.88, p: [0.035, 0.06, 0.035], r: [-0.5, -0.12, -0.22], e: 'io' }, // 3 wind-up: back and up
    { t: 0.95, p: [-0.03, 0.05, -0.12], r: [0.45, 0.1, 0.1], e: 'out' },     // 4 snap forward, release
    { t: 1.14, p: [-0.04, -0.22, -0.06], r: [0.95, 0.1, 0.1], e: 'in' },     // follow-through down
    { t: d, p: [-0.04, -0.3, -0.04], r: [1.0, 0.1, 0.1], e: 'io' },
  ];
  const lKeys: Key[] = [
    { t: 0, p: [-0.04, -0.12, 0.05], r: [0.4, 0, 0.3] },
    { t: 0.24, p: [0, 0, 0], r: [0, 0, 0], e: 'out' },                  // open, ready
    { t: 0.4, p: hk, r: [0, 0, 0], e: 'io' },                           // 2 hook the ring
    { t: 0.46, p: [hk[0] - 0.004, hk[1], hk[2]], r: [0, 0, 0], e: 'io' }, // tug: pin out
    { t: 0.62, p: [hk[0] - 0.1, hk[1] + 0.012, hk[2] + 0.02], r: [0, 0.1, 0.3], e: 'out' }, // pull away holding the pin
    { t: 0.88, p: [-0.06, -0.08, 0.05], r: [0.3, 0, 0.45], e: 'io' },   // counter-balance low left
    { t: 1.14, p: [-0.04, -0.17, 0.06], r: [0.45, 0, 0.4], e: 'in' },
    { t: d, p: [-0.04, -0.24, 0.06], r: [0.5, 0, 0.4], e: 'io' },
  ];
  const sKeys: Key[] = [
    { t: 0, p: [0, 0, 0], r: [0, 0, 0] },
    { t: 0.66, p: [0, 0, 0], r: [0, 0, 0], e: 'io' },
    { t: 0.8, p: [0.07, 0.06, 0.03], r: [0.6, 0.4, 2.6], e: 'out' },    // flips off, up and to the right
  ];
  return {
    throw: clip('throw', d, [
      ...bake(handR, rKeys, d), ...bake(handL, lKeys, d), ...bake(spoon, sKeys, d),
      vis('pin_on', [[0, true], [0.46, false]]),
      vis('pin_held', [[0, false], [0.46, true]]),
      vis('spoon', [[0, true], [0.8, false]]),
      vis('grenade', [[0, true], [0.93, false]]),
    ], [{ t: 0.46, name: 'grenade_pin' }, { t: 0.66, name: 'spoon' }, { t: 0.93, name: 'release' }]),
  };
}

// ------------------------------------------------------------------ SKYLANCE

/** Draw / holster, and the reload: the left hand drops away, comes back with a missile, slides it
 *  into the rear of the tube ("missile_in"), then returns to the fore-grip. */
export function skylanceClips(root: THREE.Object3D, reload: number, draw: number, holster: number): Record<string, ClipDef> {
  const w = find(root, 'weapon'), arm = find(root, 'arm_l');
  const handK: Key[] = [
    { t: 0.22, p: [0.02, -0.12, 0.12], r: [0.5, 0, 0.3], e: 'in' },
    { t: 0.55, p: [0.06, -0.36, 0.4], r: [0.9, 0, 0.5], e: 'in' },               // off-screen: grab a missile
    { t: 0.95, p: [0.035, 0.03, 0.78], r: [0.1, 0, 0.1], e: 'out' },              // missile lined up behind the tube
    { t: 1.35, p: [0.035, 0.03, 0.5], r: [0.1, 0, 0.1], e: 'io' },                 // push it home
    { t: 1.45, p: [0.035, 0.01, 0.54], r: [0.15, 0, 0.12], e: 'out' },
    { t: 1.8, p: [0.01, -0.05, 0.1], r: [0.2, 0, 0.1], e: 'io' },
    { t: reload, p: [0, 0, 0], r: [0, 0, 0], e: 'back' },
  ];
  const wK: Key[] = [
    { t: 0.3, p: [-0.02, -0.06, -0.26], r: [0.18, -0.85, 0.2], e: 'io' },        // off the shoulder, breech swung into view
    { t: 1.4, p: [-0.02, -0.06, -0.27], r: [0.2, -0.87, 0.21], e: 'io' },
    { t: 1.46, p: [-0.02, -0.05, -0.29], r: [0.16, -0.85, 0.19], e: 'out' },      // seat jolt
    { t: reload, p: [0, 0, 0], r: [0, 0, 0], e: 'settle' },
  ];
  const rl = clip('reload_tactical', reload, [...bake(arm, handK, reload), ...bake(w, wK, reload), vis('missile', [[0, false], [0.55, true], [1.38, false]])],
    [{ t: 0.5, name: 'mag_out' }, { t: 1.38, name: 'mag_in' }]);
  const re = clip('reload_empty', reload, rl.clip.tracks.map(t => t.clone()), rl.events);
  return { ...drawHolster(root, draw, holster), reload_tactical: rl, reload_empty: re };
}
