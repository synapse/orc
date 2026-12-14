import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { HTTP_MAX_RESPONSE_BYTES, runWorkflow } from '../src/core/engine.ts';
import { validate } from '../src/core/graph.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const at = { x: 0, y: 0 };
const START = { id: 'start', type: 'start', position: at, config: {} };
const END = { id: 'end', type: 'end', position: at };
/** edges: "a>b", "a.exit>b", "a.exit~b" (loop) */
const flow = (nodes: any[], edges: string[], extra: any = {}) => ({
  schemaVersion: 1, id: 'wf', name: 't', nodes: [START, ...nodes, END],
  edges: edges.map((spec, k) => {
    const [from, to] = spec.split(/[>~]/);
    const [source, sourceHandle] = from.split('.');
    return { id: `e${k}`, source, target: to, ...(sourceHandle ? { sourceHandle } : {}), ...(spec.includes('~') ? { loop: { maxCycles: 3 } } : {}) };
  }),
  ...extra,
});
const echo = (id: string, text: string, config: any = {}) => ({ id, type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'echo', text], ...config } });

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'orc-engine-2-'));
}

/** The loopback base URL of a listening test server (each binds port 0, so the port is ephemeral). */
const baseUrl = (server: http.Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

/** True when the secret string appears anywhere inside the value (a whole-record walk). */
const contains = (value: unknown, secret: string): boolean => {
  if (typeof value === 'string') return value.includes(secret);
  if (Array.isArray(value)) return value.some((v) => contains(v, secret));
  if (value && typeof value === 'object') return Object.values(value).some((v) => contains(v, secret));
  return false;
};

test('http: a local server; outputs carry status and body; header/body never recorded in inputs', async () => {
  let received: any = null;
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => b += d).on('end', () => {
      received = { url: req.url, method: req.method, headers: req.headers, body: b };
      res.statusCode = 201; res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, echoed: b }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = baseUrl(server);
  try {
    const n = { id: 'h', type: 'http', position: at, config: { url: `${base}/thing`, method: 'POST', headers: { authorization: 'Bearer sekret' }, body: 'payload' } };
    const doc = flow([n], ['start>h', 'h>end']);
    assert.deepEqual(validate(doc).issues, []);
    const run = await runWorkflow(doc, { runId: 'h1' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.h.outputs!.status, '201');
    assert.equal(run.nodes.h.outputs!.body, JSON.stringify({ ok: true, echoed: 'payload' }));
    assert.equal(received.method, 'POST');
    assert.equal(received.headers.authorization, 'Bearer sekret');
    // The URL and method are recorded; headers and the body never are (secrets must not leak into a run).
    assert.deepEqual(run.nodes.h.inputs, { url: `${base}/thing`, method: 'POST' });
    assert.ok(!JSON.stringify(run.nodes.h.inputs).includes('sekret'));
  } finally { server.close(); }
});

test('http: a non-2xx answer fails the node; with errorExit the run continues via the error edge', async () => {
  const server = http.createServer((_req, res) => { res.statusCode = 500; res.statusMessage = 'Boom'; res.end('x'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = baseUrl(server);
    const doc = flow([
      { id: 'h', type: 'http', position: at, config: { url: `${base}/`, errorExit: true } },
      echo('next', 'unreachable'),
      { id: 'handle', type: 'text', position: at, config: { template: 'handled: {{input}}' } },
    ], ['start>h', 'h>next', 'h.error>handle', 'next>end', 'handle>end']);
    assert.deepEqual(validate(doc).issues, []);
    const run = await runWorkflow(doc, { runId: 'h2' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.deepEqual([run.nodes.h.status, run.nodes.h.exit], ['failed', 'error']);
    assert.match(run.nodes.handle.outputs!.text, /^handled: h failed: http GET answered 500 Boom/);
  } finally { server.close(); }
});

test('http: a non-http(s) URL fails the node loudly', async () => {
  const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: 'ftp://example.com/x' } }], ['start>h', 'h>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'h3' });
  assert.equal(run.status, 'failed');
  assert.match(run.nodes.h.error ?? '', /http url must be an http\(s\) URL/);
});

test('wait: passes input through after the delay; rejects an unparseable until', async () => {
  const ok = flow([echo('src', 'hello'), { id: 'w', type: 'wait', position: at, config: { seconds: 1 } }, echo('after', 'done')],
    ['start>src', 'src>w', 'w>after', 'after>end']);
  assert.deepEqual(validate(ok).issues, []);
  const run = await runWorkflow(ok, { runId: 'w1' });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.w.outputs!.waited, '1');
  assert.equal(run.nodes.w.outputs!.text, 'hello');

  const bad = flow([echo('src', 'hello'), { id: 'w', type: 'wait', position: at, config: { until: 'not-a-date' } }],
    ['start>src', 'src>w', 'w>end']);
  assert.deepEqual(validate(bad).issues, []); // the refine is about presence, not format
  const badRun = await runWorkflow(bad, { runId: 'w2' });
  assert.equal(badRun.status, 'failed');
  assert.match(badRun.nodes.w.error ?? '', /wait "until" is not a valid timestamp/);
  assert.match(badRun.nodes.w.error ?? '', /not-a-date/);

  const past = flow([echo('src', 'hello'), { id: 'w', type: 'wait', position: at, config: { until: new Date(Date.now() - 60_000).toISOString() } }],
    ['start>src', 'src>w', 'w>end']);
  const pastRun = await runWorkflow(past, { runId: 'w3' });
  assert.equal(pastRun.status, 'failed');
  assert.match(pastRun.nodes.w.error ?? '', /wait "until" is in the past/);

  const unset = flow([echo('src', 'hello'), { id: 'w', type: 'wait', position: at, config: {} }],
    ['start>src', 'src>w', 'w>end']);
  await assert.rejects(runWorkflow(unset, { runId: 'w4' }), /either seconds or an until timestamp/);
});

test('wait: cancelling the run aborts the sleep instead of waiting it out', async () => {
  const doc = flow([echo('src', 'hello'), { id: 'w', type: 'wait', position: at, config: { seconds: 60 } }],
    ['start>src', 'src>w', 'w>end']);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  const started = Date.now();
  const run = await runWorkflow(doc, { runId: 'w5', signal: controller.signal });
  assert.equal(run.status, 'cancelled');
  assert.equal(run.nodes.w.status, 'cancelled');
  // The abort must cut the sleep short, not surface after it: a regression that only checked the
  // signal after the sleep would still pass the statuses above — but take a minute to do it.
  assert.ok(Date.now() - started < 5_000, `abort took ${Date.now() - started} ms — the sleep was not cut short`);
});

test('file-read: happy path, size cap, and path guards', async () => {
  const dir = tmpdir();
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'sub', 'note.md'), 'hello file');
  fs.writeFileSync(path.join(dir, 'big.bin'), 'x'.repeat(64));
  try {
    const ok = flow([{ id: 'f', type: 'file-read', position: at, config: { path: 'sub/note.md' } }], ['start>f', 'f>end'], { cwd: dir });
    assert.deepEqual(validate(ok).issues, []);
    const run = await runWorkflow(ok, { runId: 'fr1' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.f.outputs!.text, 'hello file');
    assert.deepEqual([run.nodes.f.outputs!.path, run.nodes.f.outputs!.bytes], ['sub/note.md', '10']);

    const capped = flow([{ id: 'f', type: 'file-read', position: at, config: { path: 'big.bin', maxBytes: 10 } }],
      ['start>f', 'f>end'], { cwd: dir });
    assert.deepEqual(validate(capped).issues, []);
    const cappedRun = await runWorkflow(capped, { runId: 'fr2' });
    assert.equal(cappedRun.nodes.f.status, 'failed');
    assert.match(cappedRun.nodes.f.error ?? '', /64 bytes \(more than maxBytes 10\)/);

    const absolute = flow([{ id: 'f', type: 'file-read', position: at, config: { path: '/etc/hostname' } }],
      ['start>f', 'f>end'], { cwd: dir });
    const absRun = await runWorkflow(absolute, { runId: 'fr3' });
    assert.equal(absRun.nodes.f.status, 'failed');
    assert.match(absRun.nodes.f.error ?? '', /must be relative to the project folder/);

    const escape = flow([{ id: 'f', type: 'file-read', position: at, config: { path: '../secret' } }],
      ['start>f', 'f>end'], { cwd: dir });
    const escRun = await runWorkflow(escape, { runId: 'fr4' });
    assert.equal(escRun.nodes.f.status, 'failed');
    assert.match(escRun.nodes.f.error ?? '', /must be relative to the project folder/);

    const missing = flow([{ id: 'f', type: 'file-read', position: at, config: { path: 'nope.txt' } }],
      ['start>f', 'f>end'], { cwd: dir });
    const missRun = await runWorkflow(missing, { runId: 'fr5' });
    assert.equal(missRun.nodes.f.status, 'failed');
    assert.match(missRun.nodes.f.error ?? '', /could not be read/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('file-write: writes with parent directories created; refuses traversal', async () => {
  const dir = tmpdir();
  try {
    const ok = flow([echo('src', 'payload'), { id: 'f', type: 'file-write', position: at, config: { path: 'out/nested/note.txt', value: '{{input}}' } }],
      ['start>src', 'src>f', 'f>end'], { cwd: dir });
    assert.deepEqual(validate(ok).issues, []);
    const run = await runWorkflow(ok, { runId: 'fw1' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(fs.readFileSync(path.join(dir, 'out', 'nested', 'note.txt'), 'utf8'), 'payload');
    assert.equal(run.nodes.f.outputs!.text, 'payload');
    assert.equal(run.nodes.f.outputs!.bytes, '7');

    const escape = flow([{ id: 'f', type: 'file-write', position: at, config: { path: '../evil.txt', value: 'x' } }],
      ['start>f', 'f>end'], { cwd: dir });
    const escRun = await runWorkflow(escape, { runId: 'fw2' });
    assert.equal(escRun.nodes.f.status, 'failed');
    assert.match(escRun.nodes.f.error ?? '', /must be relative to the project folder/);
    assert.ok(!fs.existsSync(path.join(dir, '..', 'evil.txt')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const gitOk = spawnSync('git', ['--version']).status === 0;

test('git: read-only facts of the project folder; fails loudly in a non-repo', { skip: !gitOk && 'git is not installed' }, async () => {
  const dir = tmpdir();
  try {
    execSync('git init -q && git config user.email t@example.com && git config user.name t && git commit --allow-empty -q -m hello', { cwd: dir, stdio: 'pipe' });
    const op = (id: string, config: any) => flow([{ id, type: 'git', position: at, config }], ['start>' + id, id + '>end'], { cwd: dir });
    const statusRun = await runWorkflow(op('s', { op: 'status' }), { runId: 'g1' });
    assert.equal(statusRun.status, 'succeeded', statusRun.error ?? '');
    assert.equal(statusRun.nodes.s.outputs!.stdout !== undefined, true);
    const logRun = await runWorkflow(op('l', { op: 'log', count: 1 }), { runId: 'g2' });
    assert.equal(logRun.status, 'succeeded', logRun.error ?? '');
    assert.match(logRun.nodes.l.outputs!.text, /hello/);
    const branchRun = await runWorkflow(op('b', { op: 'branch' }), { runId: 'g3' });
    assert.equal(branchRun.status, 'succeeded', branchRun.error ?? '');
    assert.ok(branchRun.nodes.b.outputs!.text.length > 0);

    const diffStat = flow([
      { id: 'd', type: 'git', position: at, config: { op: 'diff-stat' } },
    ], ['start>d', 'd>end'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'f.txt'), 'a');
    execSync('git add f.txt && git config user.email t@example.com && git config user.name t && git commit -qm two', { cwd: dir, stdio: 'pipe' });
    fs.writeFileSync(path.join(dir, 'f.txt'), 'b');
    const diffRun = await runWorkflow(diffStat, { runId: 'g5' });
    assert.equal(diffRun.status, 'succeeded', diffRun.error ?? '');
    assert.match(diffRun.nodes.d.outputs!.text, /f\.txt/);

    const noneDir = tmpdir();
    try {
      const none = flow([{ id: 'x', type: 'git', position: at, config: { op: 'status' } }], ['start>x', 'x>end'], { cwd: noneDir });
      const noneRun = await runWorkflow(none, { runId: 'g4' });
      assert.equal(noneRun.nodes.x.status, 'failed');
    } finally { fs.rmSync(noneDir, { recursive: true, force: true }); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('json: nested dot-path outputs, fence toleration, and loud failures', async () => {
  const good = flow([
    echo('src', '{"meta":{"theme":"dark","nested":{"a":2}},"tags":["x","y"]}'),
    { id: 'j', type: 'json', position: at, config: { value: '{{input}}', keys: [{ name: 'theme', path: 'meta.theme' }, { name: 'n', path: 'meta.nested.a' }, { name: 'tags', path: 'tags' }] } },
  ], ['start>src', 'src>j', 'j>end']);
  assert.deepEqual(validate(good).issues, []);
  const run = await runWorkflow(good, { runId: 'j1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual([run.nodes.j.outputs!.theme, run.nodes.j.outputs!.n, run.nodes.j.outputs!.tags], ['dark', '2', '["x","y"]']);

  const fenced = flow([
    echo('src', '```json\n{"answer":42}\n```'),
    { id: 'j', type: 'json', position: at, config: { value: '{{input}}', keys: [{ name: 'answer', path: 'answer' }] } },
  ], ['start>src', 'src>j', 'j>end']);
  const fencedRun = await runWorkflow(fenced, { runId: 'j2' });
  assert.equal(fencedRun.nodes.j.outputs!.answer, '42');

  const missing = flow([
    echo('src', '{"a":1}'),
    { id: 'j', type: 'json', position: at, config: { value: '{{input}}', keys: [{ name: 'nope', path: 'missing.deep' }] } },
  ], ['start>src', 'src>j', 'j>end']);
  const missRun = await runWorkflow(missing, { runId: 'j3' });
  assert.equal(missRun.nodes.j.status, 'failed');
  assert.match(missRun.nodes.j.error ?? '', /json node: "nope" needs "missing.deep"/);

  const broken = flow([
    echo('src', 'not json at all'),
    { id: 'j', type: 'json', position: at, config: { value: '{{input}}', keys: [{ name: 'a', path: 'a' }] } },
  ], ['start>src', 'src>j', 'j>end']);
  const brokenRun = await runWorkflow(broken, { runId: 'j4' });
  assert.equal(brokenRun.nodes.j.status, 'failed');
  assert.match(brokenRun.nodes.j.error ?? '', /the value is not valid JSON/);
});

test('json: schema rejects duplicate key names and paths with array indices', async () => {
  const dup = flow([{ id: 'j', type: 'json', position: at, config: { value: '{"a":1}', keys: [{ name: 'x', path: 'a' }, { name: 'x', path: 'b' }] } }], ['start>j', 'j>end']);
  const issue = validate(dup).issues.map((i) => `${i.code}: ${i.message}`).join();
  assert.match(issue, /Output names must be unique/);
  const arrIdx = flow([{ id: 'j', type: 'json', position: at, config: { value: '{"a":[1]}', keys: [{ name: 'x', path: 'a[1]' }] } }], ['start>j', 'j>end']);
  assert.match(validate(arrIdx).issues.map((i) => i.message).join(), /keys may only contain/);
});

test('filter: keep/drop modes, regex and ignore-case matching', async () => {
  const keep = flow([
    echo('src', 'alpha\nbeta\ngamma'),
    { id: 'f', type: 'filter', position: at, config: { items: '{{input}}', pattern: 'b', match: 'contains', mode: 'keep', ignoreCase: true } },
  ], ['start>src', 'src>f', 'f>end']);
  assert.deepEqual(validate(keep).issues, []);
  const keepRun = await runWorkflow(keep, { runId: 'f1' });
  assert.equal(keepRun.status, 'succeeded');
  assert.deepEqual([keepRun.nodes.f.outputs!.text, keepRun.nodes.f.outputs!.count, keepRun.nodes.f.outputs!.total], ['beta', '1', '3']);

  const drop = flow([
    echo('src', 'alpha\nbeta\ngamma'),
    { id: 'f', type: 'filter', position: at, config: { items: '{{input}}', pattern: '^a', match: 'regex', mode: 'drop', ignoreCase: false } },
  ], ['start>src', 'src>f', 'f>end']);
  const dropRun = await runWorkflow(drop, { runId: 'f2' });
  assert.equal(dropRun.nodes.f.outputs!.text, 'beta\ngamma');
  assert.equal(dropRun.nodes.f.outputs!.count, '2');

  const bad = flow([
    echo('src', 'a\nb'),
    { id: 'f', type: 'filter', position: at, config: { items: '{{input}}', pattern: '(', match: 'regex', mode: 'keep' } },
  ], ['start>src', 'src>f', 'f>end']);
  const badIssues = validate(bad).issues.filter((i) => i.code === 'V33');
  assert.equal(badIssues.length, 1);
  assert.match(badIssues.map((i) => i.message).join(), /Invalid regular expression/);

  const sep = flow([
    echo('src', 'a, b , c'),
    { id: 'f', type: 'filter', position: at, config: { items: '{{input}}', separator: ',', pattern: 'b', match: 'contains', mode: 'keep' } },
  ], ['start>src', 'src>f', 'f>end']);
  const sepRun = await runWorkflow(sep, { runId: 'f4' });
  assert.equal(sepRun.nodes.f.outputs!.text, 'b');
});

test('replace: capture groups, literal mode, and loud failures', async () => {
  const group = flow([
    echo('src', 'hello world'),
    { id: 'r', type: 'replace', position: at, config: { value: '{{input}}', rules: [{ pattern: '(\\w+)', replacement: '[$1]', mode: 'regex' }] } },
  ], ['start>src', 'src>r', 'r>end']);
  assert.deepEqual(validate(group).issues, []);
  const groupRun = await runWorkflow(group, { runId: 'r1' });
  assert.equal(groupRun.nodes.r.outputs!.text, '[hello] [world]');
  assert.equal(groupRun.nodes.r.outputs!.replacements, '2');

  const literal = flow([
    echo('src', 'a.b and a.b'),
    { id: 'r', type: 'replace', position: at, config: { value: '{{input}}', rules: [{ pattern: 'a.b', replacement: 'X', mode: 'literal' }] } },
  ], ['start>src', 'src>r', 'r>end']);
  const litRun = await runWorkflow(literal, { runId: 'r2' });
  assert.equal(litRun.nodes.r.outputs!.text, 'X and X');
  assert.equal(litRun.nodes.r.outputs!.replacements, '2');

  const bad = flow([
    echo('src', 'x'),
    { id: 'r', type: 'replace', position: at, config: { value: '{{input}}', rules: [{ pattern: '(', replacement: '', mode: 'regex' }] } },
  ], ['start>src', 'src>r', 'r>end']);
  const badIssues = validate(bad).issues.filter((i) => i.code === 'V33');
  assert.equal(badIssues.length, 1);
  assert.match(badIssues.map((i) => i.message).join(), /Invalid regular expression/);
});

test('variable: a run var renders in later nodes; validate requires a declaration', async () => {
  const doc = flow([
    echo('src', 'draft'),
    { id: 'v', type: 'variable', position: at, config: { name: 'target', value: '{{input}}-x' } },
    echo('after', '{{vars.target}}'),
  ], ['start>src', 'src>v', 'v>after', 'after>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'v1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.v.outputs!.text, 'draft-x');
  assert.equal(run.nodes.after.outputs!.text, 'draft-x');

  const unknown = flow([echo('after', '{{vars.ghost}}')], ['start>after', 'after>end'], { runVars: { known: 'x' } });
  const issues = validate(unknown).issues.filter((i) => i.code === 'V44');
  assert.match(issues.map((i) => i.message).join(), /unknown variable/);
});

test('wait validation: exactly one of seconds or until is required', () => {
  for (const bad of [{ seconds: 5, until: '2030-01-01T00:00:00Z' }, {}]) {
    const doc = flow([{ id: 'w', type: 'wait', position: at, config: bad }], ['start>w', 'w>end']);
    assert.match(validate(doc).issues.map((i) => i.message).join(), /either seconds or an until timestamp/);
  }
});

// ── Review-fix coverage: rendered filter pattern, capped http body, $ENV url + query redaction,
//    symlink guards, reserved json output name, redirect following, replace semantics, var shadowing.

test('filter: the pattern is rendered like every other template field (a bare ref is not ignored)', async () => {
  const doc = flow([
    echo('src', 'apple\nbanana\ncherry'),
    { id: 'v', type: 'variable', position: at, config: { name: 'needle', value: 'nan' } },
    { id: 'f', type: 'filter', position: at, config: { items: '{{nodes.src.outputs.text}}', pattern: '{{vars.needle}}', match: 'contains' } },
  ], ['start>src', 'src>v', 'v>f', 'f>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'fx1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  // Before the fix the pattern stayed the literal "{{vars.needle}}" and matched nothing silently.
  assert.equal(run.nodes.f.outputs!.text, 'banana');
  assert.equal(run.nodes.f.outputs!.count, '1');
  assert.equal(run.nodes.f.inputs!.pattern, 'nan', 'the recorded pattern is the rendered one');
});

test('filter: a rendered pattern that becomes an invalid regex fails the node loudly', async () => {
  const doc = flow([
    echo('src', 'a\nb'),
    { id: 'v', type: 'variable', position: at, config: { name: 'bad', value: '(' } },
    { id: 'f', type: 'filter', position: at, config: { items: '{{nodes.src.outputs.text}}', pattern: '{{vars.bad}}', match: 'regex' } },
  ], ['start>src', 'src>v', 'v>f', 'f>end']);
  const run = await runWorkflow(doc, { runId: 'fx2' });
  assert.equal(run.nodes.f.status, 'failed');
  assert.match(run.nodes.f.error ?? '', /is not valid/);
});

test('http: a response over the cap fails the node instead of buffering it all', async () => {
  const server = http.createServer((_req, res) => {
    res.on('error', () => {}); // the client cancels mid-stream by design
    res.statusCode = 200;
    // No content-length: chunked framing, so the streaming count — not a declared header — is what trips.
    res.end(Buffer.alloc(HTTP_MAX_RESPONSE_BYTES + 4 * 1024 * 1024, 'x'));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = baseUrl(server);
    const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: `${base}/big` } }], ['start>h', 'h>end']);
    const run = await runWorkflow(doc, { runId: 'hbig' });
    assert.equal(run.nodes.h.status, 'failed');
    assert.match(run.nodes.h.error ?? '', new RegExp(`exceeds the ${HTTP_MAX_RESPONSE_BYTES}-byte cap`));
  } finally { server.closeAllConnections?.(); server.close(); }
});

test('http: a declared content-length over the cap fails before the body is read', async () => {
  const server = http.createServer((_req, res) => {
    res.on('error', () => {});
    res.statusCode = 200;
    res.setHeader('content-length', String(HTTP_MAX_RESPONSE_BYTES + 1));
    res.end('tiny'); // never fully sent; the declared length is what the node checks first
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = baseUrl(server);
    const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: `${base}/liar` } }], ['start>h', 'h>end']);
    const run = await runWorkflow(doc, { runId: 'hlie' });
    assert.equal(run.nodes.h.status, 'failed');
    assert.match(run.nodes.h.error ?? '', /exceeds the .*-byte cap \(content-length/);
  } finally { server.closeAllConnections?.(); server.close(); }
});

test('http: a $ENV url is read from the environment and the recorded url redacts the query', async () => {
  let seenUrl = '';
  const server = http.createServer((req, res) => { seenUrl = req.url ?? ''; res.statusCode = 200; res.end('ok'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = baseUrl(server);
  process.env.ORC_TEST_HTTP_URL = `${base}/api?token=supersecret`;
  try {
    const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: '$ORC_TEST_HTTP_URL' } }], ['start>h', 'h>end']);
    assert.deepEqual(validate(doc).issues, []);
    const run = await runWorkflow(doc, { runId: 'henv' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(seenUrl, '/api?token=supersecret', 'the request itself carries the full url');
    assert.equal(run.nodes.h.inputs!.url, `${base}/api?<redacted>`, 'the recorded url redacts the query');
    assert.ok(!JSON.stringify(run).includes('supersecret'), 'the query secret never reaches the run record');
  } finally { delete process.env.ORC_TEST_HTTP_URL; server.close(); }
});

test('http: a $ENV url that is not set fails the node naming the variable', async () => {
  const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: '$ORC_TEST_HTTP_ABSENT' } }], ['start>h', 'h>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'henv2' });
  assert.equal(run.status, 'failed');
  assert.match(run.nodes.h.error ?? '', /\$ORC_TEST_HTTP_ABSENT.*not set in the app's environment/);
});

// H2/FN1 regressions: the $ENV carrier exists so a URL that is itself a secret never reaches the run
// record — so neither the recorded inputs (userinfo included) nor undici's construction errors (which
// echo the full URL) may put the secret back in.

test('http: a credentials-bearing $ENV url redacts userinfo and query everywhere in the record', async () => {
  const server = http.createServer((_req, res) => res.end('ok'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = baseUrl(server);
  // undici refuses credentials in a URL outright — the request never leaves — but its construction
  // error echoes the full URL, and the recorded inputs must keep the redaction promise.
  process.env.ORC_TEST_HTTP_CREDS = `${base.replace('http://', 'http://usr:DEVSECRET1@')}/api?token=QS3CRET`;
  try {
    const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: '$ORC_TEST_HTTP_CREDS' } }], ['start>h', 'h>end']);
    assert.deepEqual(validate(doc).issues, []);
    const run = await runWorkflow(doc, { runId: 'hcreds' });
    assert.equal(run.nodes.h.status, 'failed');
    assert.equal(run.nodes.h.inputs!.url, `${base.replace('http://', 'http://<redacted>@')}/api?<redacted>`);
    assert.ok(!contains(run, 'DEVSECRET1'), 'the userinfo password never reaches the run record');
    assert.ok(!contains(run, 'QS3CRET'), 'the query secret never reaches the run record');
    assert.match(run.nodes.h.error ?? '', /includes credentials/);
  } finally { delete process.env.ORC_TEST_HTTP_CREDS; server.close(); }
});

test('http: an unparsable $ENV url fails without echoing the query secret into the record', async () => {
  process.env.ORC_TEST_HTTP_BADPORT = 'http://127.0.0.1:99999/x?token=QS3CRET';
  try {
    const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: '$ORC_TEST_HTTP_BADPORT' } }], ['start>h', 'h>end']);
    assert.deepEqual(validate(doc).issues, []);
    const run = await runWorkflow(doc, { runId: 'hbadport' });
    assert.equal(run.nodes.h.status, 'failed');
    assert.match(run.nodes.h.error ?? '', /Failed to parse URL from/);
    assert.ok(!contains(run, 'QS3CRET'), 'the parse error is scrubbed before it reaches the record');
    assert.equal(run.nodes.h.inputs!.url, 'http://127.0.0.1:99999/x?<redacted>');
  } finally { delete process.env.ORC_TEST_HTTP_BADPORT; }
});

test('http: a literal credentials-bearing url scrubs the node record; the snapshot keeps the authored doc by design', async () => {
  const server = http.createServer((_req, res) => res.end('ok'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = baseUrl(server);
  try {
    const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: `${base.replace('http://', 'http://usr:LITSECRET@')}/api?token=LITQS` } }], ['start>h', 'h>end']);
    const run = await runWorkflow(doc, { runId: 'hlitcreds' });
    assert.equal(run.nodes.h.status, 'failed');
    assert.ok(!contains(run.nodes.h, 'LITSECRET') && !contains(run.nodes.h, 'LITQS'),
      'node inputs and error are scrubbed for literal urls too');
    // The workflow document itself is provenance: the authored config (secrets and all) rides the
    // run snapshot by design — the $ENV carrier exists so authors can keep secrets out of it.
    assert.ok(contains(run, 'LITSECRET'), 'the authored config still rides the snapshot');
  } finally { server.close(); }
});

test('http: a redirect is followed and the final answer decides the node', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/start') { res.statusCode = 302; res.setHeader('location', '/final'); res.end(); return; }
    res.statusCode = 200; res.end('landed');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = baseUrl(server);
    const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: `${base}/start` } }], ['start>h', 'h>end']);
    const run = await runWorkflow(doc, { runId: 'hredir' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.h.outputs!.text, 'landed');
    assert.equal(run.nodes.h.outputs!.status, '200');
  } finally { server.close(); }
});

test('file-read: a symlink (file or ancestor folder) is refused, the real target untouched', async () => {
  const dir = tmpdir();
  const outside = tmpdir();
  try {
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP SECRET');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'link.txt'));
    fs.mkdirSync(path.join(outside, 'sub'));
    fs.symlinkSync(path.join(outside, 'sub'), path.join(dir, 'linkdir'));

    const direct = flow([{ id: 'f', type: 'file-read', position: at, config: { path: 'link.txt' } }], ['start>f', 'f>end'], { cwd: dir });
    const directRun = await runWorkflow(direct, { runId: 'sl1' });
    assert.equal(directRun.nodes.f.status, 'failed');
    assert.match(directRun.nodes.f.error ?? '', /passes through the symlink/);

    const ancestor = flow([{ id: 'f', type: 'file-read', position: at, config: { path: 'linkdir/secret.txt' } }], ['start>f', 'f>end'], { cwd: dir });
    const ancestorRun = await runWorkflow(ancestor, { runId: 'sl2' });
    assert.equal(ancestorRun.nodes.f.status, 'failed');
    assert.match(ancestorRun.nodes.f.error ?? '', /passes through the symlink/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});

test('file-write: a symlink target or ancestor is refused and nothing is written outside', async () => {
  const dir = tmpdir();
  const outside = tmpdir();
  try {
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP SECRET');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'link.txt'));
    fs.mkdirSync(path.join(outside, 'sub'));
    fs.symlinkSync(path.join(outside, 'sub'), path.join(dir, 'linkdir'));

    const target = flow([{ id: 'f', type: 'file-write', position: at, config: { path: 'link.txt', value: 'OVERWRITTEN' } }], ['start>f', 'f>end'], { cwd: dir });
    const targetRun = await runWorkflow(target, { runId: 'sw1' });
    assert.equal(targetRun.nodes.f.status, 'failed');
    assert.match(targetRun.nodes.f.error ?? '', /passes through the symlink/);
    assert.equal(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'TOP SECRET', 'the symlinked file is untouched');

    const ancestor = flow([{ id: 'f', type: 'file-write', position: at, config: { path: 'linkdir/new.txt', value: 'x' } }], ['start>f', 'f>end'], { cwd: dir });
    const ancestorRun = await runWorkflow(ancestor, { runId: 'sw2' });
    assert.equal(ancestorRun.nodes.f.status, 'failed');
    assert.ok(!fs.existsSync(path.join(outside, 'sub', 'new.txt')), 'nothing was written through the symlinked folder');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});

test('json: the output name "text" is reserved for the parsed value itself', () => {
  const doc = flow([{ id: 'j', type: 'json', position: at, config: { value: '{"a":"real"}', keys: [{ name: 'text', path: 'a' }] } }], ['start>j', 'j>end']);
  assert.match(validate(doc).issues.map((i) => i.message).join(), /"text" is reserved/);
});

test('replace: $& is the whole match and $$ a literal dollar, as documented', async () => {
  const doc = flow([
    echo('src', 'John Smith'),
    { id: 'r', type: 'replace', position: at, config: { value: '{{input}}', rules: [{ pattern: '(John) (Smith)', replacement: '$2 $1 ($&)', mode: 'regex' }] } },
  ], ['start>src', 'src>r', 'r>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'r5' });
  assert.equal(run.nodes.r.outputs!.text, 'Smith John (John Smith)');
  assert.equal(run.nodes.r.outputs!.replacements, '1');
});

test('variable: a run-scoped variable shadows a saved runVar of the same name', async () => {
  const doc = flow([
    { id: 'v', type: 'variable', position: at, config: { name: 'target', value: 'runtime' } },
    echo('after', '{{vars.target}}'),
  ], ['start>v', 'v>after', 'after>end'], { runVars: { target: 'saved' } });
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'v2' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.after.outputs!.text, 'runtime');
});

test('http: a GET with a body fails loudly (the platform refuses it before any request)', async () => {
  const doc = flow([{ id: 'h', type: 'http', position: at, config: { url: 'http://127.0.0.1:9/', method: 'GET', body: 'payload' } }], ['start>h', 'h>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'hgetbody' });
  assert.equal(run.nodes.h.status, 'failed');
  assert.match(run.nodes.h.error ?? '', /http request failed/);
});

test('the nine new node types chain into one succeeding run', { skip: !gitOk && 'git is not installed' }, async () => {
  const dir = tmpdir();
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ answer: 42, list: ['apple', 'banana', 'cherry'] }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    execSync('git init -q && git config user.email t@example.com && git config user.name t && git commit --allow-empty -q -m seed', { cwd: dir, stdio: 'pipe' });
    fs.writeFileSync(path.join(dir, 'seed.txt'), 'seeded');
    const base = baseUrl(server);
    const doc = flow([
      { id: 'h', type: 'http', position: at, config: { url: `${base}/data` } },
      { id: 'j', type: 'json', position: at, config: { value: '{{input}}', keys: [{ name: 'answer', path: 'answer' }, { name: 'list', path: 'list' }] } },
      { id: 'v', type: 'variable', position: at, config: { name: 'answer', value: '{{nodes.j.outputs.answer}}' } },
      { id: 'w', type: 'wait', position: at, config: { seconds: 1 } },
      { id: 'fr', type: 'file-read', position: at, config: { path: 'seed.txt' } },
      { id: 'fw', type: 'file-write', position: at, config: { path: 'nested/out.txt', value: 'answer={{vars.answer}} file={{nodes.fr.outputs.text}}' } },
      { id: 'g', type: 'git', position: at, config: { op: 'branch' } },
      { id: 'f', type: 'filter', position: at, config: { items: '{{nodes.j.outputs.list}}', pattern: 'ban', match: 'contains' } },
      { id: 'r', type: 'replace', position: at, config: { value: '{{input}}', rules: [{ pattern: 'ban', replacement: 'BAN', mode: 'literal' }] } },
      { id: 't', type: 'text', position: at, config: { template: 'answer={{vars.answer}} result={{input}}' } },
    ], ['start>h', 'h>j', 'j>v', 'v>w', 'w>fr', 'fr>fw', 'fw>g', 'g>f', 'f>r', 'r>t', 't>end'], { cwd: dir });
    assert.deepEqual(validate(doc).issues, []);
    const run = await runWorkflow(doc, { runId: 'chain1' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.j.outputs!.answer, '42');
    assert.equal(run.nodes.v.outputs!.text, '42');
    assert.equal(run.nodes.w.outputs!.waited, '1');
    assert.equal(run.nodes.fr.outputs!.text, 'seeded');
    assert.equal(fs.readFileSync(path.join(dir, 'nested', 'out.txt'), 'utf8'), 'answer=42 file=seeded');
    assert.ok(run.nodes.g.outputs!.text.length > 0, 'the branch name is present');
    assert.equal(run.nodes.f.outputs!.text, 'banana');
    assert.equal(run.nodes.r.outputs!.text, 'BANana');
    assert.equal(run.nodes.t.outputs!.text, 'answer=42 result=BANana');
  } finally { server.closeAllConnections?.(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
