import type { Workflow } from '../../core/schema.ts';

export interface WorkflowNodeIcon {
  id: string;
  name: string;
  icon: string;
  color?: string;
}

/** The node icons of a workflow, in node order — the workflow-card node-icon row. */
export function workflowNodeIcons(workflow: Workflow): WorkflowNodeIcon[] {
  return workflow.nodes.map((node) => ({
    id: node.id,
    name: node.name,
    icon: node.ui?.icon || 'bot',
    color: node.ui?.color,
  }));
}
