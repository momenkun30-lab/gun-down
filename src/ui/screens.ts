// Stage 3 screens: SD GENESIS studio intro, main menu (solo / co-op / difficulty / frame rate /
// language), the co-op connection screen (QR codes), field-upgrade cards, and the results screen.
// Plain DOM over the canvas; all text from i18n so Arabic switches the whole UI.
import { applyI18n, getLang, t, tk, type I18nKey } from './i18n';
import { UPGRADES, type UpgradeDef, type UpgradeId } from '../game/upgrades';
import { TIERS } from '../game/heat';

function el(root: HTMLElement, id: string, cls: string, html: string): HTMLDivElement {
  const d = document.createElement('div');
  d.id = id; d.className = cls; d.innerHTML = html;
  root.appendChild(d);
  applyI18n(d);
  return d;
}
const tap = (node: HTMLElement, f: (target: HTMLElement) => void) => {
  let last = 0;
  const h = (e: Event) => {
    const now = performance.now();
    if (now - last < 350) return;
    last = now;
    f(e.target as HTMLElement);
  };
  node.addEventListener('click', h);
  node.addEventListener('pointerdown', e => e.stopPropagation());
};

// ================================================================== studio intro

/** Gold-and-silver SD GENESIS emblem (SVG), shared by the intro and the menu footer. */
export function emblemSvg(size: number): string {
  return `<svg class="sdg-emblem" width="${size}" height="${size}" viewBox="0 0 200 200" aria-hidden="true">
    <defs>
      <linearGradient id="sdgGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3c4"/><stop offset=".35" stop-color="#e6b84a"/><stop offset=".6" stop-color="#9a6a16"/><stop offset=".85" stop-color="#f6d77a"/><stop offset="1" stop-color="#b4842a"/></linearGradient>
      <linearGradient id="sdgSilver" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#aeb6bf"/><stop offset=".55" stop-color="#6f7882"/><stop offset="1" stop-color="#dfe5ea"/></linearGradient>
    </defs>
    <polygon points="100,8 180,54 180,146 100,192 20,146 20,54" fill="none" stroke="url(#sdgSilver)" stroke-width="7"/>
    <polygon points="100,26 164,63 164,137 100,174 36,137 36,63" fill="#0b0b0c" stroke="url(#sdgGold)" stroke-width="2.5"/>
    <text x="100" y="124" text-anchor="middle" font-family="'Oswald','Arial Narrow',Arial,sans-serif" font-weight="700" font-size="74" fill="url(#sdgGold)" letter-spacing="-2">SD</text>
    <path d="M52 140 H148" stroke="url(#sdgSilver)" stroke-width="3"/>
  </svg>`;
}

export class Intro {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private raf = 0;
  private done = false;
  onDone: () => void = () => {};

  constructor(root: HTMLElement) {
    this.el = el(root, 'intro', 'intro', `
      <canvas class="matrix"></canvas>
      <div class="intro-center">
        <div class="intro-emblem">${emblemSvg(168)}<i class="shine"></i></div>
        <div class="intro-word"><span class="gold">SD</span> <span class="silver">GENESIS</span></div>
        <div class="intro-sub">FOR MODERN TECHNOLOGY</div>
      </div>
      <div class="intro-skip" data-i18n="intro.skip"></div>`);
    this.canvas = this.el.querySelector('canvas')!;
    tap(this.el, () => this.finish());
  }

