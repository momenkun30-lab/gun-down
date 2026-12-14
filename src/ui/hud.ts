import { applyI18n, t } from './i18n';

// Combat HUD (plain DOM): crosshair with live spread, hit markers (normal / critical / kill /
// blocked), health and armour, ammo and grenades, reload bar, directional damage indicators,
// low-health vignette, death screen with restart. Steel white, cyan friendly, signal red alerts.

export class Hud {
  readonly el: HTMLDivElement;
  private cross: HTMLDivElement;
  private marker: HTMLDivElement;
  private hp: HTMLElement; private ar: HTMLElement; private hpNum: HTMLElement; private arNum: HTMLElement;
  private wName: HTMLElement; private mag: HTMLElement; private reserve: HTMLElement; private nades: HTMLElement;
  private reload: HTMLDivElement; private reloadBar: HTMLElement;
  private dmg: HTMLDivElement[] = [];
  private dmgCursor = 0;
  private vignette: HTMLDivElement;
  private death: HTMLDivElement;
  private kills: HTMLElement;
  private alertEl!: HTMLElement;
  private alertT = 0;
  private alertKey = '';
  private lastRestart = 0;
  private lastKills = -1; private lastAlive = -1;
  private markerTimer = 0;
  onRestart: () => void = () => {};

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.innerHTML = `
      <div class="hud-vignette"></div>
      <div class="hud-cross"><i></i><i></i><i></i><i></i><b></b></div>
      <div class="hud-marker"><i></i><i></i><i></i><i></i></div>
      <div class="hud-reload"><i></i><span data-i18n="hud.reloading"></span></div>
      <div class="hud-alert"></div>
      ${Array.from({ length: 4 }, () => '<div class="hud-dmg"><i></i></div>').join('')}
      <div class="hud-vitals">
        <div class="bar hp"><i></i><span>100</span><em data-i18n="hud.health"></em></div>
        <div class="bar ar"><i></i><span>100</span><em data-i18n="hud.armour"></em></div>
      </div>
      <div class="hud-ammo"><div class="wname"></div><div class="alabel" data-i18n="hud.ammo"></div><div class="count"><b class="mag">30</b><span class="res">/ 180</span></div><div class="nrow"><span class="nlabel" data-i18n="hud.grenades"></span><span class="nades"></span></div></div>
      <div class="hud-kills"></div>`;
    root.appendChild(this.el);
    // The death screen is its own top-level layer (above the touch controls, which cover the
    // whole screen on phones and used to swallow the taps meant for the button).
    this.death = document.createElement('div');
    this.death.id = 'death';
    this.death.innerHTML = `<div class="card"><div class="brand"><h1>GUN <b>DOWN</b></h1></div>
      <div class="sub death-title" data-i18n="death.title"></div>
      <div class="death-kills"><span data-i18n="death.kills"></span> <b>0</b></div>
      <button class="btn primary big" data-act="restart" data-i18n="death.restart"></button></div>`;
    root.appendChild(this.death);
    applyI18n(this.el); applyI18n(this.death);
    const q = <T extends Element>(s: string) => this.el.querySelector(s) as unknown as T;
    this.cross = q('.hud-cross'); this.marker = q('.hud-marker');
    this.hp = q('.hp i'); this.ar = q('.ar i'); this.hpNum = q('.hp span'); this.arNum = q('.ar span');
    this.wName = q('.wname'); this.mag = q('.mag'); this.reserve = q('.res'); this.nades = q('.nades');
    this.reload = q('.hud-reload'); this.reloadBar = q('.hud-reload i');
    this.dmg = [...this.el.querySelectorAll('.hud-dmg')] as HTMLDivElement[];
    this.vignette = q('.hud-vignette');

