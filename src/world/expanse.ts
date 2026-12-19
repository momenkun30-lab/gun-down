// The online-mode expansion: KESTREL and NILE become the core of a ~3 km² military base
// (1.73 km x 1.73 km inside a fortified perimeter): two 1.5 km runways with taxiways and aprons,
// hangars, hardened bunkers, a fuel depot, container yards, watchtowers, radar domes, a ring road
// with spurs to every gate, and an open proving ground with tank-trap lanes for the vehicles.
//
// Everything is built from primitives: geometry is merged per material and per quadrant (so the
// camera culls whole quadrants it does not see), colliders are plain boxes (no trimeshes), and the
// floor is the shared desert plane plus a 1.4 km half-size ground box in the physics world.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Collider } from './layout-types';
import { cloneModel } from './models';
import { instanced, RESERVED } from './outposts';

/** Perimeter watchtowers: the supplied tower model, 1.25x (platform 10.75 m up, canopy above). */
export const TOWER_SCALE = 1.25;
export const TOWER_FLOOR = 8.6 * TOWER_SCALE;

export const EXPANSE_HALF = 866;          // 1732 m square ≈ 3.0 km²
/** The core (both bases and the road between them) stays as it is. */
const CORE = { x0: -125, x1: 330, z0: -115, z1: 115 };

type MatKey = 'concrete' | 'metal' | 'roof' | 'asphalt' | 'paint' | 'dirt' | 'earth' | 'olive' | 'rust' | 'steel' | 'glass';
const COLORS: Record<MatKey, [number, number, number]> = {
  concrete: [0xb7ad9c, 0.9, 0.05], metal: [0x7d8288, 0.55, 0.6], roof: [0x8c9196, 0.5, 0.65], asphalt: [0x3a3b3d, 0.95, 0.02],
  paint: [0xe8e4da, 0.7, 0.02], dirt: [0x9c7f5c, 1, 0], earth: [0xa88b64, 1, 0], olive: [0x5b6142, 0.75, 0.2],
  rust: [0x8a5a3a, 0.8, 0.3], steel: [0x9aa0a6, 0.35, 0.8], glass: [0x26323a, 0.15, 0.6],
};

export interface Expanse { root: THREE.Group; colliders: Collider[]; stats: { colliders: number; meshes: number; hangars: number; bunkers: number } }

