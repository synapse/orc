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
  assert.match(section('Data passing') ?? '', /\[Named outputs\]\(#named-outputs\)/, 'named-output cases link to the named-outputs section');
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

test('the guide documents the nine deterministic nodes', () => {
  const part = section('Nodes & libraries');
  assert.ok(part, 'the nodes section exists');
  assert.match(part, /### Deterministic nodes/, 'the deterministic nodes subsection exists');
  const expectations: Array<[RegExp, string]> = [
    [/\*\*Http\*\*/, 'the Http node is documented'],
    [/never the headers or the body/, 'the http secrets-never-recorded rule is stated'],
    [/\*\*Wait\*\*/, 'the Wait node is documented'],
    [/exactly one of the two/, 'the seconds/until XOR is stated'],
    [/at most 24 hours/, 'the wait cap is stated'],
    [/\*\*File read\*\*/, 'the File read node is documented'],
    [/no `\.\.`/, 'the traversal guard is stated'],
    [/\*\*File write\*\*/, 'the File write node is documented'],
    [/creating parent folders/, 'the parent-folder behavior is stated'],
    [/\*\*Git\*\*/, 'the Git node is documented'],
    [/argv only/, 'the no-shell boundary is stated'],
    [/\*\*JSON\*\*/, 'the JSON node is documented'],
    [/`text` \+ one output per key|one output per key/, 'the JSON outputs are documented'],
    [/\*\*Filter\*\*/, 'the Filter node is documented'],
    [/ignore case/, 'the case-sensitivity option is stated'],
    [/\*\*Replace\*\*/, 'the Replace node is documented'],
    [/backreferences/, 'the backreference behavior is stated'],
    [/\*\*Variable\*\*/, 'the Variable node is documented'],
    [/run-scoped `\{\{vars\.name\}\}`/, 'the run-scoped variable scope is stated'],
  ];
  for (const [pattern, label] of expectations) {
    assert.match(part, pattern, label);
  }
});

test('the guide documents HTTP webhooks', () => {
  const part = section('Automations');
  assert.ok(part, 'the automations section exists');
  assert.match(part, /### HTTP webhooks/, 'the webhook subsection exists');
  assert.match(part, /POST \/webhooks\/<id>/, 'the endpoint is named');
  assert.match(part, /127\.0\.0\.1/, 'the endpoint is loopback-only');
  assert.match(part, /8797/, 'the default port is named');
  assert.match(part, /ORC_WEBHOOK_PORT/, 'the port override env var is named');
  assert.match(part, /Authorization: Bearer/, 'the Bearer header is documented');
  assert.match(part, /x-orc-token/, 'the x-orc-token header is documented');
  assert.match(part, /401/, 'the auth failure is documented');
  assert.match(part, /405/, 'the method failure is documented');
  assert.match(part, /404/, 'the unknown-id failure is documented');
  assert.match(part, /413/, 'the body-cap failure is documented');
  assert.match(part, /400/, 'the bad-body failure is documented');
  assert.match(part, /\{"answers":/, 'the answers-object body shape is documented');
  assert.match(part, /\{"runId":/, 'the response shape is documented');
  assert.match(part, /rotate token/, 'the token rotation option is named');
});

test('the guide separates prompt and prompt hints by role versus placement', () => {
  const part = section('Prompt and prompt hints');
  assert.ok(part, 'the prompt section is discoverable in the table of contents');
  assert.match(part, /after the prompt, separated by a blank line, and sends both as one prompt/, 'hints follow the prompt and travel as one prompt');
  assert.match(part, /do not replace it/, 'hints are additive, never an override');
  assert.match(part, /Both fields accept `\{\{…\}\}` references/, 'hints take the same references as the prompt');
  assert.match(part, /hints may be left empty/, 'hints are optional');
  assert.match(part, /\| The role, authority, rules, and usual procedure for this node \| \*\*Prompt\*\* \|/, 'the table sends standing instructions to Prompt');
  assert.match(part, /\| A detail specific to this step's job in this workflow \| \*\*Prompt hints\*\* \|/, 'the table sends placement detail to hints');
  assert.match(part, /reviews a plan, not the implementation/, 'the plan-review placement example is present');
  assert.match(part, /reviews the implemented change/, 'the diff-review placement example is present');
  assert.match(part, /attached skill/, 'shared instructions point at skills, not hints');
  assert.match(part, /routing contract, not the prompt/, 'the routing contract is distinguished from the prompt');
  assert.match(part, /Continuation prompt/, 'the session-reuse edge case is mentioned');
});

test('the guide explains named outputs with one model, three producers, and a worked example', () => {
  const part = section('Named outputs');
  assert.ok(part, 'the section is discoverable in the table of contents');
  assert.doesNotMatch(source, /^## Plain output or named port\?/m, 'the old top-level duplicate is gone');
  const html = marked.parse(part.slice(part.indexOf('\n')), { async: false });
  // A diagram has to stay a code block: the guide is Markdown, so nothing renders Mermaid.
  assert.match(html, /<pre><code>/, 'the diagrams render as preformatted text');
  assert.match(html, /<table>/, 'the producer table reaches the reader');
  assert.match(html, /\{\{in\.plan\}\}/, 'the named reference appears in the rendered section');
  assert.match(part, /shorthand for `\.outputs\.text`/, 'the whole-result shorthand is defined');
  assert.match(part, /`\{\{input\}\}` is what arrives over the node's incoming wires/, 'input is defined as the wires, not a named output');
  assert.match(part, /\*\*Prompting → Reply & ports → Output ports\*\*/, 'the agent producer path matches the UI');
  assert.match(part, /\*\*Config → Outputs\*\*/, 'the script producer path matches the UI');
  assert.match(part, /\*\*Config → Extracts\*\*/, 'the json producer path matches the UI');
  assert.match(part, /last such line wins/, 'script outputs are last-line-wins');
  assert.match(part, /declared name that is not printed has no value/, 'a missing script output is absent, not empty');
  assert.match(part, /`text` is reserved/, 'the json extract name reservation is documented');
  assert.match(part, /labelled wire still feeds `\{\{input\}\}`/, 'a labelled wire also merges into input');
  assert.match(part, /empty text and a missing output are different/, 'missing versus empty is explicit');
  assert.match(part, /NAME=value/, 'script output declarations are explained');
  assert.match(part, /"outputPorts"/, 'the worked example shows the producer side');
  assert.match(part, /targetPort/, 'the worked example shows the wire label');
  assert.match(part, /V49/, 'the unmatched-label failure is named');
  assert.match(part, /\*\*Output\*\* tab's \*\*Named outputs\*\* list/, 'the run inspector is the place to inspect published values');
});

test('the guide documents the global hotkeys', () => {
  const part = section('Getting started');
  assert.ok(part, 'the getting started section exists');
  assert.match(part, /### Keyboard shortcuts/, 'the shortcuts subsection exists');
  const labels = [
    'Open Preferences',
    'Undo a canvas edit',
    'Redo an undone edit',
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

test('the guide pins the deterministic-node safety docs: ReDoS caveat, http secret posture, guards', () => {
  const part = section('Nodes & libraries');
  assert.ok(part, 'the nodes section exists');
  // M4: the regex caveat is concrete, not a vague warning.
  assert.match(part, /run exactly as written/, 'the filter/replace regex caveat is stated');
  assert.match(part, /\(a\+\)\+\$/, 'the nested-quantifier example is concrete');
  // M6: the http node's secret posture — $ENV urls, redacted queries, bounded responses.
  assert.match(part, /\$ENV_NAME/, 'http $ENV urls are documented');
  assert.match(part, /never a query string, which is recorded as `\?<redacted>`/, 'query redaction in recorded inputs is documented');
  assert.match(part, /10 MiB cap/, 'the http response cap is documented');
  // L1: the file guards follow real paths.
  assert.match(part, /a symlink \(the file itself or any folder leading to it\) fails the node/, 'the symlink guard is documented');
  // L4: the json output name reservation.
  assert.match(part, /`text` is reserved — it is the parsed value itself/, 'the reserved json output name is documented');
  // N5: unset variables fail loudly.
  assert.match(part, /fails the node loudly rather than rendering empty/, 'unset-variable reads are documented');
});