  /** Plays the 4.6 s intro; `hum` is called once audio can play. */
  play(hum: () => void): void {
    hum();
    const c = this.canvas, g = c.getContext('2d')!;
    const resize = () => { c.width = Math.round(innerWidth * Math.min(devicePixelRatio, 2) * 0.5); c.height = Math.round(innerHeight * Math.min(devicePixelRatio, 2) * 0.5); };
    resize();
    // green digital rain: sparse columns of falling glyphs, very low contrast
    const cols = Math.ceil(c.width / 9);
    const drops = Array.from({ length: cols }, () => Math.random() * -60);
    const glyphs = '01アイウエオカキクケコサシスセソ<>/=+';
    const t0 = performance.now();
    const frame = (now: number) => {
      if (this.done) return;
      const tt = (now - t0) / 1000;
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.fillRect(0, 0, c.width, c.height);
      g.font = '9px monospace';
      for (let i = 0; i < cols; i++) {
        if (Math.random() > 0.55) continue;
        const y = drops[i] * 10;
        const a = 0.12 + 0.35 * Math.random();
        g.fillStyle = `rgba(57,255,120,${a * Math.min(1, tt / 0.8)})`;
        g.fillText(glyphs[(Math.random() * glyphs.length) | 0], i * 9, y);
        drops[i] += 0.6 + Math.random() * 0.6;
        if (y > c.height && Math.random() > 0.96) drops[i] = Math.random() * -20;
      }
      if (tt > 4.6) { this.finish(); return; }
      this.raf = requestAnimationFrame(frame);
    };
    this.el.classList.add('on');
    this.raf = requestAnimationFrame(frame);
  }

  finish(): void {
    if (this.done) return;
    this.done = true;
    cancelAnimationFrame(this.raf);
    this.el.classList.add('out');
    setTimeout(() => { this.el.remove(); }, 650);
    this.onDone();
  }
}

// ================================================================== main menu

export type Difficulty = 'easy' | 'medium' | 'hard';

export class MainMenu {
  readonly el: HTMLDivElement;
  onSolo: () => void = () => {};
  onCoop: () => void = () => {};
  onSettings: () => void = () => {};
  onLanguage: () => void = () => {};
  onDifficulty: (d: Difficulty) => void = () => {};
  onFps: (f: 30 | 60) => void = () => {};

  constructor(root: HTMLElement) {
    this.el = el(root, 'menu', 'overlay hidden', `
      <div class="card menu-card">
        <div class="brand"><h1>GUN <b>DOWN</b></h1></div>
        <div class="sub" data-i18n="brand.sub"></div>
        <div class="menu-main">
          <button class="btn primary big" data-act="solo" data-i18n="menu.solo"></button>
          <button class="btn ghost big" data-act="coop" data-i18n="menu.coop"></button>
        </div>
        <div class="menu-opts">
          <div class="opt"><div class="group-title" data-i18n="menu.difficulty"></div>
            <div class="seg" data-seg="diff">${(['easy', 'medium', 'hard'] as Difficulty[]).map(d => `<button data-diff="${d}" data-i18n="diff.${d}"></button>`).join('')}</div>
            <div class="opt-note" data-note="diff"></div></div>
          <div class="opt"><div class="group-title" data-i18n="menu.fps"></div>
            <div class="seg" data-seg="fps"><button data-fps="30">30 FPS</button><button data-fps="60">60 FPS</button></div></div>
        </div>
        <div class="row">
          <button class="btn ghost" data-act="settings" data-i18n="menu.settings"></button>
          <button class="btn ghost lang" data-act="lang" data-i18n="menu.langToggle"></button>
        </div>
        <div class="menu-foot">${emblemSvg(26)}<span>SD GENESIS</span></div>
      </div>`);
    tap(this.el, target => {
      const act = target.closest('[data-act]')?.getAttribute('data-act');
      if (act === 'solo') this.onSolo();
      if (act === 'coop') this.onCoop();
      if (act === 'settings') this.onSettings();
      if (act === 'lang') this.onLanguage();
      const d = target.closest('[data-diff]')?.getAttribute('data-diff') as Difficulty | null;
      if (d) { this.onDifficulty(d); this.show(d, null); }
      const f = target.closest('[data-fps]')?.getAttribute('data-fps');
      if (f) { this.onFps(f === '30' ? 30 : 60); this.show(null, f === '30' ? 30 : 60); }
    });
  }

