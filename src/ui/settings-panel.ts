// Settings panel: look sensitivity, touch button size and opacity, FOV, camera motion,
// crouch mode, quality tier.
import type { Settings, SettingsStore } from '../core/settings';
import type { Tier } from '../core/quality';
import { applyI18n } from './i18n';

interface SliderDef { key: keyof Settings; min: number; max: number; step: number; fmt: (v: number) => string; touchOnly?: boolean; desktopOnly?: boolean }

const SLIDERS: SliderDef[] = [
  { key: 'mouseSensitivity', min: 0.1, max: 4, step: 0.05, fmt: v => v.toFixed(2), desktopOnly: true },
  { key: 'touchSensitivity', min: 0.2, max: 3, step: 0.05, fmt: v => v.toFixed(2), touchOnly: true },
  { key: 'padSensitivity', min: 0.2, max: 3, step: 0.05, fmt: v => v.toFixed(2) },
  { key: 'buttonScale', min: 0.8, max: 1.4, step: 0.05, fmt: v => `${Math.round(v * 100)}%`, touchOnly: true },
  { key: 'buttonOpacity', min: 0.25, max: 1, step: 0.05, fmt: v => `${Math.round(v * 100)}%`, touchOnly: true },
  { key: 'fov', min: 55, max: 90, step: 1, fmt: v => `${v}°` },
];

export class SettingsPanel {
  readonly el: HTMLElement;
  onClose: () => void = () => {};
  onTier: (t: Tier) => void = () => {};
  onLang: (l: 'ar' | 'en') => void = () => {};
  /** Marks the current language in the selector. */
  showLang(l: 'ar' | 'en'): void { this.el.querySelectorAll<HTMLElement>('[data-lang]').forEach(b => b.classList.toggle('on', b.dataset.lang === l)); }

  constructor(root: HTMLElement, private store: SettingsStore, currentTier: Tier) {
    this.el = document.createElement('div');
    this.el.id = 'settings';
    this.el.className = 'overlay hidden';
    const s = store.value;
    const sliders = SLIDERS.map(d => `
      <div class="field ${d.touchOnly ? 'only-touch' : ''} ${d.desktopOnly ? 'only-desktop' : ''}">
        <label for="set-${d.key}" data-i18n="set.${d.key}"></label>
        <input id="set-${d.key}" type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${s[d.key] as number}" data-key="${d.key}">
        <output data-out="${d.key}">${d.fmt(s[d.key] as number)}</output>
      </div>`).join('');
    this.el.innerHTML = `
      <div class="card settings" role="dialog" aria-label="Settings">
        <h2 data-i18n="set.title"></h2>
        <div class="group-title" data-i18n="menu.language"></div>
        <div class="seg lang-seg"><button data-lang="ar">العربية</button><button data-lang="en">English</button></div>
        <div class="group-title" data-i18n="set.controls"></div>
        ${sliders}
        <label class="toggle"><span data-i18n="set.reduceCameraMotion"></span> <input type="checkbox" data-bool="reduceCameraMotion" ${s.reduceCameraMotion ? 'checked' : ''}></label>
        <label class="toggle"><span data-i18n="set.invertY"></span> <input type="checkbox" data-bool="invertY" ${s.invertY ? 'checked' : ''}></label>
        <label class="toggle"><span data-i18n="set.aimAssist"></span> <input type="checkbox" data-bool="aimAssist" ${s.aimAssist ? 'checked' : ''}></label>
        <label class="toggle"><span data-i18n="set.autoFire"></span> <input type="checkbox" data-bool="autoFire" ${s.autoFire ? 'checked' : ''}></label>
        <label class="toggle"><span data-i18n="set.crouchToggle"></span> <input type="checkbox" data-bool="crouchToggle" ${(s.crouchToggle ?? document.body.classList.contains('touch')) ? 'checked' : ''}></label>
        <div class="group-title" data-i18n="set.graphics"></div>
        <div class="seg">${(['LOW', 'MEDIUM', 'HIGH', 'ULTRA'] as Tier[]).map(t => `<button data-tier="${t}" class="${t === currentTier ? 'on' : ''}">${t}</button>`).join('')}</div>
        <div class="row" style="margin-top:18px"><button class="btn primary" data-act="close" data-i18n="set.done"></button></div>
      </div>`;
    root.appendChild(this.el);
    applyI18n(this.el);

    this.el.addEventListener('input', e => {
      const t = e.target as HTMLInputElement;
      const key = t.dataset.key as keyof Settings | undefined;
      if (key) {
        const v = parseFloat(t.value);
        this.store.update({ [key]: v } as Partial<Settings>);
        const def = SLIDERS.find(d => d.key === key)!;
        this.el.querySelector(`[data-out="${key}"]`)!.textContent = def.fmt(v);
      }
      const b = t.dataset.bool as keyof Settings | undefined;
      if (b) this.store.update({ [b]: t.checked } as Partial<Settings>);
    });
    this.el.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-act="close"]')) this.onClose();
      const lang = t.closest('[data-lang]')?.getAttribute('data-lang');
      if (lang === 'ar' || lang === 'en') this.onLang(lang);
      const tier = t.closest('[data-tier]')?.getAttribute('data-tier') as Tier | null;
      if (tier) this.onTier(tier);
    });
    // stop panel touches from reaching the game controls
    this.el.addEventListener('pointerdown', e => e.stopPropagation());
  }

  open(): void { this.el.classList.remove('hidden'); }
  close(): void { this.el.classList.add('hidden'); }
  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }
}
