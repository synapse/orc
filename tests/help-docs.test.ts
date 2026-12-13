import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { marked } from 'marked';

/** The help dialog splits this file at `## ` headings and renders each body with marked. */
const source = fs.readFileSync(new URL('../src/renderer/help.md', import.meta.url), 'utf8');
const section = (title: string) => source.split(/^## /m).find((part) => part.startsWith(title));

test('the guide covers run safety, script outputs, and the preferences tabs', () => {
  const safety = section('Runs & retries');
  assert.ok(safety, 'the runs section exists');
  assert.match(safety, /not a sandbox/, 'the permission boundary is stated');
  assert.match(safety, /Stop workflow/, 'cancellation is named');
  assert.match(safety, /### Run history/, 'the run history subsection exists');
  assert.match(safety, /every run in the current project/, 'the run list scope matches WorkflowView filtering');
  assert.match(safety, /status \(running, succeeded, failed, cancelled\)/, 'the status vocabulary matches RunStatus');
  assert.match(section('Data passing') ?? '', /NAME=value/, 'script output declarations are explained');
  assert.match(section('Data passing') ?? '', /\{\{fileRead:Title\}\}/, 'the file-read run input is documented');
  assert.match(section('Data passing') ?? '', /\{\{filePath:Title\}\}/, 'the file-path run input is documented');
  assert.match(section('Data passing') ?? '', /\{\{chooseOne:Title\|yes,no\}\}/, 'the single-choice run input is documented');
  assert.match(section('Data passing') ?? '', /\{\{chooseMany:Title\|unit,e2e\}\}/, 'the multiple-choice run input is documented');
  assert.match(section('Data passing') ?? '', /alias `\{\{pickOne\}\}`/, 'the accepted choice aliases are documented');
  assert.match(section('Data passing') ?? '', /radio buttons, longer lists as a dropdown/, 'the choice rendering matches RunInput.tsx');
  assert.match(section('Data passing') ?? '', /joined with ", "/, 'multi-choice answers store ", "-joined values');
  assert.match(section('Data passing') ?? '', /an answer outside the listed values is refused/, 'out-of-options answers are documented as refused');
  assert.match(section('Data passing') ?? '', /case-sensitive/, 'run-input tag casing is documented');
  assert.match(section('Data passing') ?? '', /never treated as references/, 'answers-as-data semantics are documented');
  assert.match(section('Data passing') ?? '', /answers every run-input question/, 'sub-workflow input semantics are documented');
  assert.match(safety, /Saved answers live with the run record/, 'answer retention is called out');
  const preferences = section('Preferences & updates');
  assert.ok(preferences, 'preferences are discoverable in the table of contents');
  assert.match(preferences, /Automatically check for updates/, 'the update preference matches the UI');
});

test('the guide warns to increase the timeout for slow local models', () => {
  const part = section('Node settings');
  assert.ok(part, 'the node settings section exists');
  assert.match(part, /Timeout warning for local models/, 'the local-model timeout warning is named');
  assert.match(part, /\*\*Timeout · seconds\*\*/, 'the node timeout field label matches the UI');
  assert.match(part, /\*\*Default node timeout · seconds\*\* under \*\*Workflow settings → General\*\*/, 'the workflow default timeout field label matches the UI');
});

test('the guide names the nodes library tabs, including the merged Built-in tab', () => {
  const part = section('Nodes & libraries');
  assert.ok(part, 'the nodes section exists');
  assert.match(part, /\*\*All\*\*/, 'the All tab is named');
  assert.match(part, /\*\*Built-in\*\* \(the shipped Essentials, Flow and Scripts nodes\)/, 'Built-in is named as the merge of the old filters');
  assert.match(part, /\*\*Custom\*\*/, 'the Custom tab is named');
  assert.match(part, /\*\*Community\*\*/, 'the Community tab is named');
  assert.match(part, /type under its name/, 'the type line under each row is documented');
});

test('the guide explains choosing an inference provider with one-argument-per-line extra arguments', () => {
  const part = section('Providers & models');
  assert.ok(part, 'the providers section is discoverable');
  assert.match(part, /Extra arguments \(one per line\)/, 'the field name matches the Preferences UI');
  assert.match(part, /```\n--provider\nprovider-id\n```/, 'the flag and value are shown on separate lines');
  assert.match(part, /OpenCode/, 'the CLI without a --provider flag is called out');
});

test('the guide explains the optional ACP execution backend and its safe default', () => {
  const part = section('Providers & models');
  assert.match(part ?? '', /### Agent Client Protocol \(ACP\)/, 'the ACP subsection lives inside the providers section');
  assert.match(part ?? '', /\*\*ACP\*\* tab/, 'the ACP tab is named');
  assert.match(part ?? '', /\*\*Execution\*\*/, 'the execution choice matches the Preferences UI');
  assert.match(part ?? '', /Auto \(ACP if available\)/, 'the auto option matches the UI');
  assert.match(part ?? '', /\*\*Tool permissions\*\* defaults to \*\*Reject\*\*/, 'the non-interactive permission default is stated');
  assert.match(part ?? '', /opencode acp/, 'the native OpenCode command is documented');
  assert.match(part ?? '', /\*\*Install ACP adapter\*\*/, 'the local adapter install action is documented');
});

test('the guide explains how to set up and manage a scheduled workflow', () => {
  const part = section('Automations');
  assert.ok(part, 'the automations section is discoverable in the table of contents');
  assert.match(part, /Workflow settings → Schedule/, 'both places to add a schedule are named');
  assert.match(part, /\*\*New automation\*\*/, 'the sidebar entry point matches the UI');
  assert.match(part, /\*\*Repeat\*\*/, 'the timing field is named');
  assert.match(part, /Once, after a delay/, 'the first repeat option matches the UI');
  assert.match(part, /Every week/, 'the weekly repeat option matches the UI');
  assert.match(part, /\*\*Minutes\*\*/, 'the interval field is named');
  assert.match(part, /\*\*Date and time\*\*/, 'the one-shot date field is named');
  assert.match(part, /\*\*Time zone\*\*/, 'the explicit zone field is named');
  assert.match(part, /\*\*Days\*\*/, 'the weekly day picker is named');
  assert.match(part, /\*\*Enabled\*\*/, 'the enable control is named');
  assert.match(part, /Create schedule/, 'the first save button matches the UI');
  assert.match(part, /Run now/, 'manual firing is explained');
  assert.match(part, /Pause/, 'pausing an existing schedule is explained');
  assert.match(part, /only while Orc is open/, 'the in-app scheduling boundary is stated');
  assert.match(part, /`\{\{ask\}\}`, `\{\{fileRead\}\}`, `\{\{filePath\}\}` or a `\{\{chooseOne\}\}`\/`\{\{chooseMany\}\}` input/, 'the schedule form documents file and choice inputs');
  assert.match(part, /saved workflow is what a run executes/, 'the saved-document requirement is stated');
});

test('the guide explains plain output versus a named port with a diagram and a worked example', () => {
  const part = section('Plain output or named port?');
  assert.ok(part, 'the section is discoverable in the table of contents');
  const html = marked.parse(part.slice(part.indexOf('\n')), { async: false });
  // A diagram has to stay a code block: the guide is Markdown, so nothing renders Mermaid.
  assert.match(html, /<pre><code>/, 'the flowchart renders as preformatted text');
  assert.match(html, /\{\{in\.plan\}\}/, 'the named reference appears in the rendered section');
  assert.match(part, /"outputPorts"/, 'the example shows the producer side');
  assert.match(part, /targetPort/, 'the example shows the wire label');
  assert.match(part, /V49/, 'the failure mode is named');
});

test('the guide documents the global hotkeys', () => {
  const part = section('Getting started');
  assert.ok(part, 'the getting started section exists');
  assert.match(part, /### Keyboard shortcuts/, 'the shortcuts subsection exists');
  const labels = [
    'Open Preferences',
    'Toggle the left sidebar',
    'Activate Workflows',
    'Activate Automations',
    'Activate Nodes',
    'Activate Skills',
    'Activate Projects',
  ];
  for (const label of labels) {
    assert.match(part, new RegExp(label), `${label} is documented`);
  }
});
