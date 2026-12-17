import { createRequire } from 'module';
const require = createRequire('/opt/npm-tools/node_modules/');
const esbuild = require('esbuild');
await esbuild.build({ entryPoints: ['/tmp/fbx/extract.ts'], bundle: true, format: 'esm', outfile: '/tmp/fbx/extract.js', nodePaths: ['/home/claude/gun-down/node_modules'], logLevel: 'error',
  plugins: [{ name: 'nurbs', setup(b) { b.onResolve({ filter: /NURBSCurve\.js$/ }, () => ({ path: '/tmp/fbx/stub/NURBSCurve.js' })); } }] });
