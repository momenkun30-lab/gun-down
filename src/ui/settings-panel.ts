// Settings: one full-screen tabbed panel (no scrolling on a phone in landscape).
//   Basic        language, graphics quality, music volume / mute
//   Sensitivity  touch / mouse / gamepad look, aim assist, auto fire
//   Controls     crouch toggle, touch button size and opacity, Customize HUD editor
//   Display      field of view, camera motion, invert Y, frame-rate cap
import type { Settings, SettingsStore } from '../core/settings';
import type { Tier } from '../core/quality';
import { applyI18n, type I18nKey } from './i18n';
import { ICON, tx, txRefresh, type IconName } from './tac';

interface SliderDef { key: keyof Settings; min: number; max: number; step: number; fmt: (v: number) => string; touchOnly?: boolean; desktopOnly?: boolean; label?: I18nKey }

const SL: Record<string, SliderDef> = {
  touch: { key: 'touchSensitivity', min: 0.2, max: 3, step: 0.05, fmt: v => v.toFixed(2) },
  mouse: { key: 'mouseSensitivity', min: 0.1, max: 4, step: 0.05, fmt: v => v.toFixed(2) },
  pad: { key: 'padSensitivity', min: 0.2, max: 3, step: 0.05, fmt: v => v.toFixed(2) },
  size: { key: 'buttonScale', min: 0.8, max: 1.4, step: 0.05, fmt: v => `${Math.round(v * 100)}%` },
  opacity: { key: 'buttonOpacity', min: 0.25, max: 1, step: 0.05, fmt: v => `${Math.round(v * 100)}%` },
  fov: { key: 'fov', min: 55, max: 90, step: 1, fmt: v => `${Math.round((v - 55) / 35 * 100)}% / ${v}°` },
  music: { key: 'musicVolume', min: 0, max: 1, step: 0.01, fmt: v => `${Math.round(v * 100)}%`, label: 'set.musicVolume' },
};

type Tab = 'basic' | 'sens' | 'controls' | 'display';
const TABS: Tab[] = ['basic', 'sens', 'controls', 'display'];

export class SettingsPanel {
  readonly el: HTMLElement;
  onClose: () => void = () => {};
  onTier: (t: Tier) => void = () => {};
  onLang: (l: 'ar' | 'en') => void = () => {};
  /** Opens the touch-button editor. */
  onCustomize: () => void = () => {};
  private tab: Tab = 'basic';
  /** Marks the current language in the selector. */
  showLang(l: 'ar' | 'en'): void { this.el.querySelectorAll<HTMLElement>('[data-lang]').forEach(b => b.classList.toggle('on', b.dataset.lang === l)); }

