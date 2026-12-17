import { defineConfig, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';

/** `import data from './x.glb'` gives a Uint8Array, like esbuild's binary loader in the single-file build. */
const glbBinary = (): Plugin => ({
  name: 'glb-binary',
  enforce: 'pre',
  load(id) {
    if (!id.endsWith('.glb')) return null;
    const b64 = readFileSync(id).toString('base64');
    return `const s = atob(${JSON.stringify(b64)}); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); export default a;`;
  },
});

export default defineConfig({
  base: './',
  plugins: [glbBinary()],
  server: {
    host: false, // use `npm run dev -- --host` to expose on the LAN for phone testing
    port: 5173,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          rapier: ['@dimforge/rapier3d-compat'],
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat'],
  },
});
