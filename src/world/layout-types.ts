// Pure data types for Airbase KESTREL. No three.js / rapier imports here so the
// layout, nav grid and validators can run in Node (tools/bake-layout.ts).

export interface Vec2 { x: number; z: number }
export interface Vec3 { x: number; y: number; z: number }

export type SurfaceMat =
  | 'concrete'   // tower, docks, platforms
  | 'tWall'      // concrete T-wall blast barrier
  | 'barrier'    // low concrete jersey barrier
  | 'sandbag'
  | 'hangar'     // corrugated metal walls
  | 'metal'      // painted steel (trucks, trailers, gantries)
  | 'container'  // shipping container
  | 'crate'
  | 'fuelTank'
  | 'wreck'      // cargo plane fuselage
  | 'glass'      // tower cab (see-through for sightlines)
  | 'invisible'; // boundary, never rendered

export type CoverClass = 'low' | 'high';

interface ColliderBase {
  id: string;
  mat: SurfaceMat;
  /** Gives soldiers cover points along its faces. */
  cover?: CoverClass;
  /** Ramp / stairs surface: walkable, never blocks the ground nav grid. */
  ramp?: boolean;
  /** Top surface is an elevated player position. */
  elevated?: boolean;
  /** Not an occluder for sightline analysis (glass, fences). */
  seeThrough?: boolean;
  /** Landmark grouping for dressing (hangarA, tower, wreck ...). */
  group?: string;
}

/** Oriented box. Rotation is R = Ry(yaw) * Rx(pitch); half extents in local space. */
export interface BoxCollider extends ColliderBase {
  kind: 'box';
  c: Vec3;
  h: Vec3;
  yaw: number;
  pitch: number;
}

/** Upright cylinder. */
export interface CylCollider extends ColliderBase {
  kind: 'cyl';
  c: Vec3;
  r: number;
  hh: number;
}

export type Collider = BoxCollider | CylCollider;

export interface SpawnGate { id: string; name: string; pos: Vec2; facing: Vec2 }
export interface AirLane { id: string; name: string; from: Vec3; to: Vec3; width: number }
export interface SupplyDrop { id: string; pos: Vec2 }
export interface CoverPoint { x: number; z: number; fx: number; fz: number; h: CoverClass; src: string }
export interface ElevatedSpot { id: string; name: string; pos: Vec3; via: string }
export interface Landmark { id: string; name: string; min: Vec2; max: Vec2 }
export interface Rect { id: string; min: Vec2; max: Vec2 }

export interface WorldLayout {
  name: string;
  version: number;
  bounds: { min: Vec2; max: Vec2 };
  playerSpawn: { pos: Vec3; yaw: number };
  colliders: Collider[];
  spawnGates: SpawnGate[];
  airLanes: AirLane[];
  supplyDrops: SupplyDrop[];
  coverPoints: CoverPoint[];
  elevated: ElevatedSpot[];
  landmarks: Landmark[];
  surfaces: { runway: Rect; aprons: Rect[]; pads: Rect[] };
}
