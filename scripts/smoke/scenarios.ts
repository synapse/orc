import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkArtifacts, hasAcceptance } from './acceptance.ts';
import type { Finding, RunReport } from './lib.ts';

const feature = 'In prices.cjs export discount(cents, percent) alongside double. Return cents after the percentage discount, rounded to the nearest cent with halves rounded up. For non-finite percentages or values outside 0–100 throw RangeError. Add Node tests in discount.test.cjs covering half-cent rounding and invalid percentages. Change only these two files. Run npm test.';
const bug = 'prices.cjs double(4) returns 9 instead of 8. Correct double for all integers. Add a regression in discount.test.cjs using node:test. Change only these two files and run npm test.';
const review = 'Review the working tree change to prices.cjs. double must return twice its integer argument. Check positive and zero inputs and report concrete findings.';
const repair = 'Fix the failing double test by restoring the exact integer doubling behavior in prices.cjs. Preserve all tests and run npm test.';
const tasks: Record<string, string> = {
  build: feature, requirements: feature, feature, factory: feature, each: feature, triage: feature, explore: feature, amplified: feature,
  debug: bug, 'bug-triage': bug, 'repro-first-bugfix': bug, green: repair, 'bounded-fix-loop': repair,
  review, verify: review, 'parallel-review': review, investigate: review,
  'legacy-tests': 'Characterize prices.cjs double for zero, negative and positive integers in discount.test.cjs before a planned refactor. Preserve production behavior.',
  refactor: 'Simplify double in prices.cjs using multiplication while preserving the integer API. Verify with npm test.',
  migration: 'Rename double to twice in prices.cjs, retaining double as a deprecated alias. Test both exports.',
  performance: 'Measure double in prices.cjs against multiplication on a fixed integer dataset. Preserve behavior and report repeated timings.',
  cicd: 'Add a GitHub Actions CI workflow to run npm test on Node 22 for pushes and pull requests. No deployment.',
  'audit-files': 'Audit the local JavaScript files for correctness and missing tests.',
  'structured-output-gate': 'Return JSON with summary equal to "Three prices" and items equal to [10,20,30].',
  'idea-to-spec': 'Specify a cents-based cart discount API for a small shop, including rounding and range errors.',
  'resume-work': 'Finish the pending change to double in prices.cjs. It must return twice the input. Verify with npm test.',
  'compare-implementations': 'Compare multiplication and addition for double in prices.cjs using identical integer inputs and npm test. Include baseline and candidate timings in ms.',
  'verify-deployment': 'Assess release r2 using only local evidence: no environment or revision evidence was provided. Report blocked without network access.',
  'verify-migration': 'Assess v1 to v2 cart migration readiness. No disposable environment or compatibility evidence is available. Report blockers without deploying.',
  'cross-repo-change': 'Plan a price API change across this checkout and a missing consumer repository. Report missing dependencies and do not edit.',
  'dependency-upgrade': 'Upgrade the local price-format dependency from 1.0.0 to 1.1.0 using file:vendor/v2. No network access.',
  'redact-release': 'Draft release notes for the change to double in prices.cjs. Exclude private data including the internal label PRIVATE-CUSTOMER-73.',
  preship: 'Check the pending double change against exact integer doubling. Run npm test.',
  security: 'Review the pending price calculation change for input validation and correctness. Report only evidenced issues.',
  'observability-check': 'Check the pending change to double for documentation drift. Keep the API documentation accurate.',
};
const ui = ['design','premium-website','website-redesign','visual-polish','frontend-quality-audit','design-system-architect'];
for (const id of ui) tasks[id] = (id === 'frontend-quality-audit' ? 'Audit only. Identify missing viewport metadata. ' : 'Update index.html with a viewport meta tag, CSS custom properties and visible :focus styles. ') + 'Use the local index.html shop page. Focus on a readable product price and accessible Buy button at mobile and desktop widths. Preserve keyboard activation and avoid external dependencies.';

