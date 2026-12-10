import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface ProcResult {
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  error?: string; // spawn failure, e.g. executable not found
  stdout: string;
  stderr: string;
}

export interface ProcOptions {
  cmd: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stdin?: string;
  /** Run cmd as a shell string (spawn's shell mode: cmd /d /s /c on Windows, sh -c elsewhere).
   * For user-typed commands where quoting, spaces in paths, or .cmd shims must work verbatim. */
  shell?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  killGraceMs?: number;
  onSpawn?: (pid: number) => void;
  onStdoutLine?: (line: string) => void;
  onStderr?: (text: string) => void;
}

const isWin = process.platform === 'win32';

/** Locate an executable the way the OS would, without a shell: absolute paths must exist, names are
 * looked up on PATH (and, on Windows, through PATHEXT). Returns the path that spawn should receive. */
export function findExecutable(cmd: string): string | undefined {
  if (!cmd) return undefined;
  if (path.isAbsolute(cmd) || cmd.includes('/') || cmd.includes('\\')) return fs.existsSync(cmd) ? cmd : undefined;
  const extensions = isWin ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of extensions) {
      const name = cmd.toLowerCase().endsWith(ext.toLowerCase()) ? cmd : cmd + ext;
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

/** Kill the whole process tree: agents spawn their own children, killing only the CLI leaves them running. */
export function killProcessTree(pid: number, sig: NodeJS.Signals) {
  try {
    if (isWin) spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid, sig); // negative pid = the process group created by detached: true
  } catch { /* already gone */ }
}

/**
 * Resolve a Windows npm-style .cmd/.bat shim to the Node script it launches. Shims written by npm
 * reference their target as `%dp0%\node_modules\...`; spawning that script with node avoids a shell
 * and works where CreateProcess cannot run a batch file directly.
 */
export function windowsShimTarget(shim: string): string | undefined {
  let source: string;
  try { source = fs.readFileSync(shim, 'utf8'); } catch { return undefined; }
  const dir = path.dirname(shim);
  const candidates: string[] = [];
  for (const match of source.matchAll(/%[~]?dp0%[\\/]([^"\r\n]+)/gi)) {
    const relative = match[1].trim().replace(/[\\/]+/g, path.sep);
    const candidate = path.resolve(dir, relative);
    try {
      if (!fs.statSync(candidate).isFile() || /\.(exe|dll)$/i.test(candidate)) continue;
    } catch { continue; }
    candidates.push(candidate);
  }
  // A shim can mention node.exe and the script; prefer the package entry point.
  return candidates.find((candidate) => candidate.includes('node_modules')) ?? candidates[0];
}

/** An Electron binary runs as Node when this is set; a real node binary ignores it. */
export const ELECTRON_NODE_ENV = { ELECTRON_RUN_AS_NODE: '1' } as const;

/** Prefer a real Node binary; fall back to the Electron executable in Node mode. */
export function nodeLaunch(args: string[]): { cmd: string; args: string[]; env?: Record<string, string> } {
  const node = findExecutable('node');
  if (node && !/\.(cmd|bat)$/i.test(node)) return { cmd: node, args };
  return { cmd: process.execPath, args, env: ELECTRON_NODE_ENV };
}

/** ACP launches must work on Windows too: translate a resolvable batch shim into `node <script>`. */
export function prepareAcpSpawn(cmd: string, args: string[]): { cmd: string; args: string[]; env?: Record<string, string> } {
  if (process.platform !== 'win32') return { cmd, args };
  const resolved = findExecutable(cmd);
  if (!resolved || !/\.(cmd|bat)$/i.test(resolved)) return { cmd, args };
  const target = windowsShimTarget(resolved);
  return target ? nodeLaunch([target, ...args]) : { cmd, args };
}

/** Spawn without a shell (args array, no interpolation). Resolves — never rejects — once all pipes close. */
export function runProcess(o: ProcOptions): Promise<ProcResult> {
  return new Promise((resolve) => {
    let stdout = '', stderr = '', partial = '';
    let timedOut = false, cancelled = false, done = false;
    // ponytail: whole stdout/stderr kept in memory; stream to a file if agents start producing >100MB.
    const child = spawn(o.cmd, o.args, {
      cwd: o.cwd,
      env: o.env,
      detached: !isWin,
      stdio: [o.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: o.shell,
    });
    let killTimer: NodeJS.Timeout | undefined;
    const stop = () => {
      if (done || !child.pid) return;
      killProcessTree(child.pid, 'SIGTERM');
      killTimer = setTimeout(() => killProcessTree(child.pid!, 'SIGKILL'), o.killGraceMs ?? 3000);
    };
    const onAbort = () => { cancelled = true; stop(); };
    const timer = o.timeoutMs ? setTimeout(() => { timedOut = true; stop(); }, o.timeoutMs) : undefined;
    if (o.signal?.aborted) onAbort();
    o.signal?.addEventListener('abort', onAbort, { once: true });

    if (child.pid) o.onSpawn?.(child.pid);
    if (o.stdin !== undefined) child.stdin!.end(o.stdin);
    child.stdin?.on('error', () => {}); // child may exit before reading stdin
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      const lines = (partial + chunk).split('\n');
      partial = lines.pop()!;
      for (const l of lines) o.onStdoutLine?.(l.replace(/\r$/, ''));
    });
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; o.onStderr?.(chunk); });

    const finish = (exitCode: number | null, error?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      // Leader exited; make sure no stragglers from the group survive a cancel/timeout.
      if ((cancelled || timedOut) && child.pid) killProcessTree(child.pid, 'SIGKILL');
      clearTimeout(killTimer);
      if (partial) o.onStdoutLine?.(partial);
      resolve({ exitCode, timedOut, cancelled, error, stdout, stderr });
    };
    child.on('error', (e: NodeJS.ErrnoException) =>
      finish(null, e.code === 'ENOENT' ? `executable not found: ${o.cmd}` : e.message));
    child.on('close', (code) => finish(code));
  });
}
