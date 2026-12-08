import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCommunityCatalog, type CommunityKnownIds } from '../src/core/community.ts';
import {
  adoptCommunityNodeEntry,
  adoptCommunityWorkflow,
  planSkillAdoption,
  UnadoptableReferenceError,
} from '../src/renderer/utils/community.ts';
import type { SkillDefinition } from '../src/core/schema.ts';
import type { CommunitySkill } from '../src/core/community.ts';

// ── Fixtures (mirror tests/community.test.ts) ─────────────────────────────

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
const builtinSkill = {
  id: 'skill-builtin', name: 'Builtin skill', description: '', instructions: 'Builtin instructions.',
  icon: 'book-open', color: 'teal', builtin: true,
};

const markdown: Record<string, string> = {
  'shared.md': '# Shared skill\n\nShared instructions.',
  'other.md': '# Other skill\n\nOther instructions.',
};
const resolve = (filename: string) => markdown[filename] ?? null;
const source = { repo: 'fixture/repo', sha: 'sha-1' };

const knownIds = (): CommunityKnownIds => ({
  nodes: [startEntry, agentEntry, endEntry] as never,
  skills: [builtinSkill as never],
  builtinNodeIds: new Set(['start', 'agent', 'end']),
  builtinSkillIds: new Set(['skill-builtin']),
  builtinWorkflowIds: new Set(['wf-builtin']),
});

const communitySkillRaw = (id: string, file = 'shared.md', extra: object = {}) => ({
  id, name: 'Community skill', description: '', icon: 'braces', color: 'teal',
  builtin: false, instructionsFile: file, ...extra,
});

const communityNodeRaw = (id: string, extra: object = {}) => ({
  id, name: 'Community agent', type: 'agent', icon: 'bot', color: 'teal',
  description: 'A community agent', config: { prompt: 'Community task: {{input}}', args: [], retries: 0 },
  skillIds: ['skill-shared'], builtin: false, ...extra,
});

const communityRaw = (skillIds = ['skill-shared']) => ({
  skills: [
    communitySkillRaw('skill-shared'),
    communitySkillRaw('skill-other', 'other.md', { name: 'Other skill', description: 'Second community skill' }),
  ],
  nodes: [communityNodeRaw('agent-community', { skillIds })],
  workflows: [{
    schemaVersion: 1, id: 'wf-community', name: 'Community workflow', description: '',
    nodes: [
      { templateId: 'start', id: 'start', position: { x: 0, y: 0 } },
      { templateId: 'agent-community', id: 'step', name: 'Step', position: { x: 300, y: 0 } },
      { templateId: 'end', id: 'end', position: { x: 600, y: 0 } },
    ],
    edges: [{ id: 'a', source: 'start', target: 'step' }, { id: 'b', source: 'step', target: 'end' }],
  }],
});

const loadFixture = (raw = communityRaw()) => loadCommunityCatalog(raw, resolve, knownIds(), source);

const userSkill = (id: string, extra: object = {}): SkillDefinition => ({
  id, name: 'Local custom skill', description: 'A local skill', instructions: 'Local instructions.',
  icon: 'book-open', color: 'teal', builtin: false, ...extra,
}) as SkillDefinition;

/** A local skill whose content equals the community 'skill-shared' one (same content, unknown id). */
const equivalentToShared = (id: string): SkillDefinition => ({
  id, name: 'Community skill', description: '', instructions: markdown['shared.md'],
  icon: 'braces', color: 'teal', builtin: false,
});

// ── planSkillAdoption ──────────────────────────────────────────────────────

test('planSkillAdoption reuses a builtin identity without copying', () => {
  const plan = planSkillAdoption({ skillIds: ['skill-builtin'], communitySkills: [], library: [builtinSkill as SkillDefinition] });
  assert.equal(plan.remap.get('skill-builtin'), 'skill-builtin');
  assert.equal(plan.additions.length, 0);
  assert.equal(plan.skills.length, 1);
});

