import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const staging = path.join(root, 'build/app');
const readJSON = async (file) => JSON.parse(await readFile(path.join(root, file), 'utf8'));
const manifest = await readJSON('package.json');
const electron = await readJSON('node_modules/electron/package.json');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const args = process.argv.slice(2);
if (args.some(arg => arg !== '--stage-only')) throw new Error('Usage: npm run build:app -- [--stage-only]');

await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });
execFileSync(npm, ['run', 'build'], { cwd: root, stdio: 'inherit' });
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.main.json'], { cwd: root, stdio: 'inherit' });
for (const file of ['dist', 'assets/icons', 'src/main/preload.cjs', 'src/core/data']) {
  await cp(path.join(root, file), path.join(staging, file), { recursive: true });
}
// The renderer is bundled by Vite; zod is the main process’s only external runtime dependency.
await cp(path.join(root, 'node_modules/zod'), path.join(staging, 'node_modules/zod'), { recursive: true });
await writeFile(path.join(staging, 'package.json'), JSON.stringify({
  name: manifest.name, productName: 'Orc', version: manifest.version,
  description: manifest.description, type: 'module', main: 'src/main/main.js',
  dependencies: { zod: manifest.dependencies.zod },
}, null, 2));

if (args.includes('--stage-only')) process.exit(0);

const icon = process.platform === 'darwin' ? 'icns' : process.platform === 'win32' ? 'ico' : 'png';
const outputs = await packager({
  dir: staging, out: path.join(root, 'release'), name: 'Orc',
  appBundleId: 'dev.orc.app', appVersion: manifest.version,
  electronVersion: electron.version, platform: process.platform, arch: process.arch,
  icon: path.join(root, `assets/icons/orc.${icon}`),
  asar: true, prune: false, overwrite: true, darwinDarkModeSupport: true,
});
for (const output of outputs) {
  // Local macOS builds need a fresh ad-hoc signature after changing Electron’s bundle.
  if (process.platform === 'darwin') execFileSync('codesign', ['--force', '--deep', '--sign', '-', path.join(output, 'Orc.app')], { stdio: 'inherit' });
  console.log(`Standalone app: ${output}`);
}