  constructor(root: HTMLElement, private store: SettingsStore, currentTier: Tier) {
    this.el = document.createElement('div');
    this.el.id = 'settings';
    this.el.className = 'overlay set-screen hidden';
    const s = store.value;
    const slider = (id: string) => {
      const d = SL[id];
      const v = s[d.key] as number;
      return `<div class="sf" data-slider="${id}">
        <label for="set-${d.key}" data-i18n="${d.label ?? `set.${d.key}`}"></label>
        <div class="sf-row"><input id="set-${d.key}" type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${v}" data-key="${d.key}" style="--p:${((v - d.min) / (d.max - d.min) * 100).toFixed(1)}%">
        <output data-out="${d.key}" dir="ltr">${d.fmt(v)}</output></div></div>`;
    };
    const check = (key: keyof Settings, label: I18nKey, on: boolean, cls = '') =>
      `<label class="sc ${cls}"><span data-i18n="${label}"></span><input type="checkbox" data-bool="${key}" ${on ? 'checked' : ''}><i class="box">${ICON.check}</i></label>`;
    const sec = (icon: IconName, title: I18nKey, body: string, extra = '') =>
      `<section class="ss ${extra}" data-tx="cut:10;corners:tl"><h3 class="ss-h"><span>${ICON[icon]}</span><b data-i18n="${title}"></b></h3><div class="ss-b">${body}</div></section>`;
    const crouch = s.crouchToggle ?? document.body.classList.contains('touch');

    const pages: Record<Tab, string> = {
      basic:
        sec('monitor', 'set.sec.langGfx', `
          <div class="sf sf-seg"><label data-i18n="menu.language"></label>
            <div class="slant tight"><button data-lang="ar"><span>العربية</span></button><button data-lang="en"><span>English</span></button></div></div>
          <div class="sf sf-seg wide"><label><span data-i18n="set.quality"></span> <em class="warn" data-i18n="set.reloads"></em></label>
            <div class="slant tight" data-seg="tier">${(['ULTRA', 'HIGH', 'MEDIUM', 'LOW'] as Tier[]).map(t => `<button data-tier="${t}" class="${t === currentTier ? 'on' : ''}"><span>${t}</span></button>`).join('')}</div></div>`, 'g-2') +
        sec('music', 'set.sec.audio', slider('music') + check('musicMuted', 'set.musicMute', s.musicMuted), 'g-2'),
      sens:
        sec('pad', 'set.sec.sens', `${slider('touch')}${slider('mouse')}${slider('pad')}`, 'g-3') +
        sec('pad', 'set.sec.touch', check('aimAssist', 'set.aimAssist', s.aimAssist) + check('autoFire', 'set.autoFire', s.autoFire), 'g-2'),
      controls:
        sec('hand', 'set.sec.touch', check('crouchToggle', 'set.crouchToggle', crouch) + slider('size') + slider('opacity'), 'g-3') +
        `<button class="set-custom" data-tx="cut:14;accent:1" data-act="customize"><span class="ci">${ICON.layout}</span><span class="ct"><b data-i18n="set.customize"></b><small data-i18n="set.customizeSub"></small></span></button>`,
      display:
        sec('camera', 'set.sec.camera', slider('fov') + check('reduceCameraMotion', 'set.reduceCameraMotion', s.reduceCameraMotion) + check('invertY', 'set.invertY', s.invertY), 'g-3') +
        sec('monitor', 'set.sec.gfx', `<div class="sf sf-seg"><label data-i18n="menu.fps"></label>
            <div class="slant tight" data-seg="fpsset"><button data-fpsset="30"><span dir="ltr">FPS 30</span></button><button data-fpsset="60"><span dir="ltr">FPS 60</span></button></div></div>`, 'g-2'),
    };

    this.el.innerHTML = `
      <div class="set-wrap" dir="ltr">
        <header class="set-top">
          <div class="set-title"><span class="gear">${ICON.gear}</span><span class="tt"><b data-i18n="set.title"></b><small>SETTINGS</small></span><i class="set-stripes"></i></div>
          <button class="set-x" data-act="close" aria-label="Close">${ICON.close}</button>
        </header>
        <nav class="set-tabs">${TABS.map(t => `<button data-tab="${t}" data-tx="cut:12;corners:br"><span data-i18n="set.tab.${t}"></span></button>`).join('')}</nav>
        <div class="set-pages">${TABS.map(t => `<div class="set-page" data-page="${t}">${pages[t]}</div>`).join('')}</div>
        <button class="tx-btn red set-done" data-tx="cut:14;accent:1" data-act="close"><span data-i18n="set.done"></span></button>
      </div>`;
    root.appendChild(this.el);
    applyI18n(this.el);
    tx(this.el);
    this.showTab('basic');
    this.showFps(s.fpsCap);

    this.el.addEventListener('input', e => {
      const t = e.target as HTMLInputElement;
      const key = t.dataset.key as keyof Settings | undefined;
      if (key) {
        const v = parseFloat(t.value);
        this.store.update({ [key]: v } as Partial<Settings>);
        const def = Object.values(SL).find(d => d.key === key)!;
        this.el.querySelector(`[data-out="${key}"]`)!.textContent = def.fmt(v);
        t.style.setProperty('--p', `${((v - def.min) / (def.max - def.min) * 100).toFixed(1)}%`);
      }
      const b = t.dataset.bool as keyof Settings | undefined;
      if (b) this.store.update({ [b]: t.checked } as Partial<Settings>);
    });
    this.el.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-act="close"]')) this.onClose();
      if (t.closest('[data-act="customize"]')) this.onCustomize();
      const tab = t.closest('[data-tab]')?.getAttribute('data-tab') as Tab | null;
      if (tab) this.showTab(tab);
      const lang = t.closest('[data-lang]')?.getAttribute('data-lang');
      if (lang === 'ar' || lang === 'en') this.onLang(lang);
      const tier = t.closest('[data-tier]')?.getAttribute('data-tier') as Tier | null;
      if (tier) this.onTier(tier);
      const fps = t.closest('[data-fpsset]')?.getAttribute('data-fpsset');
      if (fps) { const f = fps === '30' ? 30 : 60; this.store.update({ fpsCap: f }); this.showFps(f); }
    });
    // stop panel touches from reaching the game controls
    this.el.addEventListener('pointerdown', e => e.stopPropagation());
    store.onChange(v => this.showFps(v.fpsCap));
  }

  showTab(tab: Tab): void {
    this.tab = tab;
    this.el.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    this.el.querySelectorAll<HTMLElement>('[data-page]').forEach(p => p.classList.toggle('on', p.dataset.page === tab));
    requestAnimationFrame(() => txRefresh(this.el));
  }
  get currentTab(): Tab { return this.tab; }
  private showFps(f: 30 | 60): void { this.el.querySelectorAll<HTMLElement>('[data-fpsset]').forEach(b => b.classList.toggle('on', b.dataset.fpsset === String(f))); }

  open(): void { this.el.classList.remove('hidden'); requestAnimationFrame(() => txRefresh(this.el)); }
  close(): void { this.el.classList.add('hidden'); }
  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }
}