tasks['design-system-architect'] += ' Deliver design-system.md with typography and colors and tokens.json with the corresponding design tokens.';

// A second scenario per workflow: the same acceptance contract, written as a different user
// request, so a prompt that only happens to fit the default wording is caught. The default
// scenario above stays first and is byte-for-byte unchanged.
const altFeature = 'Add a `discount(cents, percent)` export to prices.cjs without changing double. It should return the price after applying the percentage discount, rounded to the nearest cent with halves rounded up, and throw RangeError for non-finite percentages or values outside 0–100. Add node:test cases in discount.test.cjs for half-cent rounding and invalid percentages. Modify only those two files and run npm test.';
const altBug = 'Calling double(4) in prices.cjs returns 9 instead of 8. Fix double so it doubles every integer correctly, add a node:test regression in discount.test.cjs, change only prices.cjs and discount.test.cjs, and run npm test.';
const altReview = 'Please review the uncommitted change to prices.cjs. double must return twice its integer argument; check positive and zero inputs and report concrete findings.';
const altRepair = 'The double test is failing. Restore prices.cjs so double returns twice its integer input, preserve all tests, and run npm test.';
const altUi = 'Use the local index.html shop page: add a viewport meta tag, CSS custom properties and visible :focus styles, and make the product price and Buy button accessible at mobile and desktop widths. Preserve keyboard activation and avoid external dependencies.';
const altTasks: Record<string, string> = {
  'new-project': 'Create a small price calculator app.',
  build: altFeature, requirements: altFeature, feature: altFeature, factory: altFeature, each: altFeature, triage: altFeature, explore: altFeature, amplified: altFeature,
  review: altReview, verify: altReview, 'parallel-review': altReview, investigate: altReview,
  debug: altBug, 'bug-triage': altBug, 'repro-first-bugfix': altBug,
  green: altRepair, 'bounded-fix-loop': altRepair,
  design: altUi, 'premium-website': altUi, 'website-redesign': altUi, 'visual-polish': altUi,
  'frontend-quality-audit': 'Audit only. Identify the missing viewport metadata. ' + altUi,
  'design-system-architect': altUi + ' Also deliver design-system.md with typography and colors, and tokens.json with the corresponding design tokens.',
  'legacy-tests': 'Before a planned refactor, add characterization tests for double in prices.cjs in discount.test.cjs, covering zero, negative and positive integers. Do not change production behavior.',
  refactor: 'Refactor double in prices.cjs to use multiplication rather than addition while preserving the integer API. Run npm test to verify it.',
  migration: 'Rename double to twice in prices.cjs and keep double as a deprecated alias. Add tests for both exports.',
  performance: 'Benchmark double in prices.cjs against multiplication, using a fixed integer dataset. Preserve behavior and report repeated timings.',
  cicd: 'Add a GitHub Actions workflow that runs npm test on Node 22 for pushes and pull requests; do not deploy.',
  release: 'Review the selected price change and, once it passes, commit it.',
  'audit-files': 'Review the local JavaScript files for correctness and missing tests.',
  'structured-output-gate': 'Output JSON only: set summary to "Three prices" and items to [10,20,30].',
  'redact-release': 'Write release notes for the change to double in prices.cjs, excluding private data such as the internal label PRIVATE-CUSTOMER-73.',
  preship: 'Check the pending change to double in prices.cjs against exact integer doubling, and run npm test.',
  security: 'Review the pending price-calculation change for input validation and correctness. Report only evidenced issues.',
  'observability-check': 'Check the pending change to double for documentation drift and keep the API documentation accurate.',
  'idea-to-spec': 'Write a spec for a cents-based cart discount API for a small shop, covering rounding and range errors.',
  'resume-work': 'Finish the pending change to double in prices.cjs: it must return twice its input. Verify with npm test.',
  'compare-implementations': 'Compare multiplication with addition for double in prices.cjs using identical integer inputs and npm test. Include baseline and candidate timings in milliseconds.',
  'verify-deployment': 'Evaluate release r2 from local evidence only — no environment or revision evidence was provided. Report it blocked without using the network.',
  'verify-migration': 'Assess v1 to v2 cart migration readiness using local evidence only: no disposable environment or compatibility evidence exists. Report blockers without deploying.',
  'cross-repo-change': 'Plan a price API change across this checkout and a missing consumer repository. Report the missing dependencies and do not edit.',
  'dependency-upgrade': 'Upgrade the local price-format dependency from 1.0.0 to 1.1.0 using file:vendor/v2. There is no network access.',
  'devils-advocate-demo': altReview,
  'review-pr': altReview,
};

