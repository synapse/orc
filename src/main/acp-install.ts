import fs from 'node:fs';
import path from 'node:path';
import { findExecutable, nodeLaunch, runProcess } from '../core/process.ts';

/** npm package names Orc installs itself: an optional scope plus a name, no flags or shell text. */
const PACKAGE_NAME = /^(@[\w.-]+\/)?[\w.-]+$/;

export interface AcpInstallResult {
  ok: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  error?: string;
  output?: string;
}

/** Locate npm and the launch that runs it without a shell. Native npm shims (Volta, fnm) run directly. */
export function npmLaunch(): { cmd: string; args: string[]; env?: Record<string, string> } | undefined {
  const npm = findExecutable('npm');
  if (!npm) return undefined;
  if (/\.(cmd|bat)$/i.test(npm)) {
    const candidate = path.join(path.dirname(npm), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    return fs.existsSync(candidate) ? nodeLaunch([candidate]) : undefined;
  }
  try {
    const real = fs.realpathSync(npm);
    if (real.toLowerCase().endsWith('.js') && fs.existsSync(real)) return nodeLaunch([real]);
  } catch { /* not a symlink to the CLI */ }
  const candidate = path.resolve(path.dirname(npm), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fs.existsSync(candidate)) return nodeLaunch([candidate]);
  return { cmd: npm, args: [] }; // a native npm shim (Volta/fnm) is already an executable
}

/** The command Orc should run for a locally installed adapter: node plus the package's bin entry. */
export function adapterCommand(root: string, pkg: string): { command: string; args: string[]; env?: Record<string, string> } | { error: string } {
  const packageDir = path.join(root, 'node_modules', ...pkg.split('/'));
  let manifest: { bin?: string | Record<string, string> };
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  } catch {
    return { error: `Installed package not found: ${pkg}` };
  }
  const bin = typeof manifest.bin === 'string'
    ? manifest.bin
    : manifest.bin && typeof manifest.bin === 'object' ? Object.values(manifest.bin)[0] : undefined;
  if (typeof bin !== 'string' || !bin) return { error: `${pkg} does not declare an executable` };
  const entry = path.resolve(packageDir, bin);
  if (!fs.existsSync(entry)) return { error: `${pkg} executable is missing: ${entry}` };
  const launch = nodeLaunch([entry]);
  return { command: launch.cmd, args: launch.args, ...(launch.env ? { env: launch.env } : {}) };
}

/** Install one adapter package into Orc's own data folder (never globally) and resolve its launch command. */
export async function installAcpAdapter(o: { pkg: string; dir: string; signal?: AbortSignal }): Promise<AcpInstallResult> {
  if (!PACKAGE_NAME.test(o.pkg)) return { ok: false, error: `Invalid adapter package name: ${o.pkg}` };
  const npm = npmLaunch();
  if (!npm) return { ok: false, error: 'npm is required to install an ACP adapter, but it could not be found. Install Node.js with npm and retry.' };
  fs.mkdirSync(o.dir, { recursive: true });
  const p = await runProcess({
    cmd: npm.cmd,
    args: [...npm.args, 'install', '--prefix', o.dir, '--no-audit', '--no-fund', '--loglevel=error', '--save-exact', o.pkg],
    timeoutMs: 5 * 60_000,
    signal: o.signal,
    killGraceMs: 3000,
    env: { ...process.env, ...npm.env },
  });
  const output = `${p.stdout}\n${p.stderr}`.trim().slice(-2000);
  if (p.error || p.timedOut || p.cancelled || p.exitCode !== 0) {
    const reason = p.error ?? (p.timedOut ? 'Installation timed out.' : p.cancelled ? 'Installation cancelled.' : `npm install exited ${p.exitCode}.`);
    return { ok: false, error: reason, output };
  }
  const resolved = adapterCommand(o.dir, o.pkg);
  if ('error' in resolved) return { ok: false, error: resolved.error, output };
  return { ok: true, ...resolved, output };
}
