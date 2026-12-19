// Touch device: floating joystick (left 40%), drag-to-look (right side), action buttons.
// Every finger is tracked by pointerId. Writes to the action layer only.
import { type ActionLayer, Source } from './actions';
import { t, type I18nKey } from '../ui/i18n';
import { iconSvg } from './touch-icons';
import { layoutDrive, layoutGunner, layoutTouch, type Insets, type TouchLayout } from './touch-layout';
import type { SettingsStore } from '../core/settings';
import { hudLayout, onHudLayout, type HudItem } from './hud-layout';

const TOUCH_RAD = 0.004; // radians per CSS px at sensitivity 1
const JOY_DEAD = 0.12;
const SPRINT_AT = 0.85;
const TOUCH_KEYS: Partial<Record<string, I18nKey>> = {
  fire: 'btn.fire', ads: 'btn.ads', jump: 'btn.jump', slide: 'btn.slide', reload: 'btn.reload',
  swap: 'btn.swap', grenade: 'btn.grenade', fury: 'btn.fury',
};
// stage 2: everything but FURY (stage 3) is live
const ACTIVE = new Set(['fire', 'ads', 'jump', 'slide', 'reload', 'swap', 'grenade', 'fury', 'melee', 'interact', 'pause', 'settings', 'gas', 'brake', 'steerL', 'steerR', 'exit', 'seat', 'cam', 'rocket']);

type Finger =
  | { kind: 'joy'; ox: number; oy: number }
  | { kind: 'look'; lx: number; ly: number }
  | { kind: 'button'; id: string; lx: number; ly: number; aims: boolean };

export class TouchControls {
  readonly root: HTMLDivElement;
  private joyBase: HTMLDivElement;
  private joyKnob: HTMLDivElement;
  private joyHint: HTMLDivElement;
  private buttons = new Map<string, HTMLButtonElement>();
  private fingers = new Map<number, Finger>();
  private joyId = -1;
  private layout!: TouchLayout;
  private insetProbe: HTMLDivElement;
  enabled = false;
  /** Non-action buttons (settings) route here. */
  onSettings: () => void = () => {};
  /** First touch of the session (used to request fullscreen + orientation lock). */
  onFirstTouch: () => void = () => {};
  private firstTouchDone = false;
  private adsOn = false;
  /** Drops the ADS toggle (after reloads, swaps, death). */
  clearAds(): void { if (this.adsOn) { this.adsOn = false; this.layer.setButton(Source.Touch, 'ads', false); this.buttons.get('ads')?.classList.remove('toggled'); } }

  constructor(private layer: ActionLayer, parent: HTMLElement, private settings: SettingsStore) {
    this.root = document.createElement('div');
    this.root.className = 'touch-layer';
    this.root.setAttribute('aria-hidden', 'true');
    this.joyHint = div('joy-hint');
    this.joyBase = div('joy-base');
    this.joyKnob = div('joy-knob');
    this.joyBase.appendChild(this.joyKnob);
    this.root.append(this.joyHint, this.joyBase);
    this.insetProbe = div('inset-probe');
    document.body.appendChild(this.insetProbe);
    parent.appendChild(this.root);

    this.root.addEventListener('pointerdown', this.down);
    this.root.addEventListener('pointermove', this.move);
    this.root.addEventListener('pointerup', this.up);
    this.root.addEventListener('pointercancel', this.up);
    this.root.addEventListener('lostpointercapture', this.up);
    window.addEventListener('resize', () => this.relayout());
    window.visualViewport?.addEventListener('resize', () => this.relayout());
    settings.onChange(() => this.relayout());
    onHudLayout(() => this.relayout());
    this.relayout();
  }

  /** The player's custom joystick spot (from the HUD editor), when set. */
  private joyAnchor: { x: number; y: number } | null = null;

  /** Default positions before the player's own layout (for the HUD editor). */
  defaultLayout(): TouchLayout { return layoutTouch(window.innerWidth, window.innerHeight, this.insets(), this.settings.value.buttonScale); }
  /** Where the joystick ring sits by default (its centre). */
  defaultJoystick(): { x: number; y: number; r: number } {
    const ins = this.insets(), L = this.defaultLayout(), r = L.joystickRadius;
    return { x: ins.left + 40 + r, y: window.innerHeight - ins.bottom - 40 - r, r };
  }

