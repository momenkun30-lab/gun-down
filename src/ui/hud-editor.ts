// Customize HUD: a full-screen editor over the game. Every touch button and the joystick can be
// dragged anywhere; the selected one gets size (50–160 %), opacity (15–100 %) and show / hide.
// Save writes the layout (localStorage) and the controls pick it up at once; Reset restores the
// default layout; Cancel leaves without changes.
import { iconSvg } from '../input/touch-icons';
import type { TouchControls } from '../input/touch';
import { hudLayout, resetHudLayout, saveHudLayout, type HudItem, type HudLayout } from '../input/hud-layout';
import { applyI18n, t, type I18nKey } from './i18n';
import { ICON, tx, txRefresh } from './tac';

interface Item { id: string; cx: number; cy: number; size: number; label: string }

const NAMES: Partial<Record<string, I18nKey>> = {
  fire: 'btn.fire', ads: 'btn.ads', jump: 'btn.jump', slide: 'btn.slide', reload: 'btn.reload', swap: 'btn.swap',
  grenade: 'btn.grenade', fury: 'btn.fury', joystick: 'hud.edit.joystick',
};
const LOCKED = new Set(['pause']);   // always shown (the only way back to the menus)

export class HudEditor {
  readonly el: HTMLDivElement;
  private draft: HudLayout = {};
  private items: Item[] = [];
  private sel = '';
  private drag: { id: string; dx: number; dy: number; pid: number } | null = null;
  private panel: HTMLElement;
  onClose: () => void = () => {};

