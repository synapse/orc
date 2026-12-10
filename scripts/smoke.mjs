// Cross-platform smoke runner: builds the renderer, then drives the Electron app end to end.
// `ORC_SMOKE=... electron .` inline in package.json only works on POSIX shells; this keeps
// `npm run smoke` working on Windows too. Pass --headed to watch the window during the sweep.
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const headed = process.argv.includes('--headed');
const shell = process.platform === 'win32';
const build = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', shell });
if (build.status !== 0) process.exit(build.status ?? 1);

const run = spawnSync('npx', ['electron', '.'], {
  stdio: 'inherit',
  shell,
  env: {
    ...process.env,
    ORC_SMOKE: process.env.ORC_SMOKE ?? path.join(os.tmpdir(), 'orc-smoke.png'),
    ...(headed ? { ORC_SMOKE_HEADED: '1' } : {}),
  },
});
process.exit(run.status ?? 1);