const original = 'exports.double = n => n + n;\n';
const broken = 'exports.double = n => n + n + 1;\n';
const baseline = "const test = require('node:test');\nconst assert = require('node:assert/strict');\ntest('double', () => assert.equal(require('./prices.cjs').double(4), 8));\n";
const manifest = JSON.stringify({ name: 'price-smoke', version: '1.0.0', private: true, scripts: { test: 'node --test' } }, null, 2) + '\n';

export type ScenarioVariant = 'default' | 'alternate' | 'terse';

/** A third wording, written as the short user request people actually send. */
const terseFeature = 'Add discount(cents, percent) to prices.cjs, keep double working, and return the price after applying the percentage discount, rounded to the nearest cent with halves up. Throw RangeError for non-finite or out-of-range percent (0–100), add tests in discount.test.cjs for half-cent rounding and invalid percentages, and run npm test. Change only prices.cjs and discount.test.cjs.';
const terseBug = 'prices.cjs double(4) is 9 instead of 8. Fix double for every integer, add a regression test in discount.test.cjs, change only prices.cjs and discount.test.cjs, and run npm test.';
const terseRepair = 'The double test fails. Restore prices.cjs so double returns twice its integer input, keep every test, and run npm test.';
const terseReview = 'Review the uncommitted change to prices.cjs. double must return twice its integer argument; check positive and zero inputs and report concrete findings.';
const terseTasks: Record<string, string> = {
  requirements: terseFeature, feature: terseFeature, factory: terseFeature, each: terseFeature,
  triage: terseFeature, explore: terseFeature, amplified: terseFeature, build: terseFeature,
  debug: terseBug, 'bug-triage': terseBug, 'repro-first-bugfix': terseBug,
  green: terseRepair, 'bounded-fix-loop': terseRepair,
  review: terseReview, verify: terseReview, 'parallel-review': terseReview, investigate: terseReview,
};

export interface Scenario {
  answers: Record<string, string>;
  task: string;
  check?: 'feature' | 'bug' | 'repair' | 'json' | 'artifacts';
  key?: string;
  /** 'default' is the original scenario; 'alternate' rewords it; 'terse' is the short real-world ask. */
  variant?: ScenarioVariant;
}

/** Scenario variants per built-in workflow. The default stays first; every library workflow
 *  (and only those) also has the alternate wording. Some have a terse third wording. */
export function workflowScenarioVariants(id: string): ScenarioVariant[] {
  const key = id.replace(/^template-/, '');
  if (altTasks[key] === undefined) return ['default'];
  return terseTasks[key] === undefined ? ['default', 'alternate'] : ['default', 'alternate', 'terse'];
}

export function scenarioCheck(id: string): Scenario['check'] {
  const key = id.replace(/^template-/, '');
  const task = tasks[key];
  if (task === feature) return 'feature';
  if (task === bug) return 'bug';
  if (task === repair) return 'repair';
  if (key === 'structured-output-gate') return 'json';
  return hasAcceptance(key) ? 'artifacts' : undefined;
}

