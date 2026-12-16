import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NodeRun, RunRecord, TokenUsage, Workflow, WorkflowNode } from './schema.ts';
import { totalTokens } from './usage.ts';
import { findExecutable } from './process.ts';

export type Execution = NonNullable<Workflow['settings']['execution']>;

export class RunLimit extends Error {}

/** One ledger per run. Child workflows also charge their enclosing run. */
export function createBudget(options: Execution, parent?: { cap?(kind:string,execution:string,input:number):number|undefined; admit?<T>(job:()=>Promise<T>):Promise<T>; charge(usage: TokenUsage): void; check(): void }) {
  let tokens = 0, dollars = 0, unknown = false;
  let tail = Promise.resolve();
  return {
    async admit<T>(job:()=>Promise<T>):Promise<T> {
      const start = () => parent?.admit ? parent.admit(job) : job();
      if (!options.maxTokens && !options.maxUsd) return start();
      const next = tail.then(start);
      tail = next.then(() => {}, () => {});
      return next;
    },
    cap(kind:string,execution:string,input:number):number|undefined {
      const inherited=parent?.cap?.(kind,execution,input);
      if (options.reserveTokens && (!options.maxTokens || tokens+input+options.reserveTokens > options.maxTokens))
        throw new RunLimit('Token limit cannot cover the estimated prompt and requested headroom. Check the token limit.');
      if (!options.strictBudget && inherited===undefined) return;
      if (options.strictBudget && (!options.maxUsd || options.maxTokens || kind!=='claude' || execution!=='cli'))
        throw new RunLimit('Strict spending requires Claude CLI with a USD limit only. No provider call was started.');
      const remaining=Math.min(inherited ?? Infinity,options.maxUsd ? options.maxUsd-dollars : Infinity);
      const cap=Math.floor(remaining*1e6)/1e6;
      if (!(cap>0)) throw new RunLimit('Insufficient USD budget remaining.');
      return cap;
    },
    charge(usage:TokenUsage) {
      parent?.charge(usage);
      const count = totalTokens(usage);
      tokens += count;
      if (usage.costUsd !== undefined && Number.isFinite(usage.costUsd) && usage.costUsd>=0) dollars += usage.costUsd;
      else if (!options.strictBudget && options.usdPerMillion) dollars += count * options.usdPerMillion / 1e6;
      else unknown = true;
    },
    check() {
      parent?.check();
      if (options.maxTokens && tokens >= options.maxTokens) throw new RunLimit('Token limit reached (' + tokens + ' of ' + options.maxTokens + ').');
      if (options.strictBudget && unknown) throw new RunLimit('Strict spending stopped because Claude did not report a valid cost.');
      if (options.maxUsd && unknown) throw new RunLimit('Provider did not report cost. Set a fallback USD rate before continuing.');
      if (options.maxUsd && dollars >= options.maxUsd) throw new RunLimit('Cost limit reached ($' + dollars.toFixed(4) + ' of $' + options.maxUsd + ').');
    },
  };
}