export function buildExpanse(shadows: boolean): Expanse {
  // geometry buckets: material × quadrant
  const buckets = new Map<string, THREE.BufferGeometry[]>();
  const C: Collider[] = [];
  let cid = 0;
  const quad = (x: number, z: number) => `${x < 0 ? 'w' : 'e'}${z < 0 ? 'n' : 's'}`;
  const put = (m: MatKey, g: THREE.BufferGeometry, x: number, z: number, layer = 0) => {
    const k = `${m}|${quad(x, z)}|${layer}`;
    let a = buckets.get(k); if (!a) { a = []; buckets.set(k, a); }
    g.deleteAttribute('uv');
    if (g.index) g = g.toNonIndexed();
    a.push(g);
  };
  const tr = (g: THREE.BufferGeometry, x: number, y: number, z: number, yaw = 0, pitch = 0) => {
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')).setPosition(x, y, z));
    return g;
  };
  /** Solid box with a collider. */
  const box = (m: MatKey, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0, collide = true, mat = 'concrete') => {
    put(m, tr(new THREE.BoxGeometry(w, h, d), x, y, z, yaw), x, z);
    if (collide) C.push({ kind: 'box', id: `xp_${cid++}`, mat: mat as never, c: { x, y, z }, h: { x: w / 2, y: h / 2, z: d / 2 }, yaw, pitch: 0 });
  };
  /** Flat paint / surface strip lying on the ground. */
  /** Flat strip lying on the ground. Overlapping strips (dirt under taxiways under runways under paint…) each get
   *  their own layer: a few mm higher, and a polygon offset that keeps the depth test apart at any distance
   *  (without it the merged asphalt flickered — z-fighting — wherever two strips crossed). */
  const flat = (m: MatKey, x: number, z: number, w: number, d: number, layer = 1, yaw = 0) =>
    put(m, tr(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), x, 0.02 + layer * 0.006, z, yaw), x, z, layer);
  const inCore = (x: number, z: number, pad = 0) => x > CORE.x0 - pad && x < CORE.x1 + pad && z > CORE.z0 - pad && z < CORE.z1 + pad;

  // ---------------------------------------------------------------- perimeter: fortified wall + towers
  const H = EXPANSE_HALF - 16, WALL_H = 5;
  for (const s of [-1, 1]) {
    box('concrete', 0, WALL_H / 2, s * H, H * 2 + 3, WALL_H, 3);
    box('concrete', s * H, WALL_H / 2, 0, 3, WALL_H, H * 2 + 3);
    // parapet crenellations (visual)
    for (let t = -H; t <= H; t += 12) {
      box('concrete', t, WALL_H + 0.45, s * H, 5, 0.9, 3.2, 0, false);
      box('concrete', s * H, WALL_H + 0.45, t, 3.2, 0.9, 5, 0, false);
    }
  }
  const towerModel = cloneModel('p2_watchtower');
  const towerAt: THREE.Matrix4[] = [];
  const seenT = new Set<string>();
  for (let t = -H; t <= H; t += 173) for (const [x, z] of [[t, -H], [t, H], [-H, t], [H, t]]) {
    const k = `${x},${z}`; if (seenT.has(k)) continue; seenT.add(k);
    if (towerModel) { towerAt.push(new THREE.Matrix4().makeScale(TOWER_SCALE, TOWER_SCALE, TOWER_SCALE).setPosition(x, 0, z)); C.push({ kind: 'box', id: `xp_${cid++}`, mat: 'metal' as never, c: { x, y: 5, z }, h: { x: 2.2, y: 5, z: 2.2 }, yaw: 0, pitch: 0 }); }
    else watchtower(x, z, 12);
  }
  // earth glacis outside the wall
  for (const s of [-1, 1]) {
    put('earth', tr(new THREE.BoxGeometry(H * 2 + 40, 3, 22), 0, 0.6, s * (H + 13), 0, s * 0.12), 0, s * H);
    put('earth', tr(new THREE.BoxGeometry(22, 3, H * 2 + 40), s * (H + 13), 0.6, 0, 0, 0), s * H, 0);
  }

  // ---------------------------------------------------------------- runways and taxiways
  const RW = [-520, 520];
  for (const z of RW) {
    flat('asphalt', 0, z, 1500, 46, 5);
    for (let x = -735; x <= 735; x += 30) flat('paint', x, z, 14, 0.9, 9);                 // centre line
    for (const e of [-1, 1]) flat('paint', 0, z + e * 21.5, 1500, 0.8, 9);                  // edge lines
    for (const e of [-1, 1]) for (let k = 0; k < 6; k++) flat('paint', e * 700, z - 15 + k * 6, 30, 2.2, 9); // piano keys
    // taxiway parallel to the runway, toward the core, with three links
    const tz = z + (z < 0 ? 95 : -95);
    flat('asphalt', 0, tz, 1300, 22, 4);
    for (const x of [-500, 0, 500]) flat('asphalt', x, (z + tz) / 2, 22, Math.abs(tz - z), 3);
    // apron with the hangar row behind the runway (away from the core)
    const az = z + (z < 0 ? -110 : 110);
    flat('asphalt', 0, az, 1200, 120, 2);
    for (let i = 0; i < 6; i++) hangar(-500 + i * 200, az + (z < 0 ? -40 : 40), z < 0 ? 0 : Math.PI);
    // runway lights
    for (let x = -740; x <= 740; x += 60) for (const e of [-1, 1]) box('metal', x, 0.25, z + e * 24.5, 0.3, 0.5, 0.3, 0, false);
  }

  // ---------------------------------------------------------------- roads: ring + spurs to every gate
  const RING = 640;
  for (const s of [-1, 1]) {
    flat('asphalt', 0, s * RING, RING * 2 + 14, 14, 6);
    flat('asphalt', s * RING, 0, 14, RING * 2 + 14, 7);
    for (let t = -RING; t <= RING; t += 24) { flat('paint', t, s * RING, 8, 0.35, 10); flat('paint', s * RING, t, 0.35, 8, 10); }
  }
  // KESTREL gates: north (x -28), south (x 24), west (z 0); NILE east gate (x 296)
  flat('dirt', -28, (-110 - RING) / 2, 12, RING - 110, 1);
  flat('dirt', 24, (110 + RING) / 2, 12, RING - 110, 1);
  flat('dirt', (-125 - RING) / 2, 0, RING - 125, 12, 1);
  flat('asphalt', (330 + RING) / 2, 0, RING - 330, 14, 8);

  // ---------------------------------------------------------------- hardened bunkers, depots, yards
  let bunkers = 0;
  const bunkerAt: [number, number, number][] = [
    [-380, -300, 0], [-260, -300, 0], [380, -300, 0], [500, -300, 0], [-380, 300, Math.PI], [-260, 300, Math.PI],
    [-700, -150, Math.PI / 2], [-700, 150, Math.PI / 2], [700, -200, -Math.PI / 2], [700, 200, -Math.PI / 2],
    [-200, -720, 0], [200, -720, 0], [-200, 720, Math.PI], [200, 720, Math.PI], [-560, 720, Math.PI], [560, -720, 0],
  ];
  for (const [x, z, yaw] of bunkerAt) { bunker(x, z, yaw); bunkers++; }
  // fuel depot (north-west): tanks in a bund
  for (let i = 0; i < 6; i++) fuelTank(-600 + (i % 3) * 28, -330 + Math.floor(i / 3) * 30, 9, 8);
  box('earth', -572, 0.8, -360, 100, 1.6, 2);
  box('earth', -572, 0.8, -270, 100, 1.6, 2);
  // container yards (east and south-west)
  for (let i = 0; i < 24; i++) container(690 + (i % 6) * 14, 300 + Math.floor(i / 6) * 8, i % 3 ? 0 : Math.PI / 2, i % 4 === 0);   // east band (Area 51 took the old yard)
  for (let i = 0; i < 18; i++) container(-460 + (i % 6) * 14, 380 + Math.floor(i / 6) * 8, 0, i % 5 === 0);
  // radar domes and a comms mast
  for (const [x, z] of [[-420, -620], [460, 620]]) radar(x, z);
  mast(120, -330);
  // barracks blocks near the ring road
  for (let i = 0; i < 5; i++) { box('concrete', -360 + i * 46, 3, 180, 34, 6, 14); box('roof', -360 + i * 46, 6.2, 180, 35, 0.4, 15, 0, false); }
  for (let i = 0; i < 4; i++) { box('concrete', 420 + i * 46, 3, -170, 34, 6, 14); box('roof', 420 + i * 46, 6.2, -170, 35, 0.4, 15, 0, false); }

  // ---------------------------------------------------------------- proving ground (south-east): track and tank-trap lanes
  const PG = { x: 470, z: 470 };
  for (let a = 0; a < 48; a++) {
    const t0 = (a / 48) * Math.PI * 2, t1 = ((a + 1) / 48) * Math.PI * 2;
    const x0 = PG.x + Math.cos(t0) * 150, z0 = PG.z + Math.sin(t0) * 95, x1 = PG.x + Math.cos(t1) * 150, z1 = PG.z + Math.sin(t1) * 95;
    const len = Math.hypot(x1 - x0, z1 - z0);
    flat('dirt', (x0 + x1) / 2, (z0 + z1) / 2, len + 2, 16, 1, Math.atan2(x1 - x0, z1 - z0) + Math.PI / 2);
  }
  for (let lane = 0; lane < 3; lane++) for (let k = 0; k < 8; k++) {
    const x = PG.x - 70 + k * 20, z = PG.z - 30 + lane * 30 + (k % 2 ? 6 : -6);
    hedgehog(x, z);
  }
  for (let k = 0; k < 5; k++) box('earth', PG.x - 40 + k * 24, 0.7, PG.z + 70, 14, 1.4, 4, 0.3 * (k % 2 ? 1 : -1));

  // ---------------------------------------------------------------- scattered cover in the open desert
  let seed = 9;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 70; i++) {
    const x = (rnd() * 2 - 1) * (H - 60), z = (rnd() * 2 - 1) * (H - 60);
    if (inCore(x, z, 40) || RW.some(r => Math.abs(z - r) < 140) || Math.abs(Math.abs(x) - RING) < 20 || Math.abs(Math.abs(z) - RING) < 20) continue;
    if (Math.hypot(x - PG.x, z - PG.z) < 180) continue;
    if (RESERVED.some(([x0, z0, x1, z1]) => x > x0 - 10 && x < x1 + 10 && z > z0 - 10 && z < z1 + 10)) continue;
    if (rnd() < 0.5) box('concrete', x, 0.9, z, 4, 1.8, 0.8, rnd() * Math.PI);          // jersey / T-wall
    else box('olive', x, 1.3, z, 6, 2.6, 2.4, rnd() * Math.PI, true, 'metal');            // derelict container
  }

  // ---------------------------------------------------------------- builders
  function watchtower(x: number, z: number, h: number): void {
    for (const [dx, dz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) box('steel', x + dx, h / 2, z + dz, 0.3, h, 0.3, 0, false);
    box('concrete', x, h + 0.2, z, 4.6, 0.4, 4.6, 0, false);
    box('metal', x, h + 1.3, z, 4.6, 1.8, 4.6, 0, false);
    box('roof', x, h + 2.5, z, 5.4, 0.3, 5.4, 0, false);
    C.push({ kind: 'box', id: `xp_${cid++}`, mat: 'metal' as never, c: { x, y: h / 2, z }, h: { x: 1.8, y: h / 2, z: 1.8 }, yaw: 0, pitch: 0 });
  }
  function hangar(x: number, z: number, yaw: number): void {
    const W = 52, D = 40, Hh = 15;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const at = (lx: number, lz: number): [number, number] => [x + c * lx + s * lz, z - s * lx + c * lz];
    // back wall and sides (open front faces the runway)
    let p = at(0, -D / 2); box('metal', p[0], Hh / 2, p[1], W, Hh, 1, yaw, true, 'metal');
    p = at(-W / 2, 0); box('metal', p[0], Hh / 2, p[1], 1, Hh, D, yaw, true, 'metal');
    p = at(W / 2, 0); box('metal', p[0], Hh / 2, p[1], 1, Hh, D, yaw, true, 'metal');
    // arched roof: a half cylinder along the depth
    const roof = new THREE.CylinderGeometry(W / 2, W / 2, D, 24, 1, true, -Math.PI / 2, Math.PI);
    roof.rotateX(-Math.PI / 2); roof.scale(1, 0.32, 1);      // arch upward, ridge along the depth
    put('roof', tr(roof, x, Hh, z, yaw), x, z);
    p = at(0, 0); flat('concrete', p[0], p[1], W - 2, D - 2, 2, yaw);
    // hangar door frame lintel
    p = at(0, D / 2); box('steel', p[0], Hh - 0.5, p[1], W, 1, 0.8, yaw, false);
  }
  function bunker(x: number, z: number, yaw: number): void {
    box('concrete', x, 2, z, 12, 4, 9, yaw);
    put('earth', tr(new THREE.CylinderGeometry(9, 10, 3, 14), x, 4.2, z, yaw), x, z);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    box('steel', x + s * 4.55, 1.4, z + c * 4.55, 4, 2.8, 0.2, yaw, false);
  }
  function fuelTank(x: number, z: number, r: number, h: number): void {
    put('steel', tr(new THREE.CylinderGeometry(r, r, h, 24), x, h / 2, z), x, z);
    put('steel', tr(new THREE.CylinderGeometry(r * 0.9, r, 1.4, 24), x, h + 0.7, z), x, z);
    C.push({ kind: 'box', id: `xp_${cid++}`, mat: 'metal' as never, c: { x, y: h / 2, z }, h: { x: r * 0.8, y: h / 2, z: r * 0.8 }, yaw: Math.PI / 4, pitch: 0 });
  }
  function container(x: number, z: number, yaw: number, stack: boolean): void {
    box(stack ? 'rust' : 'olive', x, 1.3, z, 12, 2.6, 2.4, yaw, true, 'metal');
    if (stack) box('olive', x, 3.9, z, 12, 2.6, 2.4, yaw, true, 'metal');
  }
  function radar(x: number, z: number): void {
    box('concrete', x, 4, z, 10, 8, 10);
    put('paint', tr(new THREE.SphereGeometry(7, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), x, 8, z), x, z);
  }
  function mast(x: number, z: number): void {
    for (let i = 0; i < 8; i++) box('steel', x, 4 + i * 8, z, 1.4 - i * 0.12, 8, 1.4 - i * 0.12, 0, i === 0);
  }
  function hedgehog(x: number, z: number): void {
    for (const yaw of [0, Math.PI / 3, -Math.PI / 3]) put('rust', tr(new THREE.BoxGeometry(0.25, 0.25, 2.4), x, 0.9, z, yaw, 0.6), x, z);
    C.push({ kind: 'box', id: `xp_${cid++}`, mat: 'metal' as never, c: { x, y: 0.8, z }, h: { x: 0.9, y: 0.8, z: 0.9 }, yaw: 0, pitch: 0 });
  }

  // ---------------------------------------------------------------- meshes
  const root = new THREE.Group(); root.name = 'expanse';
  if (towerModel) root.add(instanced(towerModel, towerAt, shadows, 'xp_towers'));
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  let meshes = 0;
  for (const [k, list] of buckets) {
    const [m, , ls] = k.split('|') as [MatKey, string, string];
    const layer = Number(ls) || 0;
    let mat = mats.get(`${m}|${layer}`);
    if (!mat) {
      const [col, rough, metal] = COLORS[m];
      mat = new THREE.MeshStandardMaterial({ color: col, roughness: rough, metalness: metal, side: m === 'roof' ? THREE.DoubleSide : THREE.FrontSide });
      if (layer > 0) { mat.polygonOffset = true; mat.polygonOffsetFactor = -layer; mat.polygonOffsetUnits = -layer * 4; }
      mats.set(`${m}|${layer}`, mat);
    }
    const geo = mergeGeometries(list, false);
    if (!geo) continue;
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `xp_${k}`;
    const ground = m === 'asphalt' || m === 'dirt';
    mesh.castShadow = shadows && !ground;
    mesh.receiveShadow = shadows;
    mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    root.add(mesh);
    meshes++;
  }
  return { root, colliders: C, stats: { colliders: C.length, meshes, hangars: 12, bunkers } };
}

