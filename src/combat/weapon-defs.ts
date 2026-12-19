// Data-driven weapon definitions. Every number that shapes how a gun feels lives here.

export interface RecoilStep { pitch: number; yaw: number }

export interface WeaponDef {
  id: 'carbine' | 'shotgun' | 'skylance' | 'bazooka' | 'lmg';
  name: string;
  mode: 'auto' | 'pump' | 'launcher';
  damage: number;
  pellets: number;
  rpm: number;
  magazine: number;
  reserve: number;
  /** auto weapons */
  reloadTactical: number;
  reloadEmpty: number;
  /** pump weapons: shell-by-shell */
  reloadStart: number;
  reloadShell: number;
  reloadEnd: number;
  /** spread half-angles in radians */
  spreadHip: number;
  spreadAds: number;
  bloomPerShot: number;
  bloomMax: number;
  bloomRecover: number; // rad/s
  /** recoil kick per shot (radians), pattern repeats from patternLoop */
  recoil: RecoilStep[];
  patternLoop: number;
  recoilRecover: number; // fraction recovered after the trigger is released
  falloffStart: number;
  falloffEnd: number;
  falloffMin: number; // damage multiplier at and beyond falloffEnd
  critMul: number;
  range: number;
  adsFov: number; // vertical FOV multiplier while aiming
  adsTime: number;
  drawTime: number;
  holsterTime: number;
  /** view model: camera-space position of the sight centre at the ADS pose */
  tracerEvery: number;
}

const climb = (n: number): RecoilStep[] => Array.from({ length: n }, (_, i) => ({
  pitch: 0.0105 + Math.min(i, 8) * 0.0006,
  yaw: Math.sin(i * 1.7) * 0.0035 + (i > 10 ? 0.002 : 0),
}));

export const WEAPONS: Record<WeaponDef['id'], WeaponDef> = {
  carbine: {
    id: 'carbine', name: 'AK-47', mode: 'auto',
    damage: 22, pellets: 1, rpm: 660, magazine: 30, reserve: 180,
    reloadTactical: 1.9, reloadEmpty: 2.45, reloadStart: 0, reloadShell: 0, reloadEnd: 0,
    spreadHip: 0.022, spreadAds: 0.003, bloomPerShot: 0.0035, bloomMax: 0.03, bloomRecover: 0.09,
    recoil: climb(30), patternLoop: 12, recoilRecover: 0.55,
    falloffStart: 40, falloffEnd: 80, falloffMin: 0.7, critMul: 2, range: 220,
    adsFov: 0.78, adsTime: 0.18, drawTime: 0.42, holsterTime: 0.28, tracerEvery: 2,
  },
  shotgun: {
    id: 'shotgun', name: 'PUMP-12', mode: 'pump',
    damage: 11, pellets: 9, rpm: 72, magazine: 7, reserve: 35,
    reloadTactical: 0, reloadEmpty: 0, reloadStart: 0.32, reloadShell: 0.48, reloadEnd: 0.42,
    spreadHip: 0.075, spreadAds: 0.055, bloomPerShot: 0, bloomMax: 0, bloomRecover: 1,
    recoil: [{ pitch: 0.06, yaw: 0.006 }], patternLoop: 0, recoilRecover: 0.75,
    falloffStart: 12, falloffEnd: 30, falloffMin: 0.15, critMul: 2, range: 60,
    adsFov: 0.86, adsTime: 0.2, drawTime: 0.48, holsterTime: 0.3, tracerEvery: 3,
  },
  // anti-air launcher: lock on by holding the crosshair on an aircraft, then fire a homing missile
  skylance: {
    id: 'skylance', name: 'SKYLANCE AA', mode: 'launcher',
    damage: 220, pellets: 1, rpm: 40, magazine: 1, reserve: 6,
    reloadTactical: 2.1, reloadEmpty: 2.1, reloadStart: 0, reloadShell: 0, reloadEnd: 0,
    spreadHip: 0.004, spreadAds: 0.001, bloomPerShot: 0, bloomMax: 0, bloomRecover: 1,
    recoil: [{ pitch: 0.045, yaw: 0.004 }], patternLoop: 0, recoilRecover: 0.8,
    falloffStart: 999, falloffEnd: 1000, falloffMin: 1, critMul: 1, range: 300,
    adsFov: 0.6, adsTime: 0.26, drawTime: 0.6, holsterTime: 0.38, tracerEvery: 1,
  },
  // weapons warehouse (online map): M249 SAW, a 100-round belt
  lmg: {
    id: 'lmg', name: 'M249 SAW', mode: 'auto',
    damage: 24, pellets: 1, rpm: 800, magazine: 100, reserve: 400,
    reloadTactical: 4.0, reloadEmpty: 4.6, reloadStart: 0, reloadShell: 0, reloadEnd: 0,
    spreadHip: 0.03, spreadAds: 0.0055, bloomPerShot: 0.0025, bloomMax: 0.038, bloomRecover: 0.07,
    recoil: Array.from({ length: 30 }, (_, i) => ({ pitch: 0.0072 + Math.min(i, 10) * 0.0004, yaw: Math.sin(i * 1.3) * 0.004 })), patternLoop: 12, recoilRecover: 0.5,
    falloffStart: 60, falloffEnd: 130, falloffMin: 0.7, critMul: 1.8, range: 260,
    adsFov: 0.8, adsTime: 0.26, drawTime: 0.62, holsterTime: 0.36, tracerEvery: 3,
  },
  // online armory: RPG-7 style anti-armour launcher, 218 rockets (1 loaded + 217 spare)
  bazooka: {
    id: 'bazooka', name: 'RPG-7 BAZOOKA', mode: 'launcher',
    damage: 520, pellets: 1, rpm: 34, magazine: 1, reserve: 217,
    reloadTactical: 2.2, reloadEmpty: 2.2, reloadStart: 0, reloadShell: 0, reloadEnd: 0,
    spreadHip: 0.01, spreadAds: 0.002, bloomPerShot: 0, bloomMax: 0, bloomRecover: 1,
    recoil: [{ pitch: 0.06, yaw: 0.006 }], patternLoop: 0, recoilRecover: 0.8,
    falloffStart: 999, falloffEnd: 1000, falloffMin: 1, critMul: 1, range: 450,
    adsFov: 0.72, adsTime: 0.28, drawTime: 0.62, holsterTime: 0.4, tracerEvery: 1,
  },
};

