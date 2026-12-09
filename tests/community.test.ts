import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCommunityCatalog, parseManifest, catalogChanged, type CommunityKnownIds } from '../src/core/community.ts';

// ── Fixtures ────────────────────────────────────────────────────────────────

const startEntry = {
  id: 'start', name: 'Start', type: 'start', icon: 'play', color: 'slate', description: '', builtin: true,
  config: { text: '{{ask:Task}}', args: [], retries: 0, inputs: {} }, skillIds: [],
};
const agentEntry = {
  id: 'agent', name: 'Agent', type: 'agent', icon: 'bot', color: 'teal', description: '', builtin: true,
  config: { prompt: 'Do the thing', args: [], retries: 0 }, skillIds: [],
};
const endEntry = {
  id: 'end', name: 'End', type: 'end', icon: 'flag', color: 'slate', description: '', builtin: true,
  config: {}, skillIds: [],
};
const agentWithSkillEntry = {
  ...agentEntry, id: 'agent-with-skill', skillIds: ['skill-missing'],
};

const builtinSkill = {
  id: 'skill-builtin', name: 'Builtin skill', description: '', instructions: 'Builtin instructions.',
  icon: 'book-open', color: 'teal', builtin: true,
};

const knownIds = (): CommunityKnownIds => ({
  nodes: [startEntry, agentEntry, endEntry, agentWithSkillEntry] as never,
  skills: [builtinSkill as never],
  builtinNodeIds: new Set(['start', 'agent', 'end', 'agent-with-skill']),
  builtinSkillIds: new Set(['skill-builtin']),
  builtinWorkflowIds: new Set(['wf-builtin']),
});

const markdown: Record<string, string | null> = {
  'shared.md': '# Shared skill\n\nShared instructions.',
  'other.md': '# Other skill\n\nOther instructions.',
};
const resolve = (filename: string) => markdown[filename] ?? null;
const source = { repo: 'fixture/repo', sha: 'sha-1' };

const communitySkill = (id: string, extra: object = {}) => ({
  id, name: 'Community skill', description: '', icon: 'braces', color: 'teal',
  builtin: false, instructionsFile: 'shared.md', ...extra,
});
const communityNode = (id: string, extra: object = {}) => ({
  id, name: 'Community agent', type: 'agent', icon: 'bot', color: 'teal',
  description: 'A community agent', config: { prompt: 'Community task: {{input}}', args: [], retries: 0 },
  skillIds: ['skill-shared'], builtin: false, ...extra,
});
const validRaw = () => ({
  skills: [communitySkill('skill-shared')],
  nodes: [communityNode('agent-community')],
  workflows: [{
    schemaVersion: 1, id: 'wf-community', name: 'Community workflow', description: '',
    nodes: [
      { templateId: 'start', id: 'start', position: { x: 0, y: 0 } },
      { templateId: 'agent-community', id: 'step', name: 'Step', position: { x: 300, y: 0 }, config: { prompt: 'Template prompt' } },
      { templateId: 'end', id: 'end', position: { x: 600, y: 0 } },
    ],
    edges: [{ id: 'a', source: 'start', target: 'step' }, { id: 'b', source: 'step', target: 'end' }],
  }],
});

// ── Loader: valid catalog ───────────────────────────────────────────────────

test('valid catalog round-trips with provenance', () => {
  const result = loadCommunityCatalog(validRaw(), resolve, knownIds(), source);
  assert.equal(result.skipped.length, 0);
  assert.equal(result.nodes.length, 1);
  assert.equal(result.skills.length, 1);
  assert.equal(result.workflows.length, 1);

  const node = result.nodes[0];
  assert.equal(node.id, 'agent-community');
  assert.equal(node.builtin, false);
  assert.deepEqual(node.source, { repo: 'fixture/repo', subpath: 'nodes.json', sha: 'sha-1' });

  const skill = result.skills[0];
  assert.equal(skill.instructions, markdown['shared.md']);
  assert.deepEqual(skill.source, { repo: 'fixture/repo', subpath: 'skills/shared.md', sha: 'sha-1' });

  const workflow = result.workflows[0];
  // The merged workflow embeds the resolved community node data (not stored separately).
  const step = workflow.nodes.find((node) => node.id === 'step')!;
  assert.equal(step.type, 'agent');
  assert.equal(step.name, 'Step');
  assert.deepEqual(step.skillIds, ['skill-shared']);
  assert.equal((step as { config: { prompt: string } }).config.prompt, 'Template prompt');
  // Skills are bundled from the combined library (builtin ∪ store ∪ community).
  assert.ok(workflow.skills.some((s) => s.id === 'skill-shared'));
  assert.deepEqual(workflow.source, { repo: 'fixture/repo', subpath: 'workflows.json', sha: 'sha-1' });
});

