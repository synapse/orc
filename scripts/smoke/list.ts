#!/usr/bin/env node
// List the live smoke-test workflows and single-node cases without needing a .env or provider.
// This is the compact discovery view: ids + names + scenario variants, with case ids grouped by
// template. Long per-case descriptions stay in the suites' own `--list` output.
import fs from 'node:fs';
import path from 'node:path';
import { WORKFLOW_TEMPLATES } from '../../src/core/catalogs.ts';
import { loadFixtureDir } from './fixtures.ts';
import { nodeTemplates } from './node-runner.ts';
import { workflowScenarioVariants } from './scenarios.ts';

const root = path.resolve(import.meta.dirname, '../..');

function examples() {
  const dir = path.join(root, 'examples');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((file) => file.endsWith('.json')).sort().flatMap((file) => {
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      return [{ id: String(doc.id), name: String(doc.name), variants: ['default'] }];
    } catch { return []; }
  });
}

const exampleWorkflows = examples();
const workflows = [
  ...WORKFLOW_TEMPLATES.map((workflow) => ({ id: workflow.id, name: workflow.name, variants: workflowScenarioVariants(workflow.id) })),
  ...exampleWorkflows,
];
const fixtures = loadFixtureDir(path.join(import.meta.dirname, 'fixtures'));
const templates = nodeTemplates();
const cases = fixtures.reduce((count, fixture) => count + fixture.cases.length, 0);
const scenarios = workflows.reduce((count, workflow) => count + workflow.variants.length, 0);

const pad = (value: string, width: number) => value.padEnd(width);
const idWidth = Math.max(...workflows.map((workflow) => workflow.id.length));
const nameWidth = Math.min(42, Math.max(...workflows.map((workflow) => workflow.name.length)));

console.log(`Orc smoke scenarios`);
console.log(`\nWorkflow smoke — ${WORKFLOW_TEMPLATES.length} built-in + ${exampleWorkflows.length} examples = ${workflows.length} workflows, ${scenarios} scenarios`);
console.log(`  ${pad('ID', idWidth)}  ${pad('Name', nameWidth)}  Scenarios`);
for (const workflow of workflows) {
  console.log(`  ${pad(workflow.id, idWidth)}  ${pad(workflow.name, nameWidth)}  ${workflow.variants.join(', ')}`);
}

console.log(`\nSingle-node smoke — ${fixtures.length} templates, ${cases} cases`);
for (const [index, fixture] of fixtures.entries()) {
  if (index) console.log('');
  const name = templates[fixture.templateId]?.name ?? fixture.templateId;
  console.log(`  ${fixture.templateId} — ${name} (${fixture.cases.length} case${fixture.cases.length === 1 ? '' : 's'})`);
  for (const testCase of fixture.cases) console.log(`      ${testCase.id}`);
}

console.log([
  '',
  'Run a subset:',
  '  npm run smoke:workflows -- --only template-feature',
  '  npm run smoke:nodes -- --only reviewer/plan-review-carries-full-plan',
  '  npm run smoke:nodes -- --only reviewer',
  '',
  'Comma-separate several ids. Without --only, the smoke command runs everything.',
  'Full per-case descriptions: npm run smoke:nodes -- --list (or smoke:workflows -- --list).',
].join('\n'));
