import { Workflow, type NodeRun, type RunRecord } from './schema.ts';
import { assertAnswerKinds, fillAsks, findAskDefinitions, findAsks } from './asks.ts';
import { startProvider, validate } from './graph.ts';

/** Preserve saved context while applying current edits to every step that may execute again. */
export function prepareRetry(source: RunRecord, input: unknown, nodeId: string): { snapshot: Workflow; executionNodes: Set<string> } {
  if (source.status !== 'failed' && source.status !== 'cancelled') throw new Error('Only failed or cancelled runs can be retried.');
  if (!['failed', 'cancelled'].includes(source.nodes[nodeId]?.status)) throw new Error('Select a failed or cancelled node to retry.');
  const current = Workflow.parse(input);
  const previous = Workflow.parse(source.snapshot);
  if (source.workflowId !== current.id || previous.id !== current.id) throw new Error('Retry must use the same workflow.');
  if (!!previous.settings.execution?.isolate !== !!current.settings.execution?.isolate)
    throw Error('Workspace isolation changed. Start a new workflow run.');
  if (source.originalCwd ? source.originalCwd !== (current.cwd || process.cwd()) : previous.cwd !== current.cwd) throw new Error('The project folder changed. Start a new workflow run.');
  const structure = (workflow: Workflow) => JSON.stringify({
    nodes: workflow.nodes.map((n) => [n.id, n.type]),
    edges: [...workflow.edges].sort((a, b) => a.id.localeCompare(b.id)),
  });
  if (structure(previous) !== structure(current)) throw new Error('Workflow structure changed. Restore the original graph or start a new workflow run.');
  if (!source.loopState && previous.edges.some((edge) => edge.loop && (source.edgeCounts?.[edge.id] ?? 0) > 0)) {
    throw new Error('This older run has no saved loop checkpoint. Start a new workflow run.');
  }
  const { issues, order } = validate(previous, [], new Set());
  if (!order) throw new Error(`Cannot retry this workflow: ${issues.map((issue) => issue.message).join('; ')}`);
  let first = order.indexOf(nodeId);
  if (first < 0) throw new Error('The failed node is missing from this workflow.');
  // A later loop can rewind before the retry point, repeating that whole suffix of the scheduler.
  let earlier: number;
  do {
    earlier = first;
    for (const edge of previous.edges) if (edge.loop && order.indexOf(edge.source) >= first) first = Math.min(first, order.indexOf(edge.target));
  } while (first < earlier);
  const executionNodes = new Set(order.slice(first));
  const nodes = previous.nodes.map((saved) => {
    if (!executionNodes.has(saved.id)) return saved;
    const edited = current.nodes.find((node) => node.id === saved.id)!;
    if (edited.type === 'start' && saved.type === 'start' && saved.id !== nodeId) {
      edited.config = { ...edited.config, text: saved.config.text, inputs: saved.config.inputs };
    }
    if ((edited.type === 'agent' || edited.type === 'review' || edited.type === 'router' || edited.type === 'vote') && !edited.config.provider) edited.config.provider = startProvider(current);
    return edited;
  });
  const pending = { nodes: nodes.filter((node) => executionNodes.has(node.id)), runVars: previous.runVars };
  // A kind swap under an unchanged title is refused before the missing-answer check: the saved answer
  // exists, it just was not collected for what the tag asks now.
  assertAnswerKinds(findAskDefinitions(pending), previous.runInputKinds);
  const missing = findAsks(pending).filter((title) => !Object.hasOwn(previous.runInputs ?? {}, title));
  if (missing.length) throw new Error(`No saved answer for ${missing.join(', ')}. Replace these questions with their values in the node inspector or start a new workflow run.`);
  const filled = fillAsks(pending, previous.runInputs ?? {});
  const resolved = new Map(filled.nodes.map((node) => [node.id, node]));
  return { snapshot: { ...previous, settings: current.settings, skills: current.skills, runVars: filled.runVars, nodes: nodes.map((node) => resolved.get(node.id) ?? node) }, executionNodes };
}

/** Restore only steps before the retry point; later steps execute again. */
export function retryNodeStates(source: RunRecord, order: string[], nodeId: string): Record<string, NodeRun> {
  const first = order.indexOf(nodeId);
  if (first < 0) throw new Error('The failed node is missing from this workflow.');
  const states: Record<string, NodeRun> = {};
  for (const [index, id] of order.entries()) {
    const saved = source.nodes[id];
    if (index < first) {
      if (!saved || !(['succeeded', 'skipped'].includes(saved.status) || (saved.status === 'failed' && saved.exit === 'error'))) throw new Error(`Cannot reuse unfinished node "${id}". Start a new workflow run.`);
      if (saved.status === 'succeeded' && !saved.outputs) throw new Error(`Missing saved output for "${id}". Start a new workflow run.`);
      states[id] = { ...structuredClone(saved), reusedFromRunId: source.id };
    } else {
      states[id] = { status: 'pending', attempt: 0, ...(saved?.history?.length ? { history: structuredClone(saved.history) } : {}) };
    }
  }
  return states;
}
