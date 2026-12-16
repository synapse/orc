import { BUILTIN_SKILLS } from '../src/core/catalogs.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { OUTPUT_RULES_HINT, loadBuiltinNodes } from '../src/core/library.ts';
import { loadBuiltinWorkflows } from '../src/core/projects.ts';
import { validate } from '../src/core/graph.ts';
import { WorkflowNode, isAgentType } from '../src/core/schema.ts';

const read = (file: string) => JSON.parse(fs.readFileSync(new URL(`../src/core/data/${file}`, import.meta.url), 'utf8'));

test('JSON node defaults are applied when built-in workflows load', () => {
  const source = read('nodes.json');
  source.find((node: { id: string }) => node.id === 'planner').config.model = 'edited-json-model';
  const nodes = loadBuiltinNodes(source);
  const workflows = loadBuiltinWorkflows(read('workflows.json'), nodes, BUILTIN_SKILLS);
  const planner = workflows.find(w => w.id === 'template-build')!.nodes.find(n => n.id === 'step-1')!;
  assert.ok(planner.type === 'agent');
  assert.equal(planner.config.model, 'edited-json-model');
  assert.ok(nodes.every(n => n.builtin));
});

test('workflow JSON owns topology, per-node overrides and skill attachments', () => {
  const source = read('workflows.json');
  // template-blank was retired; the smallest start→agent→end template is the devil's-advocate demo.
  const blank = source.find((workflow: { id: string }) => workflow.id === 'devils-advocate-demo');
  blank.name = 'Edited workflow';
  blank.nodes = [
    blank.nodes.find((n: { id: string }) => n.id === 'start')!,
    { templateId: 'agent', id: 'custom-step', name: 'JSON step', position: { x: 300, y: 160 }, config: { prompt: 'Specific task from JSON' }, skillIds: [BUILTIN_SKILLS[0].id] },
    blank.nodes.find((n: { id: string }) => n.id === 'end')!,
  ];
  blank.edges = [{ id: 'a', source: 'start', target: 'custom-step' }, { id: 'b', source: 'custom-step', target: 'end' }];
  const workflow = loadBuiltinWorkflows([blank], loadBuiltinNodes(read('nodes.json')), BUILTIN_SKILLS)[0];
  assert.equal(workflow.name, 'Edited workflow');
  assert.equal(workflow.nodes[1].name, 'JSON step');
  assert.deepEqual(workflow.nodes[1].skillIds, [BUILTIN_SKILLS[0].id]);
  assert.deepEqual(validate(workflow).issues, []);
  assert.equal(workflow.skills[0].instructions, BUILTIN_SKILLS[0].instructions);
});

test('invalid built-in edits fail explicitly instead of silently dropping catalog entries', () => {
  const nodes = read('nodes.json');
  assert.throws(() => loadBuiltinNodes([...nodes, nodes[0]]), /unique/i);
  const workflows = read('workflows.json');
  workflows[0].nodes[0].templateId = 'missing-template';
  assert.throws(() => loadBuiltinWorkflows(workflows, loadBuiltinNodes(nodes), BUILTIN_SKILLS), /missing-template/);
  nodes[0].config.args = 'invalid arguments';
  assert.throws(() => loadBuiltinNodes(nodes));
});

test('saving libraries stores only custom entries and intentional built-in overrides', async () => {
  const { createStore } = await import('../src/core/store.ts');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-catalogs-'));
  try {
    const store = createStore(dir);
    store.saveLibrary(store.getLibrary());
    store.saveSkills(store.getSkills());
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8')), []);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'skills.json'), 'utf8')), []);
    const skills = store.getSkills();
    skills[0] = { ...skills[0], instructions: 'Intentional user override' };
    store.saveSkills(skills);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'skills.json'), 'utf8')).length, 1);
    assert.equal(store.getSkills()[0].instructions, 'Intentional user override');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('built-in skill catalog references Markdown files and preserves their literal text', async () => {
  const { loadBuiltinSkills } = await import('../src/core/skills.ts');
  const source = read('skills.json');
  for (const entry of source) {
    assert.equal(entry.instructions, undefined);
    assert.match(entry.instructionsFile, /^[a-z0-9-]+\.md$/);
    assert.equal(BUILTIN_SKILLS.find(s => s.id === entry.id)!.instructions, fs.readFileSync(new URL(`../src/core/data/skills/${entry.instructionsFile}`, import.meta.url), 'utf8'));
  }
  const edited = loadBuiltinSkills([source[0]], () => '# Edited Markdown\nLiteral {{input}}');
  assert.equal(edited[0].instructions, '# Edited Markdown\nLiteral {{input}}');
  assert.throws(() => loadBuiltinSkills([{ ...source[0], instructionsFile: '../outside.md' }], () => 'Unsafe'));
  assert.throws(() => loadBuiltinSkills([source[0]], () => ''));
});

