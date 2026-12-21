import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const main = fs.readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');

test('the app menu leaves undo and redo to the canvas hotkeys', () => {
  // The editMenu role carries undo (⌘Z) and redo (⇧⌘Z) as native menu key
  // equivalents, which macOS consumes before the keydown reaches the renderer.
  // The Edit menu is therefore built explicitly: clipboard commands stay, the
  // undo/redo roles go, and ⌘Z/⌘Y belong to the canvas history.
  assert.doesNotMatch(main, /role: 'editMenu'/);
  assert.match(main, /label: 'Edit', submenu: \[/);
  for (const role of ['cut', 'copy', 'paste', 'delete', 'selectAll']) {
    assert.match(main, new RegExp(`role: '${role}'`));
  }
  assert.match(main, /role: 'startSpeaking'/, 'the macOS Speech submenu is preserved');
  assert.match(main, /role: 'stopSpeaking'/, 'the Speech submenu carries stop too');
  assert.doesNotMatch(main, /role: 'undo'/);
  assert.doesNotMatch(main, /role: 'redo'/);
});