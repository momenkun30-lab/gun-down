// PBR surface materials. Uses CC0 Poly Haven textures when tools/fetch-polyhaven.mjs has
// downloaded them (listed in the asset manifest); otherwise procedural canvas textures,
// so the greybox always looks intentional.
import * as THREE from 'three';
import type { AssetManifest, TextureSet } from '../core/assets';
import { assetUrl } from '../core/assets';
import type { TierSpec } from '../core/quality';
import type { SurfaceMat } from './layout-types';

/** Metres per texture repeat for world-space UVs. */
export const TILE: Record<SurfaceMat | 'sand' | 'asphalt' | 'apron' | 'paint' | 'dirt' | 'berm', number> = {
  concrete: 3, tWall: 2.4, barrier: 2.4, sandbag: 1.4, hangar: 2.5, metal: 2.5, container: 2.5,
  crate: 1.4, fuelTank: 4, wreck: 3, glass: 4, invisible: 1, sand: 7, asphalt: 6, apron: 4, paint: 2, dirt: 7, berm: 7,
};

export type MatKey = SurfaceMat | 'sand' | 'asphalt' | 'apron' | 'berm' | 'paint' | 'dirt';

export class Surfaces {
  readonly mats = new Map<MatKey, THREE.MeshStandardMaterial>();
  private loader = new THREE.TextureLoader();

