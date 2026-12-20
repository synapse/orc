import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdapterKinds } from '../src/core/schema.ts';
import { PROVIDER_HOMEPAGES, providerHomepage } from '../src/renderer/components/providers/homepages.ts';

const EXPECTED: Record<string, string> = {
  claude: 'https://code.claude.com',
  codex: 'https://developers.openai.com/codex/',
  pi: 'https://pi.dev',
  omp: 'https://github.com/can1357/oh-my-pi',
  hermes: 'https://hermesagent.com',
  opencode: 'https://opencode.ai',
  freehand: 'https://github.com/microsoft/FreeHand',
};

test('providerHomepage returns the verified home page for every built-in kind', () => {
  for (const [kind, url] of Object.entries(EXPECTED)) {
    assert.equal(providerHomepage(kind as typeof AdapterKinds[number]), url, kind);
  }
});

test('providerHomepage returns undefined for custom providers', () => {
  assert.equal(providerHomepage('custom'), undefined);
  assert.equal('custom' in PROVIDER_HOMEPAGES, false);
});

test('providerHomepage covers exactly the non-custom AdapterKinds with https URLs', () => {
  assert.deepEqual(
    Object.keys(PROVIDER_HOMEPAGES).sort(),
    AdapterKinds.filter((kind) => kind !== 'custom').sort(),
  );
  for (const url of Object.values(PROVIDER_HOMEPAGES)) {
    assert.equal(new URL(url).protocol, 'https:', url);
  }
});

test('providerHomepage is stable across repeated calls', () => {
  for (const kind of AdapterKinds) {
    assert.deepEqual(providerHomepage(kind), providerHomepage(kind), kind);
  }
});
