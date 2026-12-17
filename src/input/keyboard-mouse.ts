// Keyboard + mouse device. Writes to the action layer only.
import { type Action, type ActionLayer, Source } from './actions';
import type { SettingsStore } from '../core/settings';

const KEY_ACTIONS: Record<string, Action> = {
  Space: 'jump',
  ShiftLeft: 'sprint', ShiftRight: 'sprint',
  KeyC: 'slide', ControlLeft: 'slide', ControlRight: 'slide',
  KeyR: 'reload', KeyG: 'grenade', KeyF: 'fury', KeyQ: 'swap', KeyV: 'melee', KeyE: 'interact', KeyX: 'seat', KeyB: 'cam',
  Digit1: 'weapon1', Digit2: 'weapon2', Digit3: 'weapon3',
};
const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const MOUSE_RAD = 0.0022;

export class KeyboardMouse {
  private keys = new Set<string>();
  locked = false;
  /** Called when pointer lock is lost while playing (Esc) → pause. */
  onUnlock: () => void = () => {};
  onLock: () => void = () => {};

  constructor(private layer: ActionLayer, private canvas: HTMLCanvasElement, private settings: SettingsStore) {
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);
    window.addEventListener('blur', this.blur);
    document.addEventListener('pointerlockchange', this.lockChange);
    document.addEventListener('mousemove', this.mouseMove);
    canvas.addEventListener('mousedown', this.mouseDown);
    window.addEventListener('mouseup', this.mouseUp);
    canvas.addEventListener('wheel', this.wheel, { passive: true });
  }

  requestLock(): void {
    const c = this.canvas as HTMLCanvasElement & { requestPointerLock(o?: { unadjustedMovement?: boolean }): Promise<void> | void };
    try {
      const p = c.requestPointerLock({ unadjustedMovement: true });
      if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => { try { c.requestPointerLock(); } catch { /* ignore */ } });
    } catch {
      try { c.requestPointerLock(); } catch { /* ignore */ }
    }
  }

  private lockChange = () => {
    const was = this.locked;
    this.locked = document.pointerLockElement === this.canvas;
    if (this.locked && !was) this.onLock();
    if (!this.locked && was) { this.layer.releaseSource(Source.KeyboardMouse); this.keys.clear(); this.onUnlock(); }
  };

  private keyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.code === 'Escape') { this.layer.setButton(Source.KeyboardMouse, 'pause', true); return; }
    const a = KEY_ACTIONS[e.code];
    if (a || MOVE_KEYS.has(e.code)) {
      e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (a) this.layer.setButton(Source.KeyboardMouse, a, true);
      this.updateMove();
    }
  };

  private keyUp = (e: KeyboardEvent) => {
    if (e.code === 'Escape') { this.layer.setButton(Source.KeyboardMouse, 'pause', false); return; }
    this.keys.delete(e.code);
    const a = KEY_ACTIONS[e.code];
    if (a) {
      // a key and its twin (ShiftLeft/ShiftRight) both map to the same action
      const stillHeld = [...this.keys].some(k => KEY_ACTIONS[k] === a);
      if (!stillHeld) this.layer.setButton(Source.KeyboardMouse, a, false);
    }
    if (MOVE_KEYS.has(e.code)) this.updateMove();
  };

  private updateMove(): void {
    const k = this.keys;
    const x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const y = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    this.layer.setMove(Source.KeyboardMouse, x, y);
  }

  private blur = () => { this.keys.clear(); this.layer.releaseSource(Source.KeyboardMouse); };

  private mouseMove = (e: MouseEvent) => {
    if (!this.locked) return;
    const s = this.settings.value;
    const k = MOUSE_RAD * s.mouseSensitivity;
    this.layer.addLook(-e.movementX * k, -e.movementY * k * (s.invertY ? -1 : 1), Source.KeyboardMouse);
  };

  private mouseDown = (e: MouseEvent) => {
    if (!this.locked) return;
    if (e.button === 0) this.layer.setButton(Source.KeyboardMouse, 'fire', true);
    if (e.button === 2) this.layer.setButton(Source.KeyboardMouse, 'ads', true);
  };

  private mouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.layer.setButton(Source.KeyboardMouse, 'fire', false);
    if (e.button === 2) this.layer.setButton(Source.KeyboardMouse, 'ads', false);
  };

  private wheel = () => {
    if (!this.locked) return;
    this.layer.setButton(Source.KeyboardMouse, 'swap', true);
    requestAnimationFrame(() => this.layer.setButton(Source.KeyboardMouse, 'swap', false));
  };
}
