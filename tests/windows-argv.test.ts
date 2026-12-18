import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_PROVIDERS } from '../src/core/schema.ts';
import { adapters, resolveProvider } from '../src/core/adapters.ts';

const config = { prompt: '', args: [], retries: 0 };
const build = (provider: string, prompt: string) =>
  adapters[provider as keyof typeof adapters].build(resolveProvider({ ...config, provider }, BUILTIN_PROVIDERS), prompt);

function withPlatform<T>(platform: NodeJS.Platform, run: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...descriptor, value: platform });
  try { return run(); } finally { Object.defineProperty(process, 'platform', descriptor); }
}

test('Windows moves an oversized prompt to stdin for CLIs that read a piped prompt', () => {
  const prompt = `Task\n${'x'.repeat(20_000)}`;
  withPlatform('win32', () => {
    for (const kind of ['claude', 'codex', 'pi', 'omp', 'opencode', 'freehand'] as const) {
      const invocation = build(kind, prompt);
      assert.equal(invocation.stdin, prompt, `${kind}: the prompt rides stdin`);
      assert.ok(!invocation.args.includes(prompt), `${kind}: argv no longer carries the prompt`);
    }
  });
});

test('Windows moves an oversized Freehand prompt to stdin via -p -', () => {
  const prompt = `Task\n${'x'.repeat(20_000)}`;
  withPlatform('win32', () => {
    const invocation = build('freehand', prompt);
    assert.equal(invocation.stdin, prompt, 'freehand: the prompt rides stdin');
    assert.ok(!invocation.args.includes(prompt), 'freehand: argv no longer carries the prompt');
    assert.deepEqual(invocation.args.slice(0, 3), ['-p', '-', '--json'], 'freehand: -p - reads the task from stdin');
  });
});

test('Windows keeps a prompt that fits within the command-line limit in argv', () => {
  withPlatform('win32', () => {
    const invocation = build('claude', 'Full task');
    assert.deepEqual(invocation.args, ['-p', 'Full task', '--output-format', 'stream-json', '--verbose', '--settings', '{"disableAllHooks":true}', '--disable-slash-commands', '--model', 'opus']);
    assert.equal(invocation.stdin, undefined);
  });
});

test('Windows moves an oversized Hermes prompt to stdin via --query-file -', () => {
  const prompt = `Task\n${'x'.repeat(20_000)}`;
  withPlatform('win32', () => {
    const invocation = build('hermes', prompt);
    assert.equal(invocation.stdin, prompt, 'hermes: the prompt rides stdin');
    assert.ok(!invocation.args.includes(prompt), 'hermes: argv no longer carries the prompt');
    assert.ok(!invocation.args.includes('-q'), 'hermes: -q is replaced, not left dangling');
    const queryFile = invocation.args.indexOf('--query-file');
    assert.equal(invocation.args[queryFile + 1], '-', 'hermes: --query-file reads stdin');
  });
});

test('Windows keeps a Hermes prompt that fits in -q argv', () => {
  withPlatform('win32', () => {
    const invocation = build('hermes', 'Full task');
    assert.ok(invocation.args.includes('-q') && invocation.args.includes('Full task'));
    assert.equal(invocation.stdin, undefined);
  });
});

test('Windows leaves an oversized Hermes prompt in argv when the template has no -q before it', () => {
  const prompt = `Task\n${'x'.repeat(20_000)}`;
  const hermes = BUILTIN_PROVIDERS.find((p) => p.kind === 'hermes')!;
  const customized = {
    ...hermes,
    invocation: { args: ['chat', '--ask', '{{prompt}}'] },
  };
  withPlatform('win32', () => {
    const invocation = adapters.hermes.build(resolveProvider({ ...config, provider: 'hermes' }, [customized]), prompt);
    assert.ok(invocation.args.includes(prompt), 'no -q to swap: falls back to argv rather than guessing a stdin convention');
    assert.equal(invocation.stdin, undefined);
  });
});

test('other platforms keep the prompt in argv regardless of size', () => {
  const prompt = `Task\n${'x'.repeat(20_000)}`;
  withPlatform('linux', () => {
    const invocation = build('claude', prompt);
    assert.ok(invocation.args.includes(prompt));
    assert.equal(invocation.stdin, undefined);
  });
});
