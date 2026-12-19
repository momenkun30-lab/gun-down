// The radio's tactical map (large map): the whole 1.7 km base, the zones and enemy bases, enemy units
// as seen by the squad, allies, players and vehicles. One tap picks the airstrike's target: a marker
// is drawn, the map closes a moment later and the jets are called (onPick).
import { getLang } from './i18n';

export interface MapData {
  zones: { id: string; x: number; z: number; owner: 'ally' | 'enemy' | 'none' }[];
  bases: { x: number; z: number; h: number; side: 'ally' | 'enemy' | 'none' }[];
  enemies: { x: number; z: number; armor: boolean }[];
  allies: { x: number; z: number }[];
  players: { x: number; z: number; yaw: number; me: boolean }[];
  vehicles: { x: number; z: number }[];
  /** Seconds until the jets can be called again (0 = ready). */
  cooldown: number;
}

const HALF = 866;
const COL = { ally: '#3fd65a', enemy: '#e8463a', none: '#b9b2a2' };

export class TacMap {
  readonly el: HTMLDivElement;
  private cv: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private hint: HTMLElement;
  private base: HTMLCanvasElement | null = null;
  private raf = 0;
  private size = 0;
  private marker: [number, number] | null = null;
  private picked = false;
  data: () => MapData = () => ({ zones: [], bases: [], enemies: [], allies: [], players: [], vehicles: [], cooldown: 0 });
  onPick: (x: number, z: number) => void = () => {};
  onClose: () => void = () => {};

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.id = 'tac-map';
    this.el.className = 'hidden';
    this.el.innerHTML = `
      <div class="tm-panel">
        <div class="tm-head"><span class="tm-radio">📻</span><b class="tm-title"></b><button class="tm-x" data-act="close" aria-label="close">✕</button></div>
        <div class="tm-wrap"><canvas></canvas></div>
        <div class="tm-hint"></div>
      </div>`;
    root.appendChild(this.el);
    this.cv = this.el.querySelector('canvas')!;
    this.g = this.cv.getContext('2d')!;
    this.hint = this.el.querySelector('.tm-hint')!;
    this.el.addEventListener('pointerdown', e => e.stopPropagation());
    this.el.querySelector('[data-act="close"]')!.addEventListener('click', e => { e.stopPropagation(); this.close(); });
    this.cv.addEventListener('click', e => this.tap(e));
  }

  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }

  open(): void {
    const ar = getLang() === 'ar';
    this.el.querySelector('.tm-title')!.textContent = ar ? 'اللاسلكي · المس الهدف للضربة الجوية' : 'RADIO · TAP A TARGET FOR THE AIRSTRIKE';
    this.marker = null; this.picked = false;
    this.el.classList.remove('hidden');
    this.layout();
    const loop = () => { this.draw(); this.raf = requestAnimationFrame(loop); };
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(loop);
  }
  close(): void {
    if (!this.isOpen) return;
    cancelAnimationFrame(this.raf);
    this.el.classList.add('hidden');
    this.onClose();
  }

  /** Map pixels ↔ world metres (north, −z, is up). */
  private toPx(x: number, z: number): [number, number] { const k = this.size / (HALF * 2); return [(x + HALF) * k, (z + HALF) * k]; }
  toWorld(px: number, py: number): [number, number] { const k = (HALF * 2) / this.size; return [px * k - HALF, py * k - HALF]; }

  private layout(): void {
    const wrap = this.el.querySelector('.tm-wrap') as HTMLElement;
    const r = wrap.getBoundingClientRect();
    const css = Math.max(160, Math.floor(Math.min(r.width, r.height)));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cv.style.width = this.cv.style.height = `${css}px`;
    this.cv.width = this.cv.height = Math.round(css * dpr);
    this.size = this.cv.width;
    this.base = null;
  }

  /** The ground, the perimeter, the ring road, runways, the two bases in the middle, warehouses, districts. */
  private drawBase(S = this.size): HTMLCanvasElement {
    const c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d')!;
    const P = (x: number, z: number): [number, number] => [(x + HALF) * S / (HALF * 2), (z + HALF) * S / (HALF * 2)];
    const R = (x0: number, z0: number, x1: number, z1: number) => { const [a, b] = P(x0, z0), [d, e] = P(x1, z1); return [a, b, d - a, e - b] as const; };
    g.fillStyle = '#3b3326'; g.fillRect(0, 0, S, S);
    // a faint grid every 100 m
    g.strokeStyle = 'rgba(255,255,255,0.05)'; g.lineWidth = 1;
    for (let v = -800; v <= 800; v += 100) { const [p] = P(v, 0); const [, q] = P(0, v); g.beginPath(); g.moveTo(p, 0); g.lineTo(p, S); g.moveTo(0, q); g.lineTo(S, q); g.stroke(); }
    // perimeter wall
    g.strokeStyle = '#c9bca2'; g.lineWidth = Math.max(2, S * 0.004); g.strokeRect(...R(-850, -850, 850, 850));
    // runways and aprons
    g.fillStyle = '#26272a';
    for (const z of [-520, 520]) { g.fillRect(...R(-750, z - 23, 750, z + 23)); }
    // ring road
    g.strokeStyle = '#55565a'; g.lineWidth = Math.max(2, S * 0.008); g.strokeRect(...R(-640, -640, 640, 640));
    // the two bases (KESTREL, NILE) and the road between them
    g.fillStyle = '#6d6553'; g.fillRect(...R(-61, -46, 61, 46)); g.fillRect(...R(215, -46, 330, 46));
    g.fillStyle = '#55565a'; g.fillRect(...R(61, -5, 215, 5));
    // warehouses (friendly base) and the districts
    g.fillStyle = '#4c7bd1';
    for (const [x, z] of [[-190, -48.6], [-262, -48.6], [-190, 48.6], [-262, 48.6]]) g.fillRect(...R(x - 12, z - 17, x + 12, z + 17));
    g.fillStyle = '#5a5246';
    g.fillRect(...R(-800, -40, -690, 60)); g.fillRect(...R(330, 115, 625, 365)); g.fillRect(...R(-800, -800, -700, -700));
    const ar = getLang() === 'ar';
    g.fillStyle = 'rgba(255,255,255,0.75)'; g.font = `700 ${Math.round(S * 0.022)}px sans-serif`; g.textAlign = 'center';
    const label = (t: string, x: number, z: number) => { const [p, q] = P(x, z); g.fillText(t, p, q); };
    label(ar ? 'قاعدتنا' : 'OUR BASE', -226, -78);
    label('KESTREL', 0, 0); label('NILE', 272, 0);
    label(ar ? 'المطار' : 'AIRBASE', -745, 85); label(ar ? 'المنطقة 51' : 'AREA 51', 478, 390); label(ar ? 'القرية' : 'VILLAGE', -750, -810);
    return c;
  }

  private draw(): void {
    if (!this.size) return;
    if (!this.base) this.base = this.drawBase();
    const g = this.g, S = this.size, d = this.data(), ar = getLang() === 'ar';
    g.drawImage(this.base, 0, 0);
    const P = (x: number, z: number) => this.toPx(x, z);
    const dot = (x: number, z: number, r: number, fill: string, stroke = 'rgba(0,0,0,0.6)') => { const [p, q] = P(x, z); g.beginPath(); g.arc(p, q, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); g.lineWidth = 1; g.strokeStyle = stroke; g.stroke(); };
    const u = S / 400;
    // enemy and friendly bases (walls), then the zones' flags
    for (const b of d.bases) { const [p, q] = P(b.x - b.h, b.z - b.h), [p2, q2] = P(b.x + b.h, b.z + b.h); g.lineWidth = Math.max(2, u * 1.2); g.strokeStyle = COL[b.side]; g.strokeRect(p, q, p2 - p, q2 - q); g.fillStyle = b.side === 'enemy' ? 'rgba(232,70,58,0.18)' : b.side === 'ally' ? 'rgba(63,214,90,0.16)' : 'rgba(185,178,162,0.12)'; g.fillRect(p, q, p2 - p, q2 - q); }
    g.font = `900 ${Math.round(u * 6)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const z of d.zones) { dot(z.x, z.z, u * 5.2, COL[z.owner], '#fff'); const [p, q] = P(z.x, z.z); g.fillStyle = '#fff'; g.fillText(z.id, p, q + 0.5); }
    for (const v of d.vehicles) dot(v.x, v.z, u * 1.6, '#c7d1db');
    for (const e of d.enemies) dot(e.x, e.z, e.armor ? u * 2.6 : u * 1.5, '#ff4b3e');
    for (const a of d.allies) dot(a.x, a.z, u * 1.5, '#5dff6a');
    for (const p of d.players) {
      const [x, y] = P(p.x, p.z);
      g.save(); g.translate(x, y); g.rotate(-p.yaw);
      g.beginPath(); g.moveTo(0, -u * 5); g.lineTo(u * 3.2, u * 3.6); g.lineTo(-u * 3.2, u * 3.6); g.closePath();
      g.fillStyle = p.me ? '#ffd27a' : '#00e5ff'; g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1; g.stroke(); g.restore();
    }
    if (this.marker) {
      const [x, y] = P(this.marker[0], this.marker[1]);
      g.strokeStyle = '#ffd27a'; g.lineWidth = Math.max(2, u * 1.1);
      g.beginPath(); g.arc(x, y, u * 9, 0, Math.PI * 2); g.moveTo(x - u * 14, y); g.lineTo(x + u * 14, y); g.moveTo(x, y - u * 14); g.lineTo(x, y + u * 14); g.stroke();
    }
    this.hint.textContent = this.picked ? (ar ? 'تم تحديد الهدف · الطيران في الطريق' : 'Target set · jets inbound')
      : d.cooldown > 0 ? (ar ? `الطيران يتجهّز… ${Math.ceil(d.cooldown)} ث` : `Jets rearming… ${Math.ceil(d.cooldown)} s`)
      : (ar ? 'المس أي مكان أو قاعدة للعدو على الخريطة' : 'Tap any spot or enemy base on the map');
    this.hint.classList.toggle('wait', d.cooldown > 0 && !this.picked);
  }

  private tap(e: MouseEvent): void {
    if (this.picked || this.data().cooldown > 0) return;
    const r = this.cv.getBoundingClientRect();
    const k = this.cv.width / r.width;
    const [x, z] = this.toWorld((e.clientX - r.left) * k, (e.clientY - r.top) * k);
    this.pick(x, z);
  }
  // ---------------------------------------------------------------- minimap
  private mini: HTMLCanvasElement | null = null;
  private miniBase: HTMLCanvasElement | null = null;
  /** The small map in the corner: 360 m around the player, north up; tapping it opens the big map. */
  attachMini(host: HTMLElement, onTap: () => void): HTMLElement {
    const box = document.createElement('div');
    box.id = 'mini-map'; box.className = 'hidden';
    box.innerHTML = '<canvas width="240" height="240"></canvas><span class="mm-n">N</span><span class="mm-x">⤢</span>';
    host.appendChild(box);
    this.mini = box.querySelector('canvas')!;
    box.addEventListener('pointerdown', e => e.stopPropagation());
    box.addEventListener('click', e => { e.stopPropagation(); onTap(); });
    return box;
  }
  drawMini(px: number, pz: number, yaw: number): void {
    const cv = this.mini;
    if (!cv) return;
    if (!this.miniBase) this.miniBase = this.drawBase(2048);
    const g = cv.getContext('2d')!, S = cv.width, R = 180, k = 2048 / (HALF * 2);
    const d = this.data();
    g.clearRect(0, 0, S, S);
    g.save();
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); g.clip();
    g.drawImage(this.miniBase, (px - R + HALF) * k, (pz - R + HALF) * k, R * 2 * k, R * 2 * k, 0, 0, S, S);
    const P = (x: number, z: number): [number, number] => [(x - px + R) / (R * 2) * S, (z - pz + R) / (R * 2) * S];
    const dot = (x: number, z: number, r: number, c: string) => { const [a, b] = P(x, z); if (a < -10 || b < -10 || a > S + 10 || b > S + 10) return; g.beginPath(); g.arc(a, b, r, 0, Math.PI * 2); g.fillStyle = c; g.fill(); };
    for (const b of d.bases) { const [a, c] = P(b.x - b.h, b.z - b.h), [e, f] = P(b.x + b.h, b.z + b.h); g.strokeStyle = COL[b.side]; g.lineWidth = 3; g.strokeRect(a, c, e - a, f - c); }
    for (const z of d.zones) dot(z.x, z.z, 9, COL[z.owner]);
    for (const v of d.vehicles) dot(v.x, v.z, 3.5, '#c7d1db');
    for (const a of d.allies) dot(a.x, a.z, 4, '#5dff6a');
    for (const e of d.enemies) dot(e.x, e.z, e.armor ? 6 : 4, '#ff4b3e');
    for (const p of d.players) if (!p.me) dot(p.x, p.z, 6, '#00e5ff');
    g.restore();
    // me, in the middle, pointing where I look
    g.save(); g.translate(S / 2, S / 2); g.rotate(-yaw);
    g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(-9, 10); g.closePath();
    g.fillStyle = '#ffd27a'; g.fill(); g.strokeStyle = '#000'; g.lineWidth = 2; g.stroke(); g.restore();
  }

  /** Picks a target (also used by tests). */
  pick(x: number, z: number): void {
    const cx = Math.max(-840, Math.min(840, x)), cz = Math.max(-840, Math.min(840, z));
    this.marker = [cx, cz]; this.picked = true;
    this.onPick(cx, cz);
    setTimeout(() => this.close(), 650);
  }
}
