import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Windows only allows symlinks for elevated users or with Developer Mode enabled; creating one
 * fails with EPERM otherwise. Tests that need real symlinks skip themselves (with a reason)
 * when the platform cannot make them. Returns false when symlinks work, else a skip message.
 */
export const symlinkSkip: string | false = (() => {
  if (process.platform !== 'win32') return false;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-symlink-probe-'));
  const target = path.join(dir, 'target.txt');
  const link = path.join(dir, 'link.txt');
  try {
    fs.writeFileSync(target, 'x');
    fs.symlinkSync(target, link);
    return false;
  } catch {
    return 'requires symlink privileges: enable Windows Developer Mode or run elevated';
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
