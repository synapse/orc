import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the title bar shows Restart to update before running workflows', () => {
  const header = read('../src/renderer/components/AppHeader.tsx');
  const button = read('../src/renderer/components/UpdateButton.tsx');
  assert.match(header, /<UpdateButton\s*\/>/);
  assert.ok(header.indexOf('<UpdateButton') < header.indexOf('<RunningWorkflows'));
  assert.match(button, /state\.status !== 'ready'/);
  assert.match(button, /Restart to update/);
  assert.match(button, /action\('install'\)/);
});

test('the header button disappears when no update is ready', () => {
  const button = read('../src/renderer/components/UpdateButton.tsx');
  assert.match(button, /return null/);
  assert.match(button, /status === 'installing'/);
});