test('every built-in agent entry carries the shared output rule in its prompt', () => {
  const source = read('nodes.json');
  const nodes = loadBuiltinNodes(source);
  const agentEntries = nodes.filter((entry) => isAgentType(entry.type));
  assert.ok(agentEntries.length >= 6);
  for (const entry of agentEntries) assert.ok(entry.config.prompt.endsWith(`\n\n${OUTPUT_RULES_HINT}`), entry.id);
  // Hints add to the prompt; they never suppress the shared rule.
  const hinted = loadBuiltinNodes([{ ...source[0], id: 'hinted', type: 'agent', config: { ...source.find((n: any) => n.id === 'agent').config, promptHints: 'Placement text' } }])[0];
  assert.ok(hinted.config.prompt.endsWith(`\n\n${OUTPUT_RULES_HINT}`), 'a hint keeps the shared rule');
  // A saved entry that still carries the removed suffix key keeps its words: they fold into the prompt.
  const legacy = loadBuiltinNodes([{ ...source[0], id: 'legacy', type: 'agent', config: { ...source.find((n: any) => n.id === 'agent').config, prompt: 'Only my rules', promptSuffix: 'Trailing' } }])[0];
  assert.equal(legacy.config.prompt, `Only my rules\n\nTrailing\n\n${OUTPUT_RULES_HINT}`);
});