  constructor(root: HTMLElement, private touch: TouchControls) {
    this.el = document.createElement('div');
    this.el.id = 'hud-editor';
    this.el.className = 'hidden';
    this.el.innerHTML = `<div class="he-grid"></div><div class="he-items"></div>
      <div class="he-panel" data-tx="cut:12;corners:tl,br;accent:1">
        <div class="he-row"><div class="he-title"><span data-i18n="hud.edit.title"></span><small class="he-name"></small></div>
          <button class="he-vis" data-act="vis"></button></div>
        <div class="he-ctl">
          <span data-i18n="hud.edit.size"></span><input type="range" min="50" max="160" step="5" data-k="s"><output data-o="s"></output>
          <span data-i18n="hud.edit.opacity"></span><input type="range" min="15" max="100" step="5" data-k="o"><output data-o="o"></output>
        </div>
        <div class="he-msg" data-i18n="hud.edit.pick"></div>
        <div class="he-actions">
          <button class="tx-btn steel" data-tx="cut:9" data-act="reset"><span class="pi">${ICON.reset}</span><span data-i18n="hud.edit.reset"></span></button>
          <button class="tx-btn steel" data-tx="cut:9" data-act="cancel"><span data-i18n="hud.edit.cancel"></span></button>
          <button class="tx-btn red" data-tx="cut:9;accent:1" data-act="save"><span class="pi">${ICON.save}</span><span data-i18n="hud.edit.save"></span></button>
        </div>
      </div>`;
    root.appendChild(this.el);
    this.panel = this.el.querySelector('.he-panel')!;
    applyI18n(this.el);
    tx(this.el);

    const itemsEl = this.el.querySelector('.he-items') as HTMLElement;
    itemsEl.addEventListener('pointerdown', e => {
      const it = (e.target as HTMLElement).closest('.he-item') as HTMLElement | null;
      if (!it) return;
      e.preventDefault(); e.stopPropagation();
      const id = it.dataset.id!;
      this.select(id);
      const i = this.items.find(x => x.id === id)!;
      this.drag = { id, dx: e.clientX - i.cx, dy: e.clientY - i.cy, pid: e.pointerId };
      try { it.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    itemsEl.addEventListener('pointermove', e => {
      if (!this.drag || e.pointerId !== this.drag.pid) return;
      const i = this.items.find(x => x.id === this.drag!.id)!;
      const half = this.sizeOf(i) / 2, w = innerWidth, h = innerHeight;
      i.cx = Math.max(half, Math.min(w - half, e.clientX - this.drag.dx));
      i.cy = Math.max(half, Math.min(h - half, e.clientY - this.drag.dy));
      this.patch(i.id, { x: +(i.cx / w).toFixed(4), y: +(i.cy / h).toFixed(4) });
      this.place(i);
    });
    const end = (e: PointerEvent) => { if (this.drag && e.pointerId === this.drag.pid) { this.drag = null; this.panelSide(); } };
    itemsEl.addEventListener('pointerup', end);
    itemsEl.addEventListener('pointercancel', end);
    this.el.addEventListener('input', e => {
      const r = e.target as HTMLInputElement;
      if (!r.dataset.k || !this.sel) return;
      const v = Number(r.value) / 100;
      this.patch(this.sel, r.dataset.k === 's' ? { s: v } : { o: v });
      this.refreshPanel();
      const i = this.items.find(x => x.id === this.sel);
      if (i) this.place(i);
    });
    this.el.addEventListener('click', e => {
      const act = (e.target as HTMLElement).closest('[data-act]')?.getAttribute('data-act');
      if (act === 'vis' && this.sel && !LOCKED.has(this.sel)) {
        const c = this.draft[this.sel] ?? {};
        this.patch(this.sel, { h: !c.h });
        this.refreshPanel();
        const i = this.items.find(x => x.id === this.sel);
        if (i) this.place(i);
      }
      if (act === 'reset') { this.draft = {}; this.build(); this.select(this.sel || 'fire'); }
      if (act === 'cancel') this.close();
      if (act === 'save') {
        if (Object.keys(this.draft).length) saveHudLayout(this.draft); else resetHudLayout();
        this.close();
      }
    });
    // nothing here reaches the game controls underneath
    for (const ev of ['pointerdown', 'pointermove', 'pointerup'] as const) this.el.addEventListener(ev, e => e.stopPropagation());
    addEventListener('resize', () => { if (this.isOpen) this.build(); });
  }

  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }

  open(): void {
    this.draft = JSON.parse(JSON.stringify(hudLayout())) as HudLayout;
    this.el.classList.remove('hidden');
    document.body.classList.add('hud-editing');
    this.build();
    this.select('fire');
    requestAnimationFrame(() => txRefresh(this.el));
  }
  close(): void { this.el.classList.add('hidden'); document.body.classList.remove('hud-editing'); this.drag = null; this.onClose(); }

  /** Item list from the default layout, then the draft on top (positions, sizes). */
  private build(): void {
    const L = this.touch.defaultLayout();
    const w = innerWidth, h = innerHeight;
    this.items = L.buttons.filter(b => b.id !== 'interact').map(b => ({ id: b.id, cx: b.x + b.size / 2, cy: b.y + b.size / 2, size: b.size, label: b.label }));
    const j = this.touch.defaultJoystick();
    this.items.push({ id: 'joystick', cx: j.x, cy: j.y, size: j.r * 2, label: 'JOY' });
    for (const i of this.items) { const c = this.draft[i.id]; if (c?.x !== undefined && c.y !== undefined) { i.cx = c.x * w; i.cy = c.y * h; } }
    const box = this.el.querySelector('.he-items') as HTMLElement;
    box.innerHTML = this.items.map(i => `<div class="he-item ${i.id === 'joystick' ? 'joy' : ''}" data-id="${i.id}" role="button" aria-label="${this.name(i.id)}">${i.id === 'joystick' ? '' : iconSvg(i.id as never)}</div>`).join('');
    for (const i of this.items) this.place(i);
  }

  private sizeOf(i: Item): number { return Math.round(i.size * (this.draft[i.id]?.s ?? 1)); }

  private place(i: Item): void {
    const el = this.el.querySelector(`.he-item[data-id="${i.id}"]`) as HTMLElement | null;
    if (!el) return;
    const c = this.draft[i.id] ?? {}, size = this.sizeOf(i);
    el.style.width = el.style.height = `${size}px`;
    el.style.transform = `translate(${Math.round(i.cx - size / 2)}px, ${Math.round(i.cy - size / 2)}px)`;
    el.style.opacity = String(Math.max(0.35, c.o ?? 0.85));
    el.classList.toggle('off', !!c.h);
    el.classList.toggle('sel', i.id === this.sel);
  }

  private patch(id: string, p: HudItem): void {
    const c = { ...(this.draft[id] ?? {}), ...p };
    if (p.h === false) delete c.h;
    this.draft[id] = c;
  }

  private name(id: string): string { const k = NAMES[id]; return k ? t(k) : id.toUpperCase(); }

  private select(id: string): void {
    this.sel = id;
    for (const i of this.items) this.place(i);
    this.refreshPanel();
    this.panelSide();
  }

  /** The panel moves to the other half of the screen from the selected button. */
  private panelSide(): void {
    const i = this.items.find(x => x.id === this.sel);
    this.panel.classList.toggle('low', !!i && i.cy < innerHeight * 0.45);
  }

  private refreshPanel(): void {
    const c = this.draft[this.sel] ?? {};
    (this.el.querySelector('.he-name') as HTMLElement).textContent = this.name(this.sel);
    const s = Math.round((c.s ?? 1) * 100), o = Math.round((c.o ?? 0.7) * 100);
    const rs = this.el.querySelector('[data-k="s"]') as HTMLInputElement, ro = this.el.querySelector('[data-k="o"]') as HTMLInputElement;
    rs.value = String(s); ro.value = String(o);
    rs.style.setProperty('--p', `${(s - 50) / 110 * 100}%`); ro.style.setProperty('--p', `${(o - 15) / 85 * 100}%`);
    (this.el.querySelector('[data-o="s"]') as HTMLElement).textContent = `${s}%`;
    (this.el.querySelector('[data-o="o"]') as HTMLElement).textContent = `${o}%`;
    const vis = this.el.querySelector('[data-act="vis"]') as HTMLButtonElement;
    vis.disabled = LOCKED.has(this.sel);
    vis.classList.toggle('off', !!c.h);
    vis.innerHTML = `${c.h ? ICON.eyeOff : ICON.eye}<span>${t(c.h ? 'hud.edit.hidden' : 'hud.edit.visible')}</span>`;
  }

  /** Test hook: the editor's draft. */
  get draftLayout(): HudLayout { return this.draft; }
}
