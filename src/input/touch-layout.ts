// Pure layout for the touch buttons (no DOM) so it can be unit-tested for overlaps.
import type { Action } from './actions';

export type TouchButtonId = 'fire' | 'ads' | 'jump' | 'slide' | 'reload' | 'swap' | 'grenade' | 'fury' | 'melee' | 'interact' | 'pause' | 'settings' | 'gas' | 'brake' | 'steerL' | 'steerR' | 'exit' | 'seat' | 'cam' | 'rocket';

export interface ButtonRect { id: TouchButtonId; action: Action | null; label: string; x: number; y: number; size: number }
export interface Insets { top: number; right: number; bottom: number; left: number }
export interface TouchLayout { buttons: ButtonRect[]; scale: number; leftZoneWidth: number; joystickRadius: number }

export const MIN_BUTTON = 56;
export const GAP = 12;
const BASE = 60;
const FIRE_RATIO = 1.5;
const MARGIN = 14;

/**
 * Right-hand cluster anchored to the bottom-right safe corner:
 *
 *   [settings][pause]                 ← top-right
 *             [fury ][swap ]
 *   [grenade][reload][ ads ]
 *   [slide][jump]   [  FIRE  ]
 *   (knife one arc further out, above slide)
 *
 * If the requested scale does not fit the viewport height or would cross into the
 * joystick zone, the scale is reduced (never below the 56 px minimum).
 */
export function layoutTouch(viewW: number, viewH: number, inset: Insets, requestedScale: number): TouchLayout {
  const leftZoneWidth = Math.round(viewW * 0.4);
  let scale = requestedScale;
  for (let i = 0; i < 40; i++) {
    const L = place(viewW, viewH, inset, scale, leftZoneWidth);
    if (fits(L, viewW, viewH, inset, leftZoneWidth) || scale * BASE <= MIN_BUTTON) return L;
    scale -= 0.02;
  }
  return place(viewW, viewH, inset, MIN_BUTTON / BASE, leftZoneWidth);
}

function place(viewW: number, viewH: number, inset: Insets, scale: number, leftZoneWidth: number): TouchLayout {
  const S = Math.max(MIN_BUTTON, Math.round(BASE * scale));
  const F = Math.round(S * FIRE_RATIO);
  const right = viewW - inset.right - MARGIN; // right edge of the cluster
  const bottom = viewH - inset.bottom - MARGIN; // bottom edge
  const top = inset.top + MARGIN;
  const b: ButtonRect[] = [];
  // FIRE in the bottom-right corner; two arcs around it, from 9 o'clock up toward 12 o'clock,
  // so every button sits a thumb's sweep from FIRE
  const fx = right - F / 2, fy = bottom - F / 2;
  b.push({ id: 'fire', action: 'fire', label: 'FIRE', x: fx - F / 2, y: fy - F / 2, size: F });
  const ring = (ids: [TouchButtonId, Action][], r: number, start = 0) => {
    const step = 2 * Math.asin(Math.min(1, (S + GAP + 2) / (2 * r)));
    ids.forEach(([id, action], i) => {
      const a = Math.PI - start - i * step;
      const cx = fx + Math.cos(a) * r, cy = fy - Math.sin(a) * r;
      b.push({ id, action, label: id.toUpperCase(), x: cx - S / 2, y: cy - S / 2, size: S });
    });
  };
  const r1 = F / 2 + GAP + S / 2 + 2;
  ring([['jump', 'jump'], ['reload', 'reload'], ['ads', 'ads']], r1);
  const r2 = r1 + S + GAP + 2;
  ring([['slide', 'slide'], ['grenade', 'grenade'], ['swap', 'swap'], ['fury', 'fury']], r2);
  // knife: one step further out, just above 9 o'clock (between slide and grenade, a short reach)
  ring([['melee', 'melee']], r2 + S + GAP + 2, 0.32);
  b.push({ id: 'pause', action: 'pause', label: 'II', x: right - S, y: top, size: S });
  b.push({ id: 'settings', action: null, label: '⚙', x: right - 2 * S - GAP, y: top, size: S });
  // very short screens (568x320 with a notch): the outer ring reaches the top row, so the
  // top row slides left until it clears the ring
  const row = b.filter(t => t.id === 'pause' || t.id === 'settings');
  for (let k = 0; k < 4 && b.some(o => !row.includes(o) && row.some(t => overlaps(t, o))); k++) for (const t of row) t.x -= S + GAP;
  // ENTER / EXIT vehicle (shown only next to the vehicle): first free spot near the top row
  const rowX = row[0].x;
  const spots: number[][] = [];
  for (const dy of [0, S + GAP]) for (let k = dy ? 0 : 1; k <= 4; k++) spots.push([rowX - k * (S + GAP), top + dy]);
  spots.push([rowX + S + GAP, top + S + GAP], [leftZoneWidth + GAP, top], [leftZoneWidth + GAP, top + S + GAP], [leftZoneWidth + GAP, top + 2 * (S + GAP)]);
  const it: ButtonRect = { id: 'interact', action: 'interact', label: 'E', x: spots[0][0], y: spots[0][1], size: S };
  for (const [x, y] of spots) { it.x = x; it.y = y; if (x >= leftZoneWidth && !b.some(o => overlaps(it, o))) break; }
  b.push(it);
  return { buttons: b, scale: S / BASE, leftZoneWidth, joystickRadius: Math.round(58 * Math.max(1, scale)) };
}

/** Round buttons: centres must be at least the two radii plus the gap apart. */
export function overlaps(a: ButtonRect, b: ButtonRect, gap = GAP - 0.5): boolean {
  const ax = a.x + a.size / 2, ay = a.y + a.size / 2, bx = b.x + b.size / 2, by = b.y + b.size / 2;
  return Math.hypot(ax - bx, ay - by) < a.size / 2 + b.size / 2 + gap;
}

