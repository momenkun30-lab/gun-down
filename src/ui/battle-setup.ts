// Battle setup (solo, and the co-op / online host): map → mode → numbers → roles and vehicles.
// The small map is the existing campaign (waves + the drive to base 2); the large map offers the
// three battle modes. Returns the chosen BattleConfig through onStart.
import { el } from './screens';
import { ICON, tx, txRefresh } from './tac';
import { getLang } from './i18n';
import { defaultConfig, LIMITS, MODE_DEFAULTS, ROLES, defaultSquad, type BattleConfig, type BattleMap, type BattleMode, type Role } from '../game/battle-config';
import type { VehicleKind } from '../game/vehicle-catalog';

const TXT = {
  title: ['BATTLE SETUP', 'إعداد المعركة'],
  map: ['1 · MAP', '١ · الخريطة'],
  small: ['SMALL BASE', 'القاعدة الصغيرة'],
  smallSub: ['The campaign: 10 waves, the drive to base 2', 'الحملة: ١٠ موجات والرحلة للقاعدة الثانية'],
  large: ['LARGE BASE', 'القاعدة الكبيرة'],
  largeSub: ['The whole map: warehouses, airbase, Area 51', 'الخريطة كلها: المستودعات والمطار والمنطقة 51'],
  mode: ['2 · MODE', '٢ · نوع المعركة'],
  ops: ['MILITARY OPERATIONS', 'عمليات عسكرية'],
  opsSub: ['You + AI squad vs 200+ · blow up 6 enemy outposts', 'أنت وفرقتك ضد ٢٠٠+ · دمّر ٦ مواقع للعدو'],
  capture: ['CAPTURE', 'الاستيلاء'],
  captureSub: ['Squad of 10 · AI drivers · air support · take all 5 zones', 'فرقة من ١٠ · سائقين آليين · دعم جوي · خذ الـ٥ مناطق'],
  war: ['FULL WAR', 'حرب شاملة'],
  warSub: ['10–15 min · 130 vs 230 · AI commanders · hold the most zones', '١٠–١٥ دقيقة · ١٣٠ ضد ٢٣٠ · قادة آليين · الأكثر مناطق يكسب'],
  counts: ['3 · FORCES', '٣ · القوات'],
  allies: ['Friendly soldiers', 'جنودنا'],
  enemies: ['Enemy soldiers', 'جنود العدو'],
  minutes: ['Minutes', 'الدقائق'],
  onField: ['On the field at once', 'في الميدان في نفس الوقت'],
  roles: ['4 · ROLES & VEHICLES', '٤ · توزيع الأدوار والمركبات'],
  rolesHint: ['Tap a role or vehicle to change it. The rest of the soldiers arrive as reinforcements.', 'المس الدور أو المركبة لتغييرها. باقي الجنود بيجوا كتعزيزات.'],
  foot: ['On foot', 'مشاة'],
  start: ['START BATTLE', 'ابدأ المعركة'],
  startCampaign: ['START CAMPAIGN', 'ابدأ الحملة'],
  back: ['BACK', 'رجوع'],
  you: ['YOU', 'أنت'],
  p2: ['PLAYER 2', 'اللاعب ٢'],
  ai: ['AI', 'آلي'],
} as const;
const ROLE_TXT: Record<Role, [string, string]> = {
  rifleman: ['Rifleman', 'رامي'], gunner: ['Machine gunner', 'رشاش'], rpg: ['RPG', 'آر بي جي'],
  medic: ['Medic', 'مسعف'], driver: ['Driver', 'سائق'], sniper: ['Marksman', 'قنّاص'],
};
/** Vehicles the warehouses hold (the setup lists them for drivers and riders). */
export const SETUP_VEHICLES: VehicleKind[] = ['lc79', 'hilux16', 'lc200', 'novator', 'spartan', 'antelope', 'tank', 'challenger'];
const VEH_TXT: Partial<Record<VehicleKind, [string, string]>> = {
  lc79: ['Land Cruiser 79 + M2', 'لاندكروزر ٧٩ + دوشكا'], hilux16: ['Hilux 2016', 'هايلوكس ٢٠١٦'], lc200: ['Land Cruiser 200', 'لاندكروزر ٢٠٠'],
  novator: ['Novator APC', 'مدرعة نوفاتور'], spartan: ['Spartan APC', 'مدرعة سبارتان'], antelope: ['Antelope APC', 'مدرعة أنتيلوب'],
  tank: ['T-72 tank', 'دبابة T-72'], challenger: ['Challenger 2', 'دبابة تشالنجر'],
};
const L = (p: readonly [string, string] | [string, string]) => getLang() === 'ar' ? p[1] : p[0];

