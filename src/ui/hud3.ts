// Stage 3 HUD layer: wave banner and countdown, HEAT tier meter with live bonus feed, FURY meter,
// boss bar, off-screen arrows (aircraft, marked enemies, the supply beacon, the co-op partner),
// Skylance lock diamond, and co-op downed / revive prompts. DOM writes only when values change.
import * as THREE from 'three';
import { getLang, t, tk, type I18nKey } from './i18n';
import { TIERS, type Heat } from '../game/heat';

export interface Tracked { x: number; y: number; z: number; kind: 'air' | 'marked' | 'beacon' | 'partner' | 'boss' }

const MAX_ARROWS = 12;

export class StageHud {
  readonly el: HTMLDivElement;
  private banner: HTMLElement; private bannerT = 0;
  private heatEl: HTMLElement; private heatName: HTMLElement; private heatMul: HTMLElement; private heatBar: HTMLElement; private score: HTMLElement;
  private feed: HTMLElement;
  private fury: HTMLElement; private furyBar: HTMLElement; private furyLabel: HTMLElement;
  private boss: HTMLElement; private bossBar: HTMLElement; private bossPhase: HTMLElement;
  private arrows: HTMLElement[] = [];
  private diamonds: HTMLElement[] = [];
  private lock: HTMLElement; private lockRing: HTMLElement; private lockLabel: HTMLElement;
  private wave: HTMLElement;
  private coop: HTMLElement;
  private v = new THREE.Vector3();
  private cache = new Map<string, string>();
  private feedSig = '';

  constructor(hudRoot: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'hud3';
    this.el.innerHTML = `
      <div class="h3-wave"></div>
      <div class="h3-banner"><div class="b1"></div><div class="b2"></div><div class="b3"></div></div>
      <div class="h3-heat"><div class="hn"></div><div class="hm"></div><div class="hb"><i></i></div><div class="hs"></div></div>
      <div class="h3-feed"></div>
      <div class="h3-fury"><div class="fl"></div><div class="fb"><i></i></div></div>
      <div class="h3-boss"><div class="bn"></div><div class="bb"><i></i></div><div class="bp"></div></div>
      <div class="h3-lock"><svg viewBox="0 0 60 60"><path d="M30 4 L56 30 L30 56 L4 30 Z" fill="none" stroke="currentColor" stroke-width="2.5"/><circle class="ring" cx="30" cy="30" r="22" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="138.2" stroke-dashoffset="138.2" transform="rotate(-90 30 30)"/></svg><span></span></div>
      <div class="h3-coop"></div>
      <div class="h3-sub"></div>
      <div class="h3-prompt"></div>
      ${Array.from({ length: MAX_ARROWS }, () => '<div class="h3-arrow"><i></i></div><div class="h3-diamond"></div>').join('')}`;
    hudRoot.appendChild(this.el);
    const q = (s: string) => this.el.querySelector(s) as HTMLElement;
    this.wave = q('.h3-wave');
    this.banner = q('.h3-banner');
    this.heatEl = q('.h3-heat'); this.heatName = q('.h3-heat .hn'); this.heatMul = q('.h3-heat .hm'); this.heatBar = q('.h3-heat .hb i'); this.score = q('.h3-heat .hs');
    this.feed = q('.h3-feed');
    this.fury = q('.h3-fury'); this.furyBar = q('.h3-fury .fb i'); this.furyLabel = q('.h3-fury .fl');
    this.boss = q('.h3-boss'); this.bossBar = q('.h3-boss .bb i'); this.bossPhase = q('.h3-boss .bp');
    this.lock = q('.h3-lock'); this.lockRing = q('.h3-lock .ring'); this.lockLabel = q('.h3-lock span');
    this.coop = q('.h3-coop');
    this.arrows = [...this.el.querySelectorAll('.h3-arrow')] as HTMLElement[];
    this.diamonds = [...this.el.querySelectorAll('.h3-diamond')] as HTMLElement[];
    // tapping the FURY meter activates it (touch players also have the FURY button)
    this.fury.addEventListener('pointerdown', e => { e.stopPropagation(); this.onFuryTap(); });
  }

  onFuryTap: () => void = () => {};

  private set(node: HTMLElement, key: string, text: string): void {
    if (this.cache.get(key) === text) return;
    this.cache.set(key, text);
    node.textContent = text;
  }
  private style(node: HTMLElement, key: string, prop: string, val: string): void {
    const k = key + prop;
    if (this.cache.get(k) === val) return;
    this.cache.set(k, val);
    node.style.setProperty(prop, val);
  }

  /** Big centre banner (wave name, WAVE CLEARED, boss phase…) for `secs` seconds. */
  /** Spoken line at the bottom of the screen (empty hides it). */
  subtitle(text: string, lang: 'ar' | 'en'): void {
    const el = this.el.querySelector('.h3-sub') as HTMLElement;
    el.textContent = text;
    el.dir = lang === 'ar' ? 'rtl' : 'ltr';
    el.classList.toggle('on', !!text);
  }
  /** Context prompt (get in the vehicle); empty hides it. */
  prompt(text: string): void {
    const el = this.el.querySelector('.h3-prompt') as HTMLElement;
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('on', !!text);
  }

  showBanner(line1: string, line2: string, line3 = '', secs = 3, danger = false): void {
    (this.banner.querySelector('.b1') as HTMLElement).textContent = line1;
    (this.banner.querySelector('.b2') as HTMLElement).textContent = line2;
    (this.banner.querySelector('.b3') as HTMLElement).textContent = line3;
    this.banner.classList.toggle('danger', danger);
    this.banner.classList.add('on');
    this.bannerT = secs;
  }

