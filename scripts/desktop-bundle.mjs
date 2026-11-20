import { promises as fs } from 'node:fs';
import path from 'node:path';
import builder from 'electron-builder';
import { bundleName, checksumFile, desktopTarget } from '../src/main/release-config.ts';
import { fileChecksum } from '../src/main/updates.ts';
import { npm, packageInfo } from './desktop-common.ts';
import { createMacDmg } from './desktop-dmg.ts';

const args = process.argv.slice(2);
if (args.some(arg => !['--mac', '--win'].includes(arg))) {
  throw new Error('Usage: npm run desktop:bundle -- [--mac|--win]');
}
const host = desktopTarget();
const targets = args.length
  ? [...new Set(args.map(arg => arg === '--mac' ? 'mac-arm64' : 'win-x64'))]
  : host === 'mac-arm64' ? ['mac-arm64', 'win-x64'] : ['win-x64'];
if (host === 'win-x64' && targets.includes('mac-arm64')) {
  throw new Error('Build the macOS bundle on Apple Silicon macOS.');
}
await npm('run', 'build:app', '--', '--stage-only');
const configuration = JSON.parse(await fs.readFile('electron-builder.json', 'utf8'));
const { version } = await packageInfo();
const { build, Platform, Arch } = builder;
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
const lines = [];
for (const target of targets) {
  const windows = target === 'win-x64';
  await build({
    publish: 'never',
    targets: windows
      ? Platform.WINDOWS.createTarget(['nsis', 'zip'], Arch.x64)
      : Platform.MAC.createTarget(['zip'], Arch.arm64),
    config: configuration,
  });
  if (!windows) await createMacDmg(
    path.resolve('release/mac-arm64/Orc.app'),
    path.join('release', bundleName(version, target, 'dmg')),
    `Orc ${version}-arm64`,
  );
  for (const extension of windows ? ['zip', 'exe'] : ['zip', 'dmg']) {
    const file = bundleName(version, target, extension);
    lines.push(`${await fileChecksum(path.join('release', file))}  ${file}`);
  }
}
await fs.writeFile(path.join('release', checksumFile), lines.join('\n') + '\n');
console.log(`Bundles and SHA-256 checksums created in release/ for ${targets.join(' and ')} version ${version}.`);
