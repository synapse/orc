import type { ProjectSummary } from './projects.ts';
import type { RunStatus } from './schema.ts';

export interface RunningWorkflow {
  runId: string; workflowId: string; workflowName: string;
  projectId?: string; projectName: string; startedAt: string;
}

export function runningWorkflows(
  projects: Pick<ProjectSummary, 'id' | 'name' | 'workflows'>[],
  runs: { id: string; workflowId: string; status: RunStatus; startedAt: string }[],
): RunningWorkflow[] {
  const owners = new Map(projects.flatMap((project) => project.workflows.map((workflow) => [workflow.id, { project, workflow }] as const)));
  return runs.filter((run) => run.status === 'running').map((run) => {
    const owner = owners.get(run.workflowId);
    return { runId: run.id, workflowId: run.workflowId, workflowName: owner?.workflow.name ?? run.workflowId,
      projectId: owner?.project.id, projectName: owner?.project.name ?? 'Project unavailable', startedAt: run.startedAt };
  });
}