  setWave(n: number, remaining: number): void {
    this.set(this.wave, 'wave', n > 0 ? `${t('wave.label')} ${n}/10${remaining > 0 ? ` · ${remaining}` : ''}` : '');
  }

  update(dt: number, heat: Heat, boss: { name: string; frac: number; phase: number; warn: string } | null): void {
    if (this.bannerT > 0) { this.bannerT -= dt; if (this.bannerT <= 0) this.banner.classList.remove('on'); }
    // HEAT
    const tier = TIERS[heat.tier];
    this.set(this.heatName, 'hn', getLang() === 'ar' ? tier.ar : tier.name);
    this.set(this.heatMul, 'hm', `×${tier.mul}`);
    this.style(this.heatEl, 'heat', '--hc', tier.color);
    this.style(this.heatBar, 'hb', 'transform', `scaleX(${heat.tierFrac.toFixed(2)})`);
    this.set(this.score, 'hs', heat.score.toLocaleString('en-US'));
    // feed: newest first, fading out
    const sig = heat.feed.map(f => f.text + f.pts).join('|');
    if (sig !== this.feedSig) {
      this.feedSig = sig;
      this.feed.innerHTML = heat.feed.map(f => `<div><b>+${f.pts}</b> ${f.text}</div>`).join('');
    }
    // FURY
    const ready = heat.fury >= 100 && heat.furyActive <= 0;
    const frac = heat.furyActive > 0 ? heat.furyActive / heat.furyDuration : heat.fury / 100;
    this.style(this.furyBar, 'fb', 'transform', `scaleX(${frac.toFixed(3)})`);
    this.set(this.furyLabel, 'fl', ready ? t('hud.furyReady') : t('hud.fury'));
    this.fury.classList.toggle('ready', ready);
    this.fury.classList.toggle('active', heat.furyActive > 0);
    document.body.classList.toggle('fury-on', heat.furyActive > 0);
    // boss
    this.boss.classList.toggle('on', !!boss);
    if (boss) {
      this.set(this.boss.querySelector('.bn') as HTMLElement, 'bn', boss.name);
      this.style(this.bossBar, 'bb', 'transform', `scaleX(${boss.frac.toFixed(3)})`);
      this.set(this.bossPhase, 'bp', boss.warn || `${t('boss.phase')} ${boss.phase}/3`);
      this.boss.classList.toggle('warn', !!boss.warn);
    }
  }

  /** Off-screen arrows at the screen edge; on-screen diamonds for marked enemies and the beacon. */
  updateTracked(list: Tracked[], cam: THREE.PerspectiveCamera, w: number, h: number): void {
    let ai = 0;
    for (const tr of list) {
      if (ai >= MAX_ARROWS) break;
      this.v.set(tr.x, tr.y, tr.z).project(cam);
      const behind = this.v.z > 1;
      let sx = this.v.x, sy = this.v.y;
      if (behind) { sx = -sx; sy = -sy; }
      const onScreen = !behind && Math.abs(sx) < 0.92 && Math.abs(sy) < 0.88;
      const arrow = this.arrows[ai], dia = this.diamonds[ai];
      arrow.className = `h3-arrow k-${tr.kind}`;
      dia.className = `h3-diamond k-${tr.kind}`;
      if (onScreen) {
        arrow.style.display = 'none';
        // aircraft get no diamond (their outline is enough); marked enemies, beacon and partner do
        if (tr.kind !== 'air') {
          dia.style.display = 'block';
          dia.style.transform = `translate(${((sx + 1) / 2 * w).toFixed(0)}px, ${((1 - sy) / 2 * h).toFixed(0)}px)`;
        } else dia.style.display = 'none';
      } else {
        dia.style.display = 'none';
        // clamp the direction to an ellipse just inside the screen edge
        const a = Math.atan2(sy * h, sx * w);
        const ex = Math.cos(a) * (w / 2 - 34), ey = Math.sin(a) * (h / 2 - 34);
        arrow.style.display = 'block';
        arrow.style.transform = `translate(${(w / 2 + ex).toFixed(0)}px, ${(h / 2 - ey).toFixed(0)}px) rotate(${(-a + Math.PI / 2).toFixed(3)}rad)`;
      }
      ai++;
    }
    for (; ai < MAX_ARROWS; ai++) { this.arrows[ai].style.display = 'none'; this.diamonds[ai].style.display = 'none'; }
  }

  /** Skylance lock indicator around the locked / locking aircraft. */
  setLock(target: { x: number; y: number; z: number } | null, progress: number, locked: boolean, cam: THREE.PerspectiveCamera, w: number, h: number): void {
    if (!target) { this.lock.style.display = 'none'; return; }
    this.v.set(target.x, target.y, target.z).project(cam);
    if (this.v.z > 1) { this.lock.style.display = 'none'; return; }
    this.lock.style.display = 'block';
    this.lock.style.transform = `translate(${((this.v.x + 1) / 2 * w).toFixed(0)}px, ${((1 - this.v.y) / 2 * h).toFixed(0)}px)`;
    this.lock.classList.toggle('locked', locked);
    this.lockRing.setAttribute('stroke-dashoffset', (138.2 * (1 - progress)).toFixed(1));
    this.set(this.lockLabel, 'lk', locked ? t('hud.lock') : t('hud.locking'));
  }

  /** Co-op status line (partner down, you are down, reviving progress). */
  setCoop(key: I18nKey | '', progress = -1): void {
    const text = key ? t(key) + (progress >= 0 ? ` ${Math.round(progress * 100)}%` : '') : '';
    this.set(this.coop, 'coop', text);
    this.coop.classList.toggle('on', !!key);
  }

  refreshText(): void { this.cache.clear(); }
}

export { tk };
