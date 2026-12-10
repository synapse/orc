import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

/** How to launch a project `.ts` script as a child process with the current Node.
 *
 * Native TypeScript execution only exists on newer Node (default-on from 23.6, and 22.18+);
 * older Node fails with ERR_UNKNOWN_FILE_EXTENSION. When it cannot run `.ts` natively and
 * tsx is installed, route through the tsx CLI so child-process launches match the runtime
 * the test suite itself runs under. */
export function tsChildLaunch(script: string, args: string[] = []): { cmd: string; args: string[] } {
  const [major, minor] = process.versions.node.split('.').map(Number);
  const nativeTs = major > 23 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18);
  if (nativeTs) return { cmd: process.execPath, args: [script, ...args] };
  let tsxCli: string | undefined;
  try {
    const pkgDir = path.dirname(createRequire(import.meta.url).resolve('tsx/package.json'));
    const candidate = path.join(pkgDir, 'dist', 'cli.mjs');
    if (fs.existsSync(candidate)) tsxCli = candidate;
  } catch { /* tsx not installed */ }
  if (tsxCli) return { cmd: process.execPath, args: [tsxCli, script, ...args] };
  return { cmd: process.execPath, args: [script, ...args] };
}