// ── Lenient per-entry skipping ─────────────────────────────────────────────

test('broken entries are skipped with reasons instead of throwing', () => {
  const result = loadCommunityCatalog({
    nodes: [{ id: 'bad-node', name: 'Bad', type: 'agent', icon: 'bot', color: 'teal', config: { prompt: 1 }, skillIds: [] }],
    skills: [{ id: 'bad-skill', name: 'Bad', icon: 'x', color: 'teal', builtin: false, instructionsFile: 'not a valid file name!' }],
    workflows: [{ id: 'bad-wf', name: 'Bad', nodes: 'nope' }],
  }, resolve, knownIds(), source);
  assert.equal(result.nodes.length, 0);
  assert.equal(result.skills.length, 0);
  assert.equal(result.workflows.length, 0);
  assert.equal(result.skipped.length, 3);
  assert.equal(result.skipped[0].kind, 'skills');
  assert.match(result.skipped[0].reason, /invalid entry/);
  assert.match(result.skipped[1].reason, /invalid entry/);
  assert.match(result.skipped[2].reason, /invalid entry/);
});

test('missing skill markdown is skipped', () => {
  const resolveMissing = () => null;
  const result = loadCommunityCatalog({ skills: [communitySkill('skill-shared')] }, resolveMissing, knownIds(), source);
  assert.equal(result.skills.length, 0);
  assert.equal(result.skipped.length, 1);
  assert.match(result.skipped[0].reason, /missing instructions file/);
});

test('skill files with leading frontmatter are rejected', () => {
  const withFrontmatter: Record<string, string | null> = { 'frontmatter.md': '---\ntitle: skill\n---\n\nBody.' };
  const result = loadCommunityCatalog({
    skills: [communitySkill('skill-frontmatter', { instructionsFile: 'frontmatter.md' })],
  }, (filename) => withFrontmatter[filename] ?? null, knownIds(), source);
  assert.equal(result.skills.length, 0);
  assert.match(result.skipped[0].reason, /frontmatter/);
});

// ── Collisions and duplicates ─────────────────────────────────────────────

test('duplicate ids are rejected, including collisions with built-ins', () => {
  const result = loadCommunityCatalog({
    skills: [communitySkill('skill-shared'), communitySkill('skill-shared', { name: 'Second' })],
    nodes: [communityNode('agent-community'), communityNode('agent-community', { name: 'Second' })],
    workflows: [
      { schemaVersion: 1, id: 'wf-builtin', name: 'Duplicate of builtin', nodes: [{ templateId: 'end', id: 'end', position: { x: 0, y: 0 } }], edges: [] },
    ],
  }, resolve, knownIds(), source);
  assert.equal(result.skills.length, 1);
  assert.equal(result.nodes.length, 1);
  assert.equal(result.workflows.length, 0);
  const reasons = result.skipped.map((s) => s.reason);
  assert.ok(reasons.some((r) => r === 'duplicate id'));
  assert.ok(reasons.some((r) => r === 'id collides with a built-in workflow'));
});

test('builtin id collisions are rejected for nodes and skills', () => {
  const result = loadCommunityCatalog({
    skills: [communitySkill('skill-builtin')],
    nodes: [communityNode('agent')],
  }, resolve, knownIds(), source);
  assert.equal(result.skills.length, 0);
  assert.equal(result.nodes.length, 0);
  const reasons = result.skipped.map((s) => s.reason);
  assert.ok(reasons.some((r) => r === 'id collides with a built-in skill'));
  assert.ok(reasons.some((r) => r === 'id collides with a built-in node'));
});

// ── Workflow resolution and skill references ────────────────────────────────

test('workflows referencing unknown nodes are skipped', () => {
  const raw = validRaw();
  (raw.workflows[0].nodes[1] as { templateId: string }).templateId = 'does-not-exist';
  const result = loadCommunityCatalog(raw, resolve, knownIds(), source);
  assert.equal(result.workflows.length, 0);
  assert.match(result.skipped.find((s) => s.kind === 'workflows')!.reason, /unknown node template "does-not-exist"/);
});

test('nodes referencing missing skills are skipped', () => {
  const result = loadCommunityCatalog({
    nodes: [communityNode('agent-missing-skill', { skillIds: ['skill-does-not-exist'] })],
  }, resolve, knownIds(), source);
  assert.equal(result.nodes.length, 0);
  assert.match(result.skipped[0].reason, /unknown skill id.*skill-does-not-exist/);
});