    this.kills = q('.hud-kills');
    this.alertEl = q('.hud-alert');
    // works with mouse, touch and pen; pointerup and click can both arrive, so act once per tap
    const fire = (e: Event) => {
      if (!(e.target as HTMLElement).closest('[data-act="restart"]') || !this.death.classList.contains('on')) return;
      e.preventDefault(); e.stopPropagation();
      if (performance.now() - this.lastRestart < 600) return;
      this.lastRestart = performance.now();
      this.onRestart();
    };
    this.death.addEventListener('pointerup', fire);
    this.death.addEventListener('click', fire);
    this.death.addEventListener('pointerdown', e => e.stopPropagation());
    this.death.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
  }

  // last written values: the per-frame setters touch the DOM only when something changed
  private cH = -1; private cA = -1; private cGap = -1; private cAds = false; private cTgt = false; private cRel = -1;

  setVitals(h: number, a: number): void {
    const hh = Math.max(0, Math.ceil(h)), aa = Math.max(0, Math.ceil(a));
    if (hh === this.cH && aa === this.cA) return;
    this.cH = hh; this.cA = aa;
    this.hp.style.transform = `scaleX(${hh / 100})`;
    this.ar.style.transform = `scaleX(${aa / 100})`;
    this.hpNum.textContent = String(hh);
    this.arNum.textContent = String(aa);
    this.el.classList.toggle('low', hh <= 30 && hh > 0);
  }

  setAmmo(name: string, mag: number, reserve: number, grenades: number): void {
    this.wName.textContent = name;
    this.mag.textContent = String(mag);
    this.reserve.textContent = `/ ${reserve}`;
    this.mag.classList.toggle('empty', mag === 0);
    this.nades.textContent = '';
    for (let i = 0; i < grenades; i++) { const s = document.createElement('i'); this.nades.appendChild(s); }
  }

  /** Crosshair gap in px from the current spread angle; hidden while aiming. */
  setCrosshair(spreadRad: number, fovDeg: number, viewH: number, ads: boolean, onTarget: boolean): void {
    const px = Math.tan(spreadRad) / Math.tan((fovDeg * Math.PI) / 360) * (viewH / 2);
    const gap = Math.round(Math.min(80, 6 + px) * 2) / 2;
    if (gap !== this.cGap) { this.cGap = gap; this.cross.style.setProperty('--gap', `${gap}px`); }
    if (ads !== this.cAds) { this.cAds = ads; this.cross.classList.toggle('ads', ads); }
    if (onTarget !== this.cTgt) { this.cTgt = onTarget; this.cross.classList.toggle('target', onTarget); }
  }

  setReload(p: number): void {
    const q = p > 0 && p < 1 ? Math.round(p * 100) / 100 : 0;
    if (q === this.cRel) return;
    this.cRel = q;
    this.reload.classList.toggle('on', q > 0);
    this.reloadBar.style.transform = `scaleX(${q})`;
  }

  hit(kind: 'hit' | 'crit' | 'kill' | 'block'): void {
    this.marker.className = `hud-marker on ${kind}`;
    this.markerTimer = kind === 'kill' ? 0.35 : 0.16;
  }

  /** Damage from a world direction relative to the view (radians, 0 = ahead). */
  damage(angle: number, strength: number): void {
    const d = this.dmg[this.dmgCursor++ % this.dmg.length];
    d.style.setProperty('--a', `${angle}rad`);
    d.style.setProperty('--s', String(Math.min(1, 0.4 + strength / 30)));
    d.classList.remove('on'); void d.offsetWidth; d.classList.add('on');
  }

  flashArmourBreak(): void { this.vignette.classList.remove('armour'); void this.vignette.offsetWidth; this.vignette.classList.add('armour'); }

  setDead(dead: boolean, kills = 0): void {
    this.death.classList.toggle('on', dead);
    if (dead) this.death.querySelector('.death-kills b')!.textContent = String(kills);
  }
  get dead(): boolean { return this.death.classList.contains('on'); }
  setKills(n: number, alive: number, force = false): void {
    if (!force && n === this.lastKills && alive === this.lastAlive) return;
    this.lastKills = n; this.lastAlive = alive;
    this.kills.textContent = n || alive ? `${t('hud.kills')} ${n} · ${t('hud.hostiles')} ${alive}` : '';
  }
  /** Short centre-screen callout ("CRITICAL HIT!", "ENEMY DOWN", "GRENADE! MOVE!"). */
  alert(key: 'alert.crit' | 'alert.kill' | 'alert.grenade' | 'alert.armour', danger = false): void {
    // a danger warning is never replaced by a lesser callout while it shows
    if (this.alertT > 0 && this.alertKey === 'alert.grenade' && key !== 'alert.grenade') return;
    this.alertKey = key;
    this.alertEl.textContent = t(key);
    this.alertEl.className = `hud-alert on ${danger ? 'danger' : ''}`;
    this.alertT = danger ? 1.6 : 0.9;
  }
  refreshText(): void { applyI18n(this.el); applyI18n(this.death); this.setKills(this.lastKills, this.lastAlive, true); if (this.alertT > 0) this.alertEl.textContent = t(this.alertKey as 'alert.kill'); }
  setVisible(v: boolean): void { this.el.style.display = v ? '' : 'none'; }

  update(dt: number): void {
    if (this.markerTimer > 0) { this.markerTimer -= dt; if (this.markerTimer <= 0) this.marker.classList.remove('on'); }
    if (this.alertT > 0) { this.alertT -= dt; if (this.alertT <= 0) this.alertEl.classList.remove('on'); }
  }
}
