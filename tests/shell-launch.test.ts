import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runProcess } from '../src/core/process.ts';
import { tsChildLaunch } from './ts-child.ts';

test('shell mode runs a quoted command whose executable path contains spaces', async () => {
  // The shape the quality gate uses: `"<node under C:\Program Files>" -e "process.exit(3)"`.
  // A whitespace-splitting launcher would try to spawn "C:\Program" and fail with exitCode null.
  // The -e payload stays quoted: unquoted parentheses are shell metacharacters on POSIX sh.
  const result = await runProcess({ cmd: `"${process.execPath}" -e "process.exit(3)"`, args: [], shell: true });
  assert.equal(result.exitCode, 3);
});

test('shell mode captures stdout and stderr like a plain spawn', async () => {
  const result = await runProcess({ cmd: `"${process.execPath}" -e "console.log('out'); console.error('err'); process.exit(0)"`, args: [], shell: true });
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /out/);
  assert.match(result.stderr, /err/);
});

test('non-shell mode ignores the shell flag and spawns without a shell', async () => {
  // Without shell:true this would try to spawn the whole string as one executable and fail.
  const result = await runProcess({ cmd: `"${process.execPath}" -e process.exit(0)`, args: [] });
  assert.equal(result.exitCode, null);
  assert.ok(result.error);
});

test('tsChildLaunch runs a .ts script on any Node version', () => {
  const launch = tsChildLaunch('some-script.ts', ['--dry-run']);
  assert.equal(launch.cmd, process.execPath);
  assert.ok(launch.args[launch.args.length - 1] === '--dry-run');
  assert.ok(launch.args.some((a) => a.endsWith('some-script.ts')));
});