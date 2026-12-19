// Battle setup (solo, and the co-op / online host): map → mode → numbers → roles and vehicles.
// The small map is the existing campaign (waves + the drive to base 2); the large map offers the
// three battle modes. Returns the chosen BattleConfig through onStart.
import { el } from './screens';
import { ICON, tx, txRefresh } from './tac';
import { getLang } from './i18n';
import { defaultConfig, LIMITS, MODE_DEFAULTS, ROLES, defaultSquad, type BattleConfig, type BattleMap, type BattleMode, type Role } from '../game/battle-config';
import type { VehicleKind } from '../game/vehicle-catalog';
import type { Order } from '../game/battle';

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
  real: ['REALISTIC MODE', 'الوضع الواقعي'],
  realSub: ['Deadlier rounds both ways · no crosshair or aim assist · 3 lives · enemies on the map only when someone sees them', 'الرصاص أقتل للطرفين · بدون نيشان ولا مساعدة تصويب · ٣ أرواح · العدو يظهر في الخريطة بس لمن زول يشوفه'],
  on: ['ON', 'شغال'], off: ['OFF', 'مقفول'],
  roles: ['4 · ROLES & VEHICLES', '٤ · توزيع الأدوار والمركبات'],
  rolesHint: ['Tap a role or vehicle to change it. The rest of the soldiers arrive as reinforcements.', 'المس الدور أو المركبة لتغييرها. باقي الجنود بيجوا كتعزيزات.'],
  foot: ['On foot', 'مشاة'],
  start: ['START BATTLE', 'ابدأ المعركة'],
  startCampaign: ['START CAMPAIGN', 'ابدأ الحملة'],
  back: ['BACK', 'رجوع'],
  you: ['YOU', 'أنت'],
  p2: ['PLAYER 2', 'اللاعب ٢'],
  ai: ['AI', 'آلي'],
  cmdTitle: ['COMMAND', 'القيادة'],
  orders: ['ORDERS', 'أوامر الفرقة'],
  attack: ['ATTACK', 'هجوم'], attackSub: ['Take the objective', 'على الهدف الحالي'],
  follow: ['FOLLOW ME', 'اتبعوني'], followSub: ['The squad stays with you', 'الفرقة تمشي معاك'],
  hold: ['HOLD', 'ثبات'], holdSub: ['Stay where you are', 'كل واحد يثبت مكانه'],
  squadNow: ['ROLES & VEHICLES', 'توزيع الأدوار والمركبات'],
  squadHint: ['Changes apply at once: a soldier given another vehicle gets out and walks to it.', 'التغيير بيتنفذ طوالي: الجندي اللي غيرت مركبته بينزل ويمشي للمركبة الجديدة.'],
  apply: ['APPLY', 'تطبيق'], close: ['CLOSE', 'إغلاق'], kia: ['KIA', 'سقط'],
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
  /** In a battle: the Command screen (orders, roles and vehicles of the squad on the field). */
  commandMode = false;
  order: Order = 'attack';
  private alive: boolean[] = [];
  onCommand: (squad: BattleConfig['squad'], order: Order) => void = () => {};
  onCommandClose: () => void = () => {};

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
    this.el.addEventListener('click', e => {
      if (this.dragged) { this.dragged = false; e.preventDefault(); e.stopPropagation(); return; }
      const now = performance.now(); if (now - last < 90) return; last = now; this.onTap(e.target as HTMLElement);
    }, true);
    this.dragScroll(this.body);
  }

  /** The page blocks the browser's own touch panning (touch-action: none, for the game's controls), so
   *  the list scrolls by finger drag here, with a little momentum; the mouse wheel still scrolls it. */
  private dragged = false;
  private dragScroll(box: HTMLElement): void {
    let id = -1, y0 = 0, top0 = 0, lastY = 0, lastT = 0, vel = 0, raf = 0, moved = false;
    const glide = () => {
      vel *= 0.94;
      box.scrollTop -= vel * 16;
      if (Math.abs(vel) > 0.02) raf = requestAnimationFrame(glide);
    };
    box.addEventListener('pointerdown', e => {
      e.stopPropagation();
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelAnimationFrame(raf);
      id = e.pointerId; y0 = lastY = e.clientY; top0 = box.scrollTop; lastT = performance.now(); vel = 0; moved = false;
    });
    box.addEventListener('pointermove', e => {
      if (e.pointerId !== id) return;
      const dy = e.clientY - y0;
      if (!moved && Math.abs(dy) > 7) { moved = true; try { box.setPointerCapture(id); } catch { /* ignore */ } }
      if (!moved) return;
      e.preventDefault();
      box.scrollTop = top0 - dy;
      const now = performance.now(), dt = Math.max(1, now - lastT);
      vel = vel * 0.6 + ((e.clientY - lastY) / dt) * 0.4;
      lastY = e.clientY; lastT = now;
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      if (moved) { this.dragged = true; setTimeout(() => { this.dragged = false; }, 60); raf = requestAnimationFrame(glide); }
    };
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
  }

  /** The Command screen during a battle: the current squad (alive or fallen, slot by slot) and order. */
  openCommand(cfg: BattleConfig, order: Order, alive: boolean[]): void {
    this.commandMode = true;
    this.cfg = structuredClone(cfg);
    this.order = order; this.alive = alive;
    this.render();
    this.el.classList.remove('hidden');
    requestAnimationFrame(() => txRefresh(this.el));
  }

  open(coop: boolean): void {
    this.commandMode = false;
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
    // show the next step: the forces under the mode cards
    requestAnimationFrame(() => this.body.querySelector('[data-sec="counts"]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }

  private onTap(t: HTMLElement): void {
    const act = t.closest('[data-act]')?.getAttribute('data-act');
    if (this.commandMode) {
      if (act === 'back') { this.close(); this.onCommandClose(); return; }
      if (act === 'start') { this.onCommand(structuredClone(this.cfg.squad), this.order); this.close(); this.onCommandClose(); return; }
      const o = t.closest('[data-order]')?.getAttribute('data-order') as Order | null;
      if (o) { this.order = o; this.render(); return; }
    }
    if (act === 'back') { this.onBack(); return; }
    if (act === 'start') { this.onStart(structuredClone(this.cfg)); return; }
    const map = t.closest('[data-map]')?.getAttribute('data-map') as BattleMap | null;
    if (map) { this.setMap(map); return; }
    const mode = t.closest('[data-mode]')?.getAttribute('data-mode') as BattleMode | null;
    if (mode) { this.setMode(mode); return; }
    if (t.closest('[data-real]')) { this.toggleReal(); return; }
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
  private toggleReal(): void { this.cfg.realistic = !this.cfg.realistic; this.render(); }
  /** The roster keeps its edited slots when the number of friendly soldiers changes. */
  private resizeSquad() {
    const ar = getLang() === 'ar';
    const fresh = defaultSquad(this.cfg.mode, this.cfg.allies, this.coop, ar);
    return fresh.map((s, i) => this.cfg.squad[i] && this.cfg.squad[i].who === s.who ? this.cfg.squad[i] : s);
  }

  private render(): void {
    if (this.commandMode) { this.renderCommand(); return; }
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
      <section data-sec="counts"><h3>${L(TXT.counts)}</h3><div class="bs-steps">
        ${stepper('allies', L(TXT.allies), c.allies)}
        ${stepper('enemies', L(TXT.enemies), c.enemies)}
        ${c.mode === 'war' ? stepper('minutes', L(TXT.minutes), c.minutes) : ''}
        ${stepper('onField', L(TXT.onField), c.onField)}</div>
        <button class="bs-card bs-real${c.realistic ? ' on' : ''}" data-real="1"><b>${L(TXT.real)} · ${L(c.realistic ? TXT.on : TXT.off)}</b><span>${L(TXT.realSub)}</span></button></section>
      <section data-sec="roles"><h3>${L(TXT.roles)}</h3><p class="bs-hint">${L(TXT.rolesHint)}</p><div class="bs-roster">
        ${c.squad.map((s, i) => `<div class="bs-slot ${s.who}">
          <span class="bs-who">${s.who === 'p1' ? L(TXT.you) : s.who === 'p2' ? L(TXT.p2) : L(TXT.ai)}</span>
          <span class="bs-name">${s.who === 'ai' ? s.name : ''}</span>
          <button class="bs-chip" data-role="${i}">${L(ROLE_TXT[s.role])}</button>
          ${c.mode === 'ops' ? '' : `<button class="bs-chip veh" data-veh="${i}">${s.vehicle ? L(VEH_TXT[s.vehicle] ?? [s.vehicle, s.vehicle]) : L(TXT.foot)}</button>`}
        </div>`).join('')}</div></section>`;
    }
    this.body.innerHTML = html;
  }

  private renderCommand(): void {
    const c = this.cfg;
    this.el.querySelector('.bs-title')!.textContent = L(TXT.cmdTitle);
    this.el.querySelector('.bs-back')!.textContent = L(TXT.close);
    this.el.querySelector('.bs-start')!.textContent = L(TXT.apply);
    const card = (o: Order, title: readonly [string, string], sub: readonly [string, string]) =>
      `<button class="bs-card${this.order === o ? ' on' : ''}" data-order="${o}"><b>${L(title)}</b><span>${L(sub)}</span></button>`;
    let ai = 0;
    const rows = c.squad.map((s, i) => {
      const dead = s.who === 'ai' && this.alive[ai++] === false;
      return `<div class="bs-slot ${s.who}${dead ? ' kia' : ''}">
        <span class="bs-who">${s.who === 'p1' ? L(TXT.you) : s.who === 'p2' ? L(TXT.p2) : dead ? L(TXT.kia) : L(TXT.ai)}</span>
        <span class="bs-name">${s.who === 'ai' ? s.name : ''}</span>
        <button class="bs-chip" data-role="${i}">${L(ROLE_TXT[s.role])}</button>
        ${c.mode === 'ops' && s.who !== 'ai' ? '' : `<button class="bs-chip veh" data-veh="${i}">${s.vehicle ? L(VEH_TXT[s.vehicle] ?? [s.vehicle, s.vehicle]) : L(TXT.foot)}</button>`}
      </div>`;
    }).join('');
    this.body.innerHTML = `<section data-sec="orders"><h3>${L(TXT.orders)}</h3><div class="bs-orders">
        ${card('attack', TXT.attack, TXT.attackSub)}${card('follow', TXT.follow, TXT.followSub)}${card('hold', TXT.hold, TXT.holdSub)}</div></section>
      <section data-sec="roles"><h3>${L(TXT.squadNow)}</h3><p class="bs-hint">${L(TXT.squadHint)}</p><div class="bs-roster">${rows}</div></section>`;
  }
}
