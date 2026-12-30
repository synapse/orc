// Cross-platform smoke runner: builds the renderer, then drives the Electron app end to end.
// `ORC_SMOKE=... electron .` inline in package.json only works on POSIX shells; this keeps
// `npm run smoke` working on Windows too. Pass --headed to watch the window during the sweep.
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const headed = process.argv.includes('--headed');
const shell = process.platform === 'win32';
const build = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', shell });
if (build.status !== 0) process.exit(build.status ?? 1);

function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '0.0.0.0', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

// Keep one companion port for the entire smoke run. Companion mode is toggled off and on by the
// tandem mobile flows, and a real desktop keeps its configured port across that toggle, so the
// phone's saved session can reconnect without pairing again.
const companionPort = await findFreePort();
const run = spawnSync('npx', ['electron', '.'], {
  stdio: 'inherit',
  shell,
  env: {
    ...process.env,
    ORC_SMOKE: process.env.ORC_SMOKE ?? path.join(os.tmpdir(), 'orc-smoke.png'),
    ORC_SMOKE_COMPANION_PORT: String(companionPort),
    ...(headed ? { ORC_SMOKE_HEADED: '1' } : {}),
  },
});
process.exit(run.status ?? 1);