test('planSkillAdoption reuses a content-equivalent user skill (unknown id)', () => {
  const library = [equivalentToShared('skill-local-equivalent')];
  const plan = planSkillAdoption({
    skillIds: ['skill-shared'],
    communitySkills: [loadFixture().skills[0]],
    library,
  });
  assert.equal(plan.remap.get('skill-shared'), 'skill-local-equivalent');
  assert.equal(plan.additions.length, 0);
  assert.equal(plan.skills.length, 1);
});

test('planSkillAdoption reuses an existing id with equal content (identity)', () => {
  const library = [equivalentToShared('skill-shared')];
  const plan = planSkillAdoption({
    skillIds: ['skill-shared'],
    communitySkills: [loadFixture().skills[0]],
    library,
  });
  assert.equal(plan.remap.get('skill-shared'), 'skill-shared');
  assert.equal(plan.additions.length, 0);
});

test('planSkillAdoption copies with a fresh id when the existing id has different content', () => {
  const library = [userSkill('skill-shared', { name: 'Different local', instructions: 'Completely different.' })];
  const plan = planSkillAdoption({
    skillIds: ['skill-shared'],
    communitySkills: [loadFixture().skills[0]],
    library,
    newId: () => 'uuid-fixed',
  });
  assert.equal(plan.remap.get('skill-shared'), 'skill-uuid-fixed');
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.additions[0].id, 'skill-uuid-fixed');
  assert.equal(plan.additions[0].instructions, markdown['shared.md']);
  assert.equal(plan.additions[0].builtin, false);
  assert.equal('source' in plan.additions[0], false, 'adopted copies never carry the provenance marker');
  assert.equal(plan.skills.length, 2);
});

test('planSkillAdoption dedupes identical-content community skills within a batch', () => {
  const community = [
    loadFixture().skills[0],
    // Same content under a second incoming id.
    { ...loadFixture().skills[0], id: 'skill-shared-duplicate' } as CommunitySkill,
  ];
  const plan = planSkillAdoption({ skillIds: ['skill-shared', 'skill-shared-duplicate'], communitySkills: community, library: [] });
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.additions[0].id, 'skill-shared');
  assert.equal(plan.remap.get('skill-shared'), 'skill-shared');
  assert.equal(plan.remap.get('skill-shared-duplicate'), 'skill-shared');
  assert.equal(plan.skills.length, 1);
});

test('planSkillAdoption throws UnadoptableReferenceError for absent skills', () => {
  assert.throws(
    () => planSkillAdoption({ skillIds: ['skill-does-not-exist'], communitySkills: [], library: [] }),
    (error: unknown) => error instanceof UnadoptableReferenceError && (error as Error).message === 'Skill "skill-does-not-exist" is not available',
  );
});

// ── adoptCommunityNodeEntry ────────────────────────────────────────────────

test('adoptCommunityNodeEntry re-maps skillIds and retains the in-memory provenance', () => {
  const fixture = loadFixture();
  const node = fixture.nodes[0];
  const plan = adoptCommunityNodeEntry(node, [], fixture.skills, () => 'uuid-fixed');
  assert.equal(plan.entry.id, 'agent-community');
  assert.deepEqual(plan.entry.skillIds, ['skill-shared']);
  assert.deepEqual(plan.entry.source, { repo: 'fixture/repo', subpath: 'nodes.json', sha: 'sha-1' });
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.additions[0].id, 'skill-shared');
});

test('adoptCommunityNodeEntry reuses a content-equivalent user skill instead of copying', () => {
  const fixture = loadFixture();
  const node = fixture.nodes[0];
  const library = [equivalentToShared('skill-local')];
  const plan = adoptCommunityNodeEntry(node, library, fixture.skills);
  assert.deepEqual(plan.entry.skillIds, ['skill-local']);
  assert.equal(plan.additions.length, 0);
});

test('adoptCommunityNodeEntry copies with a fresh id when the local skill differs', () => {
  const fixture = loadFixture();
  const node = fixture.nodes[0];
  const library = [userSkill('skill-shared')]; // different content, same id
  const plan = adoptCommunityNodeEntry(node, library, fixture.skills, () => 'uuid-fixed');
  assert.deepEqual(plan.entry.skillIds, ['skill-uuid-fixed']);
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.additions[0].id, 'skill-uuid-fixed');
});

