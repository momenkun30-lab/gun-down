// Embedded binary models (esbuild "binary" loader / the vite plugin in vite.config.ts).
declare module '*.glb' {
  const data: Uint8Array;
  export default data;
}
