import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('Modal non-scroll body leaves vertical padding to its content', () => {
  // The help dialog's sidebar border must reach the header and footer, so the
  // shared modal-body must not add top/bottom padding of its own.
  const modal = read('../src/renderer/components/Modal.tsx');
  const body = modal.match(/<div className="modal-body flex[\s\S]*?data-testid="modal-body">/);
  assert.ok(body, 'non-scroll modal-body not found');
  assert.doesNotMatch(body[0], /p[xy]-\d/);
});

test('WorkflowPickerDialog wrapper owns the body padding', () => {
  const picker = read('../src/renderer/components/WorkflowPickerDialog.tsx');
  assert.match(picker, /className="flex h-full min-h-0 flex-col px-6 py-5[^"]*"/);
});

test('HelpDialog documentation nav scrolls vertically only', () => {
  // overflow-y-auto alone computes overflow-x as auto, which surfaces a
  // horizontal scrollbar from the sub-menu translate; pin it to hidden.
  const help = read('../src/renderer/components/HelpDialog.tsx');
  const nav = help.match(/<nav aria-label="Documentation sections" className="([^"]*)"/);
  assert.ok(nav, 'documentation nav not found');
  assert.match(nav[1], /overflow-y-auto/);
  assert.match(nav[1], /overflow-x-hidden/);
});

test('HelpDialog aside and section own the vertical padding', () => {
  const help = read('../src/renderer/components/HelpDialog.tsx');
  const aside = help.match(/<aside\s+className="([^"]*)"/);
  assert.ok(aside, 'aside not found');
  assert.match(aside[1], /py-5/);
  const section = help.match(/<section aria-label="Help content" className="([^"]*)"/);
  assert.ok(section, 'content section not found');
  assert.match(section[1], /py-5/);
});

test('HelpDialog scroll containers reach the modal edges', () => {
  // The aside nav scrollbar must touch the border-r and the markdown scroller
  // must sit at the modal's right edge: neither column may carry right padding,
  // and content clearance lives inside the scrollers instead.
  const help = read('../src/renderer/components/HelpDialog.tsx');
  const aside = help.match(/<aside\s+className="([^"]*)"/);
  assert.ok(aside, 'aside not found');
  assert.match(aside[1], /pl-6/);
  assert.doesNotMatch(aside[1], /pr-\d/);
  const markdown = help.match(/<div ref=\{content\} className="([^"]*)"/);
  assert.ok(markdown, 'markdown scroller not found');
  assert.match(markdown[1], /overflow-y-auto/);
  assert.match(markdown[1], /pr-\d/);
});