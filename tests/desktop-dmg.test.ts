import { test } from 'node:test';
import { symlinkSkip } from './symlink-support.ts';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMacDmg } from '../scripts/desktop-dmg.ts';

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'orc-dmg-test-'));
  const app = path.join(root, 'Orc.app');
  const output = path.join(root, 'Orc.dmg');
  await mkdir(app);
  await writeFile(path.join(app, 'fixture'), 'app');
  await writeFile(output, 'previous verified image');
  return { root, app, output };
}
test('DMG creation and verification retry temporary resource errors before replacing the artifact', { skip: symlinkSkip }, async () => {
  const s = await fixture();
  const calls: string[] = [], pauses: number[] = [];
  let creates = 0, verifies = 0;
  try {
    await createMacDmg(s.app, s.output, 'Orc', async args => {
      calls.push(args[0]);
      assert.equal(await readFile(s.output, 'utf8'), 'previous verified image');
      if (args[0] === 'create') {
        if (++creates === 1) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        await writeFile(args.at(-1)!, 'new verified image');
      } else if (++verifies === 1) {
        throw Object.assign(new Error('hdiutil verify failed'), { stderr: 'unable to recognize image (Resource temporarily unavailable)' });
      }
    }, async delay => { pauses.push(delay); });
    assert.deepEqual(calls, ['create', 'create', 'verify', 'verify']);
    assert.deepEqual(pauses, [500, 500]);
    assert.equal(await readFile(s.output, 'utf8'), 'new verified image');
    assert.ok(!(await readdir(s.root)).some(name => name.startsWith('.dmg-')));
  } finally { await rm(s.root, { recursive: true, force: true }); }
});
test('corrupt images fail immediately and preserve the previously verified artifact', { skip: symlinkSkip }, async () => {
  const s = await fixture();
  let verifies = 0;
  const failure = Object.assign(new Error('verify failed'), { stderr: 'image checksum is INVALID' });
  try {
    await assert.rejects(createMacDmg(s.app, s.output, 'Orc', async args => {
      if (args[0] === 'create') await writeFile(args.at(-1)!, 'corrupted');
      else { verifies++; throw failure; }
    }, async () => { assert.fail('must not retry corruption'); }), error => error === failure);
    assert.equal(verifies, 1);
    assert.equal(await readFile(s.output, 'utf8'), 'previous verified image');
    assert.ok(!(await readdir(s.root)).some(name => name.startsWith('.dmg-')));
  } finally { await rm(s.root, { recursive: true, force: true }); }
});
test('persistent resource errors stop after five attempts with bounded backoff', { skip: symlinkSkip }, async () => {
  const s = await fixture();
  let verifies = 0;
  const pauses: number[] = [];
  const failure = Object.assign(new Error('unavailable'), { code: 'EAGAIN' });
  try {
    await assert.rejects(createMacDmg(s.app, s.output, 'Orc', async args => {
      if (args[0] === 'create') await writeFile(args.at(-1)!, 'image');
      else { verifies++; throw failure; }
    }, async delay => { pauses.push(delay); }), error => error === failure);
    assert.equal(verifies, 5);
    assert.deepEqual(pauses, [500, 1000, 2000, 4000]);
    assert.equal(await readFile(s.output, 'utf8'), 'previous verified image');
  } finally { await rm(s.root, { recursive: true, force: true }); }
});
