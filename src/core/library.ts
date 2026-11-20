import { z } from 'zod';
import definitions from './data/nodes.json' with { type: 'json' };
import { NODE_COLORS, SkillIds, WorkflowNode } from './schema.ts';

/**
 * The node library: predefined nodes users drag onto workflows. Built-ins can be edited (stored as overrides)
 * and reset; user entries can be added and deleted. Dropped nodes copy their task and execution defaults; attached skill IDs stay linked to the skills library.
 */
export const LibraryEntryBase = z.object({
  id: z.string().regex(/^[\w-]+$/),
  skillIds: SkillIds,
  name: z.string().min(1),
  type: z.enum(['start', 'end', 'agent', 'review', 'script', 'code', 'router', 'condition', 'foreach', 'loop', 'parallel', 'merge', 'vote', 'approval', 'subworkflow', 'text', 'notify']),
  icon: z.string().min(1).max(16),
  color: z.enum(NODE_COLORS),
  description: z.string().default(''),
  config: z.unknown(),
  builtin: z.boolean().default(false),
});
export const LibraryEntry = LibraryEntryBase.superRefine((e, ctx) => {
  // The config must be valid for the node type it creates.
  const n = WorkflowNode.safeParse({ id: 'x', type: e.type, name: e.name, position: { x: 0, y: 0 }, config: e.config });
  if (!n.success) ctx.addIssue({ code: 'custom', message: `"${e.name}": ${n.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}` });
});
export type LibraryEntry = Omit<z.infer<typeof LibraryEntry>, 'skillIds'> & { config: any; skillIds?: string[] };

/** Lucide SVG icon names shared by the library and the renderer. */
export const NODE_ICONS = ['play', 'flag', 'compass', 'hammer', 'scan-eye', 'wrench', 'messages-square', 'flask-conical', 'file-text', 'search', 'brain', 'rocket', 'package', 'bug', 'lightbulb', 'list-checks', 'shield-check', 'lock-keyhole', 'activity', 'globe', 'folder', 'settings', 'sparkles', 'bot', 'braces', 'workflow', 'layers', 'gauge', 'route', 'blocks', 'book-open', 'ruler', 'git-branch', 'panels-top-left', 'list-filter', 'file-search', 'file-code', 'terminal', 'split', 'merge', 'repeat', 'refresh-cw', 'user-check', 'git-fork', 'trophy', 'bell', 'history', 'type',
  'clock', 'calendar', 'mail', 'link', 'download', 'eye', 'star', 'zap', 'cpu', 'database', 'server', 'code', 'target', 'filter', 'shuffle', 'scale', 'puzzle', 'camera', 'megaphone', 'chart-bar', 'circle-help'];

/** Editable source defaults; saved user overrides are applied separately. */
export function loadBuiltinNodes(input: unknown): LibraryEntry[] {
  const entries = z.array(LibraryEntry).parse(input);
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error('Built-in node IDs must be unique');
  return entries.map(entry => ({ ...entry, builtin: true }));
}
export const BUILTIN_LIBRARY = loadBuiltinNodes(definitions);

/** Built-ins (with saved overrides) followed by user entries; corrupt saved entries are dropped. */
export function mergeLibrary(saved: unknown): LibraryEntry[] {
  const valid = (Array.isArray(saved) ? saved : []).flatMap((e) => {
    const r = LibraryEntry.safeParse(e);
    return r.success ? [r.data as LibraryEntry] : [];
  });
  const builtins = BUILTIN_LIBRARY.map((b) => {
    const o = valid.find((e) => e.id === b.id);
    return o ? { ...o, type: b.type, builtin: true } : b; // a built-in keeps its type
  });
  return [...builtins, ...valid.filter((e) => !BUILTIN_LIBRARY.some((b) => b.id === e.id)).map((e) => ({ ...e, builtin: false }))];
}
