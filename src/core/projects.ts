import { z } from 'zod';
import { type LibraryEntry } from './library.ts';
import { bundleSkills } from './skills.ts';
import { SkillIdsList, Workflow, type SkillDefinition } from './schema.ts';

export const Project = z.object({
  id: z.string().regex(/^[\w-]+$/),
  name: z.string().trim().min(1),
  cwd: z.string().min(1),
  workflows: z.array(Workflow).default([]),
}).superRefine((project, ctx) => {
  const ids = project.workflows.map((w) => w.id);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'Workflow instances must have unique IDs' });
  if (project.workflows.some((w) => w.cwd !== project.cwd)) ctx.addIssue({ code: 'custom', message: 'Every workflow must run in the project folder' });
});
export type Project = z.infer<typeof Project>;
export interface ProjectSummary { id: string; name: string; cwd: string; workflowCount: number; workflows: { id: string; name: string }[]; updatedAt: string }

export function createProject(cwd: string, name?: string): Project {
  return Project.parse({ id: `project-${crypto.randomUUID()}`, name: name ?? (cwd.split(/[\\/]/).filter(Boolean).pop() || 'Project'), cwd, workflows: [] });
}

export function instantiateWorkflow(template: Workflow, project: Project): Workflow {
  let name = template.name;
  let copy = 2;
  while (project.workflows.some((w) => w.name === name)) name = `${template.name} (${copy++})`;
  return { ...structuredClone(template), id: `wf-${crypto.randomUUID()}`, name, cwd: project.cwd };
}

const TemplateNode = z.object({
  templateId: z.string(), id: z.string(),
  position: z.object({ x: z.number(), y: z.number() }),
  name: z.string().optional(), description: z.string().optional(), skillIds: SkillIdsList.optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  ui: z.object({ icon: z.string().optional(), color: z.string().optional() }).optional(),
});
export const WorkflowTemplate = Workflow.omit({ nodes: true, skills: true }).extend({ nodes: z.array(TemplateNode) });

/** JSON owns each graph; node references inherit editable library defaults unless overridden. */
export function loadBuiltinWorkflows(input: unknown, library: LibraryEntry[], skills: SkillDefinition[]): Workflow[] {
  const templates = z.array(WorkflowTemplate).parse(input);
  if (new Set(templates.map(template => template.id)).size !== templates.length) throw new Error('Built-in workflow IDs must be unique');
  return templates.map(template => bundleSkills({ ...template, nodes: template.nodes.map(({ templateId, config, ui, ...node }) => {
    const entry = library.find(entry => entry.id === templateId);
    if (!entry) throw new Error(`Workflow "${template.name}" references unknown node template "${templateId}"`);
    return { type: entry.type, name: entry.name, description: entry.description, skillIds: [...(entry.skillIds ?? [])],
      ...node, config: { ...structuredClone(entry.config), ...structuredClone(config ?? {}) }, ui: { icon: entry.icon, color: entry.color, ...ui } };
  }) }, skills));
}

/** The Blank workflow action's template: a minimal start→end graph, built in code (not a catalog entry). */
const BLANK_WORKFLOW_TEMPLATE = {
  schemaVersion: 1,
  id: 'template-blank',
  name: 'Blank workflow',
  description: 'Start with a brief and connect your own agents and tools.',
  nodes: [
    { templateId: 'start', id: 'start', position: { x: 0, y: 160 } },
    { templateId: 'end', id: 'end', position: { x: 300, y: 160 } },
  ],
  edges: [{ id: 'finish', source: 'start', target: 'end' }],
  settings: { defaultTimeoutMs: 1_800_000 },
} satisfies z.infer<typeof WorkflowTemplate>;

/** Resolve the Blank workflow template against the current library, exactly like a catalog template. */
export function blankWorkflow(library: LibraryEntry[], skills: SkillDefinition[]): Workflow {
  return loadBuiltinWorkflows([BLANK_WORKFLOW_TEMPLATE], library, skills)[0];
}

/** Move a workflow to a new position in the array, returning the reordered copy. Same array back when there is no change. */
export function moveWorkflow(workflows: Workflow[], id: string, toIndex: number): Workflow[] {
  const from = workflows.findIndex((workflow) => workflow.id === id);
  if (from === -1) return workflows;
  const clamped = Math.max(0, Math.min(Math.trunc(toIndex), workflows.length - 1));
  if (clamped === from) return workflows;
  const next = [...workflows];
  const [item] = next.splice(from, 1);
  next.splice(clamped, 0, item);
  return next;
}