  /** Marks the selected difficulty / frame rate. */
  show(diff: Difficulty | null, fps: 30 | 60 | null): void {
    if (diff) {
      this.el.querySelectorAll<HTMLElement>('[data-diff]').forEach(b => b.classList.toggle('on', b.dataset.diff === diff));
      const n = this.el.querySelector<HTMLElement>('[data-note="diff"]')!;
      n.dataset.i18n = `diff.${diff}.d`;
      n.textContent = tk(`diff.${diff}.d`);
    }
    if (fps) this.el.querySelectorAll<HTMLElement>('[data-fps]').forEach(b => b.classList.toggle('on', b.dataset.fps === String(fps)));
  }

  open(): void { this.el.classList.remove('hidden'); }
  close(): void { this.el.classList.add('hidden'); }
  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }
}

// ================================================================== co-op connection

export class CoopScreen {
  readonly el: HTMLDivElement;
  private body: HTMLElement;
  private status: HTMLElement;
  onHost: () => void = () => {};
  onJoin: () => void = () => {};
  onBack: () => void = () => {};
  onScan: () => void = () => {};
  onPaste: (code: string) => void = () => {};
  onStart: () => void = () => {};
  private myCode = '';

  constructor(root: HTMLElement) {
    this.el = el(root, 'coop', 'overlay hidden', `
      <div class="card coop-card">
        <h2 data-i18n="coop.title"></h2>
        <div class="coop-note" data-i18n="coop.sameNet"></div>
        <div class="coop-body"></div>
        <div class="coop-status"></div>
        <div class="row"><button class="btn ghost" data-act="back" data-i18n="coop.back"></button></div>
      </div>`);
    this.body = this.el.querySelector('.coop-body')!;
    this.status = this.el.querySelector('.coop-status')!;
    tap(this.el, target => {
      const act = target.closest('[data-act]')?.getAttribute('data-act');
      if (act === 'back') this.onBack();
      if (act === 'host') this.onHost();
      if (act === 'join') this.onJoin();
      if (act === 'scan') this.onScan();
      if (act === 'start') this.onStart();
      if (act === 'copy') { void navigator.clipboard?.writeText(this.myCode).then(() => this.setStatus(t('coop.copied'))).catch(() => {}); }
      if (act === 'paste') {
        const ta = this.el.querySelector<HTMLTextAreaElement>('textarea');
        if (ta && ta.value.trim()) this.onPaste(ta.value.trim());
        else void navigator.clipboard?.readText().then(txt => { if (txt) this.onPaste(txt.trim()); }).catch(() => {});
      }
    });
    this.choose();
  }

  choose(): void {
    this.myCode = '';
    this.body.innerHTML = `<div class="row coop-choose"><button class="btn primary big" data-act="host" data-i18n="coop.host"></button><button class="btn ghost big" data-act="join" data-i18n="coop.join"></button></div>`;
    applyI18n(this.body);
    this.setStatus('');
  }

  /** Shows my code as a QR (step 1 or 2) and the scan / paste controls for the other code. */
  showCode(role: 'host' | 'join', qr: HTMLCanvasElement | null, code: string, needOther: boolean): void {
    this.myCode = code;
    const mine = role === 'host' ? 'coop.hostStep1' : 'coop.joinStep2';
    const other = role === 'host' ? 'coop.hostStep2' : 'coop.joinStep1';
    this.body.innerHTML = `
      ${qr ? `<div class="coop-step"><div class="coop-label" data-i18n="${mine}"></div><div class="qr"></div><button class="btn ghost small" data-act="copy" data-i18n="coop.copy"></button></div>` : ''}
      ${needOther ? `<div class="coop-step"><div class="coop-label" data-i18n="${other}"></div>
        <div class="scanner"><video playsinline muted></video><canvas></canvas></div>
        <div class="row"><button class="btn primary" data-act="scan" data-i18n="coop.scan"></button></div>
        <textarea rows="2" spellcheck="false" placeholder="GD1…"></textarea>
        <div class="row"><button class="btn ghost small" data-act="paste" data-i18n="coop.paste"></button></div></div>` : ''}`;
    if (qr) this.body.querySelector('.qr')!.appendChild(qr);
    this.body.querySelector('textarea')?.addEventListener('pointerdown', e => e.stopPropagation());
    applyI18n(this.body);
  }

