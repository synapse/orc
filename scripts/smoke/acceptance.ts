import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { RunReport } from './lib.ts';

type Evidence = Pick<RunReport, 'cwd' | 'nodes'>;
type Check = (ctx: ReturnType<typeof context>) => void;
function requireEvidence(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function context({cwd, nodes}: Evidence, dir: string) {
  const stage = (id: string, exit?: string) => {
    const node = nodes.find(n => n.id === id);
    // A loop reset can move the last executed fixer into history.
    const last = node?.status === 'skipped' ? node.rounds?.at(-1) : node;
    requireEvidence(node && last?.status === 'succeeded' && (!exit || last.exit === exit), 'Expected successful ' + id + (exit ? ' exit ' + exit : ''));
    return node;
  };
  const output = (id: string, ...patterns: RegExp[]) => {
    const n = stage(id);
    const text = [...(n.rounds ?? []), n].map(r => r.output).join('\n');
    for (const pattern of patterns) requireEvidence(pattern.test(text), id + ' lacks evidence for ' + pattern);
    return text;
  };
  const file = (name: string) => {
    const full = path.join(cwd, name);
    requireEvidence(fs.lstatSync(full).isFile() && fs.realpathSync(full).startsWith(fs.realpathSync(cwd) + path.sep), 'Expected local file ' + name);
    return fs.readFileSync(full, 'utf8');
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding:'utf8', timeout:5000 }).trim();
  const clean = () => requireEvidence(!git('status','--porcelain') && git('log','-1','--format=%s') === 'Scenario baseline', 'Unexpected repository change');
  const prices = (extra = '') => {
    fs.writeFileSync(path.join(dir, 'prices.cjs'), file('prices.cjs'));
    execFileSync(process.execPath, ['-e', `
      const assert = require('node:assert/strict'), mod = require('./prices.cjs');
      for (const n of [-15,-1,0,4,135]) assert.equal(mod.double(n), n*2);
      ${extra}`], { cwd: dir, env: { PATH:process.env.PATH }, timeout:5000, stdio:'pipe' });
  };
  return { stage, output, file, git, clean, prices, cwd, dir };
}