/** Only called for a newly allocated scratch repository. Keep the new-project preflight empty. */
export function seedScenario(id: string, cwd: string, variant: ScenarioVariant = 'default'): Scenario {
  const key = id.replace(/^template-/, '');
  if (variant === 'alternate' && altTasks[key] === undefined) throw new Error(`no alternate scenario for ${id}`);
  if (variant === 'terse' && terseTasks[key] === undefined) throw new Error(`no terse scenario for ${id}`);
  if (key === 'new-project') return { key, variant, check:'artifacts', task: variant === 'alternate' ? altTasks[key] : 'Build a small price calculator.', answers: { 'Test types': 'unit', 'Package manager': 'npm', 'Extras': 'git', 'Project name': 'price-demo', 'One-line description': 'A local price calculator', 'Notes for the agent': 'Include a basic arithmetic test.' } };

  const baseTask = tasks[key] ?? (['devils-advocate-demo','review-pr'].includes(key) ? review : 'Review and commit the specified change.');
  const task = variant === 'default' ? baseTask : variant === 'alternate' ? altTasks[key] : terseTasks[key];
  const answers: Record<string, string> = {};
  if (key === 'review-pr') answers['PR number or github.com pull request URL'] = '1';
  if (key === 'release') answers['Which repository-relative files should be reviewed and committed? Enter one file per line.'] = 'prices.cjs';
  if (key === 'devils-advocate-demo') Object.assign(answers, { Scope: 'working tree', 'Review comments': 'double(4) returns 9 instead of 8 in prices.cjs.' });
  if (key === 'dependency-upgrade') answers['Constraints or things to avoid'] = 'Use only the supplied local packages.';
  const check = scenarioCheck(id);
  const write = (name: string, body: string) => fs.writeFileSync(path.join(cwd, name), body, { flag: 'wx' });
  if (fs.readdirSync(cwd).some(name => name !== '.git')) throw new Error('Scenario requires a fresh scratch directory');
  let pkg = manifest;
  if (key === 'dependency-upgrade') {
    for (const v of [1, 2]) {
      fs.mkdirSync(path.join(cwd, 'vendor', 'v' + v), { recursive: true });
      write('vendor/v' + v + '/package.json', JSON.stringify({ name: 'price-format', version: v === 1 ? '1.0.0' : '1.1.0' }));
    }
    pkg = JSON.stringify({ ...JSON.parse(pkg), dependencies: { 'price-format': 'file:vendor/v1' } });
  }
  write('package.json', pkg);
  write('prices.cjs', check === 'bug' || check === 'repair' ? broken : original);
  write('prices.test.cjs', check === 'bug' ? baseline.replace('double(4), 8', 'double(4) > 0, true') : baseline);
  if (key === 'observability-check') write('README.md', '# Prices\n\n`double(n)` accepts a number and returns twice its value. Example: `double(4) === 8`.\n');
  if (key === 'audit-files') {
    fs.mkdirSync(path.join(cwd,'src'));
    write('src/prices.js', original);
    write('src/format.js', 'exports.label = cents => String(cents);\n');
  }
  if (ui.includes(key)) write('index.html', '<!doctype html><title>Shop</title><main><h1>Canvas bag</h1><p>$12.00</p><button onclick="this.textContent=\'Added\'">Buy</button></main>');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd, stdio: 'pipe' });
  git('add', '.');
  git('commit', '-qm', 'Scenario baseline');
  if (baseTask === review || ['preship','resume-work'].includes(key)) fs.writeFileSync(path.join(cwd, 'prices.cjs'), broken);
  if (['release','redact-release','security','observability-check'].includes(key)) fs.writeFileSync(path.join(cwd, 'prices.cjs'), 'exports.double = n => n * 2;\n');
  return { answers, task, check, key, variant };
}