function fits(L: TouchLayout, viewW: number, viewH: number, inset: Insets, leftZoneWidth: number): boolean {
  for (let i = 0; i < L.buttons.length; i++) {
    const a = L.buttons[i];
    if (a.x < leftZoneWidth || a.y < inset.top || a.x + a.size > viewW - inset.right || a.y + a.size > viewH - inset.bottom) return false;
    for (let j = i + 1; j < L.buttons.length; j++) if (overlaps(a, L.buttons[j])) return false;
  }
  return true;
}

export function validateTouchLayout(L: TouchLayout, viewW: number, viewH: number, inset: Insets): string[] {
  const errs: string[] = [];
  for (let i = 0; i < L.buttons.length; i++) {
    const a = L.buttons[i];
    if (a.size < MIN_BUTTON) errs.push(`${a.id} smaller than ${MIN_BUTTON}px`);
    if (a.x < L.leftZoneWidth) errs.push(`${a.id} intrudes into the joystick zone`);
    if (a.y < inset.top || a.x + a.size > viewW - inset.right || a.y + a.size > viewH - inset.bottom) errs.push(`${a.id} outside the safe area`);
    for (let j = i + 1; j < L.buttons.length; j++) if (overlaps(a, L.buttons[j], GAP - 0.5)) errs.push(`${a.id} and ${L.buttons[j].id} closer than ${GAP}px`);
  }
  return errs;
}

/**
 * Driving layout (icons only): gas pedal bottom-right with the brake / reverse pedal beside it,
 * steering arrows bottom-left, the get-out button top-right under pause / settings.
 */
export function layoutDrive(viewW: number, viewH: number, inset: Insets, requestedScale: number, extra = false, rockets = true): TouchLayout {
  const scale = Math.max(MIN_BUTTON / BASE, Math.min(requestedScale, (viewH - inset.top - inset.bottom) / 330));
  const S = Math.max(MIN_BUTTON, Math.round(BASE * scale));
  const P = Math.round(S * 1.45);                     // pedals and arrows are bigger
  const right = viewW - inset.right - MARGIN, bottom = viewH - inset.bottom - MARGIN, left = inset.left + MARGIN, top = inset.top + MARGIN;
  const b: ButtonRect[] = [];
  const add = (id: TouchButtonId, action: Action | null, x: number, y: number, size: number, label: string) => b.push({ id, action, x: Math.round(x), y: Math.round(y), size, label });
  add('gas', 'gas', right - P, bottom - P * 1.25, P, 'GAS');
  add('brake', 'brake', right - P * 2 - GAP * 1.5, bottom - P, P, 'BRAKE');
  add('steerL', 'steerL', left, bottom - P, P, 'LEFT');
  add('steerR', 'steerR', left + P + GAP * 1.5, bottom - P, P, 'RIGHT');
  add('pause', 'pause', right - S, top, S, 'PAUSE');
  add('settings', null, right - S * 2 - GAP, top, S, 'SET');
  add('exit', 'interact', right - S, top + S + GAP, S, 'EXIT');
  if (extra) {
    // online vehicles: swap seat and cockpit / chase camera, under the get-out button
    add('seat', 'seat', right - S, top + (S + GAP) * 2, S, 'SEAT');
    add('cam', 'cam', right - S * 2 - GAP, top + S + GAP, S, 'CAM');
    // the driver also works the turret when nobody is on the gun: fire and rockets / cannon above
    // the pedals (the free screen aims, like the gunner's seat)
    const fy = bottom - P * 2 - GAP * 3, fx = right - S - GAP - P - GAP;
    add('fire', 'fire', fx, fy, P, 'FIRE');
    if (rockets) add('rocket', 'ads', fx - S - GAP * 1.5, fy + (P - S) / 2, S, 'RKT');
  }
  return { buttons: b, scale, leftZoneWidth: 0, joystickRadius: 0 };
}

/**
 * Gunner layout (online vehicles): the whole screen aims the mount (no joystick); machine-gun
 * fire bottom-right, rockets / cannon beside it, get-out and seat buttons top-right.
 */
export function layoutGunner(viewW: number, viewH: number, inset: Insets, requestedScale: number, rockets = true, seat = true): TouchLayout {
  const scale = Math.max(MIN_BUTTON / BASE, Math.min(requestedScale, (viewH - inset.top - inset.bottom) / 330));
  const S = Math.max(MIN_BUTTON, Math.round(BASE * scale));
  const P = Math.round(S * 1.45);
  const right = viewW - inset.right - MARGIN, bottom = viewH - inset.bottom - MARGIN, top = inset.top + MARGIN;
  const b: ButtonRect[] = [];
  const add = (id: TouchButtonId, action: Action | null, x: number, y: number, size: number, label: string) => b.push({ id, action, x: Math.round(x), y: Math.round(y), size, label });
  add('fire', 'fire', right - P, bottom - P * 1.2, P, 'FIRE');
  if (rockets) add('rocket', 'ads', right - P * 2 - GAP * 1.5, bottom - P * 0.9, P, 'RKT');
  add('pause', 'pause', right - S, top, S, 'PAUSE');
  add('settings', null, right - S * 2 - GAP, top, S, 'SET');
  add('exit', 'interact', right - S, top + S + GAP, S, 'EXIT');
  if (seat) add('seat', 'seat', right - S, top + (S + GAP) * 2, S, 'SEAT');
  return { buttons: b, scale, leftZoneWidth: 0, joystickRadius: 0 };
}
