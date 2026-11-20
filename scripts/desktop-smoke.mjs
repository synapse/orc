import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const binary = path.resolve(process.argv[2] ?? 'release/mac-arm64/Orc.app/Contents/MacOS/Orc');
const temporary = await mkdtemp(path.join(os.tmpdir(), 'orc-desktop-smoke-'));
try {
  const screenshot = path.join(temporary, 'smoke.png');
  const { stdout } = await promisify(execFile)(binary, [], {
    env: { ...process.env, ORC_SMOKE: screenshot, ORC_SMOKE_HOLD: '' },
    timeout: 120_000,
    maxBuffer: 4 * 1024 ** 2,
  });
  console.log(stdout);
  if (!(await stat(screenshot)).size) throw new Error('Packaged smoke screenshot is empty.');
  console.log('Packaged Orc smoke passed.');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