  constructor(private manifest: AssetManifest, private tier: TierSpec, private maxAniso: number) {
    const conc = this.texSet('concrete', () => procConcrete(0x9c958a));
    const asph = this.texSet('asphalt', () => procAsphalt());
    const sand = this.texSet('sand', () => procSand());
    const metal = this.texSet('metal', () => procCorrugated());

    const std = (key: MatKey, p: THREE.MeshStandardMaterialParameters) => {
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, ...p });
      m.name = key;
      this.mats.set(key, m);
      return m;
    };
    std('concrete', { ...conc, color: 0xcfc8bb, roughness: 0.92, metalness: 0 });
    std('tWall', { ...conc, color: 0xd9d0bd, roughness: 0.9, metalness: 0 });
    std('barrier', { ...conc, color: 0xe2dccd, roughness: 0.88, metalness: 0 });
    std('apron', { ...conc, color: 0xc4beb2, roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    std('asphalt', { ...asph, color: 0x7d7d7f, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12 });
    std('sand', { ...sand, color: 0xd6bf94, roughness: 1, metalness: 0 });
    std('berm', { ...sand, color: 0xc8ad80, roughness: 1, metalness: 0 });
    std('hangar', { ...metal, color: 0x9aa6a8, roughness: 0.6, metalness: 0.55, side: THREE.DoubleSide });
    std('container', { ...metal, color: 0xffffff, roughness: 0.65, metalness: 0.45 });
    std('metal', { map: procNoise(0x6f7458, 0.12, 128), roughness: 0.62, metalness: 0.5 });
    std('fuelTank', { map: procNoise(0xdedcd6, 0.06, 128), roughness: 0.45, metalness: 0.3 });
    std('wreck', { map: procNoise(0x9097a0, 0.14, 128), roughness: 0.55, metalness: 0.6, side: THREE.DoubleSide });
    std('crate', { map: procCrate(), roughness: 0.85, metalness: 0 });
    std('paint', { map: procNoise(0xe6e2da, 0.12, 128), roughness: 0.6, metalness: 0.35 });
    std('dirt', { ...sand, color: 0xb49a72, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
    std('sandbag', { map: procSandbag(), roughness: 1, metalness: 0 });
    std('glass', { color: 0x7fb4c8, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false, vertexColors: false });
    for (const m of this.mats.values()) this.prepare(m);
  }

  get(key: MatKey): THREE.MeshStandardMaterial {
    return this.mats.get(key) ?? this.mats.get('concrete')!;
  }

  private prepare(m: THREE.MeshStandardMaterial): void {
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.aoMap, m.bumpMap]) {
      if (!t) continue;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = Math.min(this.maxAniso, this.tier.tier === 'LOW' ? 2 : 8);
    }
    if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
  }

  private texSet(key: 'asphalt' | 'concrete' | 'sand' | 'metal', fallback: () => THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterialParameters {
    const entry = this.manifest.textures[key];
    if (!entry) return fallback();
    const set: TextureSet = (this.tier.textureSize === 2048 && entry['2k']) || entry['1k'];
    const load = (p?: string) => (p ? this.loader.load(assetUrl(p)) : undefined);
    const params: THREE.MeshStandardMaterialParameters = { map: load(set.diff) };
    if (set.nor) params.normalMap = load(set.nor);
    if (set.rough) params.roughnessMap = load(set.rough);
    if (params.normalMap) params.normalScale = new THREE.Vector2(0.8, 0.8);
    return params;
  }
}

// ---------------------------------------------------------------- procedural fallbacks

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

function noiseFill(ctx: CanvasRenderingContext2D, size: number, base: number, amount: number, seed: number, blotches = 60): void {
  const r = rng(seed);
  const c = new THREE.Color(base);
  ctx.fillStyle = `#${c.getHexString()}`;
  ctx.fillRect(0, 0, size, size);
  // soft blotches (tileable by wrapping draws)
  for (let i = 0; i < blotches; i++) {
    const x = r() * size, y = r() * size, rad = (0.05 + r() * 0.25) * size;
    const v = (r() - 0.5) * amount * 2;
    const col = c.clone().offsetHSL(0, 0, v);
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      g.addColorStop(0, `rgba(${(col.r * 255) | 0},${(col.g * 255) | 0},${(col.b * 255) | 0},0.35)`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
  // grain
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * 255 * amount * 0.6;
    d[i] = clamp255(d[i] + n); d[i + 1] = clamp255(d[i + 1] + n); d[i + 2] = clamp255(d[i + 2] + n);
  }
  ctx.putImageData(img, 0, 0);
}

function clamp255(v: number): number { return v < 0 ? 0 : v > 255 ? 255 : v; }

function tex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function procNoise(base: number, amount: number, size: number): THREE.Texture {
  const [c, ctx] = canvas(size);
  noiseFill(ctx, size, base, amount, base ^ size, 20);
  return tex(c);
}

function procConcrete(base: number): THREE.MeshStandardMaterialParameters {
  const [c, ctx] = canvas(256);
  noiseFill(ctx, 256, base, 0.1, 7, 70);
  // form-work seams and pits
  ctx.strokeStyle = 'rgba(60,55,50,0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 254, 254);
  const r = rng(11);
  ctx.fillStyle = 'rgba(40,38,35,0.35)';
  for (let i = 0; i < 120; i++) { ctx.beginPath(); ctx.arc(r() * 256, r() * 256, r() * 1.4 + 0.3, 0, Math.PI * 2); ctx.fill(); }
  const t = tex(c);
  return { map: t, bumpMap: t, bumpScale: 0.6 };
}

function procAsphalt(): THREE.MeshStandardMaterialParameters {
  const [c, ctx] = canvas(256);
  noiseFill(ctx, 256, 0x3c3d40, 0.12, 3, 80);
  const r = rng(5);
  ctx.strokeStyle = 'rgba(20,20,22,0.5)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 6; i++) { // tar-sealed cracks
    ctx.beginPath();
    let x = r() * 256, y = r() * 256;
    ctx.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += (r() - 0.5) * 40; y += (r() - 0.5) * 40; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  const t = tex(c);
  return { map: t, bumpMap: t, bumpScale: 0.4 };
}

function procSand(): THREE.MeshStandardMaterialParameters {
  const [c, ctx] = canvas(256);
  noiseFill(ctx, 256, 0xc9ab7a, 0.14, 9, 90);
  // wind ripples
  ctx.strokeStyle = 'rgba(120,95,60,0.12)';
  ctx.lineWidth = 2;
  for (let y = 0; y < 256; y += 9) {
    ctx.beginPath();
    for (let x = 0; x <= 256; x += 8) ctx.lineTo(x, y + Math.sin((x / 256) * Math.PI * 4 + y) * 3);
    ctx.stroke();
  }
  const t = tex(c);
  return { map: t, bumpMap: t, bumpScale: 0.8 };
}

function procCorrugated(): THREE.MeshStandardMaterialParameters {
  const [c, ctx] = canvas(256);
  noiseFill(ctx, 256, 0xa8acaa, 0.08, 13, 40);
  const [bc, bctx] = canvas(256);
  for (let x = 0; x < 256; x++) {
    const v = Math.round(128 + 110 * Math.sin((x / 256) * Math.PI * 2 * 10));
    bctx.fillStyle = `rgb(${v},${v},${v})`;
    bctx.fillRect(x, 0, 1, 256);
    ctx.fillStyle = `rgba(0,0,0,${0.12 * (1 - v / 255)})`;
    ctx.fillRect(x, 0, 1, 256);
  }
  // streaks of rust and dust
  const r = rng(17);
  for (let i = 0; i < 30; i++) {
    const x = r() * 256, w = 2 + r() * 6;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(120,70,40,0)'); g.addColorStop(1, `rgba(120,80,45,${0.1 + r() * 0.2})`);
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, w, 256);
  }
  return { map: tex(c), bumpMap: tex(bc), bumpScale: 2.5 };
}

function procCrate(): THREE.Texture {
  const [c, ctx] = canvas(128);
  noiseFill(ctx, 128, 0x6e6a45, 0.1, 21, 20);
  ctx.strokeStyle = 'rgba(30,30,20,0.6)';
  ctx.lineWidth = 3;
  ctx.strokeRect(3, 3, 122, 122);
  ctx.beginPath(); ctx.moveTo(3, 3); ctx.lineTo(125, 125); ctx.stroke();
  ctx.fillStyle = 'rgba(230,225,200,0.5)';
  ctx.fillRect(18, 52, 40, 8);
  return tex(c);
}

function procSandbag(): THREE.Texture {
  const [c, ctx] = canvas(128);
  noiseFill(ctx, 128, 0xa58a5c, 0.12, 23, 20);
  ctx.strokeStyle = 'rgba(70,55,35,0.55)';
  ctx.lineWidth = 2;
  for (let row = 0; row < 4; row++) {
    const y = row * 32;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y); ctx.stroke();
    const off = row % 2 ? 32 : 0;
    for (let x = off; x < 128 + 64; x += 64) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 32); ctx.stroke(); }
  }
  return tex(c);
}
