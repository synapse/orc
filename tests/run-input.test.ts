import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The run-input control is renderer UI that only works inside the app; the behavioral proof is
// the smoke sweep (e2e/workflows.e2e.ts clicks Browse and asserts the picked contents and path
// reach the run). These pins keep the wiring honest: one shared control, both hosts using it,
// and the IPC paths complete.
const read = (p: string) => fs.readFileSync(path.join(import.meta.dirname, '..', p), 'utf8');
const runInput = read('src/renderer/components/RunInput.tsx');
const runDialog = read('src/renderer/components/RunDialog.tsx');
const automationEditor = read('src/renderer/components/automations/AutomationEditor.tsx');
const main = read('src/main/main.ts');
const preload = read('src/main/preload.cjs');
const api = read('src/renderer/api.ts');
const nodeFields = read('src/renderer/components/NodeFields.tsx');

test('run inputs render one shared control: textareas for asks and file reads, a path input for file paths', () => {
  assert.match(runInput, /ask\.kind === 'filePath'/, 'the tag kind decides the control');
  assert.match(runInput, /ask\.kind === 'fileRead'/);
  assert.match(runInput, /orc\.pickFile\(\)/, 'Browse picks through the main-process dialog');
  assert.match(runInput, /orc\.pickFileRead\(\)/, 'Browse reads the picked file through the main-process dialog');
  assert.match(runInput, /data-testid="file-path"/);
  assert.match(runInput, /testId="pick-file-button"/);
  assert.match(runInput, /data-testid="file-read-content"/);
  assert.match(runInput, /testId="pick-file-read-button"/);
  assert.match(runInput, /typeof orc\.pickFile === 'function'/, 'a mixed build fails legibly instead of throwing');
  assert.match(runInput, /typeof orc\.pickFileRead === 'function'/);
});

test('every run-input host uses the shared control', () => {
  assert.match(runDialog, /import \{ RunInput \} from '\.\/RunInput\.tsx'/);
  assert.match(runDialog, /<RunInput/);
  assert.match(automationEditor, /import \{ RunInput \} from '\.\.\/RunInput\.tsx'/);
  assert.match(automationEditor, /<RunInput/);
});

test('the file picker IPC paths are complete: main handlers, preload bridges, typed API', () => {
  assert.match(main, /handle\('dialog:file'/, 'main owns the native open dialog');
  assert.match(main, /properties: \['openFile'\]/);
  assert.match(main, /handle\('dialog:fileRead'/, 'main also reads the picked file for {{fileRead}}');
  assert.match(main, /extensions: FILE_READ_EXTENSIONS/, 'the picker filters to Markdown and text');
  assert.match(preload, /pickFile: invoke\('dialog:file'\)/);
  assert.match(preload, /pickFileRead: invoke\('dialog:fileRead'\)/);
  assert.match(api, /pickFile\(\): Promise<string \| null>;/);
  assert.match(api, /pickFileRead\(\): Promise<string \| null>;/);
});

test('Browse never wipes an answer silently: no-op cancels, confirmed overwrites, named buttons, legible errors', () => {
  assert.match(runInput, /useConfirm\(\)/, 'overwriting a non-empty answer asks first');
  assert.match(runInput, /if \(!picked\) return;/, 'a canceled or empty pick changes nothing');
  assert.match(runInput, /if \(!contents && value\) return;/, 'an empty file pick does not wipe edited text');
  assert.match(runInput, /ipcMessage\(e\)/, 'the RPC envelope is stripped from picker errors');
  assert.equal(runInput.match(/label=\{`Browse for/g)?.length, 2, 'each Browse button names its input for screen readers');
  assert.match(runInput, /disabled=\{disabled \|\| picking\}/, 'the answer control is disabled while a pick is in flight');
});

test('a kind swap under one title cannot be re-labelled by re-saving the automation', () => {
  assert.match(automationEditor, /keptAnswersForKinds\(automation\?\.answers/, 'the editor drops kind-mismatched saved answers on open');
  assert.match(automationEditor, /cleared: the workflow now asks for a different kind of input/, 'the user is told to re-answer');
});

test('fresh runs normalize and refuse {{filePath}} answers that name no existing file; retries keep the recorded answers', () => {
  assert.match(main, /if \(!options\.retry\)/, 'run-start validation skips retries, which replay the original inputs');
  assert.match(
    main,
    /runInputs\[key\] = resolveRunInput\('filePath', runInputs\[key\] \?\? '', filled\.cwd \?\? process\.cwd\(\)\)/,
    'the guard normalizes answers exactly like the CLI and the sub-workflow input, and stores the resolved path back',
  );
});

test('the prompt token palette offers the file inputs alongside {{ask}}', () => {
  assert.match(nodeFields, /'\{\{fileRead:Spec\}\}'/, 'the Start palette offers a file read');
  assert.match(nodeFields, /'\{\{filePath:Notes\}\}'/, 'the Start palette offers a file path');
});