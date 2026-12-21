import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTypingTarget } from '../src/renderer/utils/typing-target.ts';

test('text fields keep their own undo: inputs, textareas, and editable divs are typing targets', () => {
  assert.equal(isTypingTarget({ tagName: 'INPUT', isContentEditable: false }), true);
  assert.equal(isTypingTarget({ tagName: 'TEXTAREA', isContentEditable: false }), true);
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
});

test('everything else is not a typing target', () => {
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: false }), false);
  assert.equal(isTypingTarget({ tagName: 'BUTTON', isContentEditable: false }), false);
  assert.equal(isTypingTarget(null), false, 'no focus means no field');
});