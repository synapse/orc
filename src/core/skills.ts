import { z } from 'zod';
import { SkillDefinition, Workflow, isAgentType, type WorkflowNode } from './schema.ts';

export const SkillCatalogEntry = SkillDefinition.omit({ instructions: true }).extend({ instructionsFile: z.string().regex(/^[a-z0-9-]+\.md$/) });

export function loadBuiltinSkills(input: unknown, readMarkdown: (filename: string) => string): SkillDefinition[] {
  const entries = z.array(SkillCatalogEntry).parse(input);
  if (new Set(entries.map(skill => skill.id)).size !== entries.length) throw new Error('Built-in skill IDs must be unique');
  return entries.map(({ instructionsFile, ...entry }) => SkillDefinition.parse({ ...entry, instructions: readMarkdown(instructionsFile), builtin: true }));
}

export function mergeSkills(saved: unknown, builtins: SkillDefinition[]): SkillDefinition[] {
  const valid = (Array.isArray(saved) ? saved : []).flatMap(value => {
    const result = SkillDefinition.safeParse(value);
    return result.success ? [result.data] : [];
  });
  return [
    ...builtins.map(skill => ({ ...(valid.find(s => s.id === skill.id) ?? skill), builtin: true })),
    ...valid.filter(s => !builtins.some(b => b.id === s.id)).map(s => ({ ...s, builtin: false })),
  ];
}

/** Capture only referenced definitions from the authoritative library, never stale embedded copies. */
export function bundleSkills(input: unknown, library: SkillDefinition[]): Workflow {
  const doc = Workflow.parse(input);
  const ids = new Set(doc.nodes.flatMap(n => n.skillIds));
  return { ...doc, skills: structuredClone(library.filter(s => ids.has(s.id))), nodes: doc.nodes.map(({ resolvedSkills: _resolved, ...node }) => node) };
}

/** Content equivalence: same instructions (and metadata) — the dedupe key used by import and adoption. */
export const skillContentEquals = (a: SkillDefinition, b: SkillDefinition) =>
  JSON.stringify({ name: a.name, description: a.description, instructions: a.instructions, icon: a.icon, color: a.color }) ===
  JSON.stringify({ name: b.name, description: b.description, instructions: b.instructions, icon: b.icon, color: b.color });

/** Import definitions without replacing different local instructions. */
export function importSkills(input: unknown, library: SkillDefinition[]): { document: Workflow; skills: SkillDefinition[] } {
  const doc = Workflow.parse(input);
  const skills = structuredClone(library);
  const remap = new Map<string, string>();
  for (const incoming of doc.skills) {
    const existing = skills.find(s => s.id === incoming.id);
    if (existing && skillContentEquals(existing, incoming)) continue;
    const id = existing ? `skill-${crypto.randomUUID()}` : incoming.id;
    skills.push({ ...incoming, id, builtin: false });
    remap.set(incoming.id, id);
  }
  const imported = { ...doc, nodes: doc.nodes.map(({ resolvedSkills: _resolved, ...node }) => ({ ...node, skillIds: node.skillIds.map(id => remap.get(id) ?? id) })) };
  return { document: bundleSkills(imported, skills), skills };
}

export const runsAgent = (node: { type: string }) => isAgentType(node.type);
export function nodeSkills(node: WorkflowNode, doc: Workflow): SkillDefinition[] {
  const definitions = node.resolvedSkills ?? doc.skills;
  return node.skillIds.flatMap(id => definitions.find(s => s.id === id) ?? []);
}
export function skillPrompt(node: WorkflowNode, doc: Workflow): string {
  if (!runsAgent(node)) return '';
  const skills = nodeSkills(node, doc);
  if (!skills.length) return '';
  return [
    'ADDITIONAL INSTRUCTIONS:',
    ...skills.map(skill => `--- SKILL: ${skill.name} ---\n${skill.instructions.trimEnd()}\n--- END SKILL ---`),
  ].join('\n\n');
}
