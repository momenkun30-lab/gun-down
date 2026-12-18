// The game's soundtrack (supplied by SD GENESIS): 3:34, AAC 128 kbps, the trailing silence of the
// original cut and a short fade at both ends so the loop joins smoothly.
// The single-file build embeds it as bytes (played from a blob with the right audio type);
// a dev server hands over a URL.
import track from './soundtrack.m4a';

function toUrl(v: string | Uint8Array): string | null {
  if (typeof v === 'string') return v;
  try { return URL.createObjectURL(new Blob([v as BlobPart], { type: 'audio/mp4' })); } catch { return null; }
}
export const SOUNDTRACK_URL: string | null = toUrl(track);
