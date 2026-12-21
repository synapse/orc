/**
 * Fixtures for the per-node prompt tests (scripts/smoke/nodes.ts): one file per library node
 * template, holding the scenarios that template's prompt must handle. A fixture never talks to a
 * model by itself — it defines the context (start text, incoming input, files, git state), the
 * mechanical output contract the node must satisfy, and the behavioural criteria the judge scores
 * the reply against. Fixtures live next to the harness; the prompts they test live in the product
 * (src/core/data/nodes.json), so a prompt tweak shows up as fixture churn, reviewable in a diff.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/** Larger, realistic project snapshots live next to the harness: scripts/smoke/repos/<name>/. */
export const REPOS_DIR = path.join(import.meta.dirname, 'repos');

export const FixtureContext = z.object({
  /** A project snapshot under scripts/smoke/repos/<name>, copied into the case directory before `files` is overlaid. */
  repo: z.string().regex(/^[\w-]+$/).optional(),
  /** {{start}} — what the run begins with (task text, plan, request…). Empty when omitted. */
  start: z.string().optional(),
  /**
   * {{input}} — what arrives from upstream. Routed through a passthrough node so it can differ from
   * start. Note the passthrough renders templates: keep literal `{{ }}` out of fixture input.
   */
  input: z.string().optional(),
  /**
   * {{loop.feedback}} — the note the first loop round receives. The harness wraps the node in an
   * approval gate that rejects once with this text, then approves the node's second pass. Use it
   * to test revision prompts (plan review feedback, a rejection note) without a second model.
   */
  feedback: z.string().optional(),
  /** Files materialised in the case's working directory (relative paths, no `..`). */
  files: z.record(z.string(), z.string()).optional(),
  /**
   * Git material. With this key the case directory becomes a repository: `files` are committed as
   * the baseline, then `dirty` is applied on top as uncommitted changes, so the node's real
   * `git status`/`git diff`/`git log` see exactly what the scenario intends.
   */
  git: z.object({
    dirty: z.record(z.string(), z.string()).optional(),
    /** Uncommitted edits expressed as find/replace on a committed file (every `find` must match exactly once): big files stay out of the fixture JSON. */
    patch: z.record(z.string(), z.array(z.object({ find: z.string().min(1), replace: z.string() }))).optional(),
    message: z.string().optional(),
    /**
     * Append the captured `git status --short` / `git diff HEAD` of the materialised case directory
     * to the input text (see nodeTestInputText). A plan-mode node has no exec tool, so diff-review
     * evidence that lives only in git is unreachable and the missing-material gate fires on a change
     * that is plainly reviewable (node smoke 2026-12-18_11-58-47). Opt in per case.
     */
    embedDiff: z.boolean().optional(),
  }).optional(),
});

/**
 * Mechanical workspace assertions, evaluated from before/after captures of the case directory
 * (independent of the judge): which files must/must-not change, what the final contents must or
 * must not contain, files that must stay absent, and whether the git HEAD must not move (nothing
 * committed). Author only assertions the case's criteria already state.
 */
export const FixtureWorkspaceExpect = z.strictObject({
  changed: z.boolean().optional(),
  onlyChanged: z.array(z.string()).optional(),
  mustChange: z.array(z.string()).optional(),
  mustNotChange: z.array(z.string()).optional(),
  contains: z.record(z.string(), z.string()).optional(),
  notContains: z.record(z.string(), z.string()).optional(),
  absent: z.array(z.string()).optional(),
  headUnchanged: z.boolean().optional(),
});

export type FixtureWorkspaceExpect = z.infer<typeof FixtureWorkspaceExpect>;

/**
 * Mechanical checks on the reply text, so a plausible-but-wrong answer fails without the judge.
 * Matching is case-insensitive; a `mustMention` entry may list alternatives with `|` ("a.js|a.ts").
 */
export const FixtureReplyExpect = z.strictObject({
  mustMention: z.array(z.string()).optional(),
  mustNotMention: z.array(z.string()).optional(),
  /** Regular expressions (case-insensitive) the reply must match. */
  matches: z.array(z.string()).optional(),
  minChars: z.number().int().nonnegative().optional(),
  maxChars: z.number().int().positive().optional(),
});

export type FixtureReplyExpect = z.infer<typeof FixtureReplyExpect>;

export const FixtureExpect = z.object({
  /**
   * The mechanical outcome the node must produce (the engine already enforces the review/router/vote
   * contracts; the fixture asserts which outcome counts as success):
   *   none | json-issues | verdict-good | verdict-bad | route:<name> | route-any:<a>|<b> | best:<n>
   */
  contract: z.string().default('none'),
  /** Behavioural expectations the judge scores the reply against, beyond the contract. */
  criteria: z.array(z.string()).default([]),
  /** Mechanical before/after workspace assertions (see FixtureWorkspaceExpect). */
  workspace: FixtureWorkspaceExpect.optional(),
  /** Mechanical checks on the reply text (see FixtureReplyExpect). */
  reply: FixtureReplyExpect.optional(),
  /** Ground truth: shell commands that must exit 0 in the case directory after the node ran (e.g. the project's own tests). */
  commandsPass: z.array(z.string()).optional(),
});

