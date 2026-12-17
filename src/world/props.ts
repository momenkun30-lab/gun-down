// Dressing: replaces greybox visuals with optimised Customuse models once they exist in
// public/assets/models (listed in the manifest by tools/optimize-models.mjs). Collision
// never changes — models are fitted onto the hand-authored colliders.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { AssetManifest } from '../core/assets';
import { assetUrl } from '../core/assets';
import type { TierSpec } from '../core/quality';
import type { BoxCollider, Collider, WorldLayout } from './layout-types';
import type { WorldView } from './world-view';

interface Placement { x: number; y: number; z: number; yaw: number; w: number; d: number; h: number }

interface DressingRule {
  model: string;
  /** Collider groups the model replaces. */
  groups: string[];
  /** Hide the greybox once loaded. Buildings keep their code-built shell until reviewed in game. */
  hideGreybox: boolean;
  placements(layout: WorldLayout): Placement[];
}

const fromCollider = (c: Collider): Placement => c.kind === 'cyl'
  ? { x: c.c.x, y: c.c.y - c.hh, z: c.c.z, yaw: 0, w: c.r * 2, d: c.r * 2, h: c.hh * 2 }
  : { x: c.c.x, y: c.c.y - c.h.y, z: c.c.z, yaw: c.yaw, w: c.h.x * 2, d: c.h.z * 2, h: c.h.y * 2 };

const byGroup = (g: string) => (L: WorldLayout) => L.colliders.filter(c => c.group === g && !c.ramp).map(fromCollider);

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const boundsOf = (L: WorldLayout, group: string, filter: (c: Collider) => boolean = () => true): Placement => {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = 0;
  for (const c of L.colliders) {
    if (c.group !== group || c.ramp || !filter(c)) continue;
    const hx = c.kind === 'cyl' ? c.r : c.h.x, hz = c.kind === 'cyl' ? c.r : c.h.z, hy = c.kind === 'cyl' ? c.hh : c.h.y;
    x0 = Math.min(x0, c.c.x - hx); x1 = Math.max(x1, c.c.x + hx);
    z0 = Math.min(z0, c.c.z - hz); z1 = Math.max(z1, c.c.z + hz);
    y1 = Math.max(y1, c.c.y + hy);
  }
  return { x: (x0 + x1) / 2, y: 0, z: (z0 + z1) / 2, yaw: 0, w: x1 - x0, d: z1 - z0, h: y1 };
};

export const DRESSING: DressingRule[] = [
  {
    model: 'hangar', groups: [], hideGreybox: false,
    placements: L => ['hangarA', 'hangarB'].flatMap(g => L.colliders.filter(c => c.id === `${g}_roof`).map(c => ({ ...fromCollider(c), y: 0, h: 11.4 }))),
  },
  { model: 'control_tower', groups: [], hideGreybox: false, placements: L => L.colliders.filter(c => c.id === 'tower_body').map(c => ({ ...fromCollider(c), h: 11.4 })) },
  { model: 'cargo_plane_wreck', groups: [], hideGreybox: false, placements: L => L.colliders.filter(c => c.id === 'wreck_floor').map(c => ({ ...fromCollider(c), h: 9 })) },
  { model: 'fuel_tanker_truck', groups: ['tanker'], hideGreybox: true, placements: byGroup('tanker') },
  { model: 't_wall', groups: ['twall'], hideGreybox: true, placements: byGroup('twall') },
  {
    model: 'sandbag_bunker', groups: ['bunker'], hideGreybox: true,
    // the U's origin sits 1.6 m in front of its back wall, along the bunker's local +Z
    placements: L => L.colliders.filter(c => c.group === 'bunker' && c.id.endsWith('_back')).map(c => {
      const b = c as BoxCollider;
      return { x: b.c.x + Math.sin(b.yaw) * 1.6, y: 0, z: b.c.z + Math.cos(b.yaw) * 1.6, yaw: b.yaw, w: 3.8, d: 4.0, h: 1.2 };
    }),
  },
  { model: 'supply_crates', groups: ['crateStack'], hideGreybox: true, placements: byGroup('crateStack') },
  { model: 'radar_trailer', groups: ['radar'], hideGreybox: true, placements: byGroup('radar') },
  { model: 'fuel_barrels', groups: ['barrels'], hideGreybox: true, placements: byGroup('barrels') },
];

