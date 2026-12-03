import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/core/store.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-preferences-'));

test('automatic updates default on and persist when disabled', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    assert.deepEqual(store.getPreferences(), { autoUpdate: true });
    assert.deepEqual(store.savePreferences({ autoUpdate: false }), { autoUpdate: false });
    assert.deepEqual(createStore(dir).getPreferences(), { autoUpdate: false });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a corrupt preferences file falls back to defaults instead of crashing startup', () => {
  const dir = tmp();
  try {
    createStore(dir);
    fs.writeFileSync(path.join(dir, 'preferences.json'), 'not json');
    assert.deepEqual(createStore(dir).getPreferences(), { autoUpdate: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
