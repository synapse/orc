import { z } from 'zod';
import { LibraryEntry, type LibraryEntry as LibraryEntryType } from './library.ts';
import { bundleSkills, SkillCatalogEntry } from './skills.ts';
import { WorkflowTemplate } from './projects.ts';
import { SkillDefinition, type Workflow } from './schema.ts';

/**
 * Community catalog loader: parses pre-validated, public snapshot files into entries the app can
 * list and adopt. Lenient per-entry — bad entries are skipped with a reason, never thrown — so a
 * single malformed plugin cannot take down the whole listing. Nothing here is persisted: community
 * entries are in-memory only (source marker), and adoption via the import path is the only way to
 * get them into the store.
 */

/** Where an entry came from. In-memory only — never written to the user's store. */
export interface CommunitySource {
  repo: string;
  subpath: string;
  sha: string;
}

export type CommunityNode = LibraryEntryType & { source: CommunitySource };
export type CommunitySkill = SkillDefinition & { source: CommunitySource };
export type CommunityWorkflow = Workflow & { source: CommunitySource };

export interface CommunitySkipped {
  kind: 'nodes' | 'skills' | 'workflows';
  id: string;
  reason: string;
}

export interface CommunityCatalog {
  nodes: CommunityNode[];
  skills: CommunitySkill[];
  workflows: CommunityWorkflow[];
  skipped: CommunitySkipped[];
}

/** What community:list / community:refresh return to the renderer: a validated catalog plus fetch provenance. */
export type CommunityResult = CommunityCatalog & {
  /** Last time a full snapshot was fetched (or, for local fixtures, read). */
  fetchedAt: string | null;
  /** Served from the disk cache after a failed fetch. */
  stale: boolean;
  /** Why the listing is degraded (feed not configured, offline, fetch failed). Absent when fresh. */
  error?: string;
};

export interface CommunityKnownIds {
  /** Library entries available for workflow-template resolution (builtin ∪ store). */
  nodes: LibraryEntryType[];
  /** Skill definitions available for reference validation (builtin ∪ store). */
  skills: SkillDefinition[];
  /** Built-in ids that must never be reused by a community entry (never converted). */
  builtinNodeIds: Set<string>;
  builtinSkillIds: Set<string>;
  builtinWorkflowIds: Set<string>;
}

export interface CommunitySourceInput {
  repo: string;
  sha: string;
}

const invalidMessage = (error: z.ZodError) => error.issues.map((i) => `${i.path.join('.')} ${i.message}`.trim()).join('; ');

const uid = (input: unknown) => {
  const raw = input && typeof input === 'object' ? (input as { id?: unknown }).id : undefined;
  return typeof raw === 'string' && raw ? raw : '(unknown)';
};

/**
 * Parse and validate raw catalog files into community entries. Never throws on bad entries.
 *
 * raw = `{ nodes?: unknown, skills?: unknown, workflows?: unknown }` (non-array values → empty).
 * resolveSkillMarkdown maps a catalog-relative `instructionsFile` (e.g. `<skill-id>.md`) to the
 * file body, or null when the file is missing.
 * knownIds carries the builtin ∪ store ids used to resolve and validate references.
 */
