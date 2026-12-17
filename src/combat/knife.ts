// Karambit quick-melee view model: the imported gloved hands with the karambit and their own
// authored animations (slash, heavy stab), shown in front of the view-model camera for the length
// of one attack. Render only: no physics body, so it can never push against walls.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { model } from '../world/models';

export type KnifeMove = 'slash' | 'stab';
const CLIP: Record<KnifeMove, string> = { slash: 'CS2_Slash_Inward', stab: 'CS2_Heavy_Stab' };
/** Fraction of each clip where the blade crosses the centre of the view (the hit moment). */
export const KNIFE_HIT_AT: Record<KnifeMove, number> = { slash: 0.4, stab: 0.42 };

/** Placement of the GLB hands in view-model camera space (camera looks down -Z). */
const PLACE = { pos: new THREE.Vector3(0.03, -0.17, -0.2), scale: 0.42 };

export class KnifeRig {
  readonly root = new THREE.Group();
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<KnifeMove, THREE.AnimationAction>();
  private playing: { move: KnifeMove; t: number; dur: number; hitAt: number; hitDone: boolean; onHit: () => void; onEnd: () => void } | null = null;

  constructor(parent: THREE.Object3D) {
    this.root.name = 'vm_knife';
    this.root.visible = false;
    parent.add(this.root);
    const glb = model('hands');
    if (!glb) return;
    const scene = cloneSkinned(glb.scene);
    scene.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.frustumCulled = false; o.castShadow = false; } });
    this.root.add(scene);
    this.root.position.copy(PLACE.pos);
    this.root.scale.setScalar(PLACE.scale);
    this.mixer = new THREE.AnimationMixer(scene);
    for (const move of Object.keys(CLIP) as KnifeMove[]) {
      const clip = glb.animations.find(a => a.name === CLIP[move]);
      if (!clip) continue;
      const a = this.mixer.clipAction(clip);
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
      this.actions.set(move, a);
    }
  }

  get available(): boolean { return this.actions.size > 0; }
  get active(): boolean { return this.playing !== null; }

  /** Plays one attack; onHit fires once when the blade crosses the view, onEnd when it is done. */
  attack(move: KnifeMove, speed: number, onHit: () => void, onEnd: () => void): boolean {
    const a = this.actions.get(move);
    if (!a || !this.mixer) return false;
    this.mixer.stopAllAction();
    a.reset(); a.timeScale = speed; a.play();
    const dur = a.getClip().duration / speed;
    this.playing = { move, t: 0, dur, hitAt: dur * KNIFE_HIT_AT[move], hitDone: false, onHit, onEnd };
    this.root.visible = true;
    this.mixer.update(0);
    return true;
  }

  cancel(): void { this.playing = null; this.root.visible = false; this.mixer?.stopAllAction(); }

  update(dt: number): void {
    const p = this.playing;
    if (!p || !this.mixer) return;
    p.t += dt;
    this.mixer.update(dt);
    if (!p.hitDone && p.t >= p.hitAt) { p.hitDone = true; p.onHit(); }
    if (p.t >= p.dur) { this.playing = null; this.root.visible = false; p.onEnd(); }
  }

  /** Freeze at a time (screenshots). */
  poseAt(move: KnifeMove, t: number): void {
    const a = this.actions.get(move);
    if (!a || !this.mixer) return;
    this.mixer.stopAllAction(); a.reset(); a.play(); this.mixer.setTime(t); this.root.visible = true;
  }
}
