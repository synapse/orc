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

test('run inputs render one shared control: a textarea for asks, the same path input for both file kinds', () => {
  assert.match(runInput, /ask\.kind === 'filePath' \|\| ask\.kind === 'fileRead'/, 'both file kinds share the path control');
  assert.match(runInput, /orc\.pickFile\(\)/, 'Browse picks through the main-process dialog');
  assert.match(runInput, /orc\.pickFileRead\(\)/, 'Browse picks a Markdown or text file through the main-process dialog');
  assert.match(runInput, /data-testid="file-path"/, 'a {{fileRead}} answer shows its path, never the file contents');
  assert.match(runInput, /testId=\{fileRead \? 'pick-file-read-button' : 'pick-file-button'\}/);
  assert.doesNotMatch(runInput, /file-read-content/, 'no contents textarea remains for {{fileRead}}');
  assert.match(runInput, /typeof \(fileRead \? orc\.pickFileRead : orc\.pickFile\) === 'function'/, 'a mixed build fails legibly instead of throwing');
});

test('the run dialog hands answers to main unfilled, where each {{fileRead}} path is read before splicing', () => {
  assert.match(runDialog, /await onRun\(workflow, answers\)/, 'the dialog never splices a path where contents belong');
  assert.doesNotMatch(runDialog, /fillAsks\(workflow, answers\)/);
  assert.match(main, /return fillAsks\(workflow, resolveFileReadAnswers\(findAskDefinitions\(workflow\), answers, workflow\.cwd \?\? process\.cwd\(\)\)\)/, 'main resolves {{fileRead}} paths against the workflow folder');
  assert.match(main, /fillRunAnswers\(found\.workflow, automation\.answers\)/, 'scheduled runs read the picked file at fire time');
  assert.match(main, /fillRunAnswers\(workflow, automation\.answers\)/);
  assert.match(runDialog, /setError\(errorMessage\(e\)\)/, 'run-start failures show the cause, not the RPC envelope');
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
  assert.match(main, /handle\('dialog:fileRead'[\s\S]{0,320}r\.filePaths\[0\]/, 'main picks a Markdown or text file for {{fileRead}} and returns its path');
  assert.doesNotMatch(main, /readTextFile\(r\.filePaths/, 'the picker no longer reads the file into the dialog');
  assert.match(main, /extensions: FILE_READ_EXTENSIONS/, 'the picker filters to Markdown and text');
  assert.match(preload, /pickFile: invoke\('dialog:file'\)/);
  assert.match(preload, /pickFileRead: invoke\('dialog:fileRead'\)/);
  assert.match(api, /pickFile\(\): Promise<string \| null>;/);
  assert.match(api, /pickFileRead\(\): Promise<string \| null>;/);
});

test('Browse never wipes an answer silently: no-op cancels, confirmed overwrites, named buttons, legible errors', () => {
  assert.match(runInput, /useConfirm\(\)/, 'overwriting a non-empty answer asks first');
  assert.match(runInput, /if \(!picked\) return;/, 'a canceled or empty pick changes nothing');
  assert.match(runInput, /errorMessage\(e\)/, 'the RPC envelope is stripped from picker errors');
  assert.equal(runInput.match(/label=\{`Browse for/g)?.length, 1, 'the shared Browse button names its input for screen readers');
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
  assert.match(nodeFields, /'\{\{chooseOne\[stack\]:Stack\|ts,py,go\}\}'/, 'the Start palette offers a single choice');
  assert.match(nodeFields, /'\{\{chooseMany\[tests\]:Tests\|unit,e2e\}\}'/, 'the Start palette offers a multiple choice');
});

test('every insert token button carries a hover description of what it inserts', () => {
  assert.match(nodeFields, /import \{ tokenTooltip \} from '\.\.\/utils\/token-tooltips\.ts'/);
  assert.match(nodeFields, /const tooltip = tokenTooltip\(token\)/);
  assert.match(nodeFields, /<TooltipContent>\{tooltip\}<\/TooltipContent>/, 'the description rides the shared tooltip, not a per-call-site copy');
  assert.match(nodeFields, /chooseOne\[stack\]:Stack\|ts,py\}\}'\}<\/code> \/ <code>\{'\{\{chooseMany/, 'the Task prompt help names the choice tags');
});
test('choice asks render as radio/select and checkbox lists that store values, never labels', () => {
  assert.match(runInput, /ask\.kind === 'singleChoice' \|\| ask\.kind === 'multiChoice'/, 'both choice kinds share one control block');
  assert.match(runInput, /options\.length <= 5/, 'short single-choice lists render as a radio group');
  assert.match(runInput, /<RadioGroup aria-label=\{ask\.title\}/, 'the radio group carries the question as its accessible name');
  assert.match(runInput, /AppSelect ariaLabel=\{ask\.title\}/, 'long single-choice lists fall back to the shared select');
  assert.match(runInput, /<Label htmlFor=\{optionId\} className="font-normal">\{option\.label\}<\/Label>/, 'options show their label, the control value is the option value');
  assert.match(runInput, /role="group" aria-label=\{ask\.title\}/, 'the checkbox list is one labelled group');
  assert.match(runInput, /onChange\(next\.join\(', '\)\)/, 'multi-choice answers are stored ", "-joined values');
  assert.match(runDialog, /'Optional\. Choose one\.'/);
  assert.match(runDialog, /'Optional\. Choose any that apply\.'/);
});
