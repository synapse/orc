// Cross-platform unit-test runner: cmd.exe and PowerShell do not expand tests/*.test.ts, and
// Node <23 cannot execute .ts files directly, so the file list is built here and handed to
// tsx's test mode explicitly.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const testsDir = path.resolve(import.meta.dirname, '../tests');
const files = fs.readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.ts'))
  .sort()
  .map((f) => path.join(testsDir, f));

const tsxCli = path.join(path.dirname(require.resolve('tsx/package.json')), 'dist', 'cli.mjs');
const run = spawnSync(process.execPath, [tsxCli, '--test', ...files], { stdio: 'inherit' });
process.exit(run.status ?? 1);