/** Bazooka rocket: fast, a little drop, smoke trail; the direct hit is what cracks armour. */
export const BAZOOKA = {
  rockets: 218,
  speed: 78,
  drop: 3.2,
  direct: 520,
  blastRadius: 6,
  blastDamage: 170,
  fuse: 7,
};

export const SKYLANCE = {
  /** Seconds the crosshair must stay on an aircraft to lock. */
  lockTime: 0.8,
  /** Lock cone half-angle (radians): mouse aim, and touch/gamepad while aiming down sights. */
  lockCone: 0.06,
  lockConeAssist: 0.2,
  lockRange: 160,
  blastRadius: 5,
  blastDamage: 150,
  speed: 55,
  turnRate: 3.6,
};

export const GRENADE = {
  carried: 2,
  max: 3,
  fuse: 1.6,
  radius: 6,
  damage: 170,
  throwSpeed: 17,
  throwUp: 4.2,
  cooldown: 0.9,
};

/** Damage multiplier at a distance (smooth falloff). */
export function falloff(def: WeaponDef, dist: number): number {
  if (dist <= def.falloffStart) return 1;
  if (dist >= def.falloffEnd) return def.falloffMin;
  const t = (dist - def.falloffStart) / (def.falloffEnd - def.falloffStart);
  const s = t * t * (3 - 2 * t);
  return 1 + (def.falloffMin - 1) * s;
}

/** Karambit quick melee. */
export const MELEE = {
  damage: 160,          // one stab drops a trooper or rusher; a gunner takes two
  reach: 2.3,           // metres from the eye
  speed: 1.35,          // animation playback (the authored clips are ~1 s)
  cooldown: 0.45,       // after the attack ends the weapon redraws; this only stops key mashing
  /** Ray fan (yaw, pitch offsets in radians): centre first, then a little wider and lower. */
  fan: [[0, 0], [0.12, -0.05], [-0.12, -0.05], [0, -0.16], [0.22, -0.1], [-0.22, -0.1]] as [number, number][],
};
