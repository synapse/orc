import { WORKFLOW_TEMPLATES, BUILTIN_SKILLS } from '../src/core/catalogs.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import skillManifest from '../src/core/data/skill-manifest.json' with { type: 'json' };
import { createStore } from '../src/core/store.ts';
import { createProject, instantiateWorkflow, moveWorkflow, blankWorkflow } from '../src/core/projects.ts';
import type { Workflow } from '../src/core/schema.ts';
import { BUILTIN_LIBRARY } from '../src/core/library.ts';
import { validate } from '../src/core/graph.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-project-'));

test('the Blank workflow action builds a valid start→end workflow independent of the catalog', () => {
  const blank = blankWorkflow(BUILTIN_LIBRARY, BUILTIN_SKILLS);
  assert.equal(blank.name, 'Blank workflow');
  assert.deepEqual(blank.nodes.map((node) => node.type), ['start', 'end']);
  assert.deepEqual(blank.edges.map((edge) => [edge.source, edge.target]), [['start', 'end']]);
  assert.deepEqual(validate(blank).issues, []);
  const project = createProject('/tmp/blank-project');
  const instance = instantiateWorkflow(blank, project);
  assert.equal(instance.cwd, '/tmp/blank-project');
  assert.notEqual(instance.id, blank.id);
});

test('the same template can be added twice with independent documents and project folders', () => {
  const project = createProject('/tmp/my-project');
  const template = WORKFLOW_TEMPLATES[0];
  const first = instantiateWorkflow(template, project);
  project.workflows.push(first);
  const second = instantiateWorkflow(template, project);
  assert.notEqual(first.id, second.id);
  assert.notEqual(first.id, template.id);
  assert.equal(first.cwd, '/tmp/my-project');
  assert.equal(second.cwd, '/tmp/my-project');
  first.nodes[0].name = 'Changed';
  assert.notEqual(first.nodes[0].name, second.nodes[0].name);
  assert.notEqual(first.nodes[0].name, template.nodes[0].name);
});

test('projects and workflow edits survive restarting the store', () => {
  const dir = tmp();
  const project = createProject('/tmp/repo');
  project.workflows.push(instantiateWorkflow(WORKFLOW_TEMPLATES[0], project));
  createStore(dir).saveProject(project);
  const reopened = createStore(dir);
  assert.deepEqual(reopened.getProject(project.id), project);
  assert.equal(reopened.listProjects()[0].workflowCount, 1);
  assert.throws(() => reopened.getProject('../invalid'), /invalid id/);
  assert.throws(() => reopened.saveProject({ ...project, cwd: '' }));
  assert.throws(() => reopened.saveProject({ ...project, workflows: [project.workflows[0], project.workflows[0]] }));
  assert.throws(() => reopened.saveProject({ ...project, workflows: [{ ...project.workflows[0], cwd: '/somewhere/else' }] }));
});

test('starter workflow recipes have connected graphs and resolvable templates', () => {
  for (const template of WORKFLOW_TEMPLATES) assert.deepEqual(validate(template).issues, [], template.name);
});

test('bundled skills retain complete source instructions independently of task context', () => {
  const source = process.env.AGENT_SKILLS_DIR;
  assert.equal(BUILTIN_SKILLS.length, 33);
  assert.ok(!BUILTIN_LIBRARY.some(node => node.id.startsWith('skill-')));
  const pluginSkills = BUILTIN_SKILLS.filter(skill => skillManifest.skills.some(entry => entry.id === skill.id));
  assert.equal(pluginSkills.length, skillManifest.skills.length, 'every plugin skill is bundled');
  for (const skill of BUILTIN_SKILLS) {
    const original = skillManifest.skills.find(entry => entry.id === skill.id);
    // Locally authored built-ins have no upstream plugin copy to compare against.
    if (!original) {
      assert.ok(skill.instructions.trim().length > 0, skill.id);
      continue;
    }
    assert.equal(createHash('sha256').update(skill.instructions).digest('hex'), original.sha256, skill.id);
    if (source) assert.equal(skill.instructions, fs.readFileSync(path.join(source, skill.id.slice(6), 'SKILL.md'), 'utf8'));
  }
});

