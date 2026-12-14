// Pure layout for the touch buttons (no DOM) so it can be unit-tested for overlaps.
import type { Action } from './actions';

export type TouchButtonId = 'fire' | 'ads' | 'jump' | 'slide' | 'reload' | 'swap' | 'grenade' | 'fury' | 'pause' | 'settings';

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
  const at = (id: TouchButtonId, action: Action | null, label: string, rFromRight: number, bFromBottom: number, size: number) =>
    b.push({ id, action, label, x: right - rFromRight - size, y: bottom - bFromBottom - size, size });
  at('fire', 'fire', 'FIRE', 0, 0, F);
  at('jump', 'jump', 'JUMP', F + GAP, 0, S);
  at('slide', 'slide', 'SLIDE', F + GAP + S + GAP, 0, S);
  at('ads', 'ads', 'ADS', 0, F + GAP, S);
  at('reload', 'reload', 'RELOAD', S + GAP, F + GAP, S);
  at('grenade', 'grenade', 'GRENADE', 2 * (S + GAP), F + GAP, S);
  at('swap', 'swap', 'SWAP', 0, F + S + 2 * GAP, S);
  at('fury', 'fury', 'FURY', S + GAP, F + S + 2 * GAP, S);
  b.push({ id: 'pause', action: 'pause', label: 'II', x: right - S, y: top, size: S });
  b.push({ id: 'settings', action: null, label: '⚙', x: right - 2 * S - GAP, y: top, size: S });
  return { buttons: b, scale: S / BASE, leftZoneWidth, joystickRadius: Math.round(58 * Math.max(1, scale)) };
}

export function overlaps(a: ButtonRect, b: ButtonRect, gap = GAP - 0.5): boolean {
  return a.x < b.x + b.size + gap && b.x < a.x + a.size + gap && a.y < b.y + b.size + gap && b.y < a.y + a.size + gap;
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