  /** Driving: pedals + steering + get-out, no joystick or look zone. */
  driving = false;
  /** Online vehicles: 'drive' adds the seat / camera buttons, 'gunner' is the turret layout. */
  vehicleMode: 'drive' | 'gunner' | null = null;
  /** Vehicle / gun layouts. `rockets`: the mount has rockets or a cannon; `seat`: a seat to swap to. */
  private rockets = true;
  private seatBtn = true;
  setDriving(on: boolean, mode: 'drive' | 'gunner' | null = null, rockets = true, seat = true): void {
    const m = on ? mode : null;
    if (this.driving === on && this.vehicleMode === m && this.rockets === rockets && this.seatBtn === seat) return;
    this.rockets = rockets; this.seatBtn = seat;
    this.releaseAll();
    this.driving = on;
    this.vehicleMode = m;
    this.root.classList.toggle('driving', on && m !== 'gunner');
    this.root.classList.toggle('gunner', m === 'gunner');
    this.relayout();
  }
  /** Shows the get-in button (near a vehicle) in the combat layout. */
  setInteract(on: boolean): void { this.buttons.get('interact')?.classList.toggle('avail', on); }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.root.classList.toggle('on', on);
    if (!on) this.releaseAll();
    this.relayout();
  }

  insets(): Insets {
    const cs = getComputedStyle(this.insetProbe);
    return {
      top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0,
      bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0,
    };
  }

  relayout(): void {
    const w = window.innerWidth, h = window.innerHeight;
    const s = this.settings.value;
    this.layout = this.vehicleMode === 'gunner' ? layoutGunner(w, h, this.insets(), s.buttonScale, this.rockets, this.seatBtn)
      : this.driving ? layoutDrive(w, h, this.insets(), s.buttonScale, this.vehicleMode === 'drive', this.rockets)
      : layoutTouch(w, h, this.insets(), s.buttonScale);
    // the player's own layout (combat controls only; vehicles keep theirs)
    const custom = !this.driving && !this.vehicleMode ? hudLayout() : {};
    const opacity = new Map<string, number>();
    if (Object.keys(custom).length) {
      const out: typeof this.layout.buttons = [];
      for (const b of this.layout.buttons) {
        const c: HudItem | undefined = custom[b.id];
        if (!c) { out.push(b); continue; }
        if (c.h && b.id !== 'pause') continue;
        const size = Math.round(b.size * (c.s ?? 1));
        let cx = b.x + b.size / 2, cy = b.y + b.size / 2;
        if (c.x !== undefined && c.y !== undefined) { cx = c.x * w; cy = c.y * h; }
        cx = Math.max(size / 2, Math.min(w - size / 2, cx)); cy = Math.max(size / 2, Math.min(h - size / 2, cy));
        out.push({ ...b, x: Math.round(cx - size / 2), y: Math.round(cy - size / 2), size });
        if (c.o !== undefined) opacity.set(b.id, c.o);
      }
      this.layout = { ...this.layout, buttons: out };
      const j = custom.joystick;
      if (j?.s) this.layout.joystickRadius = Math.round(this.layout.joystickRadius * j.s);
      this.joyAnchor = j && j.x !== undefined && j.y !== undefined ? { x: j.x * w, y: j.y * h } : null;
      this.root.style.setProperty('--joy-opacity', String(j?.h ? 0 : j?.o ?? s.buttonOpacity));
    } else { this.joyAnchor = null; this.root.style.removeProperty('--joy-opacity'); }
    const seen = new Set<string>();
    for (const b of this.layout.buttons) {
      seen.add(b.id);
      let el = this.buttons.get(b.id);
      if (!el) {
        el = document.createElement('button');
        el.type = 'button';
        el.className = `tbtn tb-${b.id}`;
        el.dataset.id = b.id;
        el.tabIndex = -1;
        // icon only (no words); grenade gets a count badge, slide a cooldown ring
        el.innerHTML = iconSvg(b.id)
          + (b.id === 'grenade' ? '<b class="badge">2</b>' : '')
          + (b.id === 'slide' ? '<svg class="cd" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46"/></svg>' : '');
        this.root.appendChild(el);
        this.buttons.set(b.id, el);
      }
      el.style.transform = `translate(${b.x}px, ${b.y}px)`;
      el.style.width = el.style.height = `${b.size}px`;
      // accessible name in the current language (relayout() runs again on a language change)
      const label = TOUCH_KEYS[b.id] ? t(TOUCH_KEYS[b.id]!) : b.label;
      el.setAttribute('aria-label', label);
      el.style.fontSize = `${Math.round(b.size * 0.2)}px`;
      el.classList.toggle('tb-pending', !ACTIVE.has(b.id));
      el.classList.toggle('toggled', b.id === 'ads' && this.adsOn);
      if (opacity.has(b.id)) el.style.opacity = String(opacity.get(b.id)); else el.style.removeProperty('opacity');
    }
    for (const [id, el] of this.buttons) if (!seen.has(id)) { el.remove(); this.buttons.delete(id); }
    this.root.style.setProperty('--btn-opacity', String(s.buttonOpacity));
    this.root.style.setProperty('--joy-r', `${this.layout.joystickRadius}px`);
    this.root.style.setProperty('--left-zone', `${this.layout.leftZoneWidth}px`);
    const ins = this.insets();
    const r = this.layout.joystickRadius;
    const jx = this.joyAnchor?.x ?? ins.left + 40 + r, jy = this.joyAnchor?.y ?? h - ins.bottom - 40 - r;
    this.joyHint.style.transform = `translate(${jx}px, ${jy}px)`;
  }

  getLayout(): TouchLayout { return this.layout; }

  /** Grenade count badge (hidden while grenades are locked). */
  setGrenades(n: number, locked: boolean): void {
    const el = this.buttons.get('grenade');
    if (!el) return;
    const badge = el.querySelector('.badge') as HTMLElement | null;
    if (badge && badge.textContent !== String(n)) badge.textContent = String(n);
    el.classList.toggle('tb-pending', locked || n === 0);
  }
  /** Slide recharge: 0 = ready, 1 = just used. */
  setSlideCooldown(frac: number): void {
    const el = this.buttons.get('slide');
    if (!el) return;
    const v = frac.toFixed(2);
    if (el.style.getPropertyValue('--cd') !== v) el.style.setProperty('--cd', v);
  }
  setFury(ready: boolean, active: boolean): void {
    const el = this.buttons.get('fury');
    if (!el) return;
    el.classList.toggle('ready', ready);
    el.classList.toggle('active', active);
  }

  private down = (e: PointerEvent) => {
    if (!this.enabled || e.pointerType === 'mouse') return;
    e.preventDefault();
    if (!this.firstTouchDone) { this.firstTouchDone = true; this.onFirstTouch(); }
    this.layer.lastSource = Source.Touch;
    try { this.root.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const target = (e.target as HTMLElement).closest('.tbtn') as HTMLElement | null;
    if (target) {
      const id = target.dataset.id!;
      const def = this.layout.buttons.find(b => b.id === id);
      target.classList.add('down');
      if (id === 'settings') { this.onSettings(); this.fingers.set(e.pointerId, { kind: 'button', id, lx: e.clientX, ly: e.clientY, aims: false }); return; }
      if (id === 'ads') {
        // ADS is a toggle on touch
        this.adsOn = !this.adsOn;
        this.layer.setButton(Source.Touch, 'ads', this.adsOn);
        target.classList.toggle('toggled', this.adsOn);
      } else if (def?.action) this.layer.setButton(Source.Touch, def.action, true);
      // FIRE (and ADS) keep aiming while the finger drags
      this.fingers.set(e.pointerId, { kind: 'button', id, lx: e.clientX, ly: e.clientY, aims: id === 'fire' || id === 'ads' });
      return;
    }
    const ins = this.insets();
    if (this.driving && !this.vehicleMode) return;   // road drive: only the buttons
    if (this.vehicleMode === 'gunner' || this.vehicleMode === 'drive') { this.fingers.set(e.pointerId, { kind: 'look', lx: e.clientX, ly: e.clientY }); return; }
    // a joystick the player placed: it starts from its own spot, wherever its ring is touched
    if (this.joyAnchor && this.joyId === -1) {
      const r = this.layout.joystickRadius, a = this.joyAnchor;
      if (Math.hypot(e.clientX - a.x, e.clientY - a.y) <= r * 1.9) {
        this.joyId = e.pointerId;
        this.fingers.set(e.pointerId, { kind: 'joy', ox: a.x, oy: a.y });
        this.joyBase.style.transform = `translate(${a.x}px, ${a.y}px)`;
        this.joyBase.classList.add('on');
        this.joyHint.classList.add('hide');
        this.updateJoy(e.clientX, e.clientY, a.x, a.y);
        return;
      }
    }
    if (!this.joyAnchor && e.clientX < this.layout.leftZoneWidth && this.joyId === -1) {
      const r = this.layout.joystickRadius;
      // keep the whole base on screen and clear of the notch
      const ox = Math.max(ins.left + r + 8, Math.min(this.layout.leftZoneWidth - r, e.clientX));
      const oy = Math.max(ins.top + r + 8, Math.min(window.innerHeight - ins.bottom - r - 8, e.clientY));
      this.joyId = e.pointerId;
      this.fingers.set(e.pointerId, { kind: 'joy', ox, oy });
      this.joyBase.style.transform = `translate(${ox}px, ${oy}px)`;
      this.joyBase.classList.add('on');
      this.joyHint.classList.add('hide');
      this.updateJoy(e.clientX, e.clientY, ox, oy);
      return;
    }
    this.fingers.set(e.pointerId, { kind: 'look', lx: e.clientX, ly: e.clientY });
  };

  private move = (e: PointerEvent) => {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    e.preventDefault();
    if (f.kind === 'joy') { this.updateJoy(e.clientX, e.clientY, f.ox, f.oy); return; }
    if (f.kind === 'look' || (f.kind === 'button' && f.aims)) {
      const dx = e.clientX - f.lx, dy = e.clientY - f.ly;
      f.lx = e.clientX; f.ly = e.clientY;
      const s = this.settings.value;
      const k = TOUCH_RAD * s.touchSensitivity;
      this.layer.addLook(-dx * k, -dy * k * (s.invertY ? -1 : 1), Source.Touch);
    }
  };

  private up = (e: PointerEvent) => {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.fingers.delete(e.pointerId);
    if (f.kind === 'joy') {
      this.joyId = -1;
      this.layer.setMove(Source.Touch, 0, 0);
      this.layer.setButton(Source.Touch, 'sprint', false);
      this.joyBase.classList.remove('on');
      this.joyHint.classList.remove('hide');
      this.joyKnob.style.transform = 'translate(-50%, -50%)';
    } else if (f.kind === 'button') {
      this.buttons.get(f.id)?.classList.remove('down');
      const def = this.layout.buttons.find(b => b.id === f.id);
      if (def?.action && f.id !== 'ads') this.layer.setButton(Source.Touch, def.action, false);
    }
  };

  private updateJoy(x: number, y: number, ox: number, oy: number): void {
    const r = this.layout.joystickRadius;
    let dx = (x - ox) / r, dy = (y - oy) / r;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    const mag = Math.min(1, m);
    this.joyKnob.style.transform = `translate(calc(-50% + ${dx * r}px), calc(-50% + ${dy * r}px))`;
    if (mag < JOY_DEAD) { this.layer.setMove(Source.Touch, 0, 0); this.layer.setButton(Source.Touch, 'sprint', false); return; }
    const scaled = (mag - JOY_DEAD) / (1 - JOY_DEAD) / mag;
    this.layer.setMove(Source.Touch, dx * scaled, -dy * scaled);
    const sprint = mag >= SPRINT_AT;
    if (sprint !== this.layer.isDownFrom(Source.Touch, 'sprint')) this.layer.setButton(Source.Touch, 'sprint', sprint);
    this.joyBase.classList.toggle('sprint', sprint);
  }

  releaseAll(): void {
    for (const id of [...this.fingers.keys()]) this.up({ pointerId: id } as PointerEvent);
    this.adsOn = false;
    this.buttons.get('ads')?.classList.remove('toggled');
    this.layer.releaseSource(Source.Touch);
  }
}

function div(cls: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}
