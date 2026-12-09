/**
 * Adoption logic for community entries: copies referenced skills into the store (importSkills-style remap,
 * content-equivalence dedupe) and rewrites the entry's skillIds to the store ids. Pure and synchronous so it is
 * unit-testable with `node --test`; nothing here touches the store, the network, or the DOM — callers persist.
 *
 * Adoption order (binding): skills are saved to the store BEFORE the entry is used, at add/adopt time only.
 * Cancel-the-save orphans are accepted (skills remain in the store), not rolled back.
 */
import type { SkillDefinition, Workflow } from '../../core/schema.ts';
import type { CommunitySource, CommunityNode, CommunitySkill, CommunityWorkflow } from '../../core/community.ts';
import { bundleSkills, skillContentEquals } from '../../core/skills.ts';

/** Node types that execute content (agent prompts / scripts). Community entries carrying these are executable. */
export const EXECUTABLE_TYPES = ['agent', 'script', 'code'] as const;

export const isExecutableNodeType = (type: string) => (EXECUTABLE_TYPES as readonly string[]).includes(type);

/** Community node entries carrying an executable node type. */
export const entryIsExecutable = (entry: { type?: string }) => isExecutableNodeType(entry.type ?? '');

/** Community workflows with at least one executable node (including nodes drawn from community templates). */
export const workflowIsExecutable = (workflow: { nodes: { type: string }[] }) =>
  workflow.nodes.some((node) => isExecutableNodeType(node.type));

/** A community entry is in-memory only; the `source` marker is stripped before any disk write. */
export const isCommunityEntry = (entry: unknown): boolean =>
  !!entry && typeof entry === 'object' && !!(entry as { source?: unknown }).source;

/** The in-memory provenance marker of a community entry, or undefined when it does not carry one. */
export const communitySourceOf = (entry: unknown): CommunitySource | undefined => {
  const source = entry && typeof entry === 'object' ? (entry as { source?: unknown }).source : undefined;
  if (!source || typeof source !== 'object') return undefined;
  const candidate = source as CommunitySource;
  if (typeof candidate.repo !== 'string' || typeof candidate.sha !== 'string') return undefined;
  return candidate;
};

/** Provenance text for a community entry (repo, source file, content sha). */
export const communityProvenance = (source: CommunitySource) => `${source.repo}/${source.subpath} · ${source.sha.slice(0, 12)}`;

/**
 * Linkable page for a community entry's source file. Only GitHub-shaped `owner/repo` sources qualify;
 * local fixture feeds (`local/<dir>`), unconfigured sources and custom mirror URLs have no public page.
 * The link points at the specific file the entry ships from (the skill's `.md`, or the catalog JSON for
 * nodes and workflows) on the default branch — the sha in the marker is a content hash of the snapshot,
 * not a commit, so no per-entry commit/PR link is possible. Branch and host mirror the default feed.
 */
export const communitySourceUrl = (source: CommunitySource): string | undefined => {
  const isGithubOwnerRepo = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.repo);
  if (!isGithubOwnerRepo || source.repo.startsWith('local/')) return undefined;
  // The loader only ever emits the catalog JSON and validated skill markdown files; anything else is not linkable.
  if (!/^(nodes\.json|workflows\.json|skills\/[a-z0-9-]+\.md)$/.test(source.subpath)) return undefined;
  return `https://github.com/${source.repo}/blob/main/${source.subpath}`;
};

/** A referenced skill id cannot be adopted (not in the store, the community catalog, or nowhere else). */
export class UnadoptableReferenceError extends Error {
  constructor(skillId: string) {
    super(`Skill "${skillId}" is not available`);
    this.name = 'UnadoptableReferenceError';
  }
}

export interface SkillAdoptionPlan {
  /** Full store list to save: every existing skill (unchanged) plus the content-equivalent copies added. */
  skills: SkillDefinition[];
  /** Incoming id → store id; identity for reused references. */
  remap: Map<string, string>;
  /** The skills newly copied into the store (subset of `skills`). */
  additions: SkillDefinition[];
}

export interface PlanSkillAdoptionInput {
  /** Incoming skill ids, in order; duplicates are deduplicated within the batch. */
  skillIds: string[];
  /** The community skill entries (from the community listing). */
  communitySkills: CommunitySkill[];
  /** The full store list (builtins + user skills). */
  library: SkillDefinition[];
  /** Fresh id source (defaults to crypto.randomUUID()) — injectable for tests. */
  newId?: () => string;
}