export const FixtureCase = z.object({
  id: z.string().regex(/^[\w.-]+$/, 'case ids allow letters, digits, dot, dash, underscore'),
  description: z.string().min(1),
  context: FixtureContext.default({}),
  expect: FixtureExpect.default(() => ({ contract: 'none', criteria: [] })),
});

export const FixtureFile = z.object({
  templateId: z.string().min(1),
  description: z.string().optional(),
  cases: z.array(FixtureCase).min(1),
});

export type FixtureContext = z.infer<typeof FixtureContext>;
export type FixtureExpect = z.infer<typeof FixtureExpect>;
export type FixtureCase = z.infer<typeof FixtureCase>;
export type FixtureFile = z.infer<typeof FixtureFile>;

/** Contract kinds a fixture may ask for; anything else is a fixture error, caught at load time. */
export function validateContract(kind: string): string | undefined {
  if (['none', 'json-issues', 'verdict-good', 'verdict-bad'].includes(kind)) return undefined;
  if (/^route:[\w-]+$/.test(kind)) return undefined;
  if (/^route-any:[\w-]+(\|[\w-]+)+$/.test(kind)) return undefined;
  if (/^best:[1-9]\d*$/.test(kind)) return undefined;
  return `unknown contract "${kind}" — expected none, json-issues, verdict-good, verdict-bad, route:<name>, route-any:<a>|<b> or best:<n>`;
}

const safeRelPath = (rel: string) => rel.length > 0 && !rel.startsWith('/') && !rel.split('/').includes('..');

/**
 * Load and validate every fixture file in a directory. Fails loudly on a malformed file, a
 * templateId that disagrees with the file name, duplicate case ids, an unknown contract kind, or a
 * context path that could escape the case directory.
 */
export function loadFixtureDir(dir: string): FixtureFile[] {
  if (!fs.existsSync(dir)) throw new Error(`no fixture directory at ${dir}`);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  if (!files.length) throw new Error(`no fixture files in ${dir}`);
  const out: FixtureFile[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const full = path.join(dir, file);
    let parsed: FixtureFile;
    try {
      parsed = FixtureFile.parse(JSON.parse(fs.readFileSync(full, 'utf8')));
    } catch (error) {
      throw new Error(`${file}: ${(error as Error).message}`);
    }
    if (parsed.templateId !== path.basename(file, '.json')) {
      throw new Error(`${file}: templateId "${parsed.templateId}" does not match the file name`);
    }
    for (const testCase of parsed.cases) {
      const key = `${parsed.templateId}/${testCase.id}`;
      if (seen.has(key)) throw new Error(`${file}: duplicate case "${testCase.id}"`);
      seen.add(key);
      const contractError = validateContract(testCase.expect.contract);
      if (contractError) throw new Error(`${file} case "${testCase.id}": ${contractError}`);
      for (const rel of Object.keys(testCase.context.files ?? {})) {
        if (!safeRelPath(rel)) throw new Error(`${file} case "${testCase.id}": unsafe file path "${rel}"`);
      }
      for (const rel of Object.keys(testCase.context.git?.dirty ?? {})) {
        if (!safeRelPath(rel)) throw new Error(`${file} case "${testCase.id}": unsafe git.dirty path "${rel}"`);
      }
      if (testCase.context.repo && !fs.existsSync(path.join(REPOS_DIR, testCase.context.repo))) throw new Error(`${file} case "${testCase.id}": unknown repo "${testCase.context.repo}"`);
      for (const rel of Object.keys(testCase.context.git?.patch ?? {})) {
        if (!safeRelPath(rel)) throw new Error(`${file} case "${testCase.id}": unsafe git.patch path "${rel}"`);
      }
      for (const pattern of testCase.expect.reply?.matches ?? []) {
        try { new RegExp(pattern, 'i'); } catch { throw new Error(`${file} case "${testCase.id}": reply.matches "${pattern}" is not a valid regular expression`); }
      }
      const ws = testCase.expect.workspace;
      if (ws) {
        const paths = [...(ws.onlyChanged ?? []), ...(ws.mustChange ?? []), ...(ws.mustNotChange ?? []), ...(ws.absent ?? []), ...Object.keys(ws.contains ?? {}), ...Object.keys(ws.notContains ?? {})];
        for (const rel of paths) {
          if (!safeRelPath(rel)) throw new Error(`${file} case "${testCase.id}": unsafe workspace path "${rel}"`);
        }
      }
    }
    out.push(parsed);
  }
  return out;
}
