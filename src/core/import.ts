import { Workflow } from './schema.ts';

/**
 * Converter for the "wires" workflow format (version 2: nodes {kind,key,x,y,config}, wires {from:{node,port},to:{node,port},config}).
 * Ports become labelled sections in the generated prompt; wires with maxCycles become loop edges.
 * Agents whose output loops back need a decision, so they become Review nodes (loop exit = bad, others = good).
 */

type Role = { name: string; permissionMode: string; instruction: string };

// Default role behaviour when the source config is empty. Prompts are editable after import.
const ROLES: Record<string, Role> = {
  clarify: {
    name: 'Clarify', permissionMode: 'plan',
    instruction: 'You are clarifying a software task before planning. Read the project as needed. List the ambiguities, missing requirements and risky assumptions, and for each give the most reasonable answer. Output a short Q&A list. Do not modify files.',
  },
  planner: {
    name: 'Planner', permissionMode: 'plan',
    instruction: 'Write a concrete, step-by-step implementation plan for the task: files to change, approach, and how to verify it. Do not modify files.',
  },
  refiner: {
    name: 'Refiner', permissionMode: 'plan',
    instruction: 'Critique the plan for gaps, wrong assumptions and unnecessary work, then output the complete improved plan. Do not modify files. Answer GOOD if the improved plan is ready to implement, BAD if it needs another revision pass.',
  },
  implementer: {
    name: 'Implementer', permissionMode: 'acceptEdits',
    instruction: 'Implement the plan in this repository. Keep changes minimal and focused. When done, summarise what you changed and how you verified it.',
  },
  reviewer: {
    name: 'Reviewer', permissionMode: 'plan',
    instruction: 'Review the implementation against the plan: correctness, missing pieces, tests, regressions. Do not modify files. Answer GOOD if it can ship, BAD with a concrete list of fixes otherwise.',
  },
};

export const isWiresFormat = (doc: unknown): boolean => !!doc && typeof doc === 'object' && Array.isArray((doc as any).wires) && Array.isArray((doc as any).nodes);

const safeId = (s: string) => String(s).replace(/[^\w-]/g, '_');
const title = (s: string) => s.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function importWiresFormat(src: any, id: string): Workflow {
  const nodes: any[] = src.nodes;
  const wires: any[] = src.wires;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const isLoop = (w: any) => typeof w.config?.maxCycles === 'number';
  const hasLoopOut = (nid: string) => wires.some((w) => w.from.node === nid && isLoop(w));
  const taskIds = new Set(nodes.filter((n) => n.kind === 'task' || n.kind === 'start').map((n) => n.id));

  const out = nodes.map((n) => {
    const position = { x: Number(n.x) || 0, y: Number(n.y) || 0 };
    const nid = safeId(n.id);
    if (n.kind === 'task' || n.kind === 'start') {
      const task = n.config?.task ?? n.config?.text ?? n.config?.prompt ?? 'Describe the task here';
      return { id: nid, type: 'start', name: 'Task', position, config: { text: task === 'Describe the task here' ? '{{ask:Task}}' : String(task), args: [], retries: 0, inputs: {} } };
    }
    if (n.kind === 'end') return { id: nid, type: 'end', name: 'End', position, config: {} };
    if (n.kind !== 'agent') throw new Error(`unsupported node kind "${n.kind}" (node ${n.id})`);

    const role = ROLES[n.key] ?? { name: title(n.key ?? n.id), permissionMode: '', instruction: `Act as the "${n.key ?? n.id}" step of this workflow.` };
    // Inputs: one section per incoming port, fed by the wired upstream output. Loop wires arrive as automatic feedback.
    const sections = new Map<string, string>();
    for (const w of wires) {
      if (w.to.node !== n.id || isLoop(w)) continue;
      const ref = taskIds.has(w.from.node) ? '{{start}}' : `{{nodes.${safeId(w.from.node)}.outputs.text}}`;
      const port = String(w.to.port ?? w.from.port ?? 'input');
      sections.set(port, sections.has(port) ? `${sections.get(port)}\n\n${ref}` : ref);
    }
    const prompt = typeof n.config?.prompt === 'string' && n.config.prompt.trim()
      ? n.config.prompt
      : [role.instruction, ...[...sections].map(([port, ref]) => `## ${title(port)}\n${ref}`)].join('\n\n');
    return {
      id: nid,
      type: hasLoopOut(n.id) || n.key === 'reviewer' || n.key === 'refiner' ? 'review' : 'agent',
      name: role.name,
      position,
      config: {
        ...(typeof n.config?.provider === 'string' ? { provider: safeId(n.config.provider) } : {}), // else: the Start node's provider
        prompt,
        ...(n.config?.model ? { model: String(n.config.model) } : {}),
        ...(role.permissionMode ? { permissionMode: role.permissionMode } : {}),
        args: [],
        retries: 0,
      },
    };
  });

  const types = new Map(out.map((n) => [n.id, n.type]));
  const seen = new Set<string>();
  const edges = wires.flatMap((w) => {
    if (!byId.has(w.from.node) || !byId.has(w.to.node)) throw new Error(`wire ${w.id} references a missing node`);
    const source = safeId(w.from.node), target = safeId(w.to.node);
    const fromReview = types.get(source) === 'review';
    const sourceHandle = fromReview ? (isLoop(w) ? 'bad' : 'good') : undefined;
    const key = `${source}>${target}>${sourceHandle ?? ''}`;
    if (seen.has(key)) return []; // several ports between the same pair = one edge (data goes through the prompt)
    seen.add(key);
    const loop = isLoop(w) ? { maxCycles: Math.max(1, w.config.maxCycles), onExhausted: w.config.onExhausted === 'clean' ? 'continue' : 'fail' } : undefined;
    return [{ id: safeId(w.id), source, target, ...(sourceHandle ? { sourceHandle } : {}), ...(loop ? { loop } : {}) }];
  });

  return Workflow.parse({
    schemaVersion: 1,
    id,
    name: String(src.name ?? 'Imported workflow'),
    description: `Imported from a "${src.domain ?? 'wires'}" workflow (format v${src.version ?? '?'}). Review the generated prompts before running.`,
    nodes: out,
    edges,
  });
}
