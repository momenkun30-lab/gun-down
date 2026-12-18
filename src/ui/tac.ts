// Tactical UI kit: chamfered glass panels and buttons drawn as crisp SVG edges that follow the
// element's size, the full-screen frame used by the menus, and the line icons.
//
//   <div class="tx" data-tx="cut:18;corners:tl,br;accent:1">  → a panel with two cut corners
//   tx(root)  decorates every [data-tx] element under root (once) and keeps its edge sized.

export type Corner = 'tl' | 'tr' | 'br' | 'bl';

interface TxOpts { cut: number; corners: Corner[]; accent: boolean; frame: boolean }

function parse(s: string | undefined): TxOpts {
  const o: TxOpts = { cut: 14, corners: ['tl', 'br'], accent: false, frame: false };
  for (const part of (s ?? '').split(';')) {
    const [k, v] = part.split(':').map(x => x.trim());
    if (k === 'cut') o.cut = Number(v) || o.cut;
    if (k === 'corners') o.corners = (v === 'all' ? ['tl', 'tr', 'br', 'bl'] : v.split(',')) as Corner[];
    if (k === 'accent') o.accent = v !== '0';
    if (k === 'frame') o.frame = v !== '0';
  }
  return o;
}

/** Outline of a w×h box with the given corners cut by c (0.5 px inside so a 1 px stroke stays sharp). */
function outline(w: number, h: number, c: number, corners: Corner[], inset = 0.5): string {
  const i = inset, has = (k: Corner) => corners.includes(k);
  const p: [number, number][] = [];
  if (has('tl')) p.push([i, c + i], [c + i, i]); else p.push([i, i]);
  if (has('tr')) p.push([w - c - i, i], [w - i, c + i]); else p.push([w - i, i]);
  if (has('br')) p.push([w - i, h - c - i], [w - c - i, h - i]); else p.push([w - i, h - i]);
  if (has('bl')) p.push([c + i, h - i], [i, h - c - i]); else p.push([i, h - i]);
  return `M${p.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}Z`;
}

const sized = new WeakMap<Element, string>();
const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(es => { for (const e of es) draw(e.target as HTMLElement); }) : null;

function draw(el: HTMLElement): void {
  const svg = el.querySelector(':scope > svg.tx-edge') as SVGSVGElement | null;
  if (!svg) return;
  const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
  if (!w || !h) return;
  const key = `${w}x${h}`;
  if (sized.get(el) === key) return;
  sized.set(el, key);
  const o = parse(el.dataset.tx);
  const c = Math.min(o.cut, w / 3, h / 3);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const d = outline(w, h, c, o.corners);
  let extra = '';
  if (o.accent) {
    // short bright slashes on the cut corners and a lit bar along the top / bottom edges
    const s = Math.min(c, 16);
    if (o.corners.includes('tl')) extra += `<path class="tx-acc" d="M2,${c + 6}L${c + 6},2" stroke-width="4"/>`;
    if (o.corners.includes('br')) extra += `<path class="tx-acc" d="M${w - 2},${h - c - 6}L${w - c - 6},${h - 2}" stroke-width="4"/>`;
    const bw = Math.min(w * 0.42, 260), bx = (w - bw) / 2;
    extra += `<path class="tx-bar" d="M${bx},1.5H${bx + bw}"/><path class="tx-bar dim" d="M${bx},${h - 1.5}H${bx + bw}"/>`;
    void s;
  }
  if (o.frame) {
    // inner hairline and tick marks along the sides (the full-screen frame)
    const g = 12;
    extra += `<path class="tx-inner" d="${outline(w - 2 * g, h - 2 * g, Math.max(0, c - 6), o.corners, 0.5)}" transform="translate(${g},${g})"/>`;
    for (let k = 0; k < 9; k++) {
      const y = h * 0.35 + k * 6;
      extra += `<path class="tx-tick" d="M${g - 6},${y}h4M${w - g + 2},${y}h4"/>`;
    }
    extra += `<path class="tx-tick" d="M${w / 2},${g - 8}v10M${w / 2},${h - g - 2}v10M${g - 8},${h / 2}h10M${w - g - 2},${h / 2}h10"/>`;
  }
  svg.innerHTML = `<path class="tx-fill" d="${d}"/><path class="tx-line" d="${d}"/>${extra}`;
}

/** Decorates every [data-tx] element under `root` with its edge (safe to call again). */
export function tx(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-tx]').forEach(el => {
    if (!el.querySelector(':scope > svg.tx-edge')) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'tx-edge');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('preserveAspectRatio', 'none');
      el.prepend(svg);
      ro?.observe(el);
    }
    sized.delete(el);
    draw(el);
  });
}