test('no prompt ends with a machine-readable trailer instruction; routing prompts carry the contract', () => {
  const nodes = loadBuiltinNodes(read('nodes.json'));
  // The shared hint carries no "(plus the required … line)" clause for any type: review/router/vote
  // get their exact trailer format from the routingPrompt the engine appends at runtime.
  for (const entry of nodes.filter((e) => isAgentType(e.type))) {
    assert.doesNotMatch(entry.config.prompt, /plus the required|including the required/, entry.id);
  }
  // Plain agents (e.g. planner, behind the Specification node) and vote candidates emit no parsed trailer.
  for (const entry of nodes.filter((e) => e.type === 'agent' || e.type === 'vote')) {
    assert.doesNotMatch(entry.config.prompt, /VERDICT|ROUTE|BEST/, entry.id);
  }
  // The trailer contracts survive in routingPrompt; every review entry carries its own (no engine fallback).
  assert.match(String(nodes.find((e) => e.type === 'review')?.config.routingPrompt), /"issues"/);
  assert.match(String(nodes.find((e) => e.id === 'role-review')?.config.routingPrompt), /"issues"/, 'role-review carries its own routingPrompt');
  for (const entry of nodes.filter((e) => e.type === 'router')) {
    assert.match(String(entry.config.routingPrompt), /ROUTE:/, entry.id);
    assert.match(String(entry.config.routingPrompt), /\{\{routes\}\}/, `${entry.id} routes come from config, not hardcoded text`);
  }
  // Charters do not restate the routing contract, duplicate the shared output rules, or embed a second JSON shape.
  assert.doesNotMatch(String(nodes.find((e) => e.id === 'reviewer')?.config.prompt), /JSON verdict contract is appended/, 'reviewer does not restate the contract');
  const devil = String(nodes.find((e) => e.id === 'devils-advocate')?.config.prompt);
  assert.equal(devil.match(/Output rules:/g)?.length, 1, 'devils-advocate carries the shared output rule once');
  const amplifier = String(nodes.find((e) => e.id === 'task-amplifier')?.config.prompt);
  assert.doesNotMatch(amplifier, /```json/, 'task-amplifier JSON shape lives in its skill, not the prompt');
  assert.match(amplifier, /No skill registry is provided to this node/, 'required_skills is always empty');
  assert.ok(String(nodes.find((e) => e.id === 'clarifier')?.config.prompt).includes('{{input}}'), 'clarifier receives upstream context');
  assert.match(String(nodes.find((e) => e.id === 'implementer')?.config.prompt), /never paste the raw log/, 'implementer summarizes the suite instead of flooding downstream');
  // Gate charters refer to routes by position in the appended allowed-routes list, never by name, so
  // renaming a configured route cannot desync the prose mapping from the substituted list.
  for (const entry of nodes.filter((e) => e.type === 'router')) {
    const routes = (entry.config as { routes?: string[] }).routes ?? [];
    for (const route of routes) {
      assert.doesNotMatch(String(entry.config.prompt), new RegExp(`\\b${route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`), `${entry.id} prompt hardcodes route ${route}`);
    }
  }
  // Placeholders are values, not prose: the task implementer must not mention the literal {{item}} tag,
  // which rendering would substitute away before the model reads it.
  const taskImpl = String(nodes.find((e) => e.id === 'task-implementer')?.config.prompt);
  assert.equal(taskImpl.match(/\{\{item\}\}/g)?.length, 1, 'task-implementer mentions {{item}} only as its section value');
  assert.match(taskImpl, /If the current item below is empty/, 'task-implementer empty-item fallback survives rendering');
});

test('no built-in write role is told it may not edit project files', () => {
  const nodes = loadBuiltinNodes(read('nodes.json'));
  for (const id of ['implementer', 'task-implementer', 'fixer']) {
    const entry = nodes.find((item) => item.id === id)!;
    const prompt = [entry.config.prompt, entry.config.promptHints].filter(Boolean).join('\n');
    assert.doesNotMatch(prompt, /Do not create or edit any file/, id);
    assert.match(prompt, /edit/i, `${id} says it may edit`);
  }
});

/** Desired layer sizes (docs/prompts.md): a guideline for new and edited prompts, not a limit.
 * Nothing at runtime rejects a longer prompt, so this test only reports entries over their desired size. */
const DESIRED: Record<string, number> = { prompt: 4800, promptHints: 800, routingPrompt: 1600 };
const promptLayers = (config: any) => ['prompt', 'promptHints', 'routingPrompt'].map((key) => [key, String(config[key] ?? '')] as const);

test('built-in prompts over their desired layer sizes are reported, not rejected', (t) => {
  const nodes = loadBuiltinNodes(read('nodes.json'));
  for (const entry of nodes.filter((item) => isAgentType(item.type))) {
    for (const [key, text] of promptLayers(entry.config)) {
      if (text.length > DESIRED[key]) t.diagnostic(`${entry.id}.${key} is ${text.length} chars, desired max ${DESIRED[key]}`);
    }
    for (const [mode, text] of Object.entries(entry.config.modeDirectives ?? {})) {
      if (String(text).length > 600) t.diagnostic(`${entry.id} mode ${mode} is ${String(text).length} chars, desired max 600`);
    }
    const total = promptLayers(entry.config).reduce((sum, [, text]) => sum + text.length, 0)
      + Object.values(entry.config.modeDirectives ?? {}).reduce((sum: number, text) => sum + String(text).length, 0);
    if (total > 6000) t.diagnostic(`${entry.id} carries ${total} chars of prompt, desired max 6000`);
  }
});

test('no catalog prompt borrows another project’s vocabulary', () => {
  const banned = ['worca', 'Worca', 'pipelineDir', 'MOCK_', 'graphify', 'code-review-graph', '## Ports (this run)', 'subagent_type', 'run_in_background', 'DEVIATIONS.md', 'artifactKind', "store: 'project'", 'workspace-map.json', 'LikeC4', '/Users/', 'C:\\'];
  const nodes = loadBuiltinNodes(read('nodes.json'));
  for (const entry of nodes.filter((item) => isAgentType(item.type))) {
    const text = [...promptLayers(entry.config).map(([, value]) => value), ...Object.values(entry.config.modeDirectives ?? {}).map(String)].join('\n');
    for (const word of banned) assert.ok(!text.includes(word), `${entry.id} mentions ${word}`);
  }
});

test('the plan layer asks for its contracts, and the clarifier for decisions and ids', () => {
  const nodes = loadBuiltinNodes(read('nodes.json'));
  const planner = nodes.find((entry) => entry.id === 'planner')!;
  const plannerText = [planner.config.prompt, planner.config.promptHints].join('\n');
  for (const marker of ['Covers:', 'Invariant', 'Acceptance mapping', 'test', 'clarifications', 'contract']) {
    assert.ok(plannerText.toLowerCase().includes(marker.toLowerCase()), `the planner asks for ${marker}`);
  }
  assert.match(String(planner.config.modeDirectives.revise), /cold re-plan/);
  const clarifier = nodes.find((entry) => entry.id === 'clarifier')!;
  const clarifierText = clarifier.config.prompt;
  for (const marker of ['## Decisions', 'Requirement candidates', 'Clarifications (Q&A)', 'R-<prefix>-<n>']) {
    assert.ok(clarifierText.includes(marker), `the clarifier asks for ${marker}`);
  }
});

test('the reviewer charter carries its procedures, adversarial pass and floors', () => {
  const nodes = loadBuiltinNodes(read('nodes.json'));
  const reviewer = nodes.find((entry) => entry.id === 'reviewer')!;
  const text = reviewer.config.prompt;
  for (const marker of ['Plan review', 'Diff review', 'Task review', 'Findings merge', 'Adversarial pass', 'TOCTOU', 'Severity floors', 'Checklist', 'CONFIRMED', 'unmet']) {
    assert.ok(text.includes(marker), `the reviewer asks for ${marker}`);
  }
  assert.match(String(reviewer.config.routingPrompt), /\"issues\"/, 'the machine contract still comes from routingPrompt');
  // The strengthened rules: tag-first findings, ordered blocker proof, and a pre-verdict self-check.
  for (const marker of ['must start with', 'Self-check before that verdict', 'Call:`/`Returns:`/`Expected:`', 'downgraded to minor']) {
    assert.ok(text.includes(marker), `the reviewer charter carries ${marker}`);
  }
  assert.match(text, /a finding line whose first word is a severity word/, 'tag-first rule names the illegal ordering');
  // The bold verdict must not be ordered after the JSON block: the parser needs a parseable final block.
  assert.doesNotMatch(text, /End with the verdict in bold/, 'no verdict-after-JSON ending');
  assert.match(text, /The JSON block is last; nothing follows it/, 'JSON block stays last');
  // The built-in reviewer carries no mode directives: starter templates loop into their fixer, not back into the
  // review node, and V50 warns on a directive with no incoming loop.
});

test('the adversarial reviewer carries its charter in its own prompt and a machine contract as its routing prompt', () => {
  const nodes = loadBuiltinNodes(read('nodes.json'));
  const entry = nodes.find((item) => item.id === 'adversarial-reviewer')!;
  assert.equal(entry.name, 'Adversarial reviewer');
  assert.equal(entry.type, 'review');
  assert.equal(entry.config.permissionMode, 'plan', 'the adversarial reviewer is read-only');
  assert.ok(!entry.skillIds?.length, 'the charter lives on the node, not in an attached skill');
  const text = String(entry.config.prompt);
  for (const marker of ['# 1. What qualifies as a finding', '# 4. The falsification gate', 'P0 - Critical', 'P3 - Low', 'CONFIRMED', 'No findings.', 'Findings merge', 'Request changes', '{{start}}', '{{input}}']) {
    assert.ok(text.includes(marker), `the adversarial prompt asks for ${marker}`);
  }
  assert.match(String(entry.config.routingPrompt), /"issues"/, 'the machine contract comes from routingPrompt');
  assert.match(String(entry.config.routingPrompt), /P0 = critical, P1 = major, P2 = minor, P3 = suggestion/, 'priorities map onto the blocking severities');
});

test('the role review charter is one role per reviewer and never fans out', () => {
  const nodes = loadBuiltinNodes(read('nodes.json'));
  const panel = nodes.find((entry) => entry.id === 'role-review')!;
  const text = panel.config.prompt;
  for (const marker of ['Review only that role', 'Do not dispatch sub-agents', 'counts as unmet', 'One blocking role blocks']) {
    assert.ok(text.includes(marker), `the panel asks for ${marker}`);
  }
  const roles: { key: string; focus?: string }[] = panel.config.roles;
  assert.deepEqual(roles.map((role) => role.key), ['correctness', 'security', 'tests']);
  for (const role of roles) assert.ok(String(role.focus).length <= 200, `${role.key} focus stays one sentence`);
});

test('no template prompt repeats a catalog prompt verbatim', () => {
  const nodes = loadBuiltinNodes(read('nodes.json'));
  const catalog = nodes.flatMap((entry) => isAgentType(entry.type) ? [entry.config.prompt] : []);
  const workflows = read('workflows.json');
  for (const workflow of workflows) {
    for (const node of workflow.nodes) {
      const prompt = node.config?.prompt;
      if (!prompt) continue;
      assert.ok(!catalog.includes(prompt), `${workflow.id}/${node.id} copies a catalog prompt; use a hint instead`);
    }
  }
});

test('the manual test checklist producer loads, validates and carries its checklist sections', () => {
  const nodes = loadBuiltinNodes(read('nodes.json'));
  const entry = nodes.find((item) => item.id === 'manual-tests')!;
  assert.equal(entry.type, 'agent');
  assert.ok(WorkflowNode.safeParse({ id: 'x', type: entry.type, name: entry.name, position: { x: 0, y: 0 }, config: entry.config }).success);
  const text = entry.config.prompt;
  for (const marker of ['# Manual Test Checklist', '## Preconditions', '**Expected:**', '## Regression', 'edge cases', 'error handling']) {
    assert.ok(text.includes(marker), `the checklist asks for ${marker}`);
  }
});

test('every template review node names its review placement', () => {
  const entries = loadBuiltinNodes(read('nodes.json'));
  for (const workflow of read('workflows.json')) {
    for (const node of workflow.nodes) {
      const entry = entries.find((item) => item.id === node.templateId)!;
      if (entry.type !== 'review') continue;
      const placement = node.config?.promptHints ?? node.config?.prompt;
      assert.ok(placement && placement.length > 20, `${workflow.id}/${node.id} does not name its review`);
    }
  }
});

test('template nodes that omit skillIds inherit the library entry’s default attachments', () => {
  // A TemplateNode without an explicit skillIds means "keep the library entry’s defaults" — the
  // merged node must not be rebuilt with an empty list. Pinned for the templates whose nodes
  // rely on the entry default (e.g. template-verify inherits devils-advocate's attachment).
  const nodes = loadBuiltinNodes(read('nodes.json'));
  const byTemplateId = new Map(nodes.map((entry) => [entry.id, entry]));
  const workflows = loadBuiltinWorkflows(read('workflows.json'), nodes, BUILTIN_SKILLS);
  const merged = new Map(workflows.map((workflow) => [workflow.id, new Map(workflow.nodes.map((node) => [node.id, node]))]));
  let checked = 0;
  for (const rawWorkflow of read('workflows.json')) {
    for (const rawNode of rawWorkflow.nodes) {
      if ('skillIds' in rawNode) continue; // explicit attachments win
      const entry = byTemplateId.get(rawNode.templateId);
      if (!entry?.skillIds?.length) continue; // nothing to inherit
      const mergedNode = merged.get(rawWorkflow.id)?.get(rawNode.id);
      assert.ok(mergedNode, `${rawWorkflow.id}/${rawNode.id} was not merged`);
      assert.deepEqual(mergedNode.skillIds, entry.skillIds, `${rawWorkflow.id}/${rawNode.id}`);
      checked++;
    }
  }
  assert.ok(checked >= 5, `only ${checked} template nodes exercise the inherit path`);
});
