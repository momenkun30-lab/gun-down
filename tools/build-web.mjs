// Web build for the hosted artifact: game.js plus each model as its own small script module
// (base64), parsed when the game asks for it. Usage: node tools/build-web.mjs <outdir>
import { createRequire } from 'module';
import fs from 'fs'; import path from 'path';
const require = createRequire('/opt/npm-tools/node_modules/');
const esbuild = require('esbuild');
const out = process.argv[2];
fs.mkdirSync(path.join(out, 'models'), { recursive: true });
const glbAsScript = {
  name: 'glb-as-script',
  setup(b) {
    b.onLoad({ filter: /\.glb$/ }, a => {
      const name = path.basename(a.path, '.glb');
      fs.writeFileSync(path.join(out, 'models', `${name}.js`), `export default "${fs.readFileSync(a.path).toString('base64')}";\n`);
      return { contents: `export default "./models/${name}.js";`, loader: 'js' };
    });
  },
};
await esbuild.build({
  entryPoints: ['src/main.ts'], bundle: true, format: 'esm', minify: true, target: 'es2020', outfile: path.join(out, 'game.js'),
  external: ['three', 'three/*', '@dimforge/rapier3d-compat'],
  loader: { '.json': 'json', '.png': 'dataurl', '.jpg': 'dataurl', '.m4a': 'binary' },
  plugins: [glbAsScript],
});
console.log('built', out);
