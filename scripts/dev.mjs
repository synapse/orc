// Dev: Vite dev server with HMR + Electron pointed at it.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { createServer } from 'vite';

// macOS ties notification authorization and icon to the host bundle's identity. The stock Electron
// binary is `com.github.Electron` with the atom icon, so dev notifications are denied or show the
// wrong icon. Restamp it once per install (until `npm install` restores it) as this app's own
// bundle — dev.orc.app / Orc / app icon, ad-hoc signed — so dev behaves like the packaged build.
function stampDevElectronIdentity() {
  if (process.platform !== 'darwin') return;
  const dist = 'node_modules/electron/dist/Electron.app';
  const plist = `${dist}/Contents/Info.plist`;
  const print = (key) => spawnSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { encoding: 'utf8' }).stdout?.trim();
  try {
    if (print('CFBundleIdentifier') === 'dev.orc.app' && print('CFBundleName') === 'Orc') return;
    const set = (key, value) => spawnSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plist], { encoding: 'utf8' });
    set('CFBundleIdentifier', 'dev.orc.app');
    set('CFBundleName', 'Orc');
    copyFileSync('assets/icons/orc.icns', `${dist}/Contents/Resources/electron.icns`);
    const signed = spawnSync('codesign', ['--force', '--deep', '--sign', '-', dist], { encoding: 'utf8' });
    if (signed.status !== 0) throw new Error(signed.stderr?.trim() || 'codesign failed');
    console.log('[dev] Electron.app stamped as dev.orc.app (notifications + icon)');
  } catch (error) {
    console.warn(`[dev] could not stamp Electron identity — notifications will use the fallback: ${error.message}`);
  }
}
stampDevElectronIdentity();

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = server.resolvedUrls.local[0];
const electron = spawn('npx', ['electron', '.'], { stdio: 'inherit', env: { ...process.env, ORC_DEV_URL: url } });
electron.on('exit', async (code) => { await server.close(); process.exit(code ?? 0); });
