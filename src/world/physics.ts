// Rapier world built from the hand-authored primitive colliders (never render meshes).
// Collision groups: WORLD (static level), ENEMY (enemy hitboxes), PLAYER (player capsule).
import RAPIER from '@dimforge/rapier3d-compat';
import { boxQuaternion } from './geom';
import type { Collider, SurfaceMat, WorldLayout } from './layout-types';

export type Rapier = typeof RAPIER;

export const GROUP_WORLD = 0x0001;
export const GROUP_ENEMY = 0x0002;
export const GROUP_PLAYER = 0x0004;
/** Interaction groups value: membership in the high 16 bits, filter in the low 16 bits. */
export const groups = (member: number, filter = 0xffff) => ((member & 0xffff) << 16) | (filter & 0xffff);
/** Query groups: rays that only see the given memberships. */
export const queryGroups = (see: number) => groups(0xffff, see);

export interface WorldColliderInfo { data: Collider | null; mat: SurfaceMat | 'sand'; collider: RAPIER.Collider }

export interface RayHit { toi: number; nx: number; ny: number; nz: number; handle: number }

export interface Physics {
  R: Rapier;
  world: RAPIER.World;
  /** Static level colliders by handle (surface type, layout data). */
  worldColliders: Map<number, WorldColliderInfo>;
  /** Layout collider id → rapier collider. */
  byId: Map<string, RAPIER.Collider>;
  /** Ray cast helper: returns distance to first hit or -1. */
  rayDistance(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, excludeBody?: RAPIER.RigidBody, see?: number): number;
  /** Ray cast with normal; writes into `out` and returns true on hit. */
  rayHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, see: number, out: RayHit, excludeBody?: RAPIER.RigidBody): boolean;
  removeWorldCollider(id: string): void;
  /** Adds static level colliders (second base, road, gate slabs). */
  addWorldColliders(list: Collider[]): void;
}

export async function createPhysics(layout: WorldLayout): Promise<Physics> {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -20, z: 0 });
  world.timestep = 1 / 60;
  const worldColliders = new Map<number, WorldColliderInfo>();
  const byId = new Map<string, RAPIER.Collider>();

  const ground = world.createCollider(RAPIER.ColliderDesc.cuboid(1400, 1, 1400).setTranslation(0, -1, 0).setFriction(0.8).setCollisionGroups(groups(GROUP_WORLD)));
  worldColliders.set(ground.handle, { data: null, mat: 'sand', collider: ground });

  const addOne = (c: Collider) => {
    let desc: RAPIER.ColliderDesc;
    if (c.kind === 'cyl') {
      desc = RAPIER.ColliderDesc.cylinder(c.hh, c.r).setTranslation(c.c.x, c.c.y, c.c.z);
    } else {
      const q = boxQuaternion(c.yaw, c.pitch);
      desc = RAPIER.ColliderDesc.cuboid(c.h.x, c.h.y, c.h.z).setTranslation(c.c.x, c.c.y, c.c.z).setRotation(q);
    }
    desc.setFriction(0.6).setCollisionGroups(groups(GROUP_WORLD));
    const col = world.createCollider(desc);
    worldColliders.set(col.handle, { data: c, mat: c.mat, collider: col });
    byId.set(c.id, col);
  };
  for (const c of layout.colliders) addOne(c);
  world.step();

  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  const toiOf = (h: unknown) => { const o = h as { timeOfImpact?: number; toi?: number }; return o.timeOfImpact ?? o.toi ?? -1; };
  const setRay = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) => {
    ray.origin.x = ox; ray.origin.y = oy; ray.origin.z = oz;
    ray.dir.x = dx; ray.dir.y = dy; ray.dir.z = dz;
  };
  return {
    R: RAPIER,
    world,
    worldColliders,
    byId,
    rayDistance(ox, oy, oz, dx, dy, dz, max, excludeBody, see = 0xffff) {
      setRay(ox, oy, oz, dx, dy, dz);
      const hit = world.castRay(ray, max, true, undefined, queryGroups(see), undefined, excludeBody);
      return hit ? toiOf(hit) : -1;
    },
    rayHit(ox, oy, oz, dx, dy, dz, max, see, out, excludeBody) {
      setRay(ox, oy, oz, dx, dy, dz);
      const hit = world.castRayAndGetNormal(ray, max, true, undefined, queryGroups(see), undefined, excludeBody);
      if (!hit) return false;
      out.toi = toiOf(hit);
      out.nx = hit.normal.x; out.ny = hit.normal.y; out.nz = hit.normal.z;
      out.handle = hit.collider.handle;
      return true;
    },
    addWorldColliders(list) { for (const c of list) if (!byId.has(c.id)) addOne(c); },
    removeWorldCollider(id) {
      const col = byId.get(id);
      if (!col) return;
      worldColliders.delete(col.handle);
      byId.delete(id);
      world.removeCollider(col, false);
    },
  };
}
