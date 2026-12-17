// Stage 3 screens: SD GENESIS studio intro, main menu (solo / co-op / difficulty / frame rate /
// language), the co-op connection screen (QR codes), field-upgrade cards, and the results screen.
// Plain DOM over the canvas; all text from i18n so Arabic switches the whole UI.
import logoUrl from '../assets/brand/sd-genesis-logo.png';
import { applyI18n, getLang, t, tk, type I18nKey } from './i18n';
import { UPGRADES, type UpgradeDef, type UpgradeId } from '../game/upgrades';
import { TIERS } from '../game/heat';

export function el(root: HTMLElement, id: string, cls: string, html: string): HTMLDivElement {
  const d = document.createElement('div');
  d.id = id; d.className = cls; d.innerHTML = html;
  root.appendChild(d);
  applyI18n(d);
  return d;
}
export const tap = (node: HTMLElement, f: (target: HTMLElement) => void) => {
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

/**
 * SD GENESIS cinematic (20 s, cannot be skipped):
 *   0.0-1.6   matte black, glowing green 0/1 binary rain fades in
 *   1.6-10.0  "FROM SUDAN" / "SD GENESIS FOR MODERN TECHNOLOGY" / "PRESENTS" / "THE FIRST SUDANESE
 *             WAR GAME" in metallic gold and silver, two light sweeps across them; the English
 *             narration plays from 2 s with a caption
 *  10.2-11.0  a blazing bullet streaks across the screen trailing fire
 *  11.0-13.0  the screen burns away from top to bottom, revealing the official SD GENESIS logo and
 *             wordmark over the falling binary
 *  13.0-19.4  the logo holds (shine, lens flare), then everything fades into the main menu
 */
export class Intro {
  readonly el: HTMLDivElement;
  private rain: HTMLCanvasElement;
  private front: HTMLCanvasElement;
  private raf = 0;
  private done = false;
  onDone: () => void = () => {};
  /** Sound cues (bullet, burn, reveal), wired by the game. */
  onCue: (cue: 'bullet' | 'burn' | 'reveal') => void = () => {};
  static readonly LENGTH = 20;
  /** Narration (English) and its caption timing. */
  onVoice: () => void = () => {};

  constructor(root: HTMLElement) {
    this.el = el(root, 'intro', 'intro', `
      <canvas class="matrix"></canvas>
      <div class="intro-center">
        <div class="intro-emblem intro-logo"><img src="${logoUrl}" alt="SD GENESIS" draggable="false"><i class="shine"></i><i class="flare"></i></div>
        <div class="intro-word"><span class="gold">SD</span> <span class="silver">GENESIS</span></div>
        <div class="intro-sub">FOR MODERN TECHNOLOGY</div>
      </div>
      <canvas class="intro-front"></canvas>
      <div class="intro-caption" dir="ltr"></div>`);
    this.rain = this.el.querySelector('canvas.matrix')!;
    this.front = this.el.querySelector('canvas.intro-front')!;
  }

  /** Plays the whole cinematic; `hum` is called once audio can play. */
  play(hum: () => void): void {
    hum();
    const dpr = Math.min(devicePixelRatio, 2);
    const rc = this.rain, fc = this.front;
    const rg = rc.getContext('2d')!, fg = fc.getContext('2d')!;
    const size = () => {
      rc.width = Math.round(innerWidth * dpr * 0.5); rc.height = Math.round(innerHeight * dpr * 0.5);
      fc.width = Math.round(innerWidth * dpr); fc.height = Math.round(innerHeight * dpr);
    };
    size();
    window.addEventListener('resize', size);
    // binary rain (0 and 1 only), two layers: the back canvas always, the front page while it lasts
    const mkRain = (w: number, step: number) => ({ cols: Math.ceil(w / step), drops: Array.from({ length: Math.ceil(w / step) }, () => Math.random() * -40), step });
    const back = mkRain(rc.width, 10);
    const rainStep = (g: CanvasRenderingContext2D, r: ReturnType<typeof mkRain>, h: number, fade: number, font: number, alpha: number) => {
      g.fillStyle = `rgba(0,0,0,${fade})`; g.fillRect(0, 0, g.canvas.width, h);
      g.font = `bold ${font}px monospace`;
      for (let i = 0; i < r.cols; i++) {
        if (Math.random() > 0.6) continue;
        const y = r.drops[i] * font;
        const head = Math.random() < 0.08;
        g.fillStyle = head ? `rgba(200,255,210,${alpha})` : `rgba(40,255,110,${alpha * (0.25 + 0.5 * Math.random())})`;
        g.shadowColor = 'rgba(40,255,110,0.8)'; g.shadowBlur = head ? 8 : 0;
        g.fillText(Math.random() < 0.5 ? '0' : '1', i * r.step, y);
        r.drops[i] += 0.55 + Math.random() * 0.5;
        if (y > h && Math.random() > 0.95) r.drops[i] = Math.random() * -20;
      }
      g.shadowBlur = 0;
    };
    // metallic text
    const metal = (g: CanvasRenderingContext2D, y: number, size: number, kind: 'gold' | 'silver') => {
      const grd = g.createLinearGradient(0, y - size, 0, y + size * 0.2);
      if (kind === 'gold') { grd.addColorStop(0, '#fff3c4'); grd.addColorStop(0.45, '#e6b84a'); grd.addColorStop(0.6, '#9a6a16'); grd.addColorStop(1, '#f6d77a'); }
      else { grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.45, '#aeb6bf'); grd.addColorStop(0.55, '#6f7882'); grd.addColorStop(1, '#dfe5ea'); }
      return grd;
    };
    const LINES: { text: string; at: number; size: number; kind: 'gold' | 'silver'; spacing: number }[] = [
      { text: 'FROM SUDAN —', at: 1.6, size: 0.05, kind: 'silver', spacing: 0.32 },
      { text: 'SD GENESIS FOR MODERN TECHNOLOGY', at: 3.3, size: 0.062, kind: 'gold', spacing: 0.12 },
      { text: 'PRESENTS', at: 5.2, size: 0.04, kind: 'silver', spacing: 0.5 },
      { text: 'THE FIRST SUDANESE WAR GAME', at: 6.6, size: 0.075, kind: 'gold', spacing: 0.08 },
    ];
    // every line is sized to fit the screen width (phones in portrait and landscape)
    let fitted: { px: number[]; top: number } | null = null;
    const fitLines = (g: CanvasRenderingContext2D, W: number, H: number) => {
      const unit = Math.min(W, H * 1.9);
      const px = LINES.map(L => {
        let p = Math.round(unit * L.size);
        g.font = `800 ${p}px 'Oswald', 'Arial Narrow', Arial, sans-serif`;
        (g as unknown as { letterSpacing?: string }).letterSpacing = `${(L.spacing * p).toFixed(1)}px`;
        const w = g.measureText(L.text).width;
        if (w > W * 0.9) p = Math.floor(p * (W * 0.9) / w);
        return p;
      });
      const total = px.reduce((a, p) => a + p * 1.75, 0) - px[px.length - 1] * 0.75;
      return { px, top: (H - total) / 2 + px[0] * 0.8 };
    };
    window.addEventListener('resize', () => { fitted = null; });
    const embers: { x: number; y: number; vx: number; vy: number; life: number }[] = [];
    const trail: { x: number; y: number; life: number; r: number }[] = [];
    const t0 = performance.now();
    let cues = 0;
    let revealed = false;
    let voiced = false;
    let capShown = '';
    const caption = this.el.querySelector('.intro-caption') as HTMLElement;
    let last = t0;
    const frame = (now: number) => {
      if (this.done) return;
      const tt = (now - t0) / 1000, dt = Math.min(0.05, (now - last) / 1000); last = now;
      const W = fc.width, H = fc.height;
      // ---- back layer: binary rain behind the logo
      rainStep(rg, back, rc.height, 0.12, 10, Math.min(1, tt / 1.2));
      // ---- front page: black, binary rain, the four lines
      const burnStart = 11.0, burnLen = 2.0;
      const burn = tt < burnStart ? 0 : Math.min(1, (tt - burnStart) / burnLen);
      if (burn < 1) {
        fg.globalCompositeOperation = 'source-over';
        fg.fillStyle = '#030403'; fg.fillRect(0, 0, W, H);
        fg.drawImage(rc, 0, 0, W, H);  // the same glowing binary rain, under the text
        fg.textAlign = 'center'; fg.textBaseline = 'alphabetic';
        if (!fitted) { fitted = fitLines(fg, W, H); }
        let y = fitted.top;
        for (let li = 0; li < LINES.length; li++) {
          const L = LINES[li], px = fitted.px[li];
          const a = THREE_CLAMP((tt - L.at) / 0.7);
          if (a > 0) {
            fg.save();
            fg.globalAlpha = a;
            fg.font = `800 ${px}px 'Oswald', 'Arial Narrow', Arial, sans-serif`;
            (fg as unknown as { letterSpacing?: string }).letterSpacing = `${(L.spacing * px).toFixed(1)}px`;
            fg.shadowColor = L.kind === 'gold' ? 'rgba(230,184,74,0.55)' : 'rgba(200,210,220,0.4)'; fg.shadowBlur = 18 * dpr * a;
            fg.fillStyle = metal(fg, y, px, L.kind);
            fg.fillText(L.text, W / 2 + (1 - a) * -30 * dpr, y);
            fg.restore();
          }
          y += px * 1.75;
        }
      } else {
        fg.clearRect(0, 0, W, H);
      }
      // ---- two light sweeps glide across the title (a lit metal sheen)
      if (burn < 1) for (const [s0, dur] of [[8.0, 1.1], [9.1, 0.9]] as const) {
        const k = (tt - s0) / dur;
        if (k > 0 && k < 1) {
          const x = -W * 0.3 + k * W * 1.6;
          // a soft, slanted streak of light (an ellipse, no hard edges)
          fg.save(); fg.globalCompositeOperation = 'lighter';
          fg.translate(x, H * 0.5); fg.rotate(0.38); fg.scale(1, 3.2);
          const r = Math.min(W, H) * 0.16;
          const g = fg.createRadialGradient(0, 0, 0, 0, 0, r);
          g.addColorStop(0, 'rgba(255,240,205,0.22)'); g.addColorStop(0.45, 'rgba(255,232,180,0.08)'); g.addColorStop(1, 'rgba(255,232,180,0)');
          fg.fillStyle = g; fg.fillRect(-r, -r, r * 2, r * 2); fg.restore();
        }
      }
      // ---- narration (English) with a caption, sentence by sentence
      if (tt >= 2.0 && cues === 0 && !voiced) { voiced = true; this.onVoice(); }
      const cap = tt < 2.0 ? '' : tt < 5.2 ? 'Welcome to the gameplay.' : tt < 10.0 ? 'Welcome to the first Sudanese war game, presented by SD Genesis.' : '';
      if (cap !== capShown) { capShown = cap; caption.textContent = cap; caption.classList.toggle('on', !!cap); }
      // ---- the bullet and its fire trail
      const bStart = 10.2, bLen = 0.8;
      if (tt >= bStart && cues === 0) { cues = 1; this.onCue('bullet'); }
      if (tt >= bStart && tt < bStart + bLen + 0.6) {
        const k = Math.min(1, (tt - bStart) / bLen);
        const bx = -W * 0.1 + k * W * 1.25, by = H * 0.5 - k * H * 0.06;
        if (k < 1) for (let i = 0; i < 6; i++) trail.push({ x: bx - Math.random() * 30 * dpr, y: by + (Math.random() - 0.5) * 8 * dpr, life: 1, r: (6 + Math.random() * 10) * dpr });
        if (k < 1) {
          // the round: a brass slug with a white-hot nose
          fg.save(); fg.globalCompositeOperation = 'lighter';
          const gl = fg.createRadialGradient(bx, by, 0, bx, by, 40 * dpr); gl.addColorStop(0, 'rgba(255,240,200,0.95)'); gl.addColorStop(1, 'rgba(255,120,20,0)');
          fg.fillStyle = gl; fg.beginPath(); fg.arc(bx, by, 40 * dpr, 0, Math.PI * 2); fg.fill(); fg.restore();
          fg.fillStyle = '#d9a441'; fg.beginPath(); fg.ellipse(bx, by, 22 * dpr, 6 * dpr, -0.05, 0, Math.PI * 2); fg.fill();
        }
      }
      if (trail.length) {
        fg.save(); fg.globalCompositeOperation = 'lighter';
        for (let i = trail.length - 1; i >= 0; i--) {
          const p = trail[i]; p.life -= dt * 1.6; p.y -= dt * 30 * dpr; p.r *= 1 + dt * 0.8;
          if (p.life <= 0) { trail.splice(i, 1); continue; }
          const c = p.life > 0.6 ? `rgba(255,${200 + 55 * p.life | 0},120,${p.life * 0.5})` : `rgba(255,${90 + 120 * p.life | 0},20,${p.life * 0.45})`;
          fg.fillStyle = c; fg.beginPath(); fg.arc(p.x, p.y, p.r, 0, Math.PI * 2); fg.fill();
        }
        fg.restore();
      }
      // ---- the page burns away from the top: a ragged flame front eats down the screen
      if (burn > 0) {
        if (cues === 1) { cues = 2; this.onCue('burn'); }
        if (!revealed) { revealed = true; this.el.classList.add('reveal'); }
        const front = burn * (H + 120 * dpr) - 60 * dpr;
        const edge = (x: number) => front + Math.sin(x * 0.012 / dpr + tt * 7) * 14 * dpr + Math.sin(x * 0.037 / dpr - tt * 11) * 8 * dpr;
        fg.save();
        fg.globalCompositeOperation = 'destination-out';
        fg.beginPath(); fg.moveTo(0, 0);
        for (let x = 0; x <= W; x += 8 * dpr) fg.lineTo(x, edge(x));
        fg.lineTo(W, 0); fg.closePath(); fg.fill();
        fg.restore();
        // glowing char line + flames along it
        fg.save(); fg.globalCompositeOperation = 'source-over';
        fg.lineWidth = 5 * dpr; fg.strokeStyle = 'rgba(40,20,8,0.9)';
        fg.beginPath(); for (let x = 0; x <= W; x += 8 * dpr) { const y = edge(x) + 4 * dpr; if (x === 0) fg.moveTo(x, y); else fg.lineTo(x, y); } fg.stroke();
        fg.globalCompositeOperation = 'lighter';
        for (let x = 0; x <= W; x += 6 * dpr) {
          const y = edge(x) + 2 * dpr, f = 10 + Math.random() * 26;
          const gr = fg.createLinearGradient(0, y - f * dpr, 0, y + 4 * dpr);
          gr.addColorStop(0, 'rgba(255,90,10,0)'); gr.addColorStop(0.6, 'rgba(255,150,40,0.55)'); gr.addColorStop(1, 'rgba(255,240,180,0.9)');
          fg.fillStyle = gr; fg.fillRect(x, y - f * dpr, 6 * dpr, (f + 4) * dpr);
          if (Math.random() < 0.035) embers.push({ x, y, vx: (Math.random() - 0.5) * 40 * dpr, vy: -(40 + Math.random() * 90) * dpr, life: 1 });
        }
        fg.restore();
      }
      if (embers.length) {
        fg.save(); fg.globalCompositeOperation = 'lighter';
        for (let i = embers.length - 1; i >= 0; i--) {
          const e = embers[i]; e.life -= dt * 0.9; e.x += e.vx * dt; e.y += e.vy * dt;
          if (e.life <= 0) { embers.splice(i, 1); continue; }
          fg.fillStyle = `rgba(255,${150 + 100 * e.life | 0},60,${e.life})`; fg.fillRect(e.x, e.y, 2.5 * dpr, 2.5 * dpr);
        }
        fg.restore();
      }
      if (burn >= 1 && cues === 2) { cues = 3; this.onCue('reveal'); }
      if (tt > Intro.LENGTH - 0.6 && !this.el.classList.contains('out')) this.el.classList.add('out');
      if (tt > Intro.LENGTH) { window.removeEventListener('resize', size); this.finish(); return; }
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

function THREE_CLAMP(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }

// ================================================================== main menu

export type Difficulty = 'easy' | 'medium' | 'hard';

export class MainMenu {
  readonly el: HTMLDivElement;
  onSolo: () => void = () => {};
  onCoop: () => void = () => {};
  onOnline: () => void = () => {};
  onBot: () => void = () => {};
  onSettings: () => void = () => {};
  onLanguage: () => void = () => {};
  onDifficulty: (d: Difficulty) => void = () => {};
  onFps: (f: 30 | 60) => void = () => {};

  constructor(root: HTMLElement) {
    this.el = el(root, 'menu', 'overlay hidden', `
      <div class="card menu-card">
        <div class="brand"><h1>GUN <b>DOWN</b></h1></div>
        <div class="sub" data-i18n="brand.sub"></div>
        <div class="play-grid">
          <div class="play-col">
            <button class="play-opt solo" data-act="solo"><svg viewBox="0 0 24 24"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8a7 7 0 0 1 14 0z"/></svg><b data-i18n="play.solo"></b><span data-i18n="play.soloSub"></span></button>
            <button class="play-chip" data-act="bot"></button>
          </div>
          <button class="play-opt wifi" data-act="coop"><svg viewBox="0 0 24 24"><path d="M12 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM4.9 12.9l1.4 1.4a8 8 0 0 1 11.4 0l1.4-1.4a10 10 0 0 0-14.2 0zM1.4 9.4l1.4 1.4a13 13 0 0 1 18.4 0l1.4-1.4a15 15 0 0 0-21.2 0z"/></svg><b data-i18n="play.wifi"></b><span data-i18n="play.wifiSub"></span></button>
          <button class="play-opt online" data-act="online"><svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-2.9a15 15 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8zM12 4a13 13 0 0 1 1.9 4h-3.8A13 13 0 0 1 12 4zM4.3 14a8 8 0 0 1 0-4h3.4a16 16 0 0 0 0 4zm.8 2h2.9a15 15 0 0 0 1.4 3.6A8 8 0 0 1 5.1 16zM8 8H5.1a8 8 0 0 1 4.3-3.6A15 15 0 0 0 8 8zm4 12a13 13 0 0 1-1.9-4h3.8A13 13 0 0 1 12 20zm2.3-6H9.7a14 14 0 0 1 0-4h4.6a14 14 0 0 1 0 4zm.3 5.6a15 15 0 0 0 1.4-3.6h2.9a8 8 0 0 1-4.3 3.6zm1.7-5.6a16 16 0 0 0 0-4h3.4a8 8 0 0 1 0 4z"/></svg><b data-i18n="play.online"></b><span data-i18n="play.onlineSub"></span></button>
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
      if (act === 'online') this.onOnline();
      if (act === 'bot') this.onBot();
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

  /** AI teammate chip under Solo. */
  setBot(on: boolean): void {
    const b = this.el.querySelector('[data-act="bot"]') as HTMLElement | null;
    if (b) { b.textContent = t(on ? 'play.botOn' : 'play.botOff'); b.classList.toggle('on', on); }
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
      ${qr ? `<div class="coop-step coop-qr-step"><div class="coop-label" data-i18n="${mine}"></div><div class="qr"></div><div><button class="btn ghost small" data-act="copy" data-i18n="coop.copy"></button></div></div>` : ''}
      ${needOther ? `<div class="coop-step"><div class="coop-label" data-i18n="${other}"></div>
        <div class="scanner"><video playsinline muted></video><canvas></canvas></div>
        <div class="row"><button class="btn primary" data-act="scan" data-i18n="coop.scan"></button></div>
        <textarea rows="2" spellcheck="false" placeholder="GD1…"></textarea>
        <div class="row"><button class="btn ghost small" data-act="paste" data-i18n="coop.paste"></button></div></div>` : ''}`;
    if (qr) this.body.querySelector('.qr')!.appendChild(qr);
    this.body.classList.toggle('split', !!qr && needOther);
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