/** Redraws edges under root (after it became visible: hidden elements have no size). */
export function txRefresh(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-tx]').forEach(el => { sized.delete(el); draw(el); });
}

// ------------------------------------------------------------------ icons (24×24 line icons)

const P = (d: string, extra = '') => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" ${extra}><path d="${d}"/></svg>`;
export const ICON = {
  user: `<svg class="ic fill" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7.5" r="4.2"/><path d="M4 21c0-5 3.6-8 8-8s8 3 8 8z"/></svg>`,
  wifi: P('M12 19.5h.01M8.6 15.6a5 5 0 0 1 6.8 0M5.3 12.3a9.6 9.6 0 0 1 13.4 0M2 9a14 14 0 0 1 20 0'),
  globe: P('M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19zM2.5 12h19M12 2.5c2.6 2.6 3.9 5.8 3.9 9.5s-1.3 6.9-3.9 9.5c-2.6-2.6-3.9-5.8-3.9-9.5S9.4 5.1 12 2.5z'),
  key: P('M14.5 9.5a4.5 4.5 0 1 1-1.3-3.2 4.5 4.5 0 0 1 1.3 3.2zM11 12.8 4 19.8M6.5 17.3l2 2M5 18.8l1.5 1.5M18 15v6M15 18h6'),
  keyPlain: P('M15 7.5a4.5 4.5 0 1 1-1.3-3.2A4.5 4.5 0 0 1 15 7.5zM11.6 10.8 3.5 18.9M6 16.4l2.2 2.2M4.3 18.1l1.8 1.8'),
  enter: P('M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M3 12h12M11 8l4 4-4 4'),
  qr: P('M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18h2M18 18h2v2M2 7V2h5M17 2h5v5M22 17v5h-5M7 22H2v-5'),
  clip: P('M9 4h6v3H9zM7 5.5H5.5v15h13v-15H17'),
  link: P('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'),
  download: P('M12 4v11M7 10l5 5 5-5M4 19h16'),
  share: P('M18 8a3 3 0 1 0-2.9-3.7M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4'),
  back: P('M15 5l-7 7 7 7'),
  gear: P('M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5l1.8 1.4-1.8 3.2-2.2-.8a7.4 7.4 0 0 1-1.6.9L15.2 21h-3.6l-.4-2.4a7.4 7.4 0 0 1-1.6-.9l-2.2.8L5.6 15l1.8-1.5a7 7 0 0 1 0-1.9L5.6 10.2 7.4 7l2.2.8a7.4 7.4 0 0 1 1.6-.9l.4-2.4h3.6l.4 2.4a7.4 7.4 0 0 1 1.6.9l2.2-.8 1.8 3.2-1.8 1.4a7 7 0 0 1 0 1.7z'),
  pause: `<svg class="ic fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>`,
  play: `<svg class="ic fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>`,
  sat: P('M13 7l4 4M9.5 10.5l-4 4 4 4 4-4M14 3l7 7-3 3-7-7zM3 21l2-2M16.5 15.5a4 4 0 0 1-1 4M19.5 15a7 7 0 0 1-2 6.5'),
  close: P('M5 5l14 14M19 5L5 19'),
  check: P('M5 12.5l4.5 4.5L19 7.5'),
  monitor: P('M3 4h18v12H3zM8 20h8M12 16v4M6 13l3.5-4 3 2.5L17 7'),
  pad: P('M7 8h10a5 5 0 0 1 5 5v2a3 3 0 0 1-5.3 1.9L15 15H9l-1.7 1.9A3 3 0 0 1 2 15v-2a5 5 0 0 1 5-5zM7 10.5v3M5.5 12h3M15.5 11.5h.01M17.5 13.5h.01'),
  camera: P('M4 7h3l2-2.5h6L17 7h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z'),
  music: P('M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'),
  hand: P('M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-1.5V4a1.5 1.5 0 0 1 3 0v7m0-5.5a1.5 1.5 0 0 1 3 0V12m0-4a1.5 1.5 0 0 1 3 0v6a8 8 0 0 1-8 8h-1a7 7 0 0 1-6.2-3.8L3 14.5a1.6 1.6 0 0 1 2.6-1.8L8 15'),
  layout: P('M3 3h18v18H3zM3 9h18M9 21V9'),
  reset: P('M4 4v6h6M4.6 15a8 8 0 1 0 1.9-8.3L4 10'),
  save: P('M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7'),
  eye: P('M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'),
  eyeOff: P('M3 3l18 18M10.6 5.1A9.7 9.7 0 0 1 12 5c6.4 0 10 7 10 7a16 16 0 0 1-3.2 4M6.6 6.6A16 16 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2'),
  radar: P('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12l5-5'),
} as const;
export type IconName = keyof typeof ICON;