export function boundedContext(value: string | undefined, limit?: number) {
  if (!limit || !value || value.length <= limit) return value;
  // JSON is a machine contract. Keep it intact rather than producing invalid syntax.
  if (/^\s*[\[{]|```json/i.test(value)) return value;
  const separator = '\n[… middle omitted by workflow context limit …]\n';
  const size = Math.floor((limit - separator.length)/2);
  if (size < 1) return value.slice(0,limit);
  return value.slice(0,size) + separator + value.slice(-size);
}

export function handoff(text: string, keys: string[]): Record<string,string> {
  const body = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? text;
  let data: unknown;
  try { data = JSON.parse(body); } catch { throw new Error('Handoff must be a JSON object.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Handoff must be a JSON object.');
  return Object.fromEntries(keys.map(key => {
    const v = (data as Record<string,unknown>)[key];
    if (!Object.hasOwn(data,key) || v == null || (typeof v === 'string' && !v.trim())) throw new Error('Missing handoff field: ' + key);
    return [key,typeof v === 'string' ? v : JSON.stringify(v)];
  }));
}

export function selection(n: WorkflowNode, p: Execution, task: string, retry: boolean) {
  const small = !!p.shortTaskChars && !!task.trim() && task.trim().length <= p.shortTaskChars && !retry;
  const bypass = !!(small && n.type === 'agent' && p.optionalAgents?.includes(n.id) && ['plan','read-only'].includes(n.config.permissionMode ?? '')
    && !Object.keys(n.config.outputPorts ?? {}).length && !p.handoffs?.[n.id]);
  const light = n.type === 'router' || (small && n.type === 'agent' && p.lightAgents?.includes(n.id));
  return { bypass, model: light && 'model' in n.config && n.config.model ? n.config.model : light ? p.lightModel : undefined };
}

export function repeatedFailure(nr: NodeRun, limit: number | undefined, cycles: number) {
  if (!limit || cycles < limit-1 || !['bad','fail','needs-refinement'].includes(nr.exit ?? '')) return false;
  const evidence = (r:NodeRun) => [r.outputs?.issues || r.outputs?.text, r.outputs?.stderr].filter(Boolean).join('\n')
    .replace(/^\s*(?:#\s*)?duration_ms:?\s+[\d.]+\s*$/gm,'')
    .replace(/\([\d.]+ms\)/g, '(timing)').trim();
  const current = evidence(nr);
  const prior = nr.history?.slice(1-limit) ?? [];
  return !!current && prior.length === limit-1 && prior.every(r => r.exit === nr.exit && evidence(r) === current);
}

export function promptVersion(node: WorkflowNode, fields?: string[]) {
  if (!('prompt' in node.config)) return;
  const { prompt,promptHints,resumePrompt,modeDirectives,routingPrompt,fanOut } = node.config;
  const text = JSON.stringify({prompt,promptHints,resumePrompt,modeDirectives,routingPrompt,fanOut,
    roles:'roles' in node.config ? node.config.roles : undefined, skills:node.resolvedSkills,fields},null,2);
  return {id: crypto.createHash('sha256').update(text).digest('hex').slice(0,12), text};
}

export function testTool(cwd:string): string | undefined {
  const exists = (file:string) => fs.existsSync(path.join(cwd,file));
  if (exists('package.json')) {
    const command = JSON.parse(fs.readFileSync(path.join(cwd,'package.json'),'utf8')).scripts?.test;
    if (typeof command === 'string' && command.trim()) return 'npm';
  }
  if (exists('Cargo.toml')) return 'cargo';
  if (exists('go.mod')) return 'go';
  if (['pytest.ini','pyproject.toml','setup.py'].some(exists) && findExecutable('pytest')) return 'pytest';
  if (exists('Makefile') && /^test:/m.test(fs.readFileSync(path.join(cwd,'Makefile'),'utf8'))) return 'make';
  if ([cwd,path.join(cwd,'tests')].some(d=>fs.existsSync(d) && fs.statSync(d).isDirectory() && fs.readdirSync(d).some(f=>/^test_.*\.py$/.test(f)))) return 'python3';
  const pending = [cwd];
  while (pending.length) {
    const dir = pending.pop()!;
    for (const f of fs.readdirSync(dir,{withFileTypes:true})) {
      if (f.isFile() && /\.test\.[cm]?js$/.test(f.name)) return 'node';
      if (f.isDirectory() && !['node_modules','.git'].includes(f.name)) pending.push(path.join(dir,f.name));
    }
  }
}

export function captureBaseline(doc: Workflow, previous?: RunRecord['fileBaseline']): RunRecord['fileBaseline'] {
  const policy = doc.settings.execution;
  if (!policy?.requireChanges || !policy.verifyFiles?.length) return;
  const cwd = doc.cwd || process.cwd();
  return Object.fromEntries(policy.verifyFiles.map(name => {
    const file = path.resolve(cwd,name);
    const relative = path.relative(path.resolve(cwd),file);
    if (path.isAbsolute(name) || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..'+path.sep))
      throw Error('Expected a project-relative output: '+name);
    if (previous && Object.hasOwn(previous,name)) return [name,previous[name]];
    if (!fs.existsSync(file)) return [name,null];
    verifyFiles(cwd,[name],false);
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(file,'r');
    try {
      const chunk = Buffer.alloc(64*1024);
      let bytes;
      while ((bytes = fs.readSync(fd,chunk,0,chunk.length,null))) hash.update(chunk.subarray(0,bytes));
    } finally { fs.closeSync(fd); }
    return [name,hash.digest('hex')];
  }));
}

function verifyFiles(cwd:string, names:string[], nonempty:boolean) {
  const root = fs.realpathSync(cwd);
  for (const name of names) {
    const file = fs.realpathSync(path.resolve(root,name));
    const rel = path.relative(root,file);
    const stat = fs.statSync(file);
    if (path.isAbsolute(name) || path.isAbsolute(rel) || rel.startsWith('..'+path.sep) || !stat.isFile() || (nonempty && !stat.size))
      throw new Error('Expected ' + (nonempty ? 'nonempty ' : '') + 'project file: ' + name);
    fs.accessSync(file,fs.constants.R_OK);
  }
}

export function preflight(doc: Workflow, commands: string[]) {
  const p = doc.settings.execution;
  if (!p) return;
  const cwd = doc.cwd || process.cwd();
  if (p.requiredFiles?.length) verifyFiles(cwd,p.requiredFiles,false);
  if (p.requireTests) {
    const tool = testTool(cwd);
    if (!tool) throw new Error('No project test command found. Configure tests before running.');
    commands = [...commands,tool];
  }
  if (p.checkTools) fs.accessSync(cwd, fs.constants.R_OK | fs.constants.X_OK);
  for (const command of new Set(commands)) {
    const resolved = findExecutable(/[\\/]/.test(command) ? path.resolve(cwd,command) : command);
    if (!resolved || !fs.statSync(resolved).isFile()) throw new Error('Missing executable: '+command);
    fs.accessSync(resolved,fs.constants.X_OK);
  }
  for (const [id,keys] of Object.entries(p.handoffs ?? {})) {
    const n = doc.nodes.find(n=>n.id===id);
    if (n?.type !== 'agent' || keys.some(k=>['text','stdout','stderr','constructor','prototype'].includes(k) || Object.hasOwn(n.config.outputPorts ?? {}, k)))
      throw new Error('Invalid handoff node or conflicting output name: '+id);
  }
  for (const id of p.verifyNodes ?? []) {
    const n = doc.nodes.find(n=>n.id===id);
    if (!n || !['script','code','validate','assert','quality-gate'].includes(n.type)) throw new Error('Invalid verification step: '+id);
  }
}

export function verifyCompletion(run:RunRecord) {
  const p = run.snapshot.settings.execution;
  if (p?.verifyFiles?.length) verifyFiles(run.snapshot.cwd || process.cwd(), p.verifyFiles,true);
  const current = captureBaseline(run.snapshot);
  if (current) for (const [name,hash] of Object.entries(current)) {
    if (!run.fileBaseline || !Object.hasOwn(run.fileBaseline,name) || hash === run.fileBaseline[name])
      throw Error('No verified content change: ' + name);
  }
  for (const id of p?.verifyNodes ?? []) {
    const result = run.nodes[id];
    if (result?.status !== 'succeeded' || (result.exitCode != null && result.exitCode !== 0) || (result.exit && !['pass','approved','valid','true'].includes(result.exit)))
      throw new Error('Required check did not pass: '+id);
  }
}

export function writerRoot(doc: Pick<Workflow,'cwd'|'nodes'>) {
  if (!doc.cwd || !doc.nodes.some(n =>
    ['script','code','file-write','subworkflow','quality-gate'].includes(n.type) ||
    (n.config && 'prompt' in n.config && !['plan','read-only'].includes(n.config.permissionMode ?? '')))) return;
  return fs.realpathSync(doc.cwd);
}

export function assertAvailable(root:string|undefined, active: Iterable<{root?:string}>) {
  if (!root) return;
  for (const item of active) {
    if (!item.root) continue;
    const relative = path.relative(item.root,root);
    if (!relative || (!relative.split(path.sep).includes('..') && !path.isAbsolute(relative)) ||
        relative.split(path.sep).every(part=>part==='..'))
      throw new Error('Another workflow can write to this project or an overlapping folder. Wait for it to finish or stop it first.');
  }
}
