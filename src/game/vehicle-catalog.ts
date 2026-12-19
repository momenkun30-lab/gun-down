// Every drivable vehicle in the game, and the enemy armour's variants. Each entry is a model plus
// the numbers the rig, the handling and the weapons need (all measured on the converted models:
// tools/asset-pipeline/find_wheels.py found the hubs, ortho.py drew the turret / barrel boxes).
//
// Classes (how a vehicle drives and fights):
//  - pickup: fast wheeled vehicle with a hitscan heavy MG for the gunner (M2 / the Spartan's RWS)
//  - truck:  technical with a heavy MG and rocket / missile pods
//  - tank:   turret with a cannon (shells) and a coax MG; tracked (skid steer) or wheeled
import type { ModelKey } from '../world/models';

export type VehicleClass = 'truck' | 'tank' | 'pickup';
export type VehicleKind =
  | 'truck' | 'tank' | 'pickup'                                   // phase 1: Toyota technical, PzH 2000, Hilux 2022
  | 'police' | 'hilux16' | 'lc79' | 'lc200' | 'novator' | 'spartan' | 'antelope'
  | 'challenger' | 'arx' | 'bogdana';
export type EngineNote = 'diesel' | 'tank' | 'petrol' | 'heavy' | 'armored';
export type MgKind = 'dushka' | 'coax' | 'm2';
type V3 = [number, number, number];

export interface VehicleSpec {
  cls: VehicleClass;
  model: ModelKey;
  /** Name on the HUD (i18n key under veh.name.*). */
  label: string;
  scale: number;
  half: V3; offZ: number;                 // collider half extents and its centre along Z
  maxFwd: number; maxRev: number; accel: number; brake: number; coast: number;
  wheelbase: number; maxLock: number;     // wheeled steering (rad at the front wheels)
  skid: number;                           // tracks: turn rate on the spot (rad/s); 0 = wheeled
  driver: V3; gunner: V3;                 // seat (eye) positions, vehicle space
  mount: V3;                              // gunner's weapon pivot
  yawLimit: number; pitchMin: number; pitchMax: number;
  engine: EngineNote;
  mg: MgKind;
  /** Generic rig: wheels named wheel_<axle><l|r> (axle 0 = front), the first `steerAxles` steer. */
  wheelR?: number;
  steerAxles?: number;
  /** M2 on a pintle (post height) at `mount`, for vehicles that had no gun. */
  m2Post?: number;
  /** The model's own remote weapon station (node 'turret') is the gun. */
  rws?: boolean;
  /** Tank: cannon muzzle in the barrel node's space, coax muzzle in the turret's. */
  muzzle?: V3; coax?: V3;
  /** Truck: missile / rocket pods (vehicle space) and where the steering wheel sits. */
  pods?: V3[];
  steeringWheel?: [number, number, number, number];   // x, y, z, tilt
  /** Chase camera distance and height. */
  cam?: [number, number];
}

/** Seats per vehicle (driver included): armoured vehicles and technicals ("tatcher") 4, the two-door car 2. */
export const SEATS: Record<VehicleKind, number> = {
  truck: 4, tank: 4, pickup: 4, police: 4, hilux16: 4, lc79: 4, lc200: 2,
  novator: 4, spartan: 4, antelope: 4, challenger: 4, arx: 4, bogdana: 4,
};
/** Open beds: riders ride in the back where they can be seen (and shoot). Armour and cabs hide them. */
export const OPEN_BED: Partial<Record<VehicleKind, boolean>> = { pickup: true, police: true, hilux16: true, lc79: true };

const DEG = Math.PI / 180;

