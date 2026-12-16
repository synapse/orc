#!/usr/bin/env node
// Headless runner: node src/cli.ts <workflow.json>   (Ctrl+C cancels and kills agent process trees)
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runProject } from './core/engine.ts';
import { validate } from './core/graph.ts';
import { fillAsks, findAskDefinitions } from './core/asks.ts';
import { resolveRunInput } from './core/fileInputs.ts';
import { createInterface } from 'node:readline';
import { importWiresFormat, isWiresFormat } from './core/import.ts';
import { BUILTIN_PROVIDERS, ProviderDef } from './core/schema.ts';
import { formatUsage } from './core/usage.ts';
import { z } from 'zod';

const file = process.argv[2];
if (!file) { console.error('usage: node src/cli.ts <workflow.json> [--validate | --convert] [--providers providers.json]'); process.exit(2); }
// Same providers.json format the app keeps in its data folder; built-ins are always available.
const pi = process.argv.indexOf('--providers');
const extra = pi > 0 ? z.array(ProviderDef).parse(JSON.parse(fs.readFileSync(process.argv[pi + 1], 'utf8'))) : [];
const providers = [...BUILTIN_PROVIDERS.filter((b) => !extra.some((p) => p.id === b.id)), ...extra];
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const doc = isWiresFormat(raw) ? importWiresFormat(raw, 'imported') : raw;
if (process.argv.includes('--convert')) { console.log(JSON.stringify(doc, null, 2)); process.exit(0); }
const { issues } = validate(doc, providers);
for (const i of issues.filter((issue) => issue.severity === 'warning')) console.error(`! ${i.code} ${i.nodeId ?? i.edgeId ?? 'workflow'}: ${i.message}`);
const errors = issues.filter((i) => i.severity === 'error');
if (errors.length) { for (const i of errors) console.error(`✗ ${i.code} ${i.nodeId ?? i.edgeId ?? 'workflow'}: ${i.message}`); process.exit(1); }
if (process.argv.includes('--validate')) { console.log('✓ valid'); process.exit(0); }

const RUN_INPUT_HINTS: Record<string, string> = { fileRead: ' (file path, .md or .txt)', filePath: ' (file path)' };

// {{ask:Title}} / {{fileRead:Title}} / {{filePath:Title}}: answer in the terminal (multi-line; finish each answer with a line containing only ".").
const asks = findAskDefinitions(doc);
if (asks.length) {
  if (!process.stdin.isTTY) { console.error(`this workflow asks for input (${asks.map((ask) => ask.key).join(', ')}); run it in a terminal`); process.exit(2); }
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const answers: Record<string, string> = {};
  const cwd = (doc as { cwd?: string }).cwd || process.cwd();
  for (const ask of asks) {
    const hint = RUN_INPUT_HINTS[ask.kind] ?? '';
    console.error(`\n${ask.key}${hint} (end with a line containing only "."):`);
    const lines: string[] = [];
    for await (const line of rl) { if (line === '.') break; lines.push(line); }
    const answer = lines.join('\n');
    // Typed answers normalize to what the GUI picker would have produced: blank means no answer,
    // paths resolve against the workflow's cwd, and a {{fileRead}} path is read like the picker reads it.
    try { answers[ask.key] = resolveRunInput(ask.kind, answer, cwd); }
    catch (e) { console.error(`✗ ${ask.key}: ${(e as Error).message}`); process.exit(2); }
  }
  rl.close();
  Object.assign(doc, fillAsks(doc, answers));
}

const ac = new AbortController();
process.on('SIGINT', () => { console.error('\ncancelling…'); ac.abort(); });
const run = await runProject(doc, {
  runId: randomUUID(), signal: ac.signal, providers,
  notify: ({ title, message }) => console.error(`\n🔔 ${title}\n${message}`),
  // Approval nodes: decide in the terminal (y = approve; anything else rejects and becomes the note).
  onApproval: process.stdin.isTTY ? async ({ nodeId, message }) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    const answer = await new Promise<string>((resolve) => rl.question(`\n[${nodeId}] approve?\n${message}\n(y / or type why you reject) > `, resolve));
    rl.close();
    return answer.trim().toLowerCase() === 'y' ? { approved: true } : { approved: false, note: answer };
  } : undefined,
  onEvent: (e) => {
    if (e.type === 'node') console.error(`[${e.nodeId}] ${e.status}${e.attempt > 1 ? ` (attempt ${e.attempt})` : ''}${e.error ? `: ${e.error}` : ''}`);
    else if (e.type === 'text') process.stdout.write(`[${e.nodeId}] ${e.text}\n`);
    else if (e.type === 'stderr') process.stderr.write(e.text);
    else if (e.type === 'acp') {
      const u = e.update;
      if (u.kind === 'message') process.stdout.write(`[${e.nodeId}] ${u.text}`);
      else if (u.kind === 'tool') console.error(`[${e.nodeId}] tool ${u.title}${u.status ? ` (${u.status})` : ''}`);
      else if (u.kind === 'notice') console.error(`[${e.nodeId}] ${u.title}${u.description ? `: ${u.description}` : ''}`);
    }
  },
});
if (run.originalCwd && run.snapshot.cwd !== run.originalCwd) console.error('Worktree',run.snapshot.cwd);
console.error(`run ${run.status}${run.error ? `: ${run.error}` : ''}`);
for (const [id, node] of Object.entries(run.nodes)) if (node.usage) console.error(`[${id}] ${formatUsage(node.usage)}`);
process.exit(run.status === 'succeeded' ? 0 : 1);