export function loadCommunityCatalog(
  raw: unknown,
  resolveSkillMarkdown: (filename: string) => string | null,
  knownIds: CommunityKnownIds,
  source: CommunitySourceInput,
): CommunityCatalog {
  const skipped: CommunitySkipped[] = [];
  const sourceFor = (subpath: string): CommunitySource => ({ repo: source.repo, subpath, sha: source.sha });

  if (!raw || typeof raw !== 'object') {
    return { nodes: [], skills: [], workflows: [], skipped };
  }
  const input = raw as Record<string, unknown>;

  const entries: CommunityNode[] = [];
  const skills: CommunitySkill[] = [];
  const workflows: CommunityWorkflow[] = [];
  const nodeIds = new Set<string>();
  const skillIds = new Set<string>();
  const workflowIds = new Set<string>();

  // Skills first: node and workflow validation depends on them being loaded.
  const rawSkills = Array.isArray(input.skills) ? input.skills : [];
  for (const rawEntry of rawSkills) {
    const id = uid(rawEntry);
    const fail = (reason: string) => { skipped.push({ kind: 'skills', id, reason }); };
    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) { fail('invalid entry: expected an object'); continue; }

    const entry = SkillCatalogEntry.safeParse(rawEntry);
    if (!entry.success) { fail(`invalid entry: ${invalidMessage(entry.error)}`); continue; }
    if (knownIds.builtinSkillIds.has(entry.data.id)) { fail('id collides with a built-in skill'); continue; }
    if (skillIds.has(entry.data.id)) { fail('duplicate id'); continue; }
    const body = resolveSkillMarkdown(entry.data.instructionsFile);
    if (body === null) { fail(`missing instructions file "${entry.data.instructionsFile}"`); continue; }
    if (body.trimStart().startsWith('---')) { fail('frontmatter is not allowed in community skill files'); continue; }
    const skill = SkillDefinition.safeParse({ ...entry.data, instructions: body, builtin: false });
    if (!skill.success) { fail(`invalid entry: ${invalidMessage(skill.error)}`); continue; }
    skillIds.add(entry.data.id);
    skills.push({ ...skill.data, source: sourceFor(`skills/${entry.data.instructionsFile}`) });
  }

  // Nodes
  const rawNodes = Array.isArray(input.nodes) ? input.nodes : [];
  for (const rawEntry of rawNodes) {
    const id = uid(rawEntry);
    const fail = (reason: string) => { skipped.push({ kind: 'nodes', id, reason }); };
    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) { fail('invalid entry: expected an object'); continue; }
    // Known edge: rejections that happen BEFORE nodeIds.add (invalid, subworkflow, builtin collision)
    // do not consume the id, so a later same-id entry may pass the duplicate check — it is a distinct
    // entry for a distinct purpose and the earlier one is reported as skipped. nodeIds.delete after the
    // skill-reference check is deliberate: it frees the id for a later valid entry.
    const check = LibraryEntry.safeParse(rawEntry);
    if (!check.success) { fail(`invalid entry: ${invalidMessage(check.error)}`); continue; }
    if (check.data.type === 'subworkflow') { fail('subworkflow nodes are not allowed in the community catalog'); continue; }
    if (knownIds.builtinNodeIds.has(check.data.id)) { fail('id collides with a built-in node'); continue; }
    if (nodeIds.has(check.data.id)) { fail('duplicate id'); continue; }
    nodeIds.add(check.data.id);
    entries.push({ ...check.data, builtin: false, source: sourceFor('nodes.json') });
  }

  const combinedSkills = new Map<string, SkillDefinition>();
  for (const skill of knownIds.skills) combinedSkills.set(skill.id, skill);
  for (const skill of skills) if (!combinedSkills.has(skill.id)) combinedSkills.set(skill.id, skill);

  // Re-check community node skill references against everything the app can resolve.
  const validNodes: CommunityNode[] = [];
  for (const node of entries) {
    const missing = (node.skillIds ?? []).filter((skillId) => !combinedSkills.has(skillId));
    if (missing.length) {
      skipped.push({ kind: 'nodes', id: node.id, reason: `unknown skill id${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}` });
      nodeIds.delete(node.id);
      continue;
    }
    validNodes.push(node);
  }

  const combinedNodes = new Map<string, LibraryEntryType>();
  for (const entry of knownIds.nodes) combinedNodes.set(entry.id, entry);
  for (const entry of validNodes) if (!combinedNodes.has(entry.id)) combinedNodes.set(entry.id, entry);

  // Workflows: merge against the combined node library (built-ins, store, community).
  const rawWorkflows = Array.isArray(input.workflows) ? input.workflows : [];
  for (const rawEntry of rawWorkflows) {
    const id = uid(rawEntry);
    const fail = (reason: string) => { skipped.push({ kind: 'workflows', id, reason }); };
    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) { fail('invalid entry: expected an object'); continue; }

    const check = WorkflowTemplate.safeParse(rawEntry);
    if (!check.success) { fail(`invalid entry: ${invalidMessage(check.error)}`); continue; }
    if (knownIds.builtinWorkflowIds.has(check.data.id)) { fail('id collides with a built-in workflow'); continue; }
    if (workflowIds.has(check.data.id)) { fail('duplicate id'); continue; }
    workflowIds.add(check.data.id);

    const mergedNodes: Record<string, unknown>[] = [];
    let unknownTemplate: string | null = null;
    for (const tn of check.data.nodes) {
      const entry = combinedNodes.get(tn.templateId);
      if (!entry) { unknownTemplate = tn.templateId; break; }
      const { templateId: _templateId, config, ui, ...node } = tn;
      mergedNodes.push({
        type: entry.type,
        name: entry.name,
        description: entry.description,
        skillIds: [...(entry.skillIds ?? [])],
        ...node,
        config: { ...structuredClone(entry.config), ...structuredClone(config ?? {}) },
        ui: { icon: entry.icon, color: entry.color, ...ui },
      });
    }
    if (unknownTemplate) { fail(`unknown node template "${unknownTemplate}"`); continue; }

    const subworkflow = mergedNodes.find((node) => node.type === 'subworkflow');
    if (subworkflow) { fail(`workflow contains subworkflow node "${String(subworkflow.id)}"`); continue; }

    const missingSkills = new Set<string>();
    for (const node of mergedNodes) {
      for (const skillId of (node.skillIds as string[] | undefined) ?? []) {
        if (!combinedSkills.has(skillId)) missingSkills.add(skillId);
      }
    }
    if (missingSkills.size) {
      fail(`unknown skill id${missingSkills.size > 1 ? 's' : ''}: ${[...missingSkills].join(', ')}`);
      continue;
    }

    let doc: Workflow;
    try {
      doc = bundleSkills({ ...check.data, nodes: mergedNodes }, [...combinedSkills.values()]);
    } catch (error) {
      fail(`invalid workflow: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    workflows.push({ ...doc, source: sourceFor('workflows.json') });
  }

  return { nodes: validNodes, skills, workflows, skipped };
}

/** The manifest half of a raw community snapshot: { version, generatedAt, contentsSha }. */
export const ManifestSchema = z.object({
  version: z.number().int().positive(),
  generatedAt: z.string().min(1),
  contentsSha: z.string().min(1),
});
export type CommunityManifest = z.infer<typeof ManifestSchema>;

/** Lenient manifest parse: invalid input → null, never a throw. */
export function parseManifest(json: unknown): CommunityManifest | null {
  const result = ManifestSchema.safeParse(json);
  return result.success ? result.data : null;
}

/** True when the two manifests differ in contents hash (a missing side counts as a change). */
export function catalogChanged(prev: CommunityManifest | null | undefined, next: CommunityManifest | null | undefined): boolean {
  if (!prev && !next) return false;
  return (prev?.contentsSha ?? '') !== (next?.contentsSha ?? '');
}