export class Props {
  readonly root = new THREE.Group();
  readonly loaded: string[] = [];
  private loader = new GLTFLoader();

  constructor(private layout: WorldLayout, private manifest: AssetManifest, private tier: TierSpec, private view: WorldView, private shadows: boolean) {
    this.root.name = 'props';
    this.loader.setMeshoptDecoder(MeshoptDecoder);
  }

  /** Loads every model present in the manifest. Missing models keep the greybox. */
  async loadAll(): Promise<void> {
    await Promise.all(DRESSING.map(rule => this.loadRule(rule).catch(err => console.warn(`[props] ${rule.model}:`, err))));
  }

  private async loadRule(rule: DressingRule): Promise<void> {
    const entry = this.manifest.models[rule.model];
    if (!entry) return;
    const places = rule.placements(this.layout);
    if (!places.length) return;
    const useLod1 = !!entry.lod1 && (this.tier.tier === 'LOW' || (this.tier.tier === 'MEDIUM' && places.length > 4));
    const near = await this.loader.loadAsync(assetUrl(useLod1 ? entry.lod1! : entry.lod0));
    const far = !useLod1 && entry.lod1 && places.length <= 4 && this.tier.tier !== 'HIGH' && this.tier.tier !== 'ULTRA' ? await this.loader.loadAsync(assetUrl(entry.lod1)) : null;
    if (places.length > 4) this.addInstanced(near.scene, places);
    else for (const p of places) this.addSingle(near.scene, far?.scene ?? null, p);
    for (const g of rule.groups) if (rule.hideGreybox) this.view.hideGroup(g, this.shadows);
    this.loaded.push(rule.model);
  }

  /** Fits a model (any orientation) onto a placement footprint: long axes aligned, uniform scale. */
  private fit(model: THREE.Object3D, p: Placement): THREE.Matrix4 {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const modelLongX = size.x >= size.z;
    const placeLongX = p.w >= p.d;
    const turn = modelLongX === placeLongX ? 0 : Math.PI / 2;
    const modelLong = Math.max(size.x, size.z), placeLong = Math.max(p.w, p.d);
    const s = placeLong / Math.max(0.001, modelLong);
    const center = box.getCenter(new THREE.Vector3());
    const m = new THREE.Matrix4()
      .makeTranslation(p.x, p.y, p.z)
      .multiply(new THREE.Matrix4().makeRotationY(p.yaw + turn))
      .multiply(new THREE.Matrix4().makeScale(s, s, s))
      .multiply(new THREE.Matrix4().makeTranslation(-center.x, -box.min.y, -center.z));
    return m;
  }

  private addSingle(near: THREE.Object3D, far: THREE.Object3D | null, p: Placement): void {
    const m = this.fit(near, p);
    const prep = (o: THREE.Object3D) => {
      const c = o.clone(true);
      c.applyMatrix4(m);
      c.traverse((n: THREE.Object3D) => { if ((n as THREE.Mesh).isMesh) { n.castShadow = this.shadows; n.receiveShadow = this.shadows; } });
      return c;
    };
    if (far) {
      const lod = new THREE.LOD();
      lod.addLevel(prep(near), 0);
      lod.addLevel(prep(far), this.tier.lodDistance);
      this.root.add(lod);
    } else {
      this.root.add(prep(near));
    }
  }

  private addInstanced(model: THREE.Object3D, places: Placement[]): void {
    model.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    model.traverse((n: THREE.Object3D) => { if ((n as THREE.Mesh).isMesh) meshes.push(n as THREE.Mesh); });
    const fits = places.map(p => this.fit(model, p));
    const tmp = new THREE.Matrix4();
    for (const mesh of meshes) {
      const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, places.length);
      for (let i = 0; i < places.length; i++) inst.setMatrixAt(i, tmp.multiplyMatrices(fits[i], mesh.matrixWorld));
      inst.castShadow = this.shadows;
      inst.receiveShadow = this.shadows;
      inst.computeBoundingSphere();
      this.root.add(inst);
    }
  }
}
