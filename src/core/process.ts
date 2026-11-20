import { spawn } from 'node:child_process';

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
  timeoutMs?: number;
  signal?: AbortSignal;
  killGraceMs?: number;
  onSpawn?: (pid: number) => void;
  onStdoutLine?: (line: string) => void;
  onStderr?: (text: string) => void;
}

const isWin = process.platform === 'win32';

/** Kill the whole process tree: agents spawn their own children, killing only the CLI leaves them running. */
function killTree(pid: number, sig: NodeJS.Signals) {
  try {
    if (isWin) spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid, sig); // negative pid = the process group created by detached: true
  } catch { /* already gone */ }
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
    });
    let killTimer: NodeJS.Timeout | undefined;
    const stop = () => {
      if (done || !child.pid) return;
      killTree(child.pid, 'SIGTERM');
      killTimer = setTimeout(() => killTree(child.pid!, 'SIGKILL'), o.killGraceMs ?? 3000);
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
      if ((cancelled || timedOut) && child.pid) killTree(child.pid, 'SIGKILL');
      clearTimeout(killTimer);
      if (partial) o.onStdoutLine?.(partial);
      resolve({ exitCode, timedOut, cancelled, error, stdout, stderr });
    };
    child.on('error', (e: NodeJS.ErrnoException) =>
      finish(null, e.code === 'ENOENT' ? `executable not found: ${o.cmd}` : e.message));
    child.on('close', (code) => finish(code));
  });
}
