import type { ProjectSummary } from '../../core/projects.ts';
import type { RunSummary } from '../api.ts';
import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export function ProjectCard({ project, activeRuns, currentProject, currentWorkflow, disabled, onSelect, onRemove }: {
  project: ProjectSummary;
  activeRuns: RunSummary[];
  currentProject?: string;
  currentWorkflow?: string;
  disabled: boolean;
  onSelect: (projectId: string, workflowId?: string) => void;
  onRemove: (project: ProjectSummary) => void;
}) {
  return (
    <Card className={cn('project-card mb-2.5 gap-0 overflow-hidden rounded-lg py-0', project.id === currentProject && 'border-ring/60')} data-testid="project-card">
      <Button variant="ghost" className="project-card-open h-auto w-full items-start justify-start gap-2.5 rounded-none px-3 pt-3 pb-2 text-left" data-testid="project-card-open" disabled={disabled} onClick={() => onSelect(project.id)} aria-current={project.id === currentProject ? 'true' : undefined}>
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-secondary text-foreground"><Icon name="folder" size={16} /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <strong className="text-xs font-semibold break-all whitespace-normal">{project.name}</strong>
          <small title={project.cwd} className="truncate text-[10px] text-muted-foreground">{project.cwd}</small>
        </span>
        <Icon name="chevron-right" size={13} className="shrink-0 text-muted-foreground" />
      </Button>
      <div className="project-card-meta flex flex-wrap items-center gap-2.5 px-3 pb-2.5 pl-13 text-[10px] text-muted-foreground">
        <span>{project.workflowCount} workflow{project.workflowCount === 1 ? '' : 's'}</span>
        {activeRuns.length > 0 && <span className="project-running inline-flex items-center gap-1.5 text-info" data-testid="project-running"><i className="size-1.5 rounded-full bg-info" />{activeRuns.length} running</span>}
        <Button variant="ghost" size="icon-xs" className="remove-project ml-auto text-destructive" disabled={disabled} aria-label={`Remove ${project.name}`} title="Remove project from Orc" onClick={() => onRemove(project)}><Icon name="trash-2" size={13} /></Button>
      </div>
      {project.workflows.length > 0 && (
        <ul aria-label={`${project.name} workflows`} className="border-t px-2 py-1.5">
          {project.workflows.map((workflow) => {
            const running = activeRuns.some((run) => run.workflowId === workflow.id);
            return (
              <li key={workflow.id}>
                <Button variant="ghost" disabled={disabled} className={cn('h-auto w-full justify-start gap-2 rounded-md px-2 py-1.5 text-left text-[11px]', currentWorkflow === workflow.id ? 'bg-accent text-accent-foreground' : 'text-muted-foreground')} onClick={() => onSelect(project.id, workflow.id)}>
                  <Icon name="workflow" size={13} />
                  <span className="min-w-0 flex-1 truncate">{workflow.name}</span>
                  {running && <span role="img" aria-label="Running" className="size-1.5 rounded-full bg-info" />}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
