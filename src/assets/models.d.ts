// Embedded binary models (esbuild "binary" loader / the vite plugin in vite.config.ts).
declare module '*.glb' {
  const data: Uint8Array;
  export default data;
}
// Images: a URL (vite) or an inline data URL (single-file build).
declare module '*.png' {
  const url: string;
  export default url;
}
declare module '*.jpg' {
  const url: string;
  export default url;
}
declare module '*.m4a' {
  /** Bytes in the single-file build, a URL from a dev server. */
  const track: string | Uint8Array;
  export default track;
}
