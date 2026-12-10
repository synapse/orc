import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { tsChildLaunch } from './ts-child.ts';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const script = path.resolve(import.meta.dirname, '../scripts/desktop-release.ts');
/** Run the release script as a child process on any Node version (see ts-child.ts). */
const runScript = (args: string[], opts: { cwd: string; encoding?: 'utf8'; stdio?: string | string[] }): string => {
  const launch = tsChildLaunch(script, args);
  const result = execFileSync(launch.cmd, launch.args, opts as Parameters<typeof execFileSync>[2]);
  return typeof result === 'string' ? result : result.toString('utf8');
};
test('release preview reports Orc assets and changes no files', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'orc-release-preview-'));
  const manifest = JSON.stringify({ version: '0.1.0' });
  try {
    await writeFile(path.join(directory, 'package.json'), manifest);
    const output = runScript(['minor', '--dry-run'], { cwd: directory, encoding: 'utf8' });
    assert.match(output, /0\.1\.0 → 0\.2\.0/);
    assert.match(output, /synapse\/orc/);
    const expectedAssets = [
      'Orc-0.2.0-mac-arm64.zip',
      'Orc-0.2.0-mac-arm64.dmg',
      'Orc-0.2.0-win-x64.exe',
      'Orc-0.2.0-win-x64.zip',
      'Orc-0.2.0-linux-x64.AppImage',
      'SHA256SUMS',
    ];
    for (const asset of expectedAssets) assert.ok(output.includes(asset));
    assert.match(output, /macOS arm64, Windows x64, and Linux x64/);
    assert.match(output, /clean main/);
    assert.equal(await readFile(path.join(directory, 'package.json'), 'utf8'), manifest);
    assert.deepEqual(await readdir(directory), ['package.json']);
    const acceptedPreview = runScript(['minor', '--dry-run', '--allow-known-build-advisory'], { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.match(acceptedPreview, /0\.1\.0 → 0\.2\.0/);
    assert.equal(await readFile(path.join(directory, 'package.json'), 'utf8'), manifest);
    for (const args of [['0.1.0', '--dry-run'], ['0.0.9', '--dry-run'], ['--help', '--dry-run'], ['minor', 'major', '--dry-run']]) {
      assert.throws(() => runScript(args, { cwd: directory, stdio: 'pipe' }));
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
