import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface InstallRequest {
  /** Checksum-verified archive downloaded by UpdateManager. */
  archive: string;
  /** process.execPath / app.getPath('exe') of the running app. */
  exe: string;
  pid: number;
  appImage?: string;
  platform?: NodeJS.Platform;
}

export function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function restartScript(bundle: string, staged: string, pid: number, cleanup: string) {
  const q = shellQuote;
  return `#!/bin/sh
while kill -0 ${pid} 2>/dev/null; do sleep 0.2; done
rm -rf ${q(`${bundle}.old`)}
mv ${q(bundle)} ${q(`${bundle}.old`)} || { /usr/bin/open ${q(bundle)}; exit 1; }
if /usr/bin/ditto ${q(staged)} ${q(bundle)}; then
  /usr/bin/xattr -dr com.apple.quarantine ${q(bundle)} 2>/dev/null || true
  /usr/bin/open ${q(bundle)}
  rm -rf ${q(`${bundle}.old`)}
else
  rm -rf ${q(bundle)}
  mv ${q(`${bundle}.old`)} ${q(bundle)}
  /usr/bin/open ${q(bundle)}
fi
rm -rf ${q(cleanup)}
`;
}

export function linuxInstallScript(target: string, archive: string, pid: number) {
  const q = shellQuote;
  return `#!/bin/sh
while kill -0 ${pid} 2>/dev/null; do sleep 0.2; done
cp ${q(archive)} ${q(`${target}.new`)} || exit 1
chmod +x ${q(`${target}.new`)}
mv ${q(`${target}.new`)} ${q(target)} || exit 1
nohup ${q(target)} >/dev/null 2>&1 &
`;
}

export function windowsInstallScript(archive: string, pid: number) {
  const q = (value: string) => `'${value.replace(/'/g, "''")}'`;
  return `while (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 200 }
Start-Process -FilePath ${q(archive)} -ArgumentList '/S'
`;
}

export async function findAppBundle(dir: string) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const app = entries.find((entry) => entry.isDirectory() && entry.name.endsWith('.app'));
  if (!app) throw new Error('The downloaded update does not contain an application bundle.');
  return path.join(dir, app.name);
}

async function stage(script: string, name: string, mode?: number) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'orc-install-'));
  const file = path.join(work, name);
  await fs.writeFile(file, script, mode === undefined ? undefined : { mode });
  return file;
}

function launch(file: string, args: string[]) {
  spawn(file, args, { detached: true, stdio: 'ignore' }).unref();
}

async function run(file: string, args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(file, args, { stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`Update staging failed (${code ?? 'signal'}).`)));
  });
}

export async function installUpdate({ archive, exe, pid, appImage, platform = process.platform }: InstallRequest) {
  const stat = await fs.lstat(archive);
  if (!stat.isFile() || stat.size === 0) throw new Error('The downloaded update file is missing.');

  if (platform === 'darwin') {
    const bundle = path.resolve(exe, '../../..');
    if (!bundle.endsWith('.app')) throw new Error('Orc is not running from an application bundle.');
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'orc-update-'));
    try {
      await run('/usr/bin/ditto', ['-x', '-k', archive, work]);
      const staged = await findAppBundle(work);
      const script = path.join(work, 'install.sh');
      await fs.writeFile(script, restartScript(bundle, staged, pid, work), { mode: 0o700 });
      launch('/bin/sh', [script]);
    } catch (error) {
      await fs.rm(work, { recursive: true, force: true });
      throw error;
    }
    return;
  }

  if (platform === 'win32') {
    const script = await stage(windowsInstallScript(archive, pid), 'install.ps1');
    launch('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script]);
    return;
  }

  if (platform === 'linux') {
    if (!appImage) throw new Error('This build cannot restart itself. Use Show download instead.');
    const script = await stage(linuxInstallScript(appImage, archive, pid), 'install.sh', 0o700);
    launch('/bin/sh', [script]);
    return;
  }

  throw new Error('Self-install is not supported on this platform.');
}