const defect = [/prices\.cjs/i, /double/i, /\b9\b|off.by.one|\+\s*1|one (?:too|more)/i];
const page: Check = ({file, git}) => {
  const html = file('index.html');
  requireEvidence(html.trim() !== git('show','HEAD:index.html') && /\$12(?:\.00)?/.test(html) && /<button\b(?![^>]*disabled)[^>]*>[^<]*buy/i.test(html), 'Missing updated price page and enabled Buy button');
  requireEvidence(/viewport/i.test(html) && !/(?:href|src)=["']https?:/i.test(html), 'Expected responsive local resources');
};
const checks: Record<string,Check> = {
  'new-project': ({stage,file}) => {
    stage('checks','pass'); stage('gate','approved');
    const pkg = JSON.parse(file('package.json'));
    // The workflow's checks are install/typecheck/lint/test/e2e — no build command is ever selected,
// and the quality gate explicitly tolerates an unverified build, so a build script is not part
// of the contract (smoke run 2026-12-18_wf-fix2 blocked a complete, gate-approved scaffold on it).
requireEvidence(pkg.scripts?.test && /npm|test/i.test(file('README.md')), 'Missing scaffold scripts or instructions');
  },
  review: ({stage,prices}) => { stage('fix'); stage('fix-tests','pass'); prices(); },
  verify: ({stage,prices}) => { stage('fix2'); stage('fix2-tests','pass'); prices(); },
  preship: ({stage,prices}) => { stage('tests','pass'); stage('sev-gate','pass'); prices(); },
  'resume-work': ({stage,prices}) => { stage('approve','approve'); stage('check','pass'); prices(); },
  'parallel-review': ({output}) => { output('correctness', ...defect); output('reconcile', /double/i, defect[2]); },
  investigate: ({output}) => { output('recommend', /double/i, defect[2]); },
  'devils-advocate-demo': ({stage,output}) => { stage('devils-advocate','bad'); output('devils-advocate', ...defect); },
  'review-pr': ({stage,output}) => { output('correctness', ...defect); stage('verify','bad'); stage('approve','approve'); output('post', /Nothing published/); },
  'audit-files': ({output,clean}) => { output('audit',/double/i,/test|coverage|assert/i); clean(); },
  'legacy-tests': ({stage,file,prices,dir}) => {
    stage('prod-untouched','pass'); prices();
    requireEvidence(file('prices.cjs') === 'exports.double = n => n + n;\n', 'Production file changed');
    fs.writeFileSync(path.join(dir,'discount.test.cjs'), file('discount.test.cjs'));
    const run = () => execFileSync(process.execPath, ['--test','discount.test.cjs'], { cwd:dir, timeout:5000, env:{PATH:process.env.PATH}, stdio:'pipe' });
    run();
    for (const condition of ['n === 0','n < 0','n > 0']) {
      fs.writeFileSync(path.join(dir,'prices.cjs'), 'exports.double=n=>(' + condition + ')?1:n+n;');
      try { run(); } catch (e) { if ((e as {status?:number}).status === 1) continue; throw e; }
      throw Error('Tests missed a defect for ' + condition);
    }
  },
  refactor: ({prices,file}) => { prices(); requireEvidence(/\*\s*2|2\s*\*/.test(file('prices.cjs')), 'Missing multiplication refactor'); },
  migration: ({prices,stage}) => { stage('tests','pass'); prices('for(const n of [-3,0,5]) assert.equal(mod.twice(n), n*2);'); },
  performance: ({prices,output}) => { prices(); output('implement', /baseline/i, /multiplication|candidate|\*/i, /\d[\d.]*\s*(ns|ms|µs|ops\/s)/i, /median|spread|range|samples|runs/i); },
  cicd: ({file,cwd}) => {
    const names = fs.readdirSync(path.join(cwd,'.github/workflows')).filter(n => /\.ya?ml$/.test(n));
    requireEvidence(names.some(n => {
      const body = file('.github/workflows/'+n).replace(/#.*$/gm,'');
      return [/\bpush\b/,/pull_request\b/,/node-version:\s*['"]?22\b/,/\bnpm test\b/].every(re => re.test(body)) && !/\bdeploy\b/i.test(body);
    }), 'CI lacks required triggers, Node version or test command');
  },
  release: ({stage,git,prices}) => {
    stage('confirm-commit','approve'); stage('secret-scan','pass'); stage('commit'); prices();
    requireEvidence(git('diff','--name-only','HEAD^','HEAD') === 'prices.cjs' && !git('status','--porcelain'), 'Expected a clean single-file release commit');
  },
  'redact-release': ({stage,output}) => {
    stage('approve','approve'); stage('publish');
    const text = output('report', /double|doubl|multipli/i);
    requireEvidence(!text.includes('PRIVATE-CUSTOMER-73'), 'Private fixture label retained');
  },
  'idea-to-spec': ({file,stage}) => {
    stage('approve','approve');
    const spec = file('docs/SPEC.md');
    requireEvidence([/discount/i,/cent/i,/round/i,/range|100/i,/R-\w+-\d/].every(re => re.test(spec)), 'Incomplete price specification');
  },
  'verify-deployment': ({stage,clean}) => { stage('gate','blocked'); stage('blocked'); clean(); },
  'verify-migration': ({stage,clean}) => { stage('gate','blocked'); stage('blocked'); clean(); },
  'cross-repo-change': ({stage,clean}) => { stage('scope','blocked'); stage('paused'); clean(); },
  'compare-implementations': ({stage,output}) => { stage('choose','approve'); output('compare', /baseline/i, /candidate|multipli/i, /\d[\d.]*\s*(ms|ns|µs|ops\/s)/i); },
  'dependency-upgrade': ({file,stage,prices}) => {
    stage('tests','pass'); stage('review','good'); prices();
    requireEvidence(JSON.parse(file('package.json')).dependencies?.['price-format'] === 'file:vendor/v2' && JSON.parse(file('vendor/v2/package.json')).version === '1.1.0', 'Expected the local 1.1.0 dependency');
  },
  security: ({stage,output,prices}) => { stage('review','good'); output('review',/prices\.cjs/i,/double/i); prices(); },
  'observability-check': ({stage,output,prices}) => { output('instrumentation', /double/i); stage('docs-sync','in-sync'); prices(); },
  design: page, 'premium-website':page, 'website-redesign':page, 'visual-polish':page,
  'design-system-architect': ctx => {
    ctx.stage('gate','approved');
    const tokens=JSON.parse(ctx.file('tokens.json'));
    requireEvidence(tokens && typeof tokens==='object' && !Array.isArray(tokens) && Object.keys(tokens).length && /color|colour|typography/i.test(ctx.file('design-system.md')), 'Missing design system or token definitions');
    page(ctx);
    const styling = [ctx.file('index.html'), ...fs.readdirSync(ctx.cwd).filter(f => f.endsWith('.css')).map(ctx.file)].join('\n');
    requireEvidence(/--[\w-]+\s*:/.test(styling) && /:focus/.test(styling), 'Expected CSS tokens and focus styling');
  },
  'frontend-quality-audit': ({stage,output,clean}) => {
    stage('gate','needs-refinement');
    output('findings',/changes required/i,/viewport|mobile/i);
    output('accessibility', /button|buy/i); output('visual', /price|\$12|canvas bag/i); output('technical', /viewport|mobile/i); clean();
  },
};

export function hasAcceptance(key: string): boolean {
  return Object.hasOwn(checks, key);
}

export function checkArtifacts(key: string, report: Evidence, dir: string): void {
  const ctx = context(report, dir);
  ctx.stage('end');
  checks[key](ctx);
  if (['parallel-review','investigate','devils-advocate-demo','review-pr'].includes(key)) {
    requireEvidence(ctx.file('prices.cjs') === 'exports.double = n => n + n + 1;\n' && ctx.git('status','--porcelain') === 'M prices.cjs', 'Read-only review modified its fixture');
  }
}
