import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');

test('smoke:list lists both smoke suites and prints the --only forms', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['smoke:list'], 'tsx scripts/smoke/list.ts');
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/smoke/list.ts'], {
    cwd: root, encoding: 'utf8', timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Orc smoke scenarios/);
  assert.match(result.stdout, /Workflow smoke — 45 built-in \+ 2 examples = 47 workflows/);
  assert.match(result.stdout, /^\s+template-feature\s+Feature development\s+default, alternate, terse$/m, 'lists workflow ids and scenarios');
  assert.match(result.stdout, /Single-node smoke — 23 templates, 149 cases/);
  assert.match(result.stdout, /^\s+reviewer — Reviewer \(\d+ cases\)$/m, 'groups case ids under their template');
  assert.match(result.stdout, /^\s+plan-review-carries-full-plan$/m, 'lists case ids');
  assert.match(result.stdout, /npm run smoke:workflows -- --only template-feature/);
  assert.match(result.stdout, /npm run smoke:nodes -- --only reviewer\/plan-review-carries-full-plan/);
  assert.match(result.stdout, /npm run smoke:nodes -- --only reviewer$/m, 'shows how to run a whole template');
  assert.doesNotMatch(result.stdout, /ORC_SMOKE/, 'listing does not need provider configuration');
  assert.doesNotMatch(result.stdout, /A plan review must reproduce the whole reviewed plan/, 'the list stays compact instead of printing descriptions');
});
