import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

const MAP: Record<string, string> = {
  Hips: 'Hips', Spine: 'Spine', Spine1: 'Spine1', Spine2: 'Spine2', Neck: 'Neck', Head: 'Head',
  LeftShoulder: 'LeftShoulder', LeftArm: 'LeftArm', LeftForeArm: 'LeftForeArm', LeftHand: 'LeftHand',
  RightShoulder: 'RightShoulder', RightArm: 'RightArm', RightForeArm: 'RightForeArm', RightHand: 'RightHand',
  LeftUpLeg: 'LeftUpLeg', LeftLeg: 'LeftLeg', LeftFoot: 'LeftFoot', LeftToeBase: 'LeftToeBase',
  RightUpLeg: 'RightUpLeg', RightLeg: 'RightLeg', RightFoot: 'RightFoot', RightToeBase: 'RightToeBase',
  HeadTop_End: 'HeadTop_End', LeftHandMiddle1: 'LeftHandMiddle1', RightHandMiddle1: 'RightHandMiddle1',
};
const r4 = (v: number) => Math.round(v * 10000) / 10000;
(window as any).extract = async (url: string, fps = 30) => {
  const buf = await (await fetch(url)).arrayBuffer();
  const obj = new FBXLoader().parse(buf, '');
  // bind pose: union of every skinned mesh's bone inverses; bones found by walking the scene
  const invs = new Map<THREE.Bone, THREE.Matrix4>();
  let mesh: THREE.SkinnedMesh | null = null;
  obj.traverse(o => { const s = o as THREE.SkinnedMesh; if (s.isSkinnedMesh) { mesh ??= s; s.skeleton.bones.forEach((b, i) => { if (!invs.has(b)) invs.set(b, s.skeleton.boneInverses[i]); }); } });
  obj.updateMatrixWorld(true);
  const key = (n: string) => n.replace(/^mixamorig\d*[:_]?/, '');
  const sel: { name: string; bone: THREE.Bone; inv: THREE.Matrix4 }[] = [];
  const missing: string[] = [];
  obj.traverse(o => { if ((o as THREE.Bone).isBone) { const k = key(o.name); if (MAP[k] && !sel.some(e => e.name === MAP[k])) { let inv = invs.get(o as THREE.Bone); if (!inv) { missing.push(k); inv = o.matrixWorld.clone().invert(); } sel.push({ name: MAP[k], bone: o as THREE.Bone, inv }); } } });
  const clip = obj.animations.reduce((a, b) => (b.duration > a.duration ? b : a), obj.animations[0]); console.log('clips', obj.animations.map(c => c.name + ':' + c.duration.toFixed(2)).join(', '));
  const mixer = new THREE.AnimationMixer(obj);
  const act = mixer.clipAction(clip); act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = true; act.play();
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const out: any = { name: clip.name, duration: r4(clip.duration), fps, bones: {}, rootChain: [] as string[] };
  // bind pose in world space (inverse of the bone inverses)
  for (const e of sel) { m.copy(e.inv).invert(); m.decompose(p, q, s); out.bones[e.name] = { bindQ: [q.x, q.y, q.z, q.w].map(r4), bindP: [p.x, p.y, p.z].map(r4), q: [] as number[], p: [] as number[] }; }
  out.missingInverse = missing;
  let o: THREE.Object3D | null = sel[0].bone.parent; while (o) { out.rootChain.push(`${o.type}:${o.name} s${o.scale.x.toFixed(3)} r${o.rotation.x.toFixed(2)},${o.rotation.y.toFixed(2)},${o.rotation.z.toFixed(2)}`); o = o.parent; }
  out.meshBind = (mesh as unknown as THREE.SkinnedMesh).bindMatrix.elements.map(r4);
  const n = Math.max(2, Math.round(clip.duration * fps) + 1);
  out.frames = n;
  for (let i = 0; i < n; i++) {
    mixer.setTime(Math.min(clip.duration - 1e-4, i / fps));
    obj.updateMatrixWorld(true);
    for (const e of sel) {
      e.bone.matrixWorld.decompose(p, q, s);
      const B = out.bones[e.name];
      B.q.push(r4(q.x), r4(q.y), r4(q.z), r4(q.w));
      B.p.push(r4(p.x), r4(p.y), r4(p.z));
    }
  }
  return out;
};
(window as any).ready = true;