test('workflows referencing missing skills are skipped, including via community node templates', () => {
  // (a) direct reference through a builtin node template.
  const missingBuiltin = {
    schemaVersion: 1, id: 'wf-missing-builtin', name: 'Missing builtin', nodes: [
      { templateId: 'agent-with-skill', id: 'step', position: { x: 0, y: 0 } },
    ], edges: [],
  };
  const result = loadCommunityCatalog({ workflows: [missingBuiltin] }, resolve, knownIds(), source);
  assert.equal(result.workflows.length, 0);
  assert.match(result.skipped[0].reason, /unknown skill id.*skill-missing/);

  // (b) reference via a community node template whose own entry references a missing skill.
  const missingCommunity = {
    schemaVersion: 1, id: 'wf-missing-community', name: 'Missing community', nodes: [
      { templateId: 'agent-community-missing', id: 'step', position: { x: 0, y: 0 } },
    ], edges: [],
  };
  const result2 = loadCommunityCatalog({
    nodes: [communityNode('agent-community-missing', { skillIds: ['skill-does-not-exist'] })],
    workflows: [missingCommunity],
  }, resolve, knownIds(), source);
  assert.equal(result2.nodes.length, 0);
  assert.equal(result2.workflows.length, 0);
  assert.ok(result2.skipped.some((s) => s.kind === 'nodes' && /unknown skill/.test(s.reason)));
  assert.ok(result2.skipped.some((s) => s.kind === 'workflows' && /unknown node template/.test(s.reason)));
});

// ── Subworkflow rejection ──────────────────────────────────────────────────

test('community nodes of type subworkflow are rejected', () => {
  const result = loadCommunityCatalog({
    nodes: [communityNode('sub-node', { type: 'subworkflow', config: { workflowId: 'wf-x', input: '{{input}}' }, icon: 'workflow' })],
  }, resolve, knownIds(), source);
  assert.equal(result.nodes.length, 0);
  assert.match(result.skipped[0].reason, /subworkflow/);
});

test('community workflows embedding subworkflow nodes are rejected', () => {
  const withSubworkflow = {
    schemaVersion: 1, id: 'wf-with-subworkflow', name: 'With subworkflow', nodes: [
      { templateId: 'subworkflow', id: 'inner', position: { x: 0, y: 0 } },
    ], edges: [],
  };
  const subworkflowEntry = {
    id: 'subworkflow', name: 'Subworkflow', type: 'subworkflow', icon: 'workflow', color: 'slate', description: '', builtin: true,
    config: { workflowId: 'wf-x', input: '{{input}}' }, skillIds: [],
  };
  const ids = { ...knownIds(), nodes: [...knownIds().nodes, subworkflowEntry] as never };
  const result = loadCommunityCatalog({ workflows: [withSubworkflow] }, resolve, ids, source);
  assert.equal(result.workflows.length, 0);
  assert.match(result.skipped[0].reason, /subworkflow node "inner"/);
});

// ── Manifest ────────────────────────────────────────────────────────────────

test('parseManifest and catalogChanged', () => {
  assert.equal(parseManifest({ version: 1, generatedAt: '2026-12-01T00:00:00Z', contentsSha: 'sha-abc' })?.contentsSha, 'sha-abc');
  assert.equal(parseManifest({ version: '1', generatedAt: 'x', contentsSha: 'y' }), null);
  assert.equal(parseManifest(null), null);
  assert.equal(parseManifest('nope'), null);

  const a = parseManifest({ version: 1, generatedAt: 't', contentsSha: 'a' });
  const b = parseManifest({ version: 2, generatedAt: 't', contentsSha: 'b' });
  assert.equal(catalogChanged(null, null), false);
  assert.equal(catalogChanged(null, b), true);
  assert.equal(catalogChanged(a, b), true);
  assert.equal(catalogChanged(a, parseManifest({ version: 9, generatedAt: 't', contentsSha: 'a' })), false);
});

// ── Empty and invalid inputs ───────────────────────────────────────────────

test('empty or invalid inputs return empty lists without throwing', () => {
  for (const raw of [null, undefined, 42, [], 'nope', {}, { nodes: 'nope', skills: 3, workflows: null }]) {
    const result = loadCommunityCatalog(raw, resolve, knownIds(), source);
    assert.deepEqual(result.nodes, []);
    assert.deepEqual(result.skills, []);
    assert.deepEqual(result.workflows, []);
  }
});
