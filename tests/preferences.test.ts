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

test('window bounds persist across restarts and survive alongside autoUpdate', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    assert.equal(store.getPreferences().windowBounds, undefined, 'absent until first save');
    const bounds = { x: 100, y: 50, width: 1600, height: 1000, maximized: true };
    assert.deepEqual(store.savePreferences({ windowBounds: bounds }).windowBounds, bounds);
    assert.deepEqual(createStore(dir).getPreferences().windowBounds, bounds);
    // A later autoUpdate toggle must not drop the stored geometry.
    assert.equal(createStore(dir).savePreferences({ autoUpdate: false }).windowBounds?.width, 1600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('malformed stored window bounds fall back to defaults instead of crashing', () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, 'preferences.json'), JSON.stringify({ autoUpdate: true, windowBounds: { width: 'big' } }));
    assert.deepEqual(createStore(dir).getPreferences(), { autoUpdate: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
