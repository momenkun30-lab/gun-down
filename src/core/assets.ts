// Asset manifest. tools/fetch-polyhaven.mjs and tools/optimize-models.mjs write
// public/assets/manifest.json. Anything missing falls back to procedural content,
// so the greybox runs with zero downloaded assets.

export interface TextureSet { diff: string; nor?: string; rough?: string; ao?: string }
export interface ModelEntry { lod0: string; lod1?: string; triangles?: number }
export interface AssetManifest {
  hdri: Partial<Record<'afternoon' | 'dusk' | 'night', string>>;
  textures: Partial<Record<'asphalt' | 'concrete' | 'sand' | 'metal', { '1k': TextureSet; '2k'?: TextureSet }>>;
  models: Record<string, ModelEntry>;
}

const EMPTY: AssetManifest = { hdri: {}, textures: {}, models: {} };

/** Set by tools/build-single.mjs: the offline single-file build never touches the network. */
declare const __OFFLINE__: boolean | undefined;

export async function loadManifest(): Promise<AssetManifest> {
  if (typeof __OFFLINE__ !== 'undefined' && __OFFLINE__) return EMPTY;
  try {
    const res = await fetch('./assets/manifest.json', { cache: 'no-cache' });
    if (!res.ok) return EMPTY;
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('json')) return EMPTY; // dev server SPA fallback returns HTML
    const m = (await res.json()) as Partial<AssetManifest>;
    return { hdri: m.hdri ?? {}, textures: m.textures ?? {}, models: m.models ?? {} };
  } catch {
    return EMPTY;
  }
}

export function assetUrl(path: string): string {
  return `./assets/${path}`;
}