export class BattleSetup {
  readonly el: HTMLDivElement;
  private body: HTMLElement;
  cfg: BattleConfig;
  coop = false;
  onStart: (c: BattleConfig) => void = () => {};
  onBack: () => void = () => {};

  constructor(root: HTMLElement) {
    this.el = el(root, 'battle-setup', 'overlay tx-screen hidden', `
      <div class="tx-frame" data-tx="cut:34;corners:all;frame:1"></div>
      <div class="tx-body bs-body">
        <header class="tx-head"><h2><span class="hi">${ICON.radar}</span><span class="bs-title"></span></h2></header>
        <div class="bs-main"></div>
        <footer class="tx-foot">
          <button class="tx-btn steel back" data-tx="cut:12;accent:1" data-act="back"><span class="pi">${ICON.back}</span><span class="bs-back"></span></button>
          <button class="tx-btn red" data-tx="cut:12;accent:1" data-act="start"><span class="pi">${ICON.play}</span><span class="bs-start"></span></button>
        </footer>
      </div>`);
    this.body = this.el.querySelector('.bs-main')!;
    this.cfg = defaultConfig('small', 'ops', false, getLang() === 'ar');
    tx(this.el);
    // its own click handler: the shared one drops taps closer than 350 ms (steppers are tapped fast)
    let last = 0;
    this.el.addEventListener('click', e => { const now = performance.now(); if (now - last < 90) return; last = now; this.onTap(e.target as HTMLElement); });
    this.el.addEventListener('pointerdown', e => e.stopPropagation());
  }