export const VEHICLES: Record<VehicleKind, VehicleSpec> = {
  truck: {
    cls: 'truck', model: 'toyota', label: 'truck', scale: 1, half: [1.2, 1.15, 2.45], offZ: 0,
    maxFwd: 17, maxRev: 6, accel: 7.5, brake: 18, coast: 2.8, wheelbase: 3.44, maxLock: 32 * DEG, skid: 0,
    driver: [0.45, 1.78, 0.62], gunner: [0, 2.78, -0.42], mount: [0, 2.12, 0.28],
    yawLimit: Math.PI, pitchMin: -10 * DEG, pitchMax: 50 * DEG, engine: 'diesel', mg: 'dushka',
  },
  tank: {
    cls: 'tank', model: 'pzh', label: 'tank', scale: 0.85, half: [1.6, 0.95, 3.45], offZ: -1.36,
    maxFwd: 11, maxRev: 4.5, accel: 4.2, brake: 12, coast: 3.5, wheelbase: 4, maxLock: 0, skid: 0.85,
    driver: [0.62, 1.95, 1.35], gunner: [0, 4.55, -5.4], mount: [0, 2.0 * 0.85, -3.2 * 0.85],
    yawLimit: Math.PI, pitchMin: -8 * DEG, pitchMax: 25 * DEG, engine: 'tank', mg: 'coax',
  },
  // 2022 Toyota Hilux: a fast, unarmed pickup, so it carries an M2 Browning on a pintle in the bed
  pickup: {
    cls: 'pickup', model: 'hilux', label: 'pickup', scale: 1, half: [1.0, 0.95, 2.62], offZ: 0,
    maxFwd: 23, maxRev: 7, accel: 9.5, brake: 21, coast: 2.4, wheelbase: 3.08, maxLock: 34 * DEG, skid: 0,
    driver: [0.4, 1.5, 0.3], gunner: [0, 2.55, -2.05], mount: [0, 0.98, -1.15],
    yawLimit: Math.PI, pitchMin: -12 * DEG, pitchMax: 55 * DEG, engine: 'petrol', mg: 'm2',
  },
  // ---- phase 2: the supplied vehicles
  police: {
    cls: 'pickup', model: 'p2_hilux_police', label: 'police', scale: 1, half: [1.04, 0.95, 2.6], offZ: 0,
    maxFwd: 22, maxRev: 7, accel: 9, brake: 21, coast: 2.4, wheelbase: 3.17, maxLock: 34 * DEG, skid: 0,
    driver: [0.4, 1.5, 0.45], gunner: [0, 2.5, -1.95], mount: [0, 0.95, -1.35], m2Post: 0.8,
    yawLimit: Math.PI, pitchMin: -12 * DEG, pitchMax: 55 * DEG, engine: 'petrol', mg: 'm2', wheelR: 0.36, steerAxles: 1,
    steeringWheel: [0.4, 1.12, 0.9, -0.6],
  },
  hilux16: {
    cls: 'pickup', model: 'p2_hilux2016', label: 'hilux16', scale: 1, half: [1.03, 0.92, 2.62], offZ: 0,
    maxFwd: 23, maxRev: 7, accel: 9.6, brake: 21, coast: 2.4, wheelbase: 3.02, maxLock: 34 * DEG, skid: 0,
    driver: [-0.4, 1.5, 0.5], gunner: [0, 2.5, -2.0], mount: [0, 0.98, -1.55], m2Post: 0.8,
    yawLimit: Math.PI, pitchMin: -12 * DEG, pitchMax: 55 * DEG, engine: 'petrol', mg: 'm2', wheelR: 0.39, steerAxles: 1,
    steeringWheel: [-0.4, 1.15, 0.95, -0.6],
  },
  lc79: {
    cls: 'pickup', model: 'p2_lc79', label: 'lc79', scale: 1, half: [0.97, 0.95, 2.58], offZ: 0,
    maxFwd: 22, maxRev: 7, accel: 9, brake: 21, coast: 2.4, wheelbase: 2.89, maxLock: 34 * DEG, skid: 0,
    driver: [0.4, 1.55, 0.55], gunner: [0, 2.55, -2.0], mount: [0, 1.0, -1.6], m2Post: 0.8,
    yawLimit: Math.PI, pitchMin: -12 * DEG, pitchMax: 55 * DEG, engine: 'diesel', mg: 'm2', wheelR: 0.35, steerAxles: 1,
    steeringWheel: [0.4, 1.2, 0.95, -0.6],
  },
  lc200: {
    cls: 'pickup', model: 'p2_lc28', label: 'lc200', scale: 1, half: [1.1, 0.92, 2.42], offZ: 0,
    maxFwd: 24, maxRev: 7, accel: 10, brake: 22, coast: 2.4, wheelbase: 2.81, maxLock: 33 * DEG, skid: 0,
    driver: [0.42, 1.55, 0.45], gunner: [0, 2.85, -0.75], mount: [0, 1.84, -0.35], m2Post: 0.35,
    yawLimit: Math.PI, pitchMin: -10 * DEG, pitchMax: 55 * DEG, engine: 'petrol', mg: 'm2', wheelR: 0.41, steerAxles: 1,
    steeringWheel: [0.42, 1.18, 0.85, -0.6],
  },
  novator: {
    cls: 'pickup', model: 'p2_novator', label: 'novator', scale: 1, half: [1.25, 1.1, 3.0], offZ: -0.1,
    maxFwd: 19, maxRev: 6, accel: 7.5, brake: 18, coast: 2.6, wheelbase: 3.4, maxLock: 32 * DEG, skid: 0,
    driver: [0.5, 1.85, 0.6], gunner: [0, 3.45, -1.25], mount: [0, 2.2, -0.6], m2Post: 0.45,
    yawLimit: Math.PI, pitchMin: -12 * DEG, pitchMax: 55 * DEG, engine: 'armored', mg: 'm2', wheelR: 0.52, steerAxles: 1,
    cam: [9.5, 4.6],
  },
  spartan: {
    cls: 'pickup', model: 'p2_spartan', label: 'spartan', scale: 1, half: [1.25, 1.35, 2.95], offZ: -0.2,
    maxFwd: 17, maxRev: 6, accel: 7, brake: 17, coast: 2.6, wheelbase: 3.43, maxLock: 30 * DEG, skid: 0,
    driver: [0.5, 2.0, 0.7], gunner: [0, 3.55, -1.7], mount: [0, 2.42, -0.2], rws: true,
    yawLimit: Math.PI, pitchMin: -10 * DEG, pitchMax: 50 * DEG, engine: 'armored', mg: 'm2', wheelR: 0.48, steerAxles: 1,
    cam: [10, 5],
  },
  antelope: {
    cls: 'truck', model: 'p2_antelope', label: 'antelope', scale: 1, half: [1.05, 1.2, 2.75], offZ: 0,
    maxFwd: 15, maxRev: 5, accel: 6.5, brake: 16, coast: 2.8, wheelbase: 3.3, maxLock: 30 * DEG, skid: 0,
    driver: [0.45, 1.95, 1.95], gunner: [0, 3.3, 0.55], mount: [0, 2.35, 1.75], m2Post: 0.3,
    yawLimit: Math.PI, pitchMin: -10 * DEG, pitchMax: 55 * DEG, engine: 'diesel', mg: 'm2', wheelR: 0.36, steerAxles: 1,
    pods: [[-0.75, 3.55, -0.3], [0.75, 3.55, -0.3]], cam: [10, 5],
  },
  challenger: {
    cls: 'tank', model: 'p2_challenger', label: 'challenger', scale: 1, half: [1.75, 1.2, 4.0], offZ: -0.8,
    maxFwd: 12, maxRev: 4.5, accel: 4.5, brake: 12, coast: 3.5, wheelbase: 4.5, maxLock: 0, skid: 0.8,
    driver: [0, 2.0, 2.6], gunner: [0, 4.8, -5.8], mount: [0, 2.0, -0.6],
    yawLimit: Math.PI, pitchMin: -8 * DEG, pitchMax: 20 * DEG, engine: 'tank', mg: 'coax',
    muzzle: [0, 0.02, 4.9], coax: [0.55, 0.55, 2.4], cam: [13, 6],
  },
  arx: {
    cls: 'tank', model: 'p2_arx', label: 'arx', scale: 1, half: [1.6, 1.2, 3.9], offZ: 0,
    maxFwd: 17, maxRev: 6, accel: 6, brake: 15, coast: 3, wheelbase: 4.24, maxLock: 26 * DEG, skid: 0,
    driver: [-0.55, 2.3, 2.6], gunner: [0, 5.0, -4.6], mount: [0, 2.5, -1.1],
    yawLimit: Math.PI, pitchMin: -8 * DEG, pitchMax: 22 * DEG, engine: 'heavy', mg: 'coax', wheelR: 0.63, steerAxles: 2,
    muzzle: [0, 0, 3.7], coax: [0.45, 0.45, 2.0], cam: [13, 6],
  },
  bogdana: {
    cls: 'tank', model: 'p2_bogdana', label: 'bogdana', scale: 1, half: [1.7, 1.5, 6.3], offZ: -0.2,
    maxFwd: 13, maxRev: 5, accel: 4.6, brake: 13, coast: 3, wheelbase: 7.0, maxLock: 26 * DEG, skid: 0,
    driver: [0.6, 3.0, 5.0], gunner: [0, 6.2, -9.5], mount: [0, 3.5, -4.0],
    yawLimit: 40 * DEG, pitchMin: -3 * DEG, pitchMax: 35 * DEG, engine: 'heavy', mg: 'coax', wheelR: 0.81, steerAxles: 1,
    muzzle: [0, 0.6, 8.4], coax: [0.5, 0.5, 1.5], cam: [17, 7.5],
  },
};

/** Enemy armour: which model each unit drives (picked by its index, the same on both phones). */
export interface EnemyVariant {
  model: ModelKey; scale: number;
  /** Tank: cannon muzzle in the barrel's space. Technical: Dushka mount (vehicle space) and wheel radius. */
  muzzle?: V3; gunMount?: V3; wheelR?: number;
}
export const ENEMY_TANKS: EnemyVariant[] = [
  { model: 'pzh', scale: 0.85, muzzle: [0, -0.08, 6.9] },
  { model: 'p2_challenger', scale: 0.92, muzzle: [0, 0.02, 4.9] },
  { model: 'p2_arx', scale: 0.95, muzzle: [0, 0, 3.7] },
];
export const ENEMY_TECHNICALS: EnemyVariant[] = [
  { model: 'toyota', scale: 1, gunMount: [0, 2.12, 0.28], wheelR: 0.43 },
  { model: 'p2_lc79', scale: 1, gunMount: [0, 1.45, -1.6], wheelR: 0.35 },
  { model: 'p2_hilux2016', scale: 1, gunMount: [0, 1.42, -1.55], wheelR: 0.39 },
];