/** Online mode: KESTREL's perimeter opens at its four gates (gaps between the posts) so vehicles can drive out. */
export function openKestrelGates(): { remove: string[]; add: Collider[] } {
  const wall = (id: string, cx: number, cz: number, hx: number, hz: number): Collider => ({ kind: 'box', id, mat: 'invisible' as never, c: { x: cx, y: 4, z: cz }, h: { x: hx, y: 5, z: hz }, yaw: 0, pitch: 0 });
  // gap = the 9 m between each gate's posts
  const add: Collider[] = [
    // north: posts at x -32.5 .. -23.5, z -45.5
    wall('bound_n_w', (-61 + -32.5) / 2, -45.5, (-32.5 + 61) / 2, 0.5), wall('bound_n_e', (-23.5 + 61) / 2, -45.5, (61 + 23.5) / 2, 0.5),
    // south: posts at x 19.5 .. 28.5, z 45.5
    wall('bound_s_w', (-61 + 19.5) / 2, 45.5, (19.5 + 61) / 2, 0.5), wall('bound_s_e', (28.5 + 61) / 2, 45.5, (61 - 28.5) / 2, 0.5),
    // west: posts at z -4.5 .. 4.5, x -60.5
    wall('bound_w_n', -60.5, (-45 + -4.5) / 2, 0.5, (45 - 4.5) / 2), wall('bound_w_s', -60.5, (4.5 + 45) / 2, 0.5, (45 - 4.5) / 2),
    // east: same as the drive to NILE
    wall('bound_e_n', 60.5, (-45 + -4.5) / 2, 0.5, (45 - 4.5) / 2), wall('bound_e_s', 60.5, (4.5 + 45) / 2, 0.5, (45 - 4.5) / 2),
  ];
  return { remove: ['bound_n', 'bound_s', 'bound_w', 'bound_e', 'gate_e_door', 'road_wall_-1', 'road_wall_1', 'b2_gate_road_door'], add };
}