// Non-review-gated templates: their gates are deterministic (routers, approvals, scripts), not bounded review loops.
// Quality-gate-driven templates gate on the Design Quality Gate instead of a bounded review loop on the critics.
const NON_REVIEW_GATE_TEMPLATES = new Set(['template-audit-files', 'template-structured-output-gate', 'template-redact-release',
  'template-premium-website', 'template-website-redesign', 'template-visual-polish', 'template-frontend-quality-audit', 'template-design-system-architect',
  // Resume-work is a deterministic inspect-and-resume flow (no review, no branch), not a review-gated template.
  'template-resume-work',
  // Linear, approval- or router-gated flows with no review loop by design.
  'template-investigate', 'template-cross-repo-change', 'template-compare-implementations', 'template-verify-migration',
  'template-idea-to-spec', 'template-parallel-review', 'template-observability-check', 'template-verify-deployment']);
test('starter workflows gate planning and implementation with bounded review feedback', () => {
  // Review-gated starter templates: a Review or a tests gate is what these workflows loop around.
  // The deterministic gate/transform templates are excluded (named above, not inferred by shape).
  for (const template of WORKFLOW_TEMPLATES.filter((w) => w.id !== 'template-blank' && !NON_REVIEW_GATE_TEMPLATES.has(w.id))) {
    const reviews = template.nodes.filter((n) => n.type === 'review');
    assert.ok(reviews.length || template.nodes.some((n) => n.type === 'code' && n.config.branch), template.name); // a Review or a tests gate
    for (const review of reviews) {
      const good = template.edges.find((e) => e.source === review.id && e.sourceHandle === 'good');
      const bad = template.edges.find((e) => e.source === review.id && e.sourceHandle === 'bad');
      if (template.id === 'template-build' && review.id === 'review-2') {
        // Task acceptance is the foreach's own bound: the good edge loops back to the task list ("Run tasks in order")
        // to advance to the next task, so it must loop, and must be bounded by the task count, not a feedback loop.
        assert.ok(good && good.loop && good.target === 'tasks', review.name);
        assert.equal(good.loop?.onExhausted, 'fail', review.name);
        assert.ok((good.loop?.maxCycles ?? 0) <= 20, review.name);
      } else {
        assert.ok(good && !good.loop, review.name);
      }
      assert.ok(bad, review.name);
      if (template.id === 'devils-advocate-demo') {
        // The verify-only template is read-only (no fixer can loop back): its bad exit is the terminal verdict, not a bounded loop.
        assert.ok(!template.edges.some(e => e.target === bad.target && e.loop), review.name);
        assert.notEqual(template.nodes.find((n) => n.id === bad.target)?.type, 'start');
        continue;
      }
      if (template.id === 'template-explore') {
        // The reviews are a linear attempt chain (each bad exit builds the next attempt), not bounded feedback loops.
        assert.ok(!template.edges.some(e => e.target === bad.target && e.loop), review.name);
        assert.notEqual(template.nodes.find((n) => n.id === bad.target)?.type, 'start');
        continue;
      }
      if (template.id === 'template-verify') {
        // The bounded loop is around the devil's advocate (the review's bad edges lead into it), not the review itself.
        assert.ok(bad, review.name);
        assert.ok(template.edges.some(e => e.loop && e.loop.maxCycles <= 3 && e.loop.onExhausted === 'fail'), review.name);
        assert.notEqual(template.nodes.find((n) => n.id === bad.target)?.type, 'start');
        continue;
      }
      if (template.id === 'template-review-pr') {
        // The devil's-advocate verify is read-only: good and bad both reach the posting approval,
        // which reads the verdict in its message. Its bad exit is the terminal verdict, not a loop.
        assert.ok(!template.edges.some(e => e.target === review.id && e.loop), review.name);
        assert.notEqual(template.nodes.find((n) => n.id === bad.target)?.type, 'start');
        continue;
      }
      // The loop back may sit at the end of a forward chain (fixer → re-run tests ↺ review), not only on bad itself.
      const downstream = new Set([bad.target]);
      let grew = true;
      while (grew) { grew = false; for (const e of template.edges) if (!e.loop && downstream.has(e.source) && !downstream.has(e.target)) { downstream.add(e.target); grew = true; } }
      const back = bad.loop ? bad : template.edges.find(e => e.target === review.id && e.loop && downstream.has(e.source));
      // template-build's task-acceptance loop and template-factory's spec-review loop are deliberately wider;
      // every other bounded review loop is capped at 3.
      const maxReviewLoop = template.id === 'template-build' ? 20 : (template.id === 'template-factory' && review.id === 'spec-review' ? 4 : 3);
      assert.ok(back?.loop && back.loop.maxCycles <= maxReviewLoop && back.loop.onExhausted === 'fail', review.name);
      assert.notEqual(template.nodes.find((n) => n.id === bad.target)?.type, 'start');
    }
  }
  const feature = WORKFLOW_TEMPLATES.find((w) => w.id === 'template-feature')!;
  const names = feature.nodes.map((n) => n.name);
  assert.ok(names.indexOf('Specification review') < names.indexOf('Implement & test'));
  assert.ok(names.indexOf('Implementation review') > names.indexOf('Implement & test'));
  assert.ok(!names.includes('Test Driven Development'));
});

