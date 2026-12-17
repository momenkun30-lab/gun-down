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
