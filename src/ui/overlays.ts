// Boot / start / pause / rotate overlays. Plain DOM over the canvas, text from i18n.
import { applyI18n } from './i18n';

export class Overlays {
  readonly boot: HTMLElement;
  readonly start: HTMLElement;
  readonly pause: HTMLElement;
  readonly rotate: HTMLElement;
  private bar: HTMLElement;
  private status: HTMLElement;
  onStart: () => void = () => {};
  onResume: () => void = () => {};
  onSettings: () => void = () => {};

  onLanguage: () => void = () => {};
  onMainMenu: () => void = () => {};

  constructor(root: HTMLElement) {
    this.boot = el(root, 'boot', `
      <div class="card">
        <div class="brand"><h1>GUN <b>DOWN</b></h1></div>
        <div class="tag">SD Genesis</div>
        <div class="progress"><i></i></div>
        <div class="status" data-i18n="boot.loading"></div>
      </div>`);
    this.bar = this.boot.querySelector('.progress > i')!;
    this.status = this.boot.querySelector('.status')!;

    const langBtn = '<button class="btn ghost lang" data-act="lang" data-i18n="menu.langToggle"></button>';
    this.start = el(root, 'start', `
      <div class="card">
        <div class="brand"><h1>GUN <b>DOWN</b></h1></div>
        <div class="sub" data-i18n="brand.sub"></div>
        <div class="row">
          <button class="btn primary" data-act="start"><span class="only-desktop" data-i18n="start.deploy.desktop"></span><span class="only-touch" data-i18n="start.deploy.touch"></span></button>
          <button class="btn ghost" data-act="settings" data-i18n="menu.settings"></button>
          ${langBtn}
        </div>
        <div class="keys only-desktop">
          <kbd>WASD</kbd><span data-i18n="keys.move"></span>
          <kbd>Mouse</kbd><span data-i18n="keys.look"></span>
          <kbd>LMB</kbd><span data-i18n="keys.fire"></span>
          <kbd>RMB</kbd><span data-i18n="keys.ads"></span>
          <kbd>R</kbd><span data-i18n="keys.reload"></span>
          <kbd>G</kbd><span data-i18n="keys.grenade"></span>
          <kbd>Q / 1 / 2</kbd><span data-i18n="keys.swap"></span>
          <kbd>Shift</kbd><span data-i18n="keys.sprint"></span>
          <kbd>Space</kbd><span data-i18n="keys.jump"></span>
          <kbd>C / Ctrl</kbd><span data-i18n="keys.crouch"></span>
          <kbd>Esc</kbd><span data-i18n="keys.pause"></span>
        </div>
        <div class="keys only-touch">
          <kbd data-i18n="keys.leftThumb"></kbd><span data-i18n="keys.moveTouch"></span>
          <kbd data-i18n="keys.rightThumb"></kbd><span data-i18n="keys.lookTouch"></span>
        </div>
      </div>`);

    this.pause = el(root, 'pause', `
      <div class="card">
        <div class="brand"><h1 data-i18n="pause.title"></h1></div>
        <div class="sub" data-i18n="brand.sub"></div>
        <div class="row">
          <button class="btn primary" data-act="resume" data-i18n="menu.resume"></button>
          <button class="btn ghost" data-act="settings" data-i18n="menu.settings"></button>
          <button class="btn ghost" data-act="mainmenu" data-i18n="menu.mainMenu"></button>
          ${langBtn}
        </div>
      </div>`);

    this.rotate = el(root, 'rotate', `
      <div class="card">
        <div class="phone" aria-hidden="true"></div>
        <div class="brand" style="justify-content:center"><h1 style="font-size:32px" data-i18n="rotate.title"></h1></div>
        <div class="tag" data-i18n="rotate.sub"></div>
      </div>`);

    for (const o of [this.start, this.pause]) {
      o.addEventListener('click', e => {
        const act = (e.target as HTMLElement).closest('[data-act]')?.getAttribute('data-act');
        if (act === 'start') this.onStart();
        else if (act === 'resume') this.onResume();
        else if (act === 'settings') this.onSettings();
        else if (act === 'lang') this.onLanguage();
        else if (act === 'mainmenu') this.onMainMenu();
        else if (o === this.start && !(e.target as HTMLElement).closest('.card')) this.onStart();
      });
    }
    for (const o of [this.boot, this.start, this.pause, this.rotate]) applyI18n(o);
    this.hide(this.start); this.hide(this.pause); this.hide(this.rotate);
  }

  progress(frac: number, text: string): void {
    this.bar.style.width = `${Math.round(frac * 100)}%`;
    this.status.textContent = text;
  }

  fail(text: string): void {
    this.status.textContent = text;
    this.status.classList.add('error');
  }

  show(o: HTMLElement): void { o.classList.remove('hidden'); }
  hide(o: HTMLElement): void { o.classList.add('hidden'); }
  visible(o: HTMLElement): boolean { return !o.classList.contains('hidden'); }
}

function el(root: HTMLElement, id: string, html: string): HTMLElement {
  const d = document.createElement('div');
  d.id = id;
  d.className = 'overlay';
  d.innerHTML = html;
  root.appendChild(d);
  return d;
}
