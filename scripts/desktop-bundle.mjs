import { promises as fs } from 'node:fs';
import path from 'node:path';
import builder from 'electron-builder';
import { bundleName, checksumFile, desktopTarget } from '../src/main/release-config.ts';
import { fileChecksum } from '../src/main/updates.ts';
import { npm, packageInfo } from './desktop-common.ts';
import { createMacDmg } from './desktop-dmg.ts';

const args = process.argv.slice(2);
const targetByArg = { '--mac': 'mac-arm64', '--win': 'win-x64', '--linux': 'linux-x64' };
if (args.some(arg => !(arg in targetByArg))) {
  throw new Error('Usage: npm run desktop:bundle -- [--mac|--win|--linux]');
}

const host = desktopTarget();
const hostTargets = {
  'mac-arm64': ['mac-arm64', 'win-x64', 'linux-x64'],
  'win-x64': ['win-x64'],
  'linux-x64': ['linux-x64'],
}[host];
const targets = args.length
  ? [...new Set(args.map(arg => targetByArg[arg]))]
  : hostTargets;
const unsupported = targets.filter(target => !hostTargets.includes(target));
if (unsupported.length) {
  const hint = host === 'win-x64'
    ? 'macOS arm64 and Linux x64 require Apple Silicon macOS.'
    : 'macOS arm64 and Windows x64 require Apple Silicon macOS; use --linux on Linux x64.';
  throw new Error(`Cannot build ${unsupported.join(' and ')} on ${host}. ${hint}`);
}

await npm('run', 'build:app', '--', '--stage-only');
const builderConfig = JSON.parse(await fs.readFile('electron-builder.json', 'utf8'));
const { version } = await packageInfo();
const { build, Platform, Arch } = builder;
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

const targetBuilds = {
  'mac-arm64': {
    artifacts: ['zip', 'dmg'],
    builderTarget: () => Platform.MAC.createTarget(['zip'], Arch.arm64),
  },
  'win-x64': {
    artifacts: ['zip', 'exe'],
    builderTarget: () => Platform.WINDOWS.createTarget(['nsis', 'zip'], Arch.x64),
  },
  'linux-x64': {
    artifacts: ['AppImage'],
    builderTarget: () => Platform.LINUX.createTarget(['AppImage'], Arch.x64),
  },
};

const lines = [];
for (const target of targets) {
  await build({
    publish: 'never',
    targets: targetBuilds[target].builderTarget(),
    config: builderConfig,
  });
  if (target === 'mac-arm64') {
    await createMacDmg(
      path.resolve('release/mac-arm64/Orc.app'),
      path.join('release', bundleName(version, target, 'dmg')),
      `Orc ${version}-arm64`,
    );
  }
  for (const extension of targetBuilds[target].artifacts) {
    const file = bundleName(version, target, extension);
    lines.push(`${await fileChecksum(path.join('release', file))}  ${file}`);
  }
}
await fs.writeFile(path.join('release', checksumFile), lines.join('\n') + '\n');
console.log(`Bundles and SHA-256 checksums created in release/ for ${targets.join(' and ')} version ${version}.`);
