// The player's own touch layout: per button (and the joystick) a position on screen, a size, an
// opacity and whether it is shown. Positions are stored as fractions of the screen so a layout
// survives rotation and other screen sizes. Kept in localStorage; empty = the default layout.

export interface HudItem {
  /** Centre, as a fraction of the screen width / height. */
  x?: number; y?: number;
  /** Size multiplier, 0.5 – 1.6. */
  s?: number;
  /** Opacity, 0.15 – 1. */
  o?: number;
  /** Hidden (the joystick still works when hidden: only its ring disappears). */
  h?: boolean;
}
export type HudLayout = Record<string, HudItem>;

const KEY = 'gd.hud.v1';
const listeners: ((l: HudLayout) => void)[] = [];
let current: HudLayout = load();

function clamp(v: unknown, lo: number, hi: number): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined;
}

function sanitize(raw: unknown): HudLayout {
  const out: HudLayout = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, v] of Object.entries(raw as Record<string, HudItem>)) {
    if (!/^[a-zA-Z]{2,12}$/.test(id) || !v || typeof v !== 'object') continue;
    const it: HudItem = {};
    const x = clamp(v.x, 0, 1), y = clamp(v.y, 0, 1), s = clamp(v.s, 0.5, 1.6), o = clamp(v.o, 0.15, 1);
    if (x !== undefined && y !== undefined) { it.x = x; it.y = y; }
    if (s !== undefined) it.s = s;
    if (o !== undefined) it.o = o;
    if (v.h === true) it.h = true;
    if (Object.keys(it).length) out[id] = it;
  }
  return out;
}

function load(): HudLayout {
  try { return sanitize(JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { return {}; }
}

export function hudLayout(): HudLayout { return current; }

export function saveHudLayout(l: HudLayout): void {
  current = sanitize(l);
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* storage unavailable */ }
  for (const f of listeners) f(current);
}

export function resetHudLayout(): void {
  current = {};
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  for (const f of listeners) f(current);
}

export function onHudLayout(f: (l: HudLayout) => void): void { listeners.push(f); }
