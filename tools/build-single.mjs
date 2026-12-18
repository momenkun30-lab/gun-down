// Builds dist/index.html: one self-contained file with three.js, Rapier (its WebAssembly is
// embedded by the -compat package), all game code and CSS. Works offline, from file://, and
// inside the Android app. Usage: npm run build:single
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const external = process.env.GD_EXTERNAL ? process.env.GD_EXTERNAL.split(',') : [];

const result = await build({
  entryPoints: [resolve(root, 'src/main.ts')],
  bundle: true,
  format: 'esm',
  target: 'es2020',
  minify: true,
  legalComments: 'none',
  write: false,
  loader: { '.json': 'json', '.glb': 'binary', '.jpg': 'dataurl', '.png': 'dataurl', '.m4a': 'binary' },
  define: { __OFFLINE__: 'true' },
  external,
  logLevel: 'warning',
});
const js = result.outputFiles[0].text;
const css = readFileSync(resolve(root, 'src/ui/style.css'), 'utf8');
const tpl = readFileSync(resolve(root, 'tools/single/template.html'), 'utf8');
const html = tpl
  .replace('/*__CSS__*/', () => css.replace(/<\/style/gi, '<\\/style'))
  .replace('/*__JS_B64__*/', () => Buffer.from(js, 'utf8').toString('base64'));
mkdirSync(resolve(root, 'dist'), { recursive: true });
writeFileSync(resolve(root, 'dist/index.html'), html);
console.log(`dist/index.html  ${(html.length / 1024 / 1024).toFixed(2)} MB (code ${(js.length / 1024 / 1024).toFixed(2)} MB)`);
