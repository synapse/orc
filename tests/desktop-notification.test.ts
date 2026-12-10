import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appleScriptNotification } from '../src/main/desktop-notification.ts';

test('builds a display-notification script with title and body', () => {
  assert.equal(
    appleScriptNotification('Orc', 'Run finished'),
    'display notification "Run finished" with title "Orc"',
  );
});

test('escapes quotes and backslashes so the script stays one string literal', () => {
  assert.equal(
    appleScriptNotification('a "quoted" title', 'path C:\\tmp\\x'),
    'display notification "path C:\\\\tmp\\\\x" with title "a \\"quoted\\" title"',
  );
});

test('collapses line breaks (a notification body is single-line)', () => {
  assert.equal(
    appleScriptNotification('Orc', 'line one\nline two\r\nline three'),
    'display notification "line one line two line three" with title "Orc"',
  );
});
