// The supplied animated explosion (morph-target fireball) reused for every blast in the game,
// scaled to the blast: ~0.6-0.8x for hand grenades and rockets, 2-3.5x for missiles, tank shells,
// aircraft crashes and the boss. Pooled instances share one geometry; each has its own mixer.
import * as THREE from 'three';
import { model } from '../world/models';

/** Width of the fireball at 1x, metres. */
const BASE_WIDTH = 4;

interface Boom { root: THREE.Group; mesh: THREE.Mesh; mixer: THREE.AnimationMixer; action: THREE.AnimationAction; t: number; dur: number; active: boolean; mat: THREE.MeshStandardMaterial }

/** Maps the game's explosion scale (grenade 1, rocket 0.6, missile 1.8, shell 2.2, boss 2.6) to the fireball size. */
export function fireballScale(s: number): number {
  return s < 1.2 ? 0.6 + 0.16 * Math.min(1.25, s) : Math.min(3.5, 2 + (s - 1.2) * 0.75);
}

export class GlbExplosions {
  private pool: Boom[] = [];
  private unit = 1;
  private ready = false;

  constructor(private scene: THREE.Object3D, private size = 6) {}

  private init(): boolean {
    if (this.ready) return true;
    const g = model('explosion');
    if (!g) return false;
    let src: THREE.Mesh | null = null;
    g.scene.traverse(o => { if ((o as THREE.Mesh).isMesh && !src) src = o as THREE.Mesh; });
    const clip = g.animations[0];
    if (!src || !clip) return false;
    const base = src as THREE.Mesh;
    base.geometry.computeBoundingBox();
    const bb = base.geometry.boundingBox!;
    const w = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z);
    this.unit = BASE_WIDTH / w;
    const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
    for (let i = 0; i < this.size; i++) {
      const mat = (base.material as THREE.MeshStandardMaterial).clone();
      mat.transparent = true; mat.depthWrite = false; mat.toneMapped = true;
      const mesh = new THREE.Mesh(base.geometry, mat);
      mesh.name = base.name;                       // the clip's track binds by this name
      mesh.morphTargetInfluences = (base.morphTargetInfluences ?? []).slice();
      mesh.morphTargetDictionary = base.morphTargetDictionary;
      mesh.position.set(-cx, -bb.min.y, -cz);
      mesh.frustumCulled = false;
      const root = new THREE.Group();
      root.add(mesh);
      root.visible = false;
      this.scene.add(root);
      const mixer = new THREE.AnimationMixer(root);
      const action = mixer.clipAction(clip);
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      this.pool.push({ root, mesh, mixer, action, t: 0, dur: clip.duration, active: false, mat });
    }
    this.ready = true;
    return true;
  }

  spawn(x: number, y: number, z: number, gameScale: number): void {
    if (!this.init()) return;
    const b = this.pool.find(p => !p.active) ?? this.pool.reduce((a, p) => (p.t > a.t ? p : a));
    const s = fireballScale(gameScale) * this.unit;
    b.root.position.set(x, Math.max(0, y - 0.3), z);
    b.root.rotation.y = Math.random() * Math.PI * 2;
    b.root.scale.setScalar(s);
    b.t = 0; b.active = true; b.root.visible = true; b.mat.opacity = 1;
    // big blasts play a little slower: more weight
    b.action.reset(); b.action.timeScale = gameScale >= 1.2 ? 0.8 : 1.15; b.action.play();
    b.mixer.update(0);
  }

  update(dt: number): void {
    for (const b of this.pool) {
      if (!b.active) continue;
      b.t += dt * b.action.timeScale;
      b.mixer.update(dt);
      const f = b.t / b.dur;
      b.mat.opacity = f > 0.7 ? Math.max(0, 1 - (f - 0.7) / 0.3) : 1;
      if (f >= 1) { b.active = false; b.root.visible = false; }
    }
  }

  get activeCount(): number { return this.pool.filter(p => p.active).length; }
}