test('skill prompts containing GitHub Actions expressions remain literal and runnable', async () => {
  const { render } = await import('../src/core/graph.ts');
  const example = '${{ secrets.CI_DB_PASSWORD }} and ${{ inputs.version }} with {{start}}';
  assert.equal(render(example, (key) => key === 'start' ? 'task' : undefined), '${{ secrets.CI_DB_PASSWORD }} and ${{ inputs.version }} with task');
  for (const skill of BUILTIN_SKILLS) {
    const recipe = structuredClone(WORKFLOW_TEMPLATES[0]);
    recipe.nodes[1].skillIds = [skill.id];
    recipe.skills = BUILTIN_SKILLS;
    assert.deepEqual(validate(recipe).issues, [], skill.name);
  }
});

test('instance names stay unique when earlier copies have been removed', () => {
  const project = createProject('/tmp/project');
  const template = WORKFLOW_TEMPLATES[0];
  const first = instantiateWorkflow(template, project);
  project.workflows.push(first);
  const second = instantiateWorkflow(template, project);
  project.workflows = [second];
  const next = instantiateWorkflow(template, project);
  assert.notEqual(next.name, second.name);
});


test('named projects each retain their own workflow instances', () => {
  const dir = tmp();
  const store = createStore(dir);
  const one = createProject('/tmp/one', 'Website redesign');
  const two = createProject('/tmp/two', 'API service');
  one.workflows.push(instantiateWorkflow(WORKFLOW_TEMPLATES[0], one));
  two.workflows.push(instantiateWorkflow(WORKFLOW_TEMPLATES[0], two));
  store.saveProject(one); store.saveProject(two);
  assert.equal(store.getProject(one.id).name, 'Website redesign');
  assert.equal(store.getProject(two.id).name, 'API service');
  assert.notEqual(one.workflows[0].id, two.workflows[0].id);
  for (const project of store.listProjects()) {
    assert.equal(project.workflows.length, 1);
    assert.equal(project.workflows[0].name, WORKFLOW_TEMPLATES[0].name);
  }
});

test('removing a project preserves its connected folder, files, and other projects', () => {
  const dir = tmp();
  const folder = tmp();
  fs.writeFileSync(path.join(folder, 'keep.txt'), 'project files');
  const store = createStore(dir);
  const project = createProject(folder, 'Remove this record');
  const other = createProject(folder, 'Keep this record');
  store.saveProject(project); store.saveProject(other);
  store.deleteProject(project.id);
  assert.deepEqual(store.listProjects().map((p) => p.id), [other.id]);
  assert.equal(fs.readFileSync(path.join(folder, 'keep.txt'), 'utf8'), 'project files');
  assert.throws(() => store.deleteProject('../outside'), /invalid id/);
});