test('adoption of the same community skill twice reuses the existing store instance', () => {
  const fixture = loadFixture();
  const node = fixture.nodes[0];
  const first = adoptCommunityNodeEntry(node, [], fixture.skills);
  assert.equal(first.additions.length, 1);
  const second = adoptCommunityNodeEntry(node, first.skills, fixture.skills);
  assert.equal(second.additions.length, 0);
  assert.deepEqual(second.entry.skillIds, ['skill-shared']);
});

// ── adoptCommunityWorkflow ──────────────────────────────────────────────────

test('adoptCommunityWorkflow copies the full chain (workflow → community node → skill)', () => {
  const fixture = loadFixture();
  const workflow = fixture.workflows[0];
  assert.deepEqual(workflow.nodes.map((node) => node.id), ['start', 'step', 'end']);
  const plan = adoptCommunityWorkflow(workflow, [], fixture.skills);
  // Every node re-mapped to the store ids; the community node is embedded, never stored.
  const step = plan.workflow.nodes.find((node) => node.id === 'step')!;
  assert.equal(step.type, 'agent');
  assert.equal(step.name, 'Step');
  assert.deepEqual(step.skillIds, ['skill-shared']);
  assert.equal((step.config as { prompt: string }).prompt, 'Community task: {{input}}');
  assert.deepEqual(plan.workflow.nodes.find((node) => node.id === 'start')!.skillIds, []);
  // The instantiated workflow embeds the store skill copies, not stale load-time copies.
  assert.equal(plan.workflow.skills.length, 1);
  assert.equal(plan.workflow.skills[0].id, 'skill-shared');
  assert.equal(plan.workflow.skills[0].instructions, markdown['shared.md']);
  // Provenance never survives adoption — no `source`, no `resolvedSkills`.
  assert.equal('source' in plan.workflow, false);
  assert.ok(plan.workflow.nodes.every((node) => !('resolvedSkills' in node)));
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.additions[0].id, 'skill-shared');
});

test('adoptCommunityWorkflow re-maps template-node skill overrides into the store', () => {
  const raw = communityRaw();
  (raw.workflows[0].nodes[1] as unknown as { skillIds: string[] }).skillIds = ['skill-other'];
  const fixture = loadFixture(raw);
  const plan = adoptCommunityWorkflow(fixture.workflows[0], [], fixture.skills);
  const step = plan.workflow.nodes.find((node) => node.id === 'step')!;
  assert.deepEqual(step.skillIds, ['skill-other']);
  assert.deepEqual(plan.additions.map((skill) => skill.id), ['skill-other']);
  assert.deepEqual(plan.workflow.skills.map((skill) => skill.id), ['skill-other']);
});

test('adoptCommunityWorkflow reuses content-equivalent user skills (no copy)', () => {
  const fixture = loadFixture();
  const library = [equivalentToShared('skill-local')];
  const plan = adoptCommunityWorkflow(fixture.workflows[0], library, fixture.skills);
  const step = plan.workflow.nodes.find((node) => node.id === 'step')!;
  assert.deepEqual(step.skillIds, ['skill-local']);
  assert.equal(plan.additions.length, 0);
  assert.deepEqual(plan.workflow.skills.map((skill) => skill.id), ['skill-local']);
  assert.equal('source' in plan.workflow.skills[0], false);
});

test('adoptCommunityWorkflow copies every referenced skill once per batch', () => {
  const fixture = loadFixture();
  const second = fixture.workflows[0];
  const plan = adoptCommunityWorkflow(second, [], fixture.skills);
  assert.equal(plan.additions.length, 1);
  // A second adoption with the resulting library reuses the first copy.
  const plan2 = adoptCommunityWorkflow(second, plan.skills, fixture.skills);
  assert.equal(plan2.additions.length, 0);
  assert.deepEqual(plan2.workflow.skills.map((skill) => skill.id), ['skill-shared']);
});
