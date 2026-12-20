import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('collapsible chevron indicators key off the trigger attribute Base UI actually sets', () => {
  // Base UI's Collapsible.Trigger exposes data-panel-open (data-open lives on the Root),
  // so `group-data-open:` on a trigger-grouped chevron never matches.
  const triggerFiles = [
    '../src/renderer/components/LiveOutput.tsx',
    '../src/renderer/components/NodeOutput.tsx',
    '../src/renderer/components/skills/SkillEditor.tsx',
    '../src/renderer/components/NodeFields.tsx',
  ];
  for (const file of triggerFiles) {
    const source = read(file);
    assert.doesNotMatch(source, /group-data-open:/, `${file} must not use the non-matching group-data-open:`);
    assert.match(source, /group-data-panel-open:rotate-180/, `${file} rotates the chevron on panel-open`);
  }
});

test('the dialog close button carries no data-popup-open styling the primitive never sets', () => {
  // data-popup-open is only exposed by Base UI's Dialog.Trigger, not Dialog.Close.
  const dialog = read('../src/renderer/components/ui/dialog.tsx');
  assert.doesNotMatch(dialog, /data-popup-open:/, 'no inert data-popup-open: classes on the close button');
});

test('the app-shortcut dialog guard and e2e smoke selectors use Base UI presence attributes', () => {
  // Base UI popups set `data-open`, never Radix's `data-state="open"`; the hook's
  // guard and the Electron smoke harness must use the attribute that is actually set.
  const hook = read('../src/renderer/hooks/useAppShortcuts.ts');
  assert.match(hook, /DIALOG_SELECTOR = '\[role="dialog"\]\[data-open\], \[role="alertdialog"\]\[data-open\]'/, 'shortcut guard keys off data-open');
  assert.doesNotMatch(hook, /data-state/, 'no stale data-state in the shortcut guard');
  for (const file of [
    'workspace.e2e.ts', 'viewport.e2e.ts', 'approval.e2e.ts', 'help.e2e.ts', 'utils.ts',
    'hotkeys.e2e.ts', 'library.e2e.ts', 'projects.e2e.ts', 'inspector.e2e.ts',
    'canvas.e2e.ts', 'workflows.e2e.ts', 'skills.e2e.ts', 'community.e2e.ts',
    'preferences.e2e.ts', 'ports.e2e.ts', 'runs.e2e.ts',
  ]) {
    const source = read(`../e2e/${file}`);
    assert.doesNotMatch(source, /\[data-state="(?:open|active|checked)"\]/, `${file} must not wait on Radix data-state`);
  }
});

test('label and command styling keys off the attribute shape each library renders', () => {
  // Base UI renders `data-disabled` as a bare presence attribute, so the label uses
  // presence variants. cmdk stringifies its booleans instead (`data-disabled="false"`
  // is rendered too), so only value-equality selectors can match cmdk items.
  const label = read('../src/renderer/components/ui/label.tsx');
  assert.match(label, /group-data-disabled:/, 'label dims under a disabled group');
  assert.doesNotMatch(label, /data-\[disabled=true\]/, 'no value-equality disabled selector on the label');
  const command = read('../src/renderer/components/ui/command.tsx');
  assert.match(command, /data-\[disabled=true\]:pointer-events-none/, 'command item disables on the stringified boolean');
  assert.match(command, /data-\[selected=true\]:bg-accent/, 'command item highlights on the stringified boolean');
  assert.doesNotMatch(command, /data-disabled:/, 'no presence variant that cmdk matches even when false');
});

test('AppSelect passes items so Base UI resolves the selected label on the closed trigger', () => {
  // Without `items`, Base UI's Select.Value falls back to the placeholder instead of
  // the selected option's label; the empty-value sentinel must match the item values.
  const form = read('../src/renderer/form.tsx');
  assert.match(
    form,
    /items=\{options\.map\(\(option\) => \(\{ value: option\.value \|\| EMPTY_VALUE, label: option\.label \}\)\)\}/,
    'select options are passed as value/label items with the empty sentinel',
  );
});