/**
 * Compute the store list an adoption should save, plus the incoming→store remap. Never mutates `library`.
 * Throws UnadoptableReferenceError when a referenced id is neither stored nor community-available.
 *
 * Rules (same remap pattern as importSkills):
 *  - id already in the store: reuse it as-is — including community entries with content-equivalent
 *    local content; identical ids with DIFFERENT content get a fresh id (the local entry is untouched).
 *  - id absent: look for a local (builtin / user / earlier copy) content-equivalent match and reuse it;
 *    otherwise push a copy with the incoming id. Builtins and content-equivalent user skills are never copied.
 */
export function planSkillAdoption({ skillIds, communitySkills, library, newId = () => crypto.randomUUID() }: PlanSkillAdoptionInput): SkillAdoptionPlan {
  const skills = structuredClone(library);
  const remap = new Map<string, string>();
  const additions: SkillDefinition[] = [];
  const communityById = new Map(communitySkills.map((skill) => [skill.id, skill]));

  for (const incomingId of [...new Set(skillIds)]) {
    const existing = skills.find((skill) => skill.id === incomingId);
    const community = communityById.get(incomingId);
    if (existing && community) {
      if (skillContentEquals(existing, community)) {
        remap.set(incomingId, existing.id);
        continue;
      }
      const freshId = `skill-${newId()}`;
      const copy = storeSkill(community, freshId);
      skills.push(copy);
      additions.push(copy);
      remap.set(incomingId, freshId);
      continue;
    }
    if (existing) {
      remap.set(incomingId, existing.id);
      continue;
    }
    if (community) {
      const localMatch = skills.find((skill) => skillContentEquals(skill, community));
      if (localMatch) {
        remap.set(incomingId, localMatch.id);
        continue;
      }
      const copy = storeSkill(community, community.id);
      skills.push(copy);
      additions.push(copy);
      remap.set(incomingId, community.id);
      continue;
    }
    throw new UnadoptableReferenceError(incomingId);
  }

  return { skills, remap, additions };
}

/** A store copy of a community skill: same content, store shape, no provenance marker. */
const storeSkill = (community: CommunitySkill, id: string): SkillDefinition => {
  const { source: _source, ...skill } = structuredClone(community);
  return { ...skill, id, builtin: false };
};

/** Re-map a community node entry's skillIds; the returned entry retains `source` for the UI. */
export function adoptCommunityNodeEntry(entry: CommunityNode, library: SkillDefinition[], communitySkills: CommunitySkill[], newId?: () => string): { entry: CommunityNode; skills: SkillDefinition[]; additions: SkillDefinition[] } {
  const plan = planSkillAdoption({ skillIds: entry.skillIds ?? [], communitySkills, library, newId });
  const next: CommunityNode = { ...structuredClone(entry), skillIds: (entry.skillIds ?? []).map((id) => plan.remap.get(id) ?? id) };
  return { entry: next, skills: plan.skills, additions: plan.additions };
}

/** Re-map every node's skillIds and re-bundle: strips provenance, strips resolvedSkills, re-filter embedded
 *  skills to the store copies. The community node data is embedded in the instantiated workflow (not stored). */
export function adoptCommunityWorkflow(workflow: CommunityWorkflow, library: SkillDefinition[], communitySkills: CommunitySkill[], newId?: () => string): { workflow: Workflow; skills: SkillDefinition[]; additions: SkillDefinition[] } {
  const incoming: string[] = [];
  for (const node of workflow.nodes) {
    for (const skillId of node.skillIds ?? []) {
      if (!incoming.includes(skillId)) incoming.push(skillId);
    }
  }
  const plan = planSkillAdoption({ skillIds: incoming, communitySkills, library, newId });
  const remapped = structuredClone(workflow);
  remapped.nodes = remapped.nodes.map((node) => ({ ...node, skillIds: (node.skillIds ?? []).map((id) => plan.remap.get(id) ?? id) }));
  const doc = bundleSkills({ ...remapped, nodes: remapped.nodes }, plan.skills);
  return { workflow: doc, skills: plan.skills, additions: plan.additions };
}