  get video(): HTMLVideoElement | null { return this.body.querySelector('video'); }
  get scanCanvas(): HTMLCanvasElement | null { return this.body.querySelector('.scanner canvas'); }

  connected(isHost: boolean): void {
    this.body.innerHTML = isHost
      ? `<div class="coop-ok" data-i18n="coop.connected"></div><div class="row"><button class="btn primary big" data-act="start" data-i18n="coop.start"></button></div>`
      : `<div class="coop-ok" data-i18n="coop.connected"></div><div class="coop-label" data-i18n="coop.waiting"></div>`;
    applyI18n(this.body);
  }

  setStatus(text: string, error = false): void { this.status.textContent = text; this.status.classList.toggle('error', error); }
  open(): void { this.el.classList.remove('hidden'); }
  close(): void { this.el.classList.add('hidden'); }
}

// ================================================================== upgrade cards

const ICONS: Record<string, string> = {
  mag: '<rect x="18" y="8" width="16" height="30" rx="3"/><path d="M22 14h8M22 20h8M22 26h8"/><path d="M40 18a14 14 0 1 1-6-10" fill="none"/><path d="M36 4l-2 6 6 1"/>',
  bullet: '<path d="M26 6c6 6 6 14 6 18v20H20V24c0-4 0-12 6-18z"/><path d="M20 38h12"/>',
  blast: '<path d="M26 4l4 12 12-6-6 12 12 4-12 4 6 12-12-6-4 12-4-12-12 6 6-12-12-4 12-4-6-12 12 6z"/>',
  fire: '<path d="M26 46c-9 0-14-7-12-15 2-6 8-9 8-17 6 4 6 10 5 13 3-2 4-6 4-9 6 5 9 12 7 18-2 6-6 10-12 10z"/>',
  shield: '<path d="M26 4l18 7v13c0 11-8 19-18 22C16 43 8 35 8 24V11z"/><path d="M18 24l6 6 10-12" fill="none"/>',
  medic: '<rect x="8" y="12" width="36" height="28" rx="4"/><path d="M26 18v16M18 26h16"/>',
  magnet: '<path d="M12 10v16a14 14 0 0 0 28 0V10h-8v16a6 6 0 0 1-12 0V10z"/><path d="M12 16h8M32 16h8"/>',
  ammo: '<rect x="8" y="16" width="36" height="22" rx="2"/><path d="M14 16V8h4v8M22 16V8h4v8M30 16V8h4v8"/>',
  grenade: '<ellipse cx="24" cy="30" rx="11" ry="13"/><path d="M20 17h8v-5h-8z"/><path d="M28 12l8 6-2 14"/><circle cx="16" cy="12" r="4" fill="none"/>',
  jet: '<path d="M26 4l4 14 16 10v4l-16-4-2 10 6 4v3l-8-2-8 2v-3l6-4-2-10-16 4v-4l16-10z"/>',
  boot: '<path d="M8 36h34v6H8z"/><path d="M12 36l4-26h10l-2 14 14 6v6z"/><path d="M2 20h8M0 28h8"/>',
  skull: '<path d="M26 6c-11 0-18 8-18 17 0 6 3 10 7 12v7h22v-7c4-2 7-6 7-12 0-9-7-17-18-17z"/><circle cx="19" cy="24" r="4" fill="#0b0d10"/><circle cx="33" cy="24" r="4" fill="#0b0d10"/><path d="M22 37v5M26 37v5M30 37v5"/>',
  eye: '<path d="M2 26s9-14 24-14 24 14 24 14-9 14-24 14S2 26 2 26z" fill="none"/><circle cx="26" cy="26" r="7"/><path d="M26 2v8M26 42v8M2 26h4M46 26h4"/>',
  heart: '<path d="M26 44S6 32 6 18a10 10 0 0 1 20-3 10 10 0 0 1 20 3c0 14-20 26-20 26z"/><path d="M14 26h7l3-6 4 12 3-6h7" fill="none"/>',
};

export class Cards {
  readonly el: HTMLDivElement;
  private choices: UpgradeDef[] = [];
  onPick: (id: UpgradeId) => void = () => {};

