import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');

test('the app menu capitalizes the About and Quit labels', () => {
  assert.match(source, /role: 'about', label: 'About Orc'/, 'About shows the capitalized app name');
  assert.match(source, /role: 'quit', label: 'Quit Orc'/, 'Quit shows the capitalized app name');
});