  open(coop: boolean): void {
    this.coop = coop;
    const ar = getLang() === 'ar';
    // keep the last choices, but the squad matches solo / co-op
    this.cfg.squad = defaultSquad(this.cfg.mode, this.cfg.allies, coop, ar);
    this.render();
    this.el.classList.remove('hidden');
    requestAnimationFrame(() => txRefresh(this.el));
  }
  close(): void { this.el.classList.add('hidden'); }
  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }

  private setMap(m: BattleMap): void { this.cfg.map = m; this.render(); }
  private setMode(m: BattleMode): void {
    const ar = getLang() === 'ar';
    const d = MODE_DEFAULTS[m];
    this.cfg = { ...this.cfg, mode: m, ...d, squad: defaultSquad(m, d.allies, this.coop, ar) };
    this.render();
  }

  private onTap(t: HTMLElement): void {
    const act = t.closest('[data-act]')?.getAttribute('data-act');
    if (act === 'back') { this.onBack(); return; }
    if (act === 'start') { this.onStart(structuredClone(this.cfg)); return; }
    const map = t.closest('[data-map]')?.getAttribute('data-map') as BattleMap | null;
    if (map) { this.setMap(map); return; }
    const mode = t.closest('[data-mode]')?.getAttribute('data-mode') as BattleMode | null;
    if (mode) { this.setMode(mode); return; }
    const step = t.closest('[data-step]') as HTMLElement | null;
    if (step) { this.step(step.dataset.step as 'allies' | 'enemies' | 'minutes' | 'onField', Number(step.dataset.d)); return; }
    const role = t.closest('[data-role]') as HTMLElement | null;
    if (role) {
      const s = this.cfg.squad[Number(role.dataset.role)];
      if (s) { s.role = ROLES[(ROLES.indexOf(s.role) + 1) % ROLES.length]; this.render(); }
      return;
    }
    const veh = t.closest('[data-veh]') as HTMLElement | null;
    if (veh) {
      const s = this.cfg.squad[Number(veh.dataset.veh)];
      if (s) { const list: (VehicleKind | null)[] = [null, ...SETUP_VEHICLES]; s.vehicle = list[(list.indexOf(s.vehicle) + 1) % list.length]; this.render(); }
    }
  }

  private step(k: 'allies' | 'enemies' | 'minutes' | 'onField', d: number): void {
    const c = this.cfg;
    const clamp = (v: number, [a, b]: readonly [number, number] | readonly number[]) => Math.max(a, Math.min(b, v));
    if (k === 'allies') { const lim = LIMITS.allies[c.mode]; const stepN = c.mode === 'war' ? 10 : 1; c.allies = clamp(c.allies + d * stepN, lim); c.squad = this.resizeSquad(); }
    if (k === 'enemies') c.enemies = clamp(c.enemies + d * (c.mode === 'war' ? 10 : 20), LIMITS.enemies[c.mode]);
    if (k === 'minutes') c.minutes = clamp(c.minutes + d, LIMITS.minutes);
    if (k === 'onField') c.onField = clamp(c.onField + d * 5, [20, 60]);
    this.render();
  }
  /** The roster keeps its edited slots when the number of friendly soldiers changes. */
  private resizeSquad() {
    const ar = getLang() === 'ar';
    const fresh = defaultSquad(this.cfg.mode, this.cfg.allies, this.coop, ar);
    return fresh.map((s, i) => this.cfg.squad[i] && this.cfg.squad[i].who === s.who ? this.cfg.squad[i] : s);
  }

  private render(): void {
    const c = this.cfg;
    this.el.querySelector('.bs-title')!.textContent = L(TXT.title);
    this.el.querySelector('.bs-back')!.textContent = L(TXT.back);
    this.el.querySelector('.bs-start')!.textContent = L(c.map === 'small' ? TXT.startCampaign : TXT.start);
    const card = (attr: string, val: string, on: boolean, title: string, sub: string, extra = '') =>
      `<button class="bs-card${on ? ' on' : ''}${extra}" data-${attr}="${val}"><b>${title}</b><span>${sub}</span></button>`;
    const stepper = (k: string, label: string, v: number) =>
      `<div class="bs-step"><span class="bs-lbl">${label}</span><div class="bs-ctl"><button data-step="${k}" data-d="-1" aria-label="-">−</button><b dir="ltr">${v}</b><button data-step="${k}" data-d="1" aria-label="+">+</button></div></div>`;
    let html = `<section><h3>${L(TXT.map)}</h3><div class="bs-row">
      ${card('map', 'small', c.map === 'small', L(TXT.small), L(TXT.smallSub))}
      ${card('map', 'large', c.map === 'large', L(TXT.large), L(TXT.largeSub))}</div></section>`;
    if (c.map === 'large') {
      html += `<section><h3>${L(TXT.mode)}</h3><div class="bs-row three">
        ${card('mode', 'ops', c.mode === 'ops', L(TXT.ops), L(TXT.opsSub))}
        ${card('mode', 'capture', c.mode === 'capture', L(TXT.capture), L(TXT.captureSub))}
        ${card('mode', 'war', c.mode === 'war', L(TXT.war), L(TXT.warSub))}</div></section>
      <section><h3>${L(TXT.counts)}</h3><div class="bs-steps">
        ${stepper('allies', L(TXT.allies), c.allies)}
        ${stepper('enemies', L(TXT.enemies), c.enemies)}
        ${c.mode === 'war' ? stepper('minutes', L(TXT.minutes), c.minutes) : ''}
        ${stepper('onField', L(TXT.onField), c.onField)}</div></section>
      <section><h3>${L(TXT.roles)}</h3><p class="bs-hint">${L(TXT.rolesHint)}</p><div class="bs-roster">
        ${c.squad.map((s, i) => `<div class="bs-slot ${s.who}">
          <span class="bs-who">${s.who === 'p1' ? L(TXT.you) : s.who === 'p2' ? L(TXT.p2) : L(TXT.ai)}</span>
          <span class="bs-name">${s.who === 'ai' ? s.name : ''}</span>
          <button class="bs-chip" data-role="${i}">${L(ROLE_TXT[s.role])}</button>
          ${c.mode === 'ops' ? '' : `<button class="bs-chip veh" data-veh="${i}">${s.vehicle ? L(VEH_TXT[s.vehicle] ?? [s.vehicle, s.vehicle]) : L(TXT.foot)}</button>`}
        </div>`).join('')}</div></section>`;
    }
    this.body.innerHTML = html;
  }
}
