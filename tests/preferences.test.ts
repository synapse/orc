import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/core/store.ts';
import { DEFAULT_COMPANION_PREFERENCES, DEFAULT_INTERFACE_PREFERENCES, normalizeInterfacePreferences } from '../src/core/preferences.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-preferences-'));

test('automatic updates default on and persist when disabled', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    assert.deepEqual(store.getPreferences(), { autoUpdate: true, interface: DEFAULT_INTERFACE_PREFERENCES, companion: DEFAULT_COMPANION_PREFERENCES });
    assert.deepEqual(store.savePreferences({ autoUpdate: false }), { autoUpdate: false, interface: DEFAULT_INTERFACE_PREFERENCES, companion: DEFAULT_COMPANION_PREFERENCES });
    assert.deepEqual(createStore(dir).getPreferences(), { autoUpdate: false, interface: DEFAULT_INTERFACE_PREFERENCES, companion: DEFAULT_COMPANION_PREFERENCES });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a corrupt preferences file falls back to defaults instead of crashing startup', () => {
  const dir = tmp();
  try {
    createStore(dir);
    fs.writeFileSync(path.join(dir, 'preferences.json'), 'not json');
    assert.deepEqual(createStore(dir).getPreferences(), { autoUpdate: true, interface: DEFAULT_INTERFACE_PREFERENCES, companion: DEFAULT_COMPANION_PREFERENCES });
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
    assert.deepEqual(createStore(dir).getPreferences(), { autoUpdate: true, interface: DEFAULT_INTERFACE_PREFERENCES, companion: DEFAULT_COMPANION_PREFERENCES });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('normalizeInterfacePreferences falls back per field and preserves valid fields', () => {
  assert.deepEqual(normalizeInterfacePreferences({}), DEFAULT_INTERFACE_PREFERENCES);
  assert.deepEqual(normalizeInterfacePreferences(null), DEFAULT_INTERFACE_PREFERENCES);
  assert.deepEqual(normalizeInterfacePreferences(undefined), DEFAULT_INTERFACE_PREFERENCES);
  assert.deepEqual(normalizeInterfacePreferences('nope'), DEFAULT_INTERFACE_PREFERENCES);
  const mixed = normalizeInterfacePreferences({ edgeType: 'diagonal', showBackground: false, showMinimap: 'yes', preventNodeCollision: true });
  assert.equal(mixed.edgeType, 'smoothstep');
  assert.equal(mixed.showBackground, false);
  assert.equal(mixed.showMinimap, true);
  assert.equal(mixed.preventNodeCollision, true);
  assert.equal(mixed.animateRunEdges, false);
  assert.equal(mixed.showControls, true);
  assert.equal(mixed.focusRunningNode, false);
  assert.equal(normalizeInterfacePreferences({ focusRunningNode: true }).focusRunningNode, true);
  assert.equal(normalizeInterfacePreferences({ focusRunningNode: 'yes' }).focusRunningNode, false);
  for (const edgeType of ['default', 'straight', 'step', 'smoothstep'] as const) {
    assert.equal(normalizeInterfacePreferences({ edgeType }).edgeType, edgeType);
  }
});

test('interface preferences persist and a partial interface patch merges one level', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    const next = store.savePreferences({ interface: { edgeType: 'straight', animateRunEdges: true } });
    assert.deepEqual(next.interface, { ...DEFAULT_INTERFACE_PREFERENCES, edgeType: 'straight', animateRunEdges: true });
    assert.equal(next.autoUpdate, true);
    const reopened = createStore(dir).getPreferences();
    assert.equal(reopened.interface.edgeType, 'straight');
    assert.equal(reopened.interface.animateRunEdges, true);
    assert.equal(reopened.interface.showBackground, true);
    // A second partial patch preserves the first patch's fields.
    const again = createStore(dir).savePreferences({ interface: { showControls: false } });
    assert.equal(again.interface.edgeType, 'straight');
    assert.equal(again.interface.showControls, false);
    const follow = store.savePreferences({ interface: { focusRunningNode: true } });
    assert.equal(follow.interface.focusRunningNode, true);
    assert.equal(follow.interface.showControls, false, 'follow patch preserves earlier interface fields');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a stored bad interface resets only the interface instead of discarding the whole preferences file', () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, 'preferences.json'), JSON.stringify({ autoUpdate: false, windowBounds: { x: 1, y: 2, width: 800, height: 600, maximized: false }, interface: { edgeType: 'bogus', showBackground: false } }));
    const prefs = createStore(dir).getPreferences();
    assert.equal(prefs.autoUpdate, false);
    assert.equal(prefs.windowBounds?.width, 800);
    assert.deepEqual(prefs.interface, { ...DEFAULT_INTERFACE_PREFERENCES, showBackground: false });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('savePreferences rejects a bad interface edgeType without writing', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    store.savePreferences({ interface: { edgeType: 'straight' } });
    const before = fs.readFileSync(path.join(dir, 'preferences.json'), 'utf8');
    assert.throws(() => store.savePreferences({ interface: { edgeType: 'diagonal' } as never }));
    assert.throws(() => store.savePreferences({ interface: { showBackground: 'yes' } as never }));
    assert.equal(fs.readFileSync(path.join(dir, 'preferences.json'), 'utf8'), before);
    assert.equal(createStore(dir).getPreferences().interface.edgeType, 'straight');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
