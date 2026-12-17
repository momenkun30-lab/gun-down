// Authoring source for the second base, Forward Base NILE (قاعدة النيل), where waves 5-10 are
// fought after the drive out of KESTREL. Same conventions as kestrel-src.ts (+X east, +Z south,
// ground y = 0), built directly in world coordinates around BASE2_CENTER so both bases share one
// physics world. tools/bake-layout.ts bakes it to src/world/base2-layout.json.
import { fillCover } from './kestrel-src';
import type { AirLane, BoxCollider, Collider, CoverClass, Landmark, Rect, SpawnGate, SupplyDrop, SurfaceMat, WorldLayout } from './layout-types';

/** Centre of base 2 (KESTREL is centred on the origin). */
export const BASE2_CENTER = { x: 240, z: 0 };
/** Half sizes of base 2's walled area. */
export const BASE2_HALF = { x: 56, z: 42 };
/** The road from KESTREL's east gate to base 2's west gate (centre line z = 0). */
export const ROAD = { x0: 61, x1: BASE2_CENTER.x - BASE2_HALF.x, halfWidth: 7 };
/** Where the drive ends: inside base 2's west gate. */
export const ARRIVAL = { x: BASE2_CENTER.x - 44, z: 0 };
/** Open ground by the east gate where enemy tanks stop and fire. */
export const TANK_YARD = { x0: BASE2_CENTER.x + 28, x1: BASE2_CENTER.x + 52, z0: -14, z1: 14 };

interface BoxOpts { y0?: number; yaw?: number; cover?: CoverClass; group?: string; elevated?: boolean; seeThrough?: boolean }

