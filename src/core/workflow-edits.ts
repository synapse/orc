import type { Workflow } from './schema.ts';

/** Rename references alongside graph connections, leaving other workflows and shell expressions untouched. */
export function renameWorkflowNode(workflow: Workflow, previousId: string, nextId: string): Workflow {
  if (!/^[\w-]+$/.test(nextId)) throw new Error('IDs may only contain letters, digits, _ and -');
  if (!workflow.nodes.some((node) => node.id === previousId)) throw new Error('Node no longer exists');
  if (nextId === previousId) return workflow;
  if (workflow.nodes.some((node) => node.id === nextId)) throw new Error('Node IDs must be unique in this workflow');
  const rewrite = (value: unknown): unknown => {
    if (typeof value === 'string') return value.replace(/(?<!\$)\{\{\s*nodes\.([\w-]+)(\.[\w.-]+)\s*\}\}/g,
      (token, id: string, suffix: string) => id === previousId ? `{{nodes.${nextId}${suffix}}}` : token);
    if (Array.isArray(value)) return value.map(rewrite);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)]));
    return value;
  };
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({ ...node, id: node.id === previousId ? nextId : node.id, config: rewrite(node.config) } as Workflow['nodes'][number])),
    edges: workflow.edges.map((edge) => ({ ...edge, source: edge.source === previousId ? nextId : edge.source, target: edge.target === previousId ? nextId : edge.target })),
  };
}