  constructor(root: HTMLElement) {
    this.el = el(root, 'cards', 'overlay hidden', `<div class="cards-wrap"><div class="cards-head"><h2 data-i18n="cards.title"></h2><div class="sub" data-i18n="cards.sub"></div></div><div class="cards-row"></div></div>`);
    tap(this.el, target => {
      const c = target.closest('[data-card]') as HTMLElement | null;
      if (c) this.pick(Number(c.dataset.card));
    });
    window.addEventListener('keydown', e => {
      if (!this.isOpen) return;
      const n = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
      if (n >= 0) { e.preventDefault(); this.pick(n); }
    });
  }

  open(choices: UpgradeDef[]): void {
    this.choices = choices;
    const ar = getLang() === 'ar';
    this.el.querySelector('.cards-row')!.innerHTML = choices.map((c, i) => `
      <button class="ucard" data-card="${i}">
        <span class="ukey">${i + 1}</span>
        <svg viewBox="0 0 52 52" class="uicon" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" fill="rgba(0,229,255,0.12)">${ICONS[c.icon] ?? ''}</svg>
        <span class="uname">${c.name}</span>
        <span class="udesc" dir="${ar ? 'rtl' : 'ltr'}">${ar ? c.ar : c.en}</span>
      </button>`).join('');
    applyI18n(this.el);
    this.el.classList.remove('hidden');
  }

  private pick(i: number): void {
    const c = this.choices[i];
    if (!c || !this.isOpen) return;
    this.el.classList.add('hidden');
    this.onPick(c.id);
  }

  close(): void { this.el.classList.add('hidden'); }
  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }
}

export { UPGRADES };

// ================================================================== results

export interface RunStats { victory: boolean; wave: number; kills: number; air: number; shots: number; hits: number; crits: number; bestTier: number; time: number; score: number }

export class Results {
  readonly el: HTMLDivElement;
  onRestart: () => void = () => {};
  onMenu: () => void = () => {};
  private last: RunStats | null = null;

  constructor(root: HTMLElement) {
    this.el = el(root, 'results', 'overlay hidden', `<div class="card results-card"></div>`);
    tap(this.el, target => {
      const act = target.closest('[data-act]')?.getAttribute('data-act');
      if (act === 'restart') this.onRestart();
      if (act === 'menu') this.onMenu();
    });
  }

  open(s: RunStats): void {
    this.last = s;
    this.render();
    this.el.classList.remove('hidden');
  }

  render(): void {
    const s = this.last;
    if (!s) return;
    const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
    const mm = Math.floor(s.time / 60), ss = Math.floor(s.time % 60);
    const tier = TIERS[s.bestTier];
    const row = (k: I18nKey, v: string) => `<div class="rrow"><span>${t(k)}</span><b>${v}</b></div>`;
    this.el.querySelector('.results-card')!.innerHTML = `
      <div class="brand"><h1>GUN <b>DOWN</b></h1></div>
      <div class="res-title ${s.victory ? 'win' : 'lose'}">${t(s.victory ? 'res.victory' : 'res.defeat')}</div>
      <div class="res-grid">
        ${row('res.wave', `${s.wave} / 10`)}${row('res.kills', String(s.kills))}${row('res.air', String(s.air))}
        ${row('res.accuracy', pct(s.hits, s.shots))}${row('res.crit', pct(s.crits, s.hits))}
        ${row('res.heat', `<span style="color:${tier.color}">${getLang() === 'ar' ? tier.ar : tier.name} ×${tier.mul}</span>`)}
        ${row('res.time', `${mm}:${String(ss).padStart(2, '0')}`)}${row('res.score', s.score.toLocaleString('en-US'))}
      </div>
      <div class="row"><button class="btn primary big" data-act="restart" data-i18n="menu.restart"></button><button class="btn ghost big" data-act="menu" data-i18n="menu.mainMenu"></button></div>`;
    applyI18n(this.el);
  }

  close(): void { this.el.classList.add('hidden'); }
  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }
}
