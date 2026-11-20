import { z } from 'zod';
import { LibraryEntry } from './library.ts';
import { SkillDefinition, Workflow } from './schema.ts';
import { importSkills } from './skills.ts';

const NodeDocument = z.object({
  format: z.literal('orc-node'), version: z.literal(1), node: LibraryEntry,
  skills: z.array(SkillDefinition).default([]),
});

export function exportNodeDocument(input: unknown, skills: SkillDefinition[]) {
  const node = LibraryEntry.parse(input);
  return { format: 'orc-node' as const, version: 1 as const, node: { ...node, builtin: false }, skills: skills.filter(skill => node.skillIds.includes(skill.id)) };
}

export function importNodeDocument(input: unknown, library: SkillDefinition[]) {
  const raw = NodeDocument.parse(input);
  const workflow = Workflow.parse({ schemaVersion: 1, id: 'node-import', name: 'Node import', nodes: [{ ...raw.node, position: { x: 0, y: 0 } }], edges: [], skills: raw.skills });
  const imported = importSkills(workflow, library);
  return { node: LibraryEntry.parse({ ...raw.node, builtin: false, skillIds: imported.document.nodes[0].skillIds }), skills: imported.skills };
}

export function skillFilename(name: string): string {
  const slug = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return `${slug || 'skill'}.md`;
}

/** The optional YAML frontmatter carries Orc metadata; the Markdown body stays literal. */
export function exportSkillMarkdown(input: unknown): string {
  const { id: _id, builtin: _builtin, instructions, ...metadata } = SkillDefinition.parse(input);
  return `---\norc: ${JSON.stringify(metadata)}\n---\n${instructions}`;
}

export function importSkillMarkdown(markdown: string, filename: string): SkillDefinition {
  const header = /^(?:\uFEFF)?---\r?\norc: ([^\r\n]*)\r?\n---\r?\n/.exec(markdown);
  const metadata = header ? z.object({
    name: z.string().min(1), description: z.string().optional(), icon: z.string().optional(),
    color: SkillDefinition.shape.color.optional(), source: z.string().optional(),
  }).parse(JSON.parse(header[1])) : { name: filename.replace(/^.*[\\/]/, '').replace(/\.md$/i, '') };
  return SkillDefinition.parse({ ...metadata, instructions: header ? markdown.slice(header[0].length) : markdown, id: `skill-${crypto.randomUUID()}`, builtin: false });
}
