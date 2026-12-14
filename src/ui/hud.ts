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
  private markerTimer = 0;
  onRestart: () => void = () => {};

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.innerHTML = `
      <div class="hud-vignette"></div>
      <div class="hud-cross"><i></i><i></i><i></i><i></i><b></b></div>
      <div class="hud-marker"><i></i><i></i><i></i><i></i></div>
      <div class="hud-reload"><i></i></div>
      ${Array.from({ length: 4 }, () => '<div class="hud-dmg"><i></i></div>').join('')}
      <div class="hud-vitals">
        <div class="bar hp"><i></i><span>100</span><em>HEALTH</em></div>
        <div class="bar ar"><i></i><span>100</span><em>ARMOUR</em></div>
      </div>
      <div class="hud-ammo"><div class="wname"></div><div class="count"><b class="mag">30</b><span class="res">/ 180</span></div><div class="nades"></div></div>
      <div class="hud-kills"></div>
      <div class="hud-death"><div class="card"><div class="brand"><h1>GUN <b>DOWN</b></h1></div><div class="sub">You went down</div><button class="btn primary" data-act="restart">Restart</button></div></div>`;
    root.appendChild(this.el);
    const q = <T extends Element>(s: string) => this.el.querySelector(s) as unknown as T;
    this.cross = q('.hud-cross'); this.marker = q('.hud-marker');
    this.hp = q('.hp i'); this.ar = q('.ar i'); this.hpNum = q('.hp span'); this.arNum = q('.ar span');
    this.wName = q('.wname'); this.mag = q('.mag'); this.reserve = q('.res'); this.nades = q('.nades');
    this.reload = q('.hud-reload'); this.reloadBar = q('.hud-reload i');
    this.dmg = [...this.el.querySelectorAll('.hud-dmg')] as HTMLDivElement[];
    this.vignette = q('.hud-vignette');
    this.death = q('.hud-death');
    this.kills = q('.hud-kills');
    this.death.addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-act="restart"]')) this.onRestart(); });
    this.death.addEventListener('pointerdown', e => e.stopPropagation());
  }

  setVitals(h: number, a: number): void {
    this.hp.style.transform = `scaleX(${Math.max(0, h / 100)})`;
    this.ar.style.transform = `scaleX(${Math.max(0, a / 100)})`;
    this.hpNum.textContent = String(Math.ceil(h));
    this.arNum.textContent = String(Math.ceil(a));
    this.el.classList.toggle('low', h <= 30 && h > 0);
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
    this.cross.style.setProperty('--gap', `${Math.min(80, 6 + px).toFixed(1)}px`);
    this.cross.classList.toggle('ads', ads);
    this.cross.classList.toggle('target', onTarget);
  }

  setReload(p: number): void {
    this.reload.classList.toggle('on', p > 0 && p < 1);
    this.reloadBar.style.transform = `scaleX(${p})`;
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

  setDead(dead: boolean): void { this.death.classList.toggle('on', dead); }
  setKills(n: number, alive: number): void { this.kills.textContent = n || alive ? `KILLS ${n} · HOSTILES ${alive}` : ''; }
  setVisible(v: boolean): void { this.el.style.display = v ? '' : 'none'; }

  update(dt: number): void {
    if (this.markerTimer > 0) { this.markerTimer -= dt; if (this.markerTimer <= 0) this.marker.classList.remove('on'); }
  }
}
