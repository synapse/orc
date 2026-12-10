import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

// The CLI collects run-input answers on a TTY, so the tests fake `isTTY` on a wrapper that hands
// over to cli.ts, and pipe the answers in. tsx runs the child the same way `npm test` runs the
// suite — Node 20 has no native TypeScript support (see scripts/run-tests.mjs).
const require = createRequire(import.meta.url);
const tsxCli = path.join(path.dirname(require.resolve('tsx/package.json')), 'dist', 'cli.mjs');
const cli = path.join(import.meta.dirname, '..', 'src', 'cli.ts');

/** A script node that writes its filled arguments to a capture file, so the test can read them back. */
const workflow = (cwd: string, capture: string) => JSON.stringify({
  schemaVersion: 1, id: 'cli-inputs', name: 'CLI inputs probe', cwd,
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: { inputs: {} } },
    { id: 'a', type: 'script', position: { x: 0, y: 0 }, config: { command: process.execPath, args: ['-e', "require('fs').writeFileSync(process.argv[1], process.argv[2])", capture, 'spec={{fileRead:Spec}}|note={{filePath:Note}}'] } },
    { id: 'end', type: 'end', position: { x: 0, y: 0 } },
  ],
  edges: [
    { id: 'e0', source: 'start', target: 'a' },
    { id: 'e1', source: 'a', target: 'end' },
  ],
});

function runCli(dir: string, wf: string, answers: string): Promise<{ code: number; output: string }> {
  const wrapper = path.join(dir, 'fake-tty.mjs');
  fs.writeFileSync(wrapper, [
    '// Fake a TTY so the CLI answer loop reads piped stdin, then hand over to cli.ts.',
    "import { pathToFileURL } from 'node:url';",
    "Object.defineProperty(process.stdin, 'isTTY', { value: true });",
    'const cli = process.env.ORC_TEST_CLI;',
    'process.argv = [process.argv[0], cli, process.env.ORC_TEST_WF];',
    'await import(pathToFileURL(cli).href);',
  ].join('\n'));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [tsxCli, wrapper], { cwd: dir, env: { ...process.env, ORC_TEST_CLI: cli, ORC_TEST_WF: wf } });
    let output = '';
    child.stdout.on('data', (d: Buffer) => { output += d; });
    child.stderr.on('data', (d: Buffer) => { output += d; });
    child.stdin.end(answers);
    child.on('close', (code) => resolve({ code: code ?? -1, output }));
  });
}

test('the CLI reads a typed {{fileRead}} answer as a path and treats a blank answer as no answer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-cli-'));
  try {
    const spec = path.join(dir, 'spec.md');
    fs.writeFileSync(spec, 'CLI CONTENTS {{not.a.ref}}');
    const capture = path.join(dir, 'capture.txt');
    const wf = path.join(dir, 'wf.json');
    fs.writeFileSync(wf, workflow(dir, capture));
    // The relative path resolves against the workflow cwd; {{...}} inside the file stays literal data.
    const good = await runCli(dir, wf, `./spec.md\n.\n${spec}\n.\n`);
    assert.equal(good.code, 0, good.output);
    assert.match(good.output, /run succeeded/);
    assert.equal(fs.readFileSync(capture, 'utf8'), `spec=CLI CONTENTS {{not.a.ref}}|note=${spec}`);
    // A blank answer is "no answer" — the same '' the GUI substitutes for an untouched field.
    fs.rmSync(capture);
    const blank = await runCli(dir, wf, '.\n.\n.\n.\n');
    assert.equal(blank.code, 0, blank.output);
    assert.equal(fs.readFileSync(capture, 'utf8'), 'spec=|note=');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the CLI refuses a {{filePath}} answer that names nothing, with a legible error and exit 2', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-cli-'));
  try {
    const spec = path.join(dir, 'spec.md');
    fs.writeFileSync(spec, 'CLI CONTENTS');
    const capture = path.join(dir, 'capture.txt');
    const wf = path.join(dir, 'wf.json');
    fs.writeFileSync(wf, workflow(dir, capture));
    const bad = await runCli(dir, wf, './spec.md\n.\nmissing.md\n.\n');
    assert.equal(bad.code, 2, bad.output);
    assert.match(bad.output, /✗ Note: "missing\.md" does not exist/);
    assert.equal(fs.existsSync(capture), false, 'the run never starts');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});