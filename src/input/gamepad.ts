// Gamepad device (standard mapping). Polled once per rendered frame.
import { type Action, type ActionLayer, Source } from './actions';
import type { SettingsStore } from '../core/settings';

// Standard mapping button indices
const BUTTON_ACTIONS: [number, Action][] = [
  [0, 'jump'],      // A / Cross
  [1, 'slide'],     // B / Circle
  [2, 'reload'],    // X / Square
  [3, 'swap'],      // Y / Triangle
  [4, 'grenade'],   // LB
  [5, 'fury'],      // RB
  [11, 'melee'],    // R3
  [12, 'interact'], // d-pad up: get in / out of a vehicle
  [14, 'seat'],     // d-pad left: driver <-> gunner (online vehicles)
  [8, 'cam'],       // View / Share: chase <-> cockpit camera
  [6, 'ads'],       // LT (also read as analog)
  [7, 'fire'],      // RT
  [9, 'pause'],     // Start / Options
  [10, 'sprint'],   // L3
  [12, 'weapon1'],  // D-pad up
  [15, 'weapon2'],  // D-pad right
  [13, 'weapon3'],  // D-pad down
];
const DEAD = 0.15;
const LOOK_RATE = 3.2;

export class Gamepads {
  private active = false;
  private lookScratch = new Float32Array(2);

  constructor(private layer: ActionLayer, private settings: SettingsStore) {
    window.addEventListener('gamepaddisconnected', () => { this.layer.releaseSource(Source.Gamepad); this.active = false; });
  }

  poll(dt: number): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad: Gamepad | null = null;
    for (const p of pads) if (p && p.connected && p.mapping === 'standard') { pad = p; break; }
    if (!pad) {
      for (const p of pads) if (p && p.connected) { pad = p; break; }
    }
    if (!pad) {
      if (this.active) { this.layer.releaseSource(Source.Gamepad); this.active = false; }
      return;
    }
    this.active = true;
    for (const [i, a] of BUTTON_ACTIONS) {
      const b = pad.buttons[i];
      if (!b) continue;
      const down = i === 6 || i === 7 ? b.value > 0.35 : b.pressed;
      if (down !== this.layer.isDownFrom(Source.Gamepad, a)) this.layer.setButton(Source.Gamepad, a, down);
    }
    const [mx, my] = radial(pad.axes[0] ?? 0, pad.axes[1] ?? 0, this.lookScratch);
    this.layer.setMove(Source.Gamepad, mx, -my);
    const [lx, ly] = radial(pad.axes[2] ?? 0, pad.axes[3] ?? 0, this.lookScratch);
    if (lx !== 0 || ly !== 0) {
      const s = this.settings.value;
      // response curve: finer aim near centre
      const k = LOOK_RATE * s.padSensitivity * dt;
      this.layer.addLook(-curve(lx) * k, -curve(ly) * k * (s.invertY ? -1 : 1), Source.Gamepad);
    }
  }
}

function curve(v: number): number { return Math.sign(v) * Math.pow(Math.abs(v), 1.8); }

function radial(x: number, y: number, out: Float32Array): Float32Array {
  const m = Math.hypot(x, y);
  if (m < DEAD) { out[0] = 0; out[1] = 0; return out; }
  const s = Math.min(1, (m - DEAD) / (1 - DEAD)) / m;
  out[0] = x * s; out[1] = y * s;
  return out;
}
