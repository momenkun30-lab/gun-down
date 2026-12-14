// Creates (once) and configures the Capacitor Android project, then copies dist/ into it.
//   landscape-locked activity, hardware acceleration, immersive full screen, keep-screen-on,
//   GUN DOWN launcher icons. Run after `npm run build:single`. Usage: npm run android:prepare
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = cmd => { console.log(`> ${cmd}`); execSync(cmd, { cwd: root, stdio: 'inherit' }); };
if (!existsSync(resolve(root, 'dist/index.html'))) throw new Error('dist/index.html missing: run npm run build:single first');

if (!existsSync(resolve(root, 'android'))) run('npx cap add android');

// --- manifest: landscape, hardware acceleration
const manifestPath = resolve(root, 'android/app/src/main/AndroidManifest.xml');
let m = readFileSync(manifestPath, 'utf8');
if (!m.includes('android:hardwareAccelerated')) m = m.replace('<application', '<application\n        android:hardwareAccelerated="true"');
if (!m.includes('android:screenOrientation')) m = m.replace(/<activity(\s)/, '<activity\n            android:screenOrientation="sensorLandscape"$1');
// camera for scanning the co-op QR code (Capacitor's web chrome client asks at runtime)
if (!m.includes('android.permission.CAMERA')) m = m.replace('<application', '<uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />\n    <application');
writeFileSync(manifestPath, m);
console.log('patched AndroidManifest.xml (sensorLandscape, hardwareAccelerated, CAMERA)');

// --- immersive full-screen activity
const actDir = resolve(root, 'android/app/src/main/java/com/sdgenesis/gundown');
mkdirSync(actDir, { recursive: true });
copyFileSync(resolve(root, 'android-template/MainActivity.java'), resolve(actDir, 'MainActivity.java'));
console.log('installed MainActivity.java (immersive, keep screen on)');

// --- launcher icons from public/icons/icon-512.png (needs sharp; skipped if unavailable)
try {
  const sharp = (await import('sharp')).default;
  const src = resolve(root, 'public/icons/icon-512.png');
  const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [d, px] of Object.entries(sizes)) {
    const dir = resolve(root, `android/app/src/main/res/mipmap-${d}`);
    mkdirSync(dir, { recursive: true });
    await sharp(src).resize(px, px).png().toFile(resolve(dir, 'ic_launcher.png'));
    await sharp(src).resize(px, px).png().toFile(resolve(dir, 'ic_launcher_round.png'));
    const fg = Math.round(px * 2.25), inner = Math.round(fg * 0.62);
    await sharp(src).resize(inner, inner).extend({ top: (fg - inner) >> 1, bottom: fg - inner - ((fg - inner) >> 1), left: (fg - inner) >> 1, right: fg - inner - ((fg - inner) >> 1), background: { r: 11, g: 13, b: 16, alpha: 1 } }).png().toFile(resolve(dir, 'ic_launcher_foreground.png'));
  }
  const bg = resolve(root, 'android/app/src/main/res/values/ic_launcher_background.xml');
  if (existsSync(bg)) writeFileSync(bg, '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0B0D10</color>\n</resources>\n');
  console.log('launcher icons written');
} catch (e) {
  console.log('icons skipped:', e.message);
}

run('npx cap sync android');
