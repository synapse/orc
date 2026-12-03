import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  findAppBundle,
  linuxInstallScript,
  restartScript,
  shellQuote,
} from '../src/main/install-update.ts';

test('macOS restart script waits for the app, swaps the bundle, and restores it on failure', () => {
  const script = restartScript('/Applications/Orc.app', '/tmp/stage/Orc.app', 4242, '/tmp/stage');
  assert.match(script, /rm -rf '\/Applications\/Orc\.app\.old'/);
  assert.match(script, /while kill -0 4242/);
  assert.match(script, /ditto '\/tmp\/stage\/Orc\.app' '\/Applications\/Orc\.app'/);
  assert.match(script, /open '\/Applications\/Orc\.app'/);
  assert.match(script, /mv '\/Applications\/Orc\.app\.old' '\/Applications\/Orc\.app'/);
});

test('shell quoting neutralizes single quotes in paths', () => {
  assert.equal(shellQuote("/tmp/it's-here"), `'/tmp/it'\\''s-here'`);
  const script = restartScript("/Applications/Orc's.app", '/tmp/x', 1, '/tmp');
  assert.match(script, /Orc'\\''s\.app/);
});

test('linux script replaces the AppImage and relaunches it', () => {
  const script = linuxInstallScript('/opt/Orc.AppImage', '/tmp/new.AppImage', 7);
  assert.match(script, /while kill -0 7/);
  assert.match(script, /cp '\/tmp\/new\.AppImage'/);
  assert.match(script, /nohup '\/opt\/Orc\.AppImage'/);
});

test('findAppBundle returns the only .app directory', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'orc-install-test-'));
  try {
    await fs.mkdir(path.join(dir, 'Orc.app'));
    assert.equal(await findAppBundle(dir), path.join(dir, 'Orc.app'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
