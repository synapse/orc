import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdapterKinds, BUILTIN_PROVIDERS } from '../src/core/schema.ts';
import { KIND_LABEL } from '../src/renderer/components/providers/labels.ts';
import { PROVIDER_HOMEPAGES } from '../src/renderer/components/providers/homepages.ts';
import { KIND_ICON } from '../src/renderer/components/providers/ProviderIcon.tsx';
import { readFileSync } from 'node:fs';

test('kind labels are the built-in provider names from providers.json', () => {
  for (const kind of AdapterKinds) {
    const builtin = BUILTIN_PROVIDERS.find((p) => p.kind === kind);
    assert.ok(builtin, `providers.json defines ${kind}`);
    assert.equal(KIND_LABEL[kind], builtin.name, `${kind} shows the JSON name`);
  }
  assert.equal(KIND_LABEL.custom, 'Custom CLI');
});

test('kind home pages are the built-in provider homepages from providers.json', () => {
  for (const kind of AdapterKinds) {
    const homepage = BUILTIN_PROVIDERS.find((p) => p.kind === kind)?.homepage;
    assert.equal(PROVIDER_HOMEPAGES[kind], homepage, `${kind} shows the JSON home page`);
  }
  assert.equal(PROVIDER_HOMEPAGES.custom, undefined, 'custom CLIs have no home page');
  assert.equal(PROVIDER_HOMEPAGES.claude, 'https://code.claude.com');
});

test('kind icons are the built-in provider icons from providers.json and exist in the icon set', () => {
  const iconSource = readFileSync(new URL('../src/renderer/components/Icon.tsx', import.meta.url), 'utf8');
  for (const kind of AdapterKinds) {
    const icon = BUILTIN_PROVIDERS.find((p) => p.kind === kind)?.icon;
    assert.ok(icon, `providers.json defines an icon for ${kind}`);
    assert.ok(KIND_ICON[kind] === icon, `${kind} shows the JSON icon`);
    assert.match(iconSource, new RegExp(`(^|[ ,{])'?${icon}'?: `), `${icon} is a known icon name`);
  }
  assert.equal(KIND_ICON.custom, 'terminal');
});
