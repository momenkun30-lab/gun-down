// Battle modes on the big map (solo and co-op), and the choices made on the setup screens:
//  - ops:     Military Operations. The player and 4 AI soldiers against 200+ enemies who come in
//             waves of reinforcements from fortified outposts; the outposts' buildings can be blown up.
//  - capture: Capture. A squad of 10 (the player and 9 AI), AI drivers take them from zone to zone,
//             air strikes on call; hold every zone.
//  - war:     Full War. 10-15 minutes, 130 friendly soldiers against 230, each side led by an AI
//             commander that sends its squads to the five zones; the side holding more wins.
// At most about 40 soldiers are on the field at once; the rest wait as reinforcements.
import type { VehicleKind } from './vehicle-catalog';

export type BattleMap = 'small' | 'large';
export type BattleMode = 'ops' | 'capture' | 'war';
export type Role = 'rifleman' | 'gunner' | 'rpg' | 'medic' | 'driver' | 'sniper';

export interface SquadSlot {
  /** 0 = the player (host), 1 = the second player in co-op; the rest are AI. */
  who: 'p1' | 'p2' | 'ai';
  name: string;
  role: Role;
  /** Vehicle from the warehouses (drivers take it; others ride with the driver of the same vehicle). */
  vehicle: VehicleKind | null;
}

export interface BattleConfig {
  map: BattleMap;
  mode: BattleMode;
  /** Realistic mode: deadlier rounds both ways, no crosshair or aim assist, 3 lives, enemies on the map only where someone of ours sees them. */
  realistic?: boolean;
  /** Friendly AI soldiers in all (reinforcements included). */
  allies: number;
  /** Enemy soldiers in all. */
  enemies: number;
  /** Full War: length in minutes. */
  minutes: number;
  /** On the field at once (both sides together). */
  onField: number;
  squad: SquadSlot[];
}

export const ROLES: Role[] = ['rifleman', 'gunner', 'rpg', 'medic', 'driver', 'sniper'];

/** What each mode starts with (the setup screen can change the numbers). */
export const MODE_DEFAULTS: Record<BattleMode, Omit<BattleConfig, 'map' | 'mode' | 'squad'>> = {
  ops: { allies: 4, enemies: 200, minutes: 0, onField: 40 },
  capture: { allies: 9, enemies: 150, minutes: 0, onField: 40 },
  war: { allies: 130, enemies: 230, minutes: 12, onField: 40 },
};
/** Limits on the setup screen. */
export const LIMITS = {
  allies: { ops: [1, 12], capture: [4, 20], war: [40, 200] },
  enemies: { ops: [60, 400], capture: [40, 300], war: [80, 400] },
  minutes: [10, 15],
} as const;

const AI_NAMES_AR = ['حامد', 'عثمان', 'الطيب', 'بابكر', 'مجدي', 'الصادق', 'عوض', 'ياسر', 'منتصر', 'الفاتح', 'خالد', 'مهند', 'عادل', 'صلاح', 'أيمن', 'مأمون', 'هشام', 'وليد', 'معتز', 'سامي'];
const AI_NAMES_EN = ['Hamid', 'Osman', 'Altayeb', 'Babiker', 'Magdi', 'Alsadig', 'Awad', 'Yasir', 'Muntasir', 'Alfatih', 'Khalid', 'Muhannad', 'Adil', 'Salah', 'Ayman', 'Mamoun', 'Hisham', 'Walid', 'Mutaz', 'Sami'];
export const aiName = (i: number, ar: boolean) => (ar ? AI_NAMES_AR : AI_NAMES_EN)[i % AI_NAMES_EN.length];

/** Default roles: two gunners, an RPG, a medic and drivers for the vehicles, the rest riflemen. */
const DEFAULT_ROLES: Role[] = ['driver', 'gunner', 'rpg', 'medic', 'driver', 'rifleman', 'sniper', 'gunner', 'rpg', 'rifleman'];
const DEFAULT_VEHICLES: (VehicleKind | null)[] = ['lc79', 'lc79', 'lc79', 'lc79', 'novator', 'novator', 'novator', 'novator', 'hilux16', 'hilux16'];

/** The squad shown on the roles screen: the players, then up to 10 AI (the commander's own squad). */
export function defaultSquad(mode: BattleMode, allies: number, coop: boolean, ar: boolean): SquadSlot[] {
  const out: SquadSlot[] = [{ who: 'p1', name: ar ? 'أنت' : 'You', role: 'rifleman', vehicle: mode === 'ops' ? null : 'lc79' }];
  if (coop) out.push({ who: 'p2', name: ar ? 'اللاعب 2' : 'Player 2', role: 'gunner', vehicle: mode === 'ops' ? null : 'lc79' });
  const n = Math.min(10, allies);
  for (let i = 0; i < n; i++) out.push({ who: 'ai', name: aiName(i, ar), role: mode === 'ops' ? (['gunner', 'rpg', 'medic', 'rifleman'] as Role[])[i % 4] : DEFAULT_ROLES[i], vehicle: mode === 'ops' ? null : DEFAULT_VEHICLES[i] });
  return out;
}

export function defaultConfig(map: BattleMap, mode: BattleMode, coop: boolean, ar: boolean): BattleConfig {
  const d = MODE_DEFAULTS[mode];
  return { map, mode, ...d, squad: defaultSquad(mode, d.allies, coop, ar) };
}

/** Over the network (start message): compact JSON. */
export function encodeConfig(c: BattleConfig): string { return JSON.stringify(c); }
export function decodeConfig(s: unknown): BattleConfig | null {
  if (typeof s !== 'string' || !s) return null;
  try { const c = JSON.parse(s) as BattleConfig; return c && (c.mode === 'ops' || c.mode === 'capture' || c.mode === 'war') ? c : null; } catch { return null; }
}
