import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

// The node inspector's skill picker is a filterable combobox (Popover + Command), not a
// plain dropdown: the user can type to narrow the skill list before attaching.

const attachments = read('../src/renderer/components/skills/SkillAttachments.tsx');
const command = read('../src/renderer/components/ui/command.tsx');

test('the attach-skill picker is a combobox: a popover trigger opens a Command list', () => {
  assert.match(attachments, /<Popover open=\{pickerOpen\} onOpenChange=\{setPickerOpen\}>/);
  assert.match(attachments, /aria-label="Attach skill"/, 'the trigger keeps the attach-skill label');
  assert.match(attachments, /disabled=\{referenceOnly\}/, 'reference-only nodes cannot attach');
  assert.match(attachments, /<Command filter=\{\(value, search\) => skillCommandFilter\(available, value, search\)\}>/, 'the list filters through the pure matcher');
});

test('the combobox contains a search input, an empty state, and grouped items', () => {
  assert.match(attachments, /<CommandInput placeholder="Search skills…"/);
  assert.match(attachments, /<CommandEmpty>/);
  const group = attachments.match(/<CommandGroup>[\s\S]*?<\/CommandGroup>/);
  assert.ok(group, 'items live inside a CommandGroup');
  assert.match(group![0], /<CommandItem[^>]*value=\{skill\.id\}/);
  assert.match(group![0], /onSelect=\{\(\) => attach\(skill\.id\)\}/, 'selecting an item attaches the skill');
});

test('the old dropdown Select is gone from the attach-skill field', () => {
  assert.doesNotMatch(attachments, /components\/ui\/select/);
  assert.doesNotMatch(attachments, /<Select[\s>]/);
});

test('only attachable skills are offered and the trigger is the shared outline Button', () => {
  assert.match(attachments, /<PopoverTrigger asChild>/, 'the popover delegates its trigger rendering to the Button');
  assert.match(attachments, /<Button\s+variant="outline"/, 'the trigger reuses the design-system button instead of inlining its tokens');
  assert.match(attachments, /const available = skills\.filter\(\(skill\) => !ids\.includes\(skill\.id\)\);/);
  assert.match(attachments, /data-testid="attach-skill-trigger"/);
  assert.match(attachments, /data-testid="attach-skill-option"/);
  assert.match(attachments, /w-\(--radix-popover-trigger-width\)/, 'the popup matches the trigger width');
});

test('the command component ships the registry primitives the combobox needs', () => {
  for (const name of ['CommandInput', 'CommandList', 'CommandEmpty', 'CommandGroup', 'CommandItem']) {
    assert.ok(command.includes(`function ${name}(`), `${name} is defined`);
  }
  assert.match(command, /from "cmdk"/);
});