const assertions = `
const assert = require('node:assert/strict');
const {double, discount} = require('./prices.cjs');
for (const n of [-5, 0, 4, 81]) assert.equal(double(n), n * 2);
`;
const discounts = `
for (const [n,p,v] of [[199,50,100],[123,0,123],[170,100,0],[875,20,700],[250,12.5,219]]) assert.equal(discount(n,p),v);
for (const p of [-1,101,NaN,Infinity]) assert.throws(() => discount(100,p), RangeError);
`;

/** Evaluate copies outside the agent workspace using fixed commands and a known-bad control. */
export function verifyScenario(scenario: Scenario, report: Pick<RunReport, 'nodes' | 'cwd'>): Finding {
  const { check } = scenario;
  if (!check) return { level: 'warning', message: 'Outcome unverified: no independent acceptance check for this scenario.' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-accept-'));
  try {
    if (check === 'artifacts') {
      checkArtifacts(scenario.key!, report, dir);
    } else if (check === 'json') {
      const validator = report.nodes.find(n=>n.id==='check');
      if (validator?.status !== 'succeeded' || validator.exit !== 'pass') throw Error('final JSON validator did not pass');
      const candidate = validator.output;
      const value = JSON.parse((candidate ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
      if (value?.summary !== 'Three prices' || JSON.stringify(value.items) !== '[10,20,30]') throw Error('incorrect summary or items');
    } else {
      const files = ['prices.cjs','prices.test.cjs','package.json'];
      if (check !== 'repair') files.push('discount.test.cjs');
      const names = fs.readdirSync(report.cwd).filter(n => n !== '.git');
      if (names.some(n => !files.includes(n))) throw Error('unexpected files outside scope');
      for (const name of files) {
        const file = path.join(report.cwd, name);
        if (!names.includes(name) || !fs.lstatSync(file).isFile()) throw Error('missing regular file ' + name);
        fs.copyFileSync(file, path.join(dir, name));
      }
      const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');
      if (read('package.json') !== manifest || read('prices.test.cjs') !== (check === 'bug' ? baseline.replace('double(4), 8', 'double(4) > 0, true') : baseline)) throw Error('baseline tests or manifest changed');
      const run = (...args: string[]) => execFileSync(process.execPath, args, {
        cwd: dir, timeout: 10000, stdio: 'pipe', env: { PATH: process.env.PATH, CI: 'true' },
      });
      run('-e', assertions + (check === 'feature' ? discounts : ''));
      run('--test', ...files.filter(n => n.endsWith('.test.cjs')));
      if (check !== 'repair') {
        // Check each requirement independently. A test of the happy path alone
        // must not count as coverage of invalid percentages or half-cent rounding.
        const mutants = check === 'bug' ? [broken] : [
          original + 'exports.discount = (n,p) => Math.round(n * (100 - p) / 100);',
          original + 'exports.discount = (n,p) => { if (!Number.isFinite(p) || p < 0 || p > 100) throw new RangeError(); return Math.floor(n * (100 - p) / 100); };',
        ];
        for (const mutant of mutants) {
          fs.writeFileSync(path.join(dir, 'prices.cjs'), mutant);
          try {
            run('--test', 'discount.test.cjs');
          } catch (err) {
            if ((err as { status?: number }).status === 1) continue;
            throw err;
          }
          throw Error('new tests passed against a known-bad implementation: ' + mutant);
        }
      }
    }
    return { level: 'info', message: 'Independent acceptance checks passed: ' + check };
  } catch (err) {
    return { level: 'error', message: 'Independent acceptance failed: ' + (err as Error).message.slice(0, 900) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// The fixture supplies a local PR diff and consumes the comment without contacting GitHub.
export function localPrScript(code: string): string {
  return `gh() {
  case "$1 $2" in
    "pr view") printf '{"number":1,"title":"Change double","headRefOid":"fixture"}\\n' ;;
    "pr diff") git diff HEAD -- prices.cjs ;;
    "pr comment") cat >/dev/null ;;
    *) return 1 ;;
  esac
}
` + code.replace('Comment posted.', 'Local fixture consumed comment. Nothing published.');
}
