#!/usr/bin/env node
/**
 * Validates a community repo snapshot with the app's own loader — the same code the app runs at runtime.
 * Used by the community repo's CI (validate.yml) and runnable locally.
 *
 * Usage: node scripts/validate-community.mjs <repoDir>
 *   repoDir  the community repo checkout (defaults to the current directory)
 *
 * Exit 0: catalog is valid. Exit 1: anything failed — the full reasons are printed.
 * No writes. Requires git (manifest contentsSha is computed from `git ls-tree -r HEAD`).
 *
 * Checks, in order:
 *   1. manifest.json exists, parses, and its contentsSha matches the committed tree
 *   2. nodes.json / skills.json / workflows.json exist, parse, and are arrays
 *   3. every entry passes the app's loader (loadCommunityCatalog): schema, builtin-id collisions,
 *      duplicate ids, subworkflow rejection, missing skill markdown, frontmatter rejection,
 *      templateId / skill-id resolution (builtin ∪ community; there is no user store in CI)
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoDir = path.resolve(process.argv[2] ?? '.');
const appRoot = fileURLToPath(new URL('..', import.meta.url));
const appModule = (relative) => new URL(`../src/core/${relative}`, import.meta.url).href;

const failures = [];
const fail = (reason) => failures.push(reason);

// ── Catalogs ───────────────────────────────────────────────────────────────
const rawOf = (file) => {
  const full = path.join(repoDir, file);
  if (!existsSync(full)) { fail(`${file}: missing`); return []; }
  let data;
  try { data = JSON.parse(readFileSync(full, 'utf8')); }
  catch (error) { fail(`${file}: unreadable JSON — ${error instanceof Error ? error.message : String(error)}`); return []; }
  if (!Array.isArray(data)) { fail(`${file}: must contain an array`); return []; }
  return data;
};
const raw = { nodes: rawOf('nodes.json'), skills: rawOf('skills.json'), workflows: rawOf('workflows.json') };

// ── Manifest: exists, parses, hashes the committed tree ─────────────────────
const manifestPath = path.join(repoDir, 'manifest.json');
if (!existsSync(manifestPath)) {
  fail('manifest.json: missing — run `node scripts/manifest.mjs` and commit it');
} else {
  let manifestRaw = null;
  try { manifestRaw = JSON.parse(readFileSync(manifestPath, 'utf8')); }
  catch (error) { fail(`manifest.json: unreadable JSON — ${error instanceof Error ? error.message : String(error)}`); }
  if (manifestRaw !== null) {
    const { parseManifest } = await import(appModule('community.ts'));
    const manifestParsed = parseManifest(manifestRaw);
    if (!manifestParsed) {
      fail('manifest.json: invalid (needs { version: int > 0, generatedAt: string, contentsSha: string }) — run `node scripts/manifest.mjs` and commit it');
    } else {
      let tree;
      try {
        tree = execFileSync('git', ['ls-tree', '-r', 'HEAD', '--', 'nodes.json', 'skills.json', 'workflows.json', 'skills/'], { cwd: repoDir, encoding: 'utf8' });
      } catch (error) { fail(`contentsSha: could not read the committed tree — ${error instanceof Error ? error.message : String(error)}`); tree = null; }
      if (tree !== null) {
        const sha = createHash('sha256').update(tree).digest('hex');
        if (sha !== manifestParsed.contentsSha) {
          fail(`contentsSha: committed "${manifestParsed.contentsSha}" != recomputed "${sha}" — run \`node scripts/manifest.mjs\` and commit the result`);
        }
      }
    }
  }
}

// ── Builtin ids the community catalog must not reuse / must resolve ────────
const libraryModule = await import(appModule('library.ts'));
const catalogsModule = await import(appModule('catalogs.ts'));
const builtinNodes = libraryModule.BUILTIN_LIBRARY;
const builtinSkills = catalogsModule.BUILTIN_SKILLS;
const builtinWorkflows = catalogsModule.WORKFLOW_TEMPLATES;
const knownIds = {
  nodes: builtinNodes,
  skills: builtinSkills,
  builtinNodeIds: new Set(builtinNodes.map((node) => node.id)),
  builtinSkillIds: new Set(builtinSkills.map((skill) => skill.id)),
  builtinWorkflowIds: new Set(builtinWorkflows.map((workflow) => workflow.id)),
};

// ── The loader (the app's own code) ─────────────────────────────────────────
const { loadCommunityCatalog } = await import(appModule('community.ts'));
const skillsDir = path.join(repoDir, 'skills');
const resolveSkillMarkdown = (filename) => {
  if (!/^[a-z0-9-]+\.md$/.test(filename)) return null;
  const files = path.join(skillsDir, filename);
  if (path.dirname(files) !== skillsDir) return null; // defensive: never read outside skills/
  try { return readFileSync(files, 'utf8'); } catch { return null; }
};
const source = { repo: 'synapse/orc-community', sha: 'ci' };
let catalog;
try {
  catalog = loadCommunityCatalog(raw, resolveSkillMarkdown, knownIds, source);
} catch (error) {
  fail(`loader threw: ${error instanceof Error ? error.message : String(error)}`);
  catalog = { nodes: [], skills: [], workflows: [], skipped: [] };
}
for (const skip of catalog.skipped) {
  fail(`${skip.kind} "${skip.id}": ${skip.reason}`);
}

// ── Result ──────────────────────────────────────────────────────────────────
for (const reason of failures) console.error(`✗ ${reason}`);
if (failures.length) {
  console.error(`\n${failures.length} problem(s) in ${repoDir}`);
  process.exit(1);
}
console.log(`✓ ${repoDir}: ${catalog.nodes.length} nodes, ${catalog.skills.length} skills, ${catalog.workflows.length} workflows — all entries valid`);