/**
 * Online map: NILE's four outer gates open like KESTREL's (the full perimeter walls are swapped
 * for segments that stop at each gate's posts; the road gate is already a gap).
 */
export function openNileGates(): { remove: string[]; add: Collider[] } {
  const wall = (id: string, x0: number, z0: number, x1: number, z1: number): Collider => ({ kind: 'box', id, mat: 'invisible' as never, c: { x: (x0 + x1) / 2, y: 4, z: (z0 + z1) / 2 }, h: { x: (x1 - x0) / 2, y: 5, z: (z1 - z0) / 2 }, yaw: 0, pitch: 0 });
  const add: Collider[] = [
    // north (z -42.5): gates at x 250 (posts 245.5 / 254.5) and 284 (279.5 / 288.5)
    wall('b2_bound_n_a', 183, -43, 245.5, -42), wall('b2_bound_n_b', 254.5, -43, 279.5, -42), wall('b2_bound_n_c', 288.5, -43, 297, -42),
    // south (z 42.5): gate at x 224 (posts 219.5 / 228.5)
    wall('b2_bound_s_a', 183, 42, 219.5, 43), wall('b2_bound_s_b', 228.5, 42, 297, 43),
    // east (x 296.5): gate at z 0 (posts -4.5 / 4.5)
    wall('b2_bound_e_a', 296, -42, 297, -4.5), wall('b2_bound_e_b', 296, 4.5, 297, 42),
  ];
  return { remove: ['b2_bound_n', 'b2_bound_s', 'b2_bound_e'], add };
}
