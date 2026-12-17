// Authoring source for Airbase KESTREL (about 120 x 90 m playable).
// Hand-placed landmarks + a deterministic, seeded cover fill so open ground has
// cover every 8-10 m. tools/bake-layout.ts runs this, validates the result and
// writes src/world/kestrel-layout.json, which is the only thing the game loads.
//
// Axes: +X east, +Z south, +Y up. Ground at y = 0. Runway runs east-west.
import { footprintDistance } from './geom';
import type {
  AirLane, BoxCollider, Collider, CoverClass, ElevatedSpot, Landmark,
  Rect, SpawnGate, SupplyDrop, SurfaceMat, WorldLayout,
} from './layout-types';

const HALF_PI = Math.PI / 2; // used by the cover fill orientations

interface BoxOpts {
  y0?: number; yaw?: number; cover?: CoverClass; group?: string;
  elevated?: boolean; seeThrough?: boolean;
}

export function buildKestrel(): WorldLayout {
  const C: Collider[] = [];
  let auto = 0;

  /** Box by footprint centre (x,z), size w (local X) x d (local Z), height h from y0. */
  const box = (id: string, x: number, z: number, w: number, d: number, h: number, mat: SurfaceMat, o: BoxOpts = {}): BoxCollider => {
    const y0 = o.y0 ?? 0;
    const b: BoxCollider = {
      kind: 'box', id, mat, c: { x, y: y0 + h / 2, z }, h: { x: w / 2, y: h / 2, z: d / 2 },
      yaw: o.yaw ?? 0, pitch: 0,
    };
    if (o.cover) b.cover = o.cover;
    if (o.group) b.group = o.group;
    if (o.elevated) b.elevated = true;
    if (o.seeThrough) b.seeThrough = true;
    C.push(b);
    return b;
  };
  const aabb = (id: string, x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, mat: SurfaceMat, o: BoxOpts = {}) =>
    box(id, (x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, y1 - y0, mat, { ...o, y0 });
  /** Ramp whose TOP surface runs from (x0,y0,z0) to (x1,y1,z1); low end sunk 0.3 m into the ground. */
  const ramp = (id: string, x0: number, z0: number, y0: number, x1: number, z1: number, y1: number, width: number, mat: SurfaceMat, group: string) => {
    const dx = x1 - x0, dz = z1 - z0, rise = y1 - y0;
    const horiz = Math.hypot(dx, dz);
    const ux = dx / horiz, uz = dz / horiz;
    const slope = Math.atan2(rise, horiz);
    const ext = 0.3;
    const sx = x0 - ux * ext * Math.cos(slope), sz = z0 - uz * ext * Math.cos(slope), sy = y0 - ext * Math.sin(slope);
    const len = Math.hypot(x1 - sx, z1 - sz, y1 - sy);
    const t = 0.3;
    const yaw = Math.atan2(dx, dz);
    const pitch = -slope;
    const nx = Math.sin(yaw) * Math.sin(pitch), ny = Math.cos(pitch), nz = Math.cos(yaw) * Math.sin(pitch);
    const mx = (sx + x1) / 2, my = (sy + y1) / 2, mz = (sz + z1) / 2;
    const r: BoxCollider = {
      kind: 'box', id, mat, group, ramp: true,
      c: { x: mx - nx * t / 2, y: my - ny * t / 2, z: mz - nz * t / 2 },
      h: { x: width / 2, y: t / 2, z: len / 2 }, yaw, pitch,
    };
    C.push(r);
    return r;
  };
  /** Local frame: (lx, lz) → world via Ry(yaw), so whole structures can be rotated. */
  const frame = (ox: number, oz: number, yaw: number) => {
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const wx = (lx: number, lz: number) => ox + ca * lx + sa * lz;
    const wz = (lx: number, lz: number) => oz - sa * lx + ca * lz;
    return {
      yaw,
      wx, wz,
      /** local AABB (x0..x1, z0..z1) as a rotated box */
      box: (id: string, x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, mat: SurfaceMat, o: BoxOpts = {}) => {
        const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
        return box(id, wx(cx, cz), wz(cx, cz), x1 - x0, z1 - z0, y1 - y0, mat, { ...o, y0, yaw: yaw + (o.yaw ?? 0) });
      },
      ramp: (id: string, x0: number, z0: number, y0: number, x1: number, z1: number, y1: number, w: number, mat: SurfaceMat, group: string) =>
        ramp(id, wx(x0, z0), wz(x0, z0), y0, wx(x1, z1), wz(x1, z1), y1, w, mat, group),
    };
  };

  // ---------------------------------------------------------------- bounds (berm toe)
  const B = { min: { x: -60, z: -45 }, max: { x: 60, z: 45 } };
  aabb('bound_n', -61, -46, 61, -45, -1, 9, 'invisible');
  aabb('bound_s', -61, 45, 61, 46, -1, 9, 'invisible');
  aabb('bound_w', -61, -45, -60, 45, -1, 9, 'invisible');
  aabb('bound_e', 60, -45, 61, 45, -1, 9, 'invisible');

  // ---------------------------------------------------------------- hangars (ref: arched corrugated, wide open bay, trusses)
  // Local frame: width along X (22 m), depth along Z (20 m), open bay at local +Z.
  const hangar = (g: string, ox: number, oz: number, yaw: number, mezzanine: boolean) => {
    const f = frame(ox, oz, yaw);
    const H = 8, t = 0.4;
    f.box(`${g}_back_a`, -11, -10, -1.5, -10 + t, 0, H, 'hangar', { group: g });
    f.box(`${g}_back_b`, 1.5, -10, 11, -10 + t, 0, H, 'hangar', { group: g });
    f.box(`${g}_door_lintel`, -1.5, -10, 1.5, -10 + t, 3.2, H, 'hangar', { group: g });
    f.box(`${g}_side_l`, -11, -10, -11 + t, 10, 0, H, 'hangar', { group: g });
    f.box(`${g}_side_r`, 11 - t, -10, 11, 10, 0, H, 'hangar', { group: g });
    f.box(`${g}_front_l`, -11 + t, 10 - t, -7.6, 10, 0, H, 'hangar', { group: g, cover: 'high' });
    f.box(`${g}_front_r`, 7.6, 10 - t, 11 - t, 10, 0, H, 'hangar', { group: g, cover: 'high' });
    f.box(`${g}_header`, -7.6, 10 - t, 7.6, 10, 6.6, H, 'hangar', { group: g });
    f.box(`${g}_roof`, -11, -10, 11, 10, H, H + 0.3, 'invisible', { group: g });
    // sandbag walls at the outside corners of the bay (ref image)
    f.box(`${g}_bags_l`, -11, 10, -7.6, 10.9, 0, 1.0, 'sandbag', { group: 'sandbag', cover: 'low' });
    f.box(`${g}_bags_r`, 7.6, 10, 11, 10.9, 0, 1.0, 'sandbag', { group: 'sandbag', cover: 'low' });
    // interior work areas
    f.box(`${g}_crates`, -9, -8, -6.6, -5.6, 0, 2.4, 'crate', { group: 'crateStack', cover: 'high' });
    f.box(`${g}_tug`, 1, -1.5, 3, 2, 0, 1.3, 'metal', { group: g, cover: 'low' });
    f.box(`${g}_bench`, -10.6, 2, -9.7, 5, 0, 1.0, 'metal', { group: g, cover: 'low' });
    f.box(`${g}_pallet`, 5, 5, 6.6, 6.6, 0, 1.0, 'metal', { group: 'barrels', cover: 'low' });
    f.box(`${g}_cart`, -4.2, 4.6, -1.8, 6.2, 0, 1.2, 'metal', { group: g, cover: 'low' });
    f.box(`${g}_toolcart`, -6.2, -3, -4.2, -1.4, 0, 1.1, 'metal', { group: g, cover: 'low' });
    if (mezzanine) {
      f.box(`${g}_mezz`, -10.6, -9.6, 10.6, -6, 2.7, 3.0, 'metal', { group: g, elevated: true });
      f.box(`${g}_rail`, -10.6, -6.15, 8.6, -6, 3.0, 4.0, 'metal', { group: g, seeThrough: true });
      f.box(`${g}_post_a`, -5.15, -6.35, -4.85, -6.05, 0, 2.7, 'metal', { group: g });
      f.box(`${g}_post_b`, 2.85, -6.35, 3.15, -6.05, 0, 2.7, 'metal', { group: g });
      f.ramp(`${g}_ramp`, 9.8, 3, 0, 9.8, -6, 3.0, 1.6, 'metal', g);
    } else {
      f.box(`${g}_lockers`, 9.8, -6, 10.6, -2, 0, 2.2, 'metal', { group: g, cover: 'high' });
    }
    return f;
  };
  const hA = hangar('hangarA', -42, -27, Math.PI / 2, false); // NW, bay faces east toward the taxiway
  const hB = hangar('hangarB', 44, 27, -Math.PI / 2, true); // SE, bay faces west toward the runway

  // ---------------------------------------------------------------- control tower + annex (ref: brutalist, octagonal cab, exterior stairs)
  aabb('tower_body', 10, -40, 16, -34, 0, 8, 'concrete', { cover: 'high', group: 'tower' });
  aabb('tower_cab', 11, -39, 15, -35, 8, 11, 'glass', { group: 'tower', seeThrough: true });
  aabb('tower_cab_roof', 10.6, -39.4, 15.4, -34.6, 11, 11.4, 'concrete', { group: 'tower' });
  aabb('annex', 16, -41, 26, -32, 0, 3.6, 'concrete', { cover: 'high', group: 'tower', elevated: true });
  aabb('annex_landing', 24, -32, 26, -30.2, 0, 3.6, 'concrete', { group: 'tower' });
  aabb('annex_par_n', 16, -41, 26, -40.7, 3.6, 4.5, 'concrete', { group: 'tower' });
  aabb('annex_par_e', 25.7, -40.7, 26, -32, 3.6, 4.5, 'concrete', { group: 'tower' });
  aabb('annex_par_s', 16.3, -32.3, 24, -32, 3.6, 4.5, 'concrete', { group: 'tower' });
  aabb('annex_par_w1', 16, -40.7, 16.3, -40, 3.6, 4.5, 'concrete', { group: 'tower' });
  aabb('annex_par_w2', 16, -34, 16.3, -32, 3.6, 4.5, 'concrete', { group: 'tower' });
  aabb('annex_par_l', 24, -30.5, 26, -30.2, 3.6, 4.5, 'concrete', { group: 'tower' });
  aabb('annex_par_le', 25.7, -32, 26, -30.5, 3.6, 4.5, 'concrete', { group: 'tower' });
  ramp('tower_stairs', 15.5, -31.1, 0, 24, -31.1, 3.6, 1.6, 'metal', 'tower');

  // ---------------------------------------------------------------- fuel point (ref: tanker, canopy, red barrels on pallets)
  box('fuel_tanker', -19, -37, 9, 2.5, 3.2, 'metal', { cover: 'high', group: 'tanker' });
  for (const [px, pz] of [[-12.6, -40.6], [-4.4, -40.6], [-12.6, -33.4], [-4.4, -33.4]] as const) {
    box(`fuel_post_${px}_${pz}`, px, pz, 0.25, 0.25, 3.4, 'metal', { group: 'fuel' });
  }
  aabb('fuel_canopy', -13, -41, -4, -33, 3.4, 3.6, 'metal', { group: 'fuel', elevated: true });
  aabb('fuel_rail_n', -13, -41, -4, -40.9, 3.6, 4.6, 'metal', { group: 'fuel', seeThrough: true });
  aabb('fuel_rail_w', -13, -40.9, -12.9, -33, 3.6, 4.6, 'metal', { group: 'fuel', seeThrough: true });
  aabb('fuel_rail_e', -4.1, -40.9, -4, -33, 3.6, 4.6, 'metal', { group: 'fuel', seeThrough: true });
  aabb('fuel_rail_s', -12.9, -33.1, -6.4, -33, 3.6, 4.6, 'metal', { group: 'fuel', seeThrough: true });
  ramp('fuel_stairs', -5.2, -25, 0, -5.2, -33, 3.6, 1.6, 'metal', 'fuel');
  box('fuel_barrels_a', -10.5, -37.5, 2.0, 1.6, 1.0, 'metal', { cover: 'low', group: 'barrels' });
  box('fuel_barrels_b', -7.0, -37.5, 2.0, 1.6, 1.0, 'metal', { cover: 'low', group: 'barrels' });

  // ---------------------------------------------------------------- wrecked cargo plane (ref: broken open, hollow, run-through)
  // Local frame: fuselage along X (tail at +X), width along Z.
  const pw = frame(6, 26, 0.45);
  pw.box('wreck_floor', -12, -2.8, 12, 2.8, 0, 0.25, 'wreck', { group: 'wreck' });
  pw.box('wreck_l_a', -12, -2.8, -6, -2.5, 0, 4.4, 'wreck', { group: 'wreck', cover: 'high' });
  pw.box('wreck_l_b', -2, -2.8, 6, -2.5, 0, 4.4, 'wreck', { group: 'wreck', cover: 'high' });
  pw.box('wreck_l_c', 9.5, -2.8, 12, -2.5, 0, 4.4, 'wreck', { group: 'wreck', cover: 'high' });
  pw.box('wreck_r_a', -12, 2.5, -8, 2.8, 0, 4.4, 'wreck', { group: 'wreck', cover: 'high' });
  pw.box('wreck_r_b', -4, 2.5, 12, 2.8, 0, 4.4, 'wreck', { group: 'wreck', cover: 'high' });
  pw.box('wreck_roof_a', -12, -2.8, -1, 2.8, 4.4, 4.7, 'wreck', { group: 'wreck' });
  pw.box('wreck_roof_b', 4, -2.8, 12, 2.8, 4.4, 4.7, 'wreck', { group: 'wreck' });
  pw.box('wreck_fin', 9, -0.2, 12, 0.2, 4.7, 9.0, 'wreck', { group: 'wreck' });
  pw.box('wreck_wing_l', -2.6, -13, 1.4, -2.8, 3.1, 3.4, 'wreck', { group: 'wreck' });
  pw.box('wreck_wing_r', -2.6, 2.8, 1.4, 13, 3.1, 3.4, 'wreck', { group: 'wreck' });
  for (const lz of [-10.2, -5.8, 5.8, 10.2]) pw.box(`wreck_engine_${lz}`, -3.2, lz - 1.0, 0.4, lz + 1.0, 0, 2.4, 'wreck', { group: 'wreck', cover: 'high' });
  pw.box('wreck_pallet_a', -9, -0.8, -7.4, 0.8, 0, 1.1, 'crate', { cover: 'low', group: 'crate' });
  pw.box('wreck_pallet_b', 7, -0.8, 8.6, 0.8, 0, 1.1, 'crate', { cover: 'low', group: 'crate' });

  // ---------------------------------------------------------------- supply crates, radar (ref)
  box('crates_sw_a', -36, 20, 3.0, 2.4, 2.4, 'crate', { cover: 'high', group: 'crateStack' });
  box('crates_sw_b', -31.5, 23, 3.0, 2.4, 2.4, 'crate', { cover: 'high', group: 'crateStack', yaw: 0.12 });
  box('crates_ha', -27.5, -13.2, 3.0, 2.4, 2.4, 'crate', { cover: 'high', group: 'crateStack' });
  box('crates_hb', 52, 13, 3.0, 2.4, 2.4, 'crate', { cover: 'high', group: 'crateStack', yaw: 0.1 });
  box('crates_tw', 30, -38, 3.0, 2.4, 2.4, 'crate', { cover: 'high', group: 'crateStack' });
  box('radar_trailer', -14, 37, 2.4, 7, 2.6, 'metal', { cover: 'high', group: 'radar', yaw: 1.2 });

  // ---------------------------------------------------------------- T-wall rows (ref) — 1.6 m segments, 0.6 m thick, 3.6 m tall
  const tLine = (id: string, x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.round(len / 1.6);
    const yaw = Math.atan2(x1 - x0, z1 - z0); // local Z along the row
    for (let i = 0; i < n; i++) {
      const t = (0.5 + i) / n;
      box(`${id}_${i}`, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, 0.6, 1.6, 3.6, 'tWall', { cover: 'high', group: 'twall', yaw });
    }
  };
  tLine('tw_fuel', 2, -35.2, 2, -22.4);      // between the fuel point and the tower
  tLine('tw_tower', 9.6, -24, 22.4, -24);     // in front of the tower
  tLine('tw_apron', -20, -22.4, -20, -12.8);  // beside Hangar A's apron
  tLine('tw_rwy_n', -12.8, -11.5, -3.2, -11.5); // north edge of the runway, centre-left
  tLine('tw_rwy_n2', 28.8, -12, 38.4, -12);   // north edge of the runway, east
  tLine('tw_crates', -25, 12.8, -25, 22.4);   // beside the south-west crates
  tLine('tw_plane', 15.2, 11.5, 24.8, 11.5);  // north of the wreck
  tLine('tw_hb', 29, 23.2, 29, 31.2);         // in front of Hangar B's bay
  tLine('tw_rwy_s', -48, 11.5, -40, 11.5);    // south edge of the runway, west
  tLine('tw_se', 40, 41.5, 49.6, 41.5);       // behind Hangar B

  // U-shaped sandbag bunkers (ref)
  const bunker = (id: string, x: number, z: number, yaw: number) => {
    const f = frame(x, z, yaw);
    f.box(`${id}_back`, -1.9, -2.0, 1.9, -1.2, 0, 1.2, 'sandbag', { cover: 'low', group: 'bunker' });
    f.box(`${id}_l`, -1.9, -1.2, -1.1, 2.0, 0, 1.2, 'sandbag', { cover: 'low', group: 'bunker' });
    f.box(`${id}_r`, 1.1, -1.2, 1.9, 2.0, 0, 1.2, 'sandbag', { cover: 'low', group: 'bunker' });
  };
  bunker('bunker_wreck', -9, 17, 0.4);
  box('bags_fuel_rear', -17, -42.4, 3, 0.9, 1.15, 'sandbag', { cover: 'low', group: 'sandbag' });
  box('bags_hb_rear_a', 57, 20, 0.9, 3, 1.15, 'sandbag', { cover: 'low', group: 'sandbag' });
  box('bags_hb_rear_b', 57, 32, 0.9, 3, 1.15, 'sandbag', { cover: 'low', group: 'sandbag' });
  bunker('bunker_south', 14, 39, 0);
  bunker('bunker_hb', 31, 10.5, Math.PI / 2);
  bunker('bunker_ha', -24, -30, -Math.PI / 2);
  bunker('bunker_ne', 44, -14, Math.PI);

  // ---------------------------------------------------------------- data markers
  const spawnGates: SpawnGate[] = [
    { id: 'gate_n', name: 'North Gate', pos: { x: -28, z: -43 }, facing: { x: 0, z: 1 } },
    { id: 'gate_e', name: 'East Gate (runway 27)', pos: { x: 58, z: 0 }, facing: { x: -1, z: 0 } },
    { id: 'gate_s', name: 'South Gate', pos: { x: 24, z: 43 }, facing: { x: 0, z: -1 } },
    { id: 'gate_w', name: 'West Gate (runway 09)', pos: { x: -58, z: 0 }, facing: { x: 1, z: 0 } },
  ];
  // Gate pillars: concrete, flush against the perimeter (ref)
  for (const g of spawnGates) {
    const bx = g.pos.x - g.facing.x * 2, bz = g.pos.z - g.facing.z * 2;
    const px = -g.facing.z, pz = g.facing.x;
    for (const s of [-1, 1]) {
      box(`${g.id}_post_${s > 0 ? 'r' : 'l'}`, bx + g.facing.x * 1 + px * 4.5 * s, bz + g.facing.z * 1 + pz * 4.5 * s,
        2, 2, 2.8, 'concrete', { cover: 'high', group: 'gatepost' });
    }
  }
  const airLanes: AirLane[] = [
    { id: 'air_n', name: 'North approach', from: { x: 10, y: 48, z: -170 }, to: { x: 0, y: 34, z: 0 }, width: 30 },
    { id: 'air_e', name: 'East approach (runway axis)', from: { x: 190, y: 55, z: 6 }, to: { x: 0, y: 38, z: 0 }, width: 34 },
    { id: 'air_s', name: 'South approach', from: { x: -20, y: 50, z: 170 }, to: { x: 0, y: 36, z: 0 }, width: 30 },
    { id: 'air_w', name: 'West approach', from: { x: -190, y: 60, z: -8 }, to: { x: 0, y: 40, z: 0 }, width: 34 },
  ];
  const supplyDrops: SupplyDrop[] = [
    { id: 'drop_1', pos: { x: -24, z: -22 } },
    { id: 'drop_2', pos: { x: 5, z: -17 } },
    { id: 'drop_3', pos: { x: 26, z: -18 } },
    { id: 'drop_4', pos: { x: -40, z: 16 } },
    { id: 'drop_5', pos: { x: -2, z: 37 } },
    { id: 'drop_6', pos: { x: 24, z: 4 } },
  ];
  const elevated: ElevatedSpot[] = [
    { id: 'el_annex', name: 'Tower annex roof', pos: { x: 21, y: 3.6, z: -36.5 }, via: 'tower_stairs' },
    { id: 'el_fuel', name: 'Fuel canopy roof', pos: { x: -8.5, y: 3.6, z: -37 }, via: 'fuel_stairs' },
    { id: 'el_mezz', name: 'Hangar B mezzanine', pos: { x: hB.wx(0, -7.8), y: 3.0, z: hB.wz(0, -7.8) }, via: 'hangarB_ramp' },
  ];
  void hA;
  const playerSpawn = { pos: { x: 0, y: 0.05, z: 3 }, yaw: 0 };
  const landmarks: Landmark[] = [
    { id: 'runway', name: 'Runway 09/27', min: { x: -60, z: -8 }, max: { x: 60, z: 8 } },
    { id: 'hangarA', name: 'Hangar A', min: { x: -52, z: -38 }, max: { x: -32, z: -16 } },
    { id: 'hangarB', name: 'Hangar B', min: { x: 34, z: 16 }, max: { x: 54, z: 38 } },
    { id: 'tower', name: 'Control tower', min: { x: 10, z: -41 }, max: { x: 26, z: -30 } },
    { id: 'fuel', name: 'Fuel point', min: { x: -24, z: -41 }, max: { x: -4, z: -25 } },
    { id: 'wreck', name: 'Cargo plane wreck', min: { x: -6, z: 12 }, max: { x: 18, z: 40 } },
    { id: 'radar', name: 'Radar trailer', min: { x: -18, z: 34 }, max: { x: -10, z: 40 } },
  ];
  const runway: Rect = { id: 'runway', min: { x: -60, z: -8 }, max: { x: 60, z: 8 } };
  const aprons: Rect[] = [
    { id: 'apron_a', min: { x: -32, z: -38 }, max: { x: -18, z: -16 } },
    { id: 'taxi_a', min: { x: -32, z: -16 }, max: { x: -22, z: -8 } },
    { id: 'apron_b', min: { x: 20, z: 16 }, max: { x: 34, z: 38 } },
    { id: 'taxi_b', min: { x: 22, z: 8 }, max: { x: 32, z: 16 } },
    { id: 'apron_t', min: { x: 4, z: -30 }, max: { x: 30, z: -24.5 } },
  ];
  const pads: Rect[] = [
    { id: 'hangarA_floor', min: { x: -52, z: -38 }, max: { x: -32, z: -16 } },
    { id: 'hangarB_floor', min: { x: 34, z: 16 }, max: { x: 54, z: 38 } },
    { id: 'fuel_pad', min: { x: -24, z: -42 }, max: { x: -3, z: -32 } },
  ];

  // ---------------------------------------------------------------- seeded cover fill
  fillCover(C, B, [
    ...spawnGates.map(g => ({ x: g.pos.x, z: g.pos.z, r: 3.5 })),
    ...supplyDrops.map(d => ({ x: d.pos.x, z: d.pos.z, r: 2.5 })),
    { x: playerSpawn.pos.x, z: playerSpawn.pos.z, r: 3 },
  ], () => `fill_${auto++}`);

  return {
    name: 'Airbase KESTREL', version: 2, bounds: B, playerSpawn, colliders: C,
    spawnGates, airLanes, supplyDrops, coverPoints: [], elevated, landmarks,
    surfaces: { runway, aprons, pads },
  };
}

// ------------------------------------------------------------------ cover fill

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Distance (m) beyond which a walkable spot counts as "open" and gets a cover piece. */
export const COVER_TARGET = 4.6;
const CLEARANCE = 1.5;

export function fillCover(
  C: Collider[], B: { min: { x: number; z: number }; max: { x: number; z: number } },
  keepOut: { x: number; z: number; r: number }[], nextId: () => string,
): void {
  const rand = mulberry32(0x6b657374); // "kest"
  const cell = 1.0;
  const w = Math.round((B.max.x - B.min.x) / cell), h = Math.round((B.max.z - B.min.z) / cell);
  const dist = new Float32Array(w * h).fill(Infinity);
  const usable = new Uint8Array(w * h);
  const coverLike = (c: Collider) => c.mat !== 'invisible' && !c.ramp && (c.c.y + (c.kind === 'cyl' ? c.hh : c.h.y)) >= 1.0 && (c.c.y - (c.kind === 'cyl' ? c.hh : c.h.y)) < 0.5;
  const pd = (c: Collider, x: number, z: number) => {
    // point→footprint distance
    if (c.kind === 'cyl') return Math.max(0, Math.hypot(x - c.c.x, z - c.c.z) - c.r);
    const ca = Math.cos(c.yaw), sa = Math.sin(c.yaw);
    const dx = x - c.c.x, dz = z - c.c.z;
    const lx = Math.abs(ca * dx - sa * dz), lz = Math.abs(sa * dx + ca * dz);
    const hz = c.h.z * Math.abs(Math.cos(c.pitch)) + c.h.y * Math.abs(Math.sin(c.pitch));
    const ox = Math.max(0, lx - c.h.x), oz = Math.max(0, lz - hz);
    return Math.hypot(ox, oz);
  };
  const updateDist = (c: Collider) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const d = pd(c, B.min.x + (i + 0.5) * cell, B.min.z + (j + 0.5) * cell);
      if (d < dist[k]) dist[k] = d;
    }
  };
  // usable = open ground: not within 0.6 m of any collider footprint (incl. overhead roofs)
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = B.min.x + (i + 0.5) * cell, z = B.min.z + (j + 0.5) * cell;
    let ok = 1;
    for (const c of C) {
      if (c.mat === 'invisible' && !c.id.startsWith('hangar')) { if (pd(c, x, z) < 0.6) { ok = 0; break; } continue; }
      if (pd(c, x, z) < 0.6) { ok = 0; break; }
    }
    usable[j * w + i] = ok;
  }
  for (const c of C) if (coverLike(c)) updateDist(c);

  const rejected = new Uint8Array(w * h);
  type Piece = { w: number; d: number; h: number; mat: SurfaceMat; cover: CoverClass; group: string };
  const pick = (z: number): Piece => {
    const r = rand();
    if (Math.abs(z) < 9) {
      return r < 0.6 ? { w: 3.0, d: 0.7, h: 1.05, mat: 'barrier', cover: 'low', group: 'barrier' }
        : r < 0.85 ? { w: 1.5, d: 1.5, h: 1.2, mat: 'crate', cover: 'low', group: 'crate' }
          : { w: 3.2, d: 0.6, h: 3.6, mat: 'tWall', cover: 'high', group: 'twall' };
    }
    return r < 0.35 ? { w: 3.0, d: 0.9, h: 1.15, mat: 'sandbag', cover: 'low', group: 'sandbag' }
      : r < 0.6 ? { w: 1.5, d: 1.5, h: 1.2, mat: 'crate', cover: 'low', group: 'crate' }
        : r < 0.75 ? { w: 2.0, d: 1.6, h: 1.0, mat: 'metal', cover: 'low', group: 'barrels' }
          : r < 0.88 ? { w: 2.6, d: 1.8, h: 2.4, mat: 'crate', cover: 'high', group: 'crateStack' }
            : { w: 3.2, d: 0.6, h: 3.6, mat: 'tWall', cover: 'high', group: 'twall' };
  };
  const yaws = [0, HALF_PI, Math.PI / 4, -Math.PI / 4];

  for (let iter = 0; iter < 400; iter++) {
    // farthest usable cell from cover
    let best = -1, bestD = COVER_TARGET;
    for (let k = 0; k < w * h; k++) {
      if (!usable[k] || rejected[k]) continue;
      if (dist[k] > bestD) { bestD = dist[k]; best = k; }
    }
    if (best < 0) break;
    const bx = B.min.x + ((best % w) + 0.5) * cell, bz = B.min.z + (((best / w) | 0) + 0.5) * cell;
    let placed = false;
    const piece = pick(bz);
    const yawStart = Math.floor(rand() * 4);
    for (let attempt = 0; attempt < 12 && !placed; attempt++) {
      const ox = attempt === 0 ? 0 : (rand() - 0.5) * 3, oz = attempt === 0 ? 0 : (rand() - 0.5) * 3;
      const x = bx + ox, z = bz + oz;
      if (keepOut.some(k => Math.hypot(k.x - x, k.z - z) < k.r + Math.max(piece.w, piece.d) / 2)) continue;
      const yaw = yaws[(yawStart + attempt) % 4] + (rand() - 0.5) * 0.2;
      const cand: BoxCollider = {
        kind: 'box', id: 'cand', mat: piece.mat, cover: piece.cover, group: piece.group,
        c: { x, y: piece.h / 2, z }, h: { x: piece.w / 2, y: piece.h / 2, z: piece.d / 2 }, yaw, pitch: 0,
      };
      let ok = true;
      for (const c of C) {
        const d = footprintDistance(cand, c);
        if (d < CLEARANCE) { ok = false; break; }
      }
      if (!ok) continue;
      cand.id = nextId();
      C.push(cand);
      updateDist(cand);
      placed = true;
    }
    if (!placed) rejected[best] = 1;
  }
}