test('renaming a workflow node updates connections and prompt references only in that workflow', async () => {
  const { renameWorkflowNode } = await import('../src/core/workflow-edits.ts');
  const project = createProject('/tmp/repo');
  const original = instantiateWorkflow(WORKFLOW_TEMPLATES.find((w) => w.id === 'template-build')!, project);
  const targetIndex = original.nodes.findIndex(node => node.id === 'step-2');
  assert.equal(original.nodes[targetIndex].type, 'agent');
  if (original.nodes[targetIndex].type !== 'agent') throw new Error('Expected agent');
  original.nodes[targetIndex].config = { ...original.nodes[targetIndex].config, prompt: 'Read {{nodes.step-1.outputs.text}} and {{nodes.step-10.outputs.text}}; ${{nodes.step-1.outputs.text}}' };
  const changed = renameWorkflowNode(original, 'step-1', 'planner');
  assert.equal(changed.nodes[1].id, 'planner');
  assert.equal(changed.edges[0].target, 'planner');
  assert.equal(changed.edges[1].source, 'planner');
  assert.ok(changed.nodes[targetIndex].type === 'agent');
  assert.equal(changed.nodes[targetIndex].config.prompt, 'Read {{nodes.planner.outputs.text}} and {{nodes.step-10.outputs.text}}; ${{nodes.step-1.outputs.text}}');
  assert.equal(original.nodes[1].id, 'step-1');
  assert.throws(() => renameWorkflowNode(original, 'step-1', 'end'), /unique/);
  assert.throws(() => renameWorkflowNode(original, 'step-1', 'bad.id'), /letters/);
});

test('workflow node information and model overrides persist independently of the library and other instances', () => {
  const store = createStore(tmp());
  const project = createProject('/tmp/repo');
  const one = instantiateWorkflow(WORKFLOW_TEMPLATES.find((w) => w.id === 'template-build')!, project);
  const two = instantiateWorkflow(WORKFLOW_TEMPLATES.find((w) => w.id === 'template-build')!, project);
  assert.ok(one.nodes[1].type === 'agent');
  one.nodes[1] = { ...one.nodes[1], name: 'Project planner', description: 'Workflow-specific context', config: { ...one.nodes[1].config, model: 'custom-model', effort: 'high', prompt: 'Only in this workflow' } };
  project.workflows.push(one, two);
  store.saveProject(project);
  const saved = store.getProject(project.id);
  assert.equal(saved.workflows[0].nodes[1].description, 'Workflow-specific context');
  assert.ok(saved.workflows[0].nodes[1].type === 'agent');
  assert.ok(saved.workflows[1].nodes[1].type === 'agent');
  assert.equal(saved.workflows[0].nodes[1].config.model, 'custom-model');
  assert.notEqual(saved.workflows[1].nodes[1].config.prompt, 'Only in this workflow');
  assert.notEqual(store.getLibrary().find((n) => n.id === 'planner')?.config.prompt, 'Only in this workflow');
});

test('moveWorkflow reorders a workflow and returns the same array for no-ops', () => {
  const workflows = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C' },
    { id: 'd', name: 'D' },
  ] as Workflow[];

  const moved = moveWorkflow(workflows, 'a', 2);
  assert.deepEqual(moved.map((w) => w.id), ['b', 'c', 'a', 'd']);

  const toEnd = moveWorkflow(workflows, 'a', 3);
  assert.deepEqual(toEnd.map((w) => w.id), ['b', 'c', 'd', 'a']);

  const toStart = moveWorkflow(workflows, 'd', 0);
  assert.deepEqual(toStart.map((w) => w.id), ['d', 'a', 'b', 'c']);

  // No-op: same position or unknown id returns the same array instance
  assert.equal(moveWorkflow(workflows, 'b', 1), workflows);
  assert.equal(moveWorkflow(workflows, 'missing', 2), workflows);

  // Out-of-range target clamps to the last position
  assert.deepEqual(moveWorkflow(workflows, 'a', 99).map((w) => w.id), ['b', 'c', 'd', 'a']);
});
