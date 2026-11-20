import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareRelease } from '../scripts/release-prepare.ts';

for (const outcome of ['success', 'failure', 'concurrent edit'] as const) {
  test(`release preparation handles ${outcome}`, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'orc-release-test-'));
    const files = ['package.json', 'package-lock.json'].map(name => path.join(root, name));
    const write = async (value: string) => { await Promise.all(files.map(file => writeFile(file, value))); };
    const failure = new Error('packaging failed');
    try {
      await write('original');
      const action = prepareRelease(root, () => write('bumped'), async () => {
        if (outcome === 'concurrent edit') await writeFile(files[0]!, 'user edit');
        if (outcome !== 'success') throw failure;
      });
      if (outcome === 'success') await action;
      else await assert.rejects(action, error => error === failure);
      assert.deepEqual(await Promise.all(files.map(file => readFile(file, 'utf8'))),
        outcome === 'success' ? ['bumped', 'bumped'] : outcome === 'failure' ? ['original', 'original'] : ['user edit', 'bumped']);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
}