export function buildBase2(): WorldLayout {
  const C: Collider[] = [];
  let auto = 0;
  const X = BASE2_CENTER.x, Z = BASE2_CENTER.z;
  const box = (id: string, lx: number, lz: number, w: number, d: number, h: number, mat: SurfaceMat, o: BoxOpts = {}): BoxCollider => {
    const y0 = o.y0 ?? 0;
    const b: BoxCollider = { kind: 'box', id: `b2_${id}`, mat, c: { x: X + lx, y: y0 + h / 2, z: Z + lz }, h: { x: w / 2, y: h / 2, z: d / 2 }, yaw: o.yaw ?? 0, pitch: 0 };
    if (o.cover) b.cover = o.cover;
    if (o.group) b.group = o.group;
    if (o.seeThrough) b.seeThrough = true;
    C.push(b);
    return b;
  };
  const aabb = (id: string, x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, mat: SurfaceMat, o: BoxOpts = {}) =>
    box(id, (x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, y1 - y0, mat, { ...o, y0 });
  const cyl = (id: string, lx: number, lz: number, r: number, h: number, mat: SurfaceMat, group: string) =>
    C.push({ kind: 'cyl', id: `b2_${id}`, mat, c: { x: X + lx, y: h / 2, z: Z + lz }, r, hh: h / 2, cover: 'high', group });

  const HX = BASE2_HALF.x, HZ = BASE2_HALF.z;
  // ---------------------------------------------------------------- perimeter (the west gate is the road entrance; a blast door closes it behind the player)
  aabb('bound_n', -HX - 1, -HZ - 1, HX + 1, -HZ, -1, 9, 'invisible');
  aabb('bound_s', -HX - 1, HZ, HX + 1, HZ + 1, -1, 9, 'invisible');
  aabb('bound_e', HX, -HZ, HX + 1, HZ, -1, 9, 'invisible');
  aabb('bound_w_n', -HX - 1, -HZ, -HX, -ROAD.halfWidth, -1, 9, 'invisible');
  aabb('bound_w_s', -HX - 1, ROAD.halfWidth, -HX, HZ, -1, 9, 'invisible');

  // ---------------------------------------------------------------- HQ block and comms mast (north-west)
  aabb('hq', -34, -34, -16, -22, 0, 6.5, 'concrete', { cover: 'high', group: 'hq' });
  aabb('hq_annex', -16, -30, -8, -24, 0, 3.4, 'concrete', { cover: 'high', group: 'hq' });
  aabb('mast', -2, -37, 1, -34, 0, 16, 'metal', { cover: 'high', group: 'mast' });
  // ---------------------------------------------------------------- barracks (prefab containers, south-west)
  aabb('barracks_a', -38, 22, -20, 27, 0, 3.2, 'container', { cover: 'high', group: 'barracks' });
  aabb('barracks_b', -38, 31, -20, 36, 0, 3.2, 'container', { cover: 'high', group: 'barracks' });
  // ---------------------------------------------------------------- fuel depot (north-east)
  for (const [i, lx] of [24, 31, 38].entries()) cyl(`fuel_${i}`, lx, -31, 2.4, 4.4, 'fuelTank', 'fuel');
  aabb('fuel_wall', 20, -25.5, 42, -24.8, 0, 1.3, 'barrier', { cover: 'low', group: 'fuel' });
  // ---------------------------------------------------------------- container yard (centre-south) and motor pool
  aabb('cont_a', 8, 8, 20.2, 10.4, 0, 2.6, 'container', { cover: 'high', group: 'containers' });
  aabb('cont_b', 8, 8, 20.2, 10.4, 2.6, 5.2, 'container', { group: 'containers' });
  aabb('cont_c', 14, 20, 16.4, 32.2, 0, 2.6, 'container', { cover: 'high', group: 'containers' });
  aabb('cont_d', -12, -14, -9.6, -1.8, 0, 2.6, 'container', { cover: 'high', group: 'containers' });
  aabb('shed', 24, 16, 40, 28, 0, 0.3, 'concrete', { group: 'shed' });
  for (const [px, pz] of [[24.4, 16.4], [39.6, 16.4], [24.4, 27.6], [39.6, 27.6]]) aabb(`shed_post_${px}_${pz}`, px - 0.25, pz - 0.25, px + 0.25, pz + 0.25, 0, 4.2, 'metal', { group: 'shed' });
  aabb('shed_roof', 24, 16, 40, 28, 4.2, 4.5, 'metal', { group: 'shed' });
  // ---------------------------------------------------------------- T-walls and bunkers
  const tLine = (id: string, x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / 1.6)), yaw = Math.atan2(x1 - x0, z1 - z0); // local Z along the row
    for (let i = 0; i < n; i++) { const t = (0.5 + i) / n; box(`${id}_${i}`, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, 0.6, 1.6, 3.6, 'tWall', { cover: 'high', group: 'twall', yaw }); }
  };
  tLine('tw_road_n', -30, -9, -18, -9);
  tLine('tw_road_s', 0, 9, 6, 9);
  tLine('tw_yard_n', 24, -16.4, 24, -10);
  tLine('tw_yard_s', 24, 10, 24, 14.4);
  tLine('tw_hq', -12, -20, -4, -20);
  const bunker = (id: string, lx: number, lz: number, yaw: number) => {
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const at = (x: number, z: number) => [lx + ca * x + sa * z, lz - sa * x + ca * z];
    const part = (pid: string, x0: number, z0: number, x1: number, z1: number) => { const [cx, cz] = at((x0 + x1) / 2, (z0 + z1) / 2); box(`${id}_${pid}`, cx, cz, x1 - x0, z1 - z0, 1.2, 'sandbag', { cover: 'low', group: 'bunker', yaw }); };
    part('back', -1.9, -2.0, 1.9, -1.2); part('l', -1.9, -1.2, -1.1, 2.0); part('r', 1.1, -1.2, 1.9, 2.0);
  };
  bunker('bk_w', -36, 0, -Math.PI / 2);
  bunker('bk_c', 2, -16, 0);
  bunker('bk_s', -6, 36, Math.PI);
  bunker('bk_e', 16, -2, Math.PI / 2);
  box('bags_hq', -24, -18.6, 4, 0.9, 1.15, 'sandbag', { cover: 'low', group: 'sandbag' });
  box('bags_fuel', 31, -21, 4, 0.9, 1.15, 'sandbag', { cover: 'low', group: 'sandbag' });

  // ---------------------------------------------------------------- data markers
  const g = (id: string, name: string, lx: number, lz: number, fx: number, fz: number): SpawnGate => ({ id, name, pos: { x: X + lx, z: Z + lz }, facing: { x: fx, z: fz } });
  const spawnGates: SpawnGate[] = [
    g('b2_gate_n', 'North Gate', 10, -40, 0, 1),
    g('b2_gate_ne', 'North-East Gate', 44, -40, 0, 1),
    g('b2_gate_e', 'East Gate', 54, 0, -1, 0),
    g('b2_gate_s', 'South Gate', -16, 40, 0, -1),
    // the road entrance: listed so the berm and fence are cut open; never used to spawn enemies
    g(ROAD_GATE_ID, 'Road Gate', -54, 0, 1, 0),
  ];
  for (const sg of spawnGates) {
    if (sg.id === ROAD_GATE_ID) continue;
    const bx = sg.pos.x - sg.facing.x * 2, bz = sg.pos.z - sg.facing.z * 2, px = -sg.facing.z, pz = sg.facing.x;
    for (const s of [-1, 1]) C.push({ kind: 'box', id: `${sg.id}_post_${s > 0 ? 'r' : 'l'}`, mat: 'concrete', cover: 'high', group: 'gatepost', c: { x: bx + sg.facing.x + px * 4.5 * s, y: 1.4, z: bz + sg.facing.z + pz * 4.5 * s }, h: { x: 1, y: 1.4, z: 1 }, yaw: 0, pitch: 0 });
  }
  const lane = (id: string, name: string, fx: number, fy: number, fz: number, ty: number, w: number): AirLane => ({ id, name, from: { x: X + fx, y: fy, z: Z + fz }, to: { x: X, y: ty, z: Z }, width: w });
  const airLanes: AirLane[] = [
    lane('b2_air_n', 'North approach', 10, 50, -170, 34, 30),
    lane('b2_air_e', 'East approach', 190, 56, 6, 38, 34),
    lane('b2_air_s', 'South approach', -20, 50, 170, 36, 30),
    lane('b2_air_ne', 'North-east approach', 150, 58, -140, 40, 34),
  ];
  const d = (id: string, lx: number, lz: number): SupplyDrop => ({ id, pos: { x: X + lx, z: Z + lz } });
  const supplyDrops: SupplyDrop[] = [d('b2_drop_1', -26, -12), d('b2_drop_2', 4, -26), d('b2_drop_3', 0, 22), d('b2_drop_4', -28, 16), d('b2_drop_5', 30, 4), d('b2_drop_6', 12, -10)];
  const playerSpawn = { pos: { x: ARRIVAL.x, y: 0.05, z: ARRIVAL.z }, yaw: -Math.PI / 2 };
  const R = (id: string, x0: number, z0: number, x1: number, z1: number): Rect => ({ id, min: { x: X + x0, z: Z + z0 }, max: { x: X + x1, z: Z + z1 } });
  const landmarks: Landmark[] = [
    { id: 'b2_hq', name: 'HQ block', min: { x: X - 34, z: Z - 34 }, max: { x: X - 8, z: Z - 22 } },
    { id: 'b2_fuel', name: 'Fuel depot', min: { x: X + 20, z: Z - 34 }, max: { x: X + 42, z: Z - 24 } },
    { id: 'b2_yard', name: 'Tank yard', min: { x: TANK_YARD.x0, z: TANK_YARD.z0 }, max: { x: TANK_YARD.x1, z: TANK_YARD.z1 } },
  ];
  const B = { min: { x: X - HX, z: Z - HZ }, max: { x: X + HX, z: Z + HZ } };
  fillCover(C, B, [
    ...spawnGates.map(s => ({ x: s.pos.x, z: s.pos.z, r: 4 })),
    ...supplyDrops.map(s => ({ x: s.pos.x, z: s.pos.z, r: 2.5 })),
    // road through the base, the arrival area and the tank yard stay open
    ...Array.from({ length: 23 }, (_, i) => ({ x: X - HX + i * 5, z: Z, r: 5 })),
    ...Array.from({ length: 12 }, (_, i) => ({ x: TANK_YARD.x0 + (i % 4) * 7, z: -12 + Math.floor(i / 4) * 12, r: 6 })),
    { x: ARRIVAL.x, z: ARRIVAL.z, r: 7 },
  ], () => `b2_fill_${auto++}`);
  return {
    name: 'Forward Base NILE', version: 1, bounds: B, playerSpawn, colliders: C, spawnGates, airLanes, supplyDrops,
    coverPoints: [], elevated: [], landmarks,
    surfaces: {
      runway: R('b2_road', -HX, -4, HX, 4),
      aprons: [R('b2_helipad', -6, 16, 10, 32), R('b2_yard', TANK_YARD.x0 - X, TANK_YARD.z0, TANK_YARD.x1 - X, TANK_YARD.z1), R('b2_hq_front', -34, -22, -8, -12)],
      pads: [R('b2_shed_floor', 24, 16, 40, 28)],
    },
  };
}

export const ROAD_GATE_ID = 'b2_gate_road';

/** Physics-only walls and visible barriers along the road between the two bases. */
export function roadColliders(): Collider[] {
  const C: Collider[] = [];
  const len = ROAD.x1 - ROAD.x0, cx = (ROAD.x0 + ROAD.x1) / 2, hw = ROAD.halfWidth;
  for (const s of [-1, 1]) {
    C.push({ kind: 'box', id: `road_wall_${s}`, mat: 'invisible', c: { x: cx, y: 2, z: s * (hw + 2) }, h: { x: len / 2 + 1, y: 3, z: 0.5 }, yaw: 0, pitch: 0 });
    for (let x = ROAD.x0 + 6; x < ROAD.x1 - 4; x += 9) C.push({ kind: 'box', id: `road_bar_${s}_${x}`, mat: 'barrier', group: 'barrier', c: { x, y: 0.45, z: s * (hw + 0.8) }, h: { x: 1.5, y: 0.45, z: 0.3 }, yaw: 0, pitch: 0 });
  }
  return C;
}
