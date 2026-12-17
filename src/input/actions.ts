// The single input action layer. Keyboard/mouse, touch, gamepad and the debug hook
// all write here; gameplay reads only from here and never touches a device.

export const ACTIONS = [
  'fire', 'ads', 'jump', 'sprint', 'slide', 'reload', 'grenade', 'fury', 'melee',
  'weapon1', 'weapon2', 'weapon3', 'swap', 'pause',
  // vehicles: enter / leave, and the pedal + steering buttons of the touch driving layout
  'interact', 'gas', 'brake', 'steerL', 'steerR',
  // online vehicles: driver <-> gunner seat, chase <-> cockpit camera
  'seat', 'cam',
] as const;
export type Action = (typeof ACTIONS)[number];

export enum Source { KeyboardMouse = 0, Touch = 1, Gamepad = 2, Debug = 3 }
const SOURCE_COUNT = 4;

const INDEX: Record<Action, number> = Object.fromEntries(ACTIONS.map((a, i) => [a, i])) as Record<Action, number>;

export class ActionLayer {
  /** Bitmask of sources holding each action. */
  private held = new Uint8Array(ACTIONS.length);
  /** Set on a press transition; cleared after the first simulation tick reads it. */
  private pressed = new Uint8Array(ACTIONS.length);
  private released = new Uint8Array(ACTIONS.length);
  private moveX = new Float32Array(SOURCE_COUNT);
  private moveY = new Float32Array(SOURCE_COUNT);
  private lookYaw = 0;
  private lookPitch = 0;
  /** Touch and gamepad look, kept apart so aim assist can slow it near targets. */
  private assistYaw = 0;
  private assistPitch = 0;
  /** Which source last produced input (drives UI hints). */
  lastSource: Source = Source.KeyboardMouse;

  setButton(source: Source, action: Action, down: boolean): void {
    const i = INDEX[action];
    const bit = 1 << source;
    const before = this.held[i] !== 0;
    this.held[i] = down ? this.held[i] | bit : this.held[i] & ~bit;
    const after = this.held[i] !== 0;
    if (!before && after) this.pressed[i] = 1;
    if (before && !after) this.released[i] = 1;
    if (down) this.lastSource = source;
  }

  /** Releases everything a source holds (focus loss, pointer cancel, device unplug). */
  releaseSource(source: Source): void {
    for (let i = 0; i < ACTIONS.length; i++) {
      if (this.held[i] & (1 << source)) this.setButton(source, ACTIONS[i], false);
    }
    this.moveX[source] = 0; this.moveY[source] = 0;
  }

  /** Movement in [-1,1]: x = strafe right, y = forward. */
  setMove(source: Source, x: number, y: number): void {
    this.moveX[source] = x; this.moveY[source] = y;
    if (x !== 0 || y !== 0) this.lastSource = source;
  }

  /** Look deltas in radians (positive yaw = turn left, positive pitch = look up). */
  addLook(yaw: number, pitch: number, source: Source): void {
    if (source === Source.Touch || source === Source.Gamepad) { this.assistYaw += yaw; this.assistPitch += pitch; }
    else { this.lookYaw += yaw; this.lookPitch += pitch; }
    this.lastSource = source;
  }

  isDown(a: Action): boolean { return this.held[INDEX[a]] !== 0; }
  isDownFrom(source: Source, a: Action): boolean { return (this.held[INDEX[a]] & (1 << source)) !== 0; }
  wasPressed(a: Action): boolean { return this.pressed[INDEX[a]] !== 0; }
  wasReleased(a: Action): boolean { return this.released[INDEX[a]] !== 0; }

  /** Combined move vector, clamped to unit length. Writes into out[0..1]. */
  readMove(out: Float32Array): void {
    let x = 0, y = 0;
    for (let s = 0; s < SOURCE_COUNT; s++) { x += this.moveX[s]; y += this.moveY[s]; }
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    out[0] = x; out[1] = y;
  }

  /** Takes and clears accumulated look: [yaw, pitch] from mouse/debug, [yaw, pitch] from touch/gamepad. */
  takeLook(out: Float32Array): void {
    out[0] = this.lookYaw; out[1] = this.lookPitch;
    out[2] = this.assistYaw; out[3] = this.assistPitch;
    this.lookYaw = 0; this.lookPitch = 0; this.assistYaw = 0; this.assistPitch = 0;
  }

  /** Called after the first fixed tick of a frame has consumed edge events. */
  consumeEdges(): void { this.pressed.fill(0); this.released.fill(0); }

  /** Snapshot for the debug hook. */
  snapshot(): Record<string, boolean> {
    const o: Record<string, boolean> = {};
    for (const a of ACTIONS) o[a] = this.isDown(a);
    return o;
  }
}
