import type { Project } from '../../core/projects.ts';
import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

export function CanvasEmpty({ loading, loadError, project, busy, onRetry, onAddWorkflow, onOpenProject }: {
  loading: boolean;
  loadError: string;
  project: Project | null;
  busy: boolean;
  onRetry: () => void;
  onAddWorkflow: () => void;
  onOpenProject: () => void;
}) {
  if (loading) {
    return (
      <div className="workspace-empty flex h-full min-h-55 flex-1 flex-col items-center justify-center p-7 text-center" role="status" data-testid="workspace-empty">
        <Icon name="workflow" size={32} className="text-muted-foreground" />
        <h1 className="mb-3 text-2xl font-semibold tracking-tight">Opening your workspace…</h1>
        <Skeleton className="h-3 w-60 rounded-sm" />
        <Skeleton className="h-3 w-40 rounded-sm" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="workspace-empty flex h-full min-h-55 flex-1 flex-col items-center justify-center p-7 text-center" data-testid="workspace-empty">
        <Icon name="circle-alert" size={32} className="text-muted-foreground" />
        <h1 className="mb-3 text-2xl font-semibold tracking-tight">Couldn’t open the workspace</h1>
        <p className="mb-6 max-w-97.5 text-sm text-muted-foreground">{loadError}</p>
        <Button className="primary" data-testid="empty-cta" onClick={onRetry}>Try again</Button>
      </div>
    );
  }

  // Without a project the workspace invites the user to open one; with one it points at the first workflow.
  const iconName = project ? 'workflow' : 'folder-open';
  const heading = project ? 'Build your first workflow' : 'Good work starts here.';
  const body = project
    ? 'Pick a workflow from the library or connect your own nodes. Every workflow runs in this project’s folder.'
    : 'Bring your project, connect your agents, and turn a task into a workflow you can run again and again.';
  const ctaLabel = project ? 'Add a workflow' : 'Open a project folder';

  return (
    <div className="workspace-empty flex h-full min-h-55 flex-1 flex-col items-center justify-center p-7 text-center bg-[radial-gradient(var(--canvas-dot)_0.7px,transparent_0.7px)] bg-size-[24px_24px]" data-testid="workspace-empty">
      <span className="mb-7 grid size-19 place-items-center rounded-2xl border bg-card text-muted-foreground shadow-[0_0_0_9px_var(--card)]"><Icon name={iconName} size={34} /></span>
      <span className="mb-3 text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Your agents. One workspace.</span>
      <h1 className="mb-3 text-[28px] leading-tight font-semibold tracking-tight">{heading}</h1>
      <p className="mb-6 max-w-97.5 text-sm leading-relaxed text-muted-foreground">{body}</p>
      <Button className="primary" data-testid="empty-cta" onClick={project ? onAddWorkflow : onOpenProject} disabled={busy}>
        <Icon name={project ? 'plus' : 'folder-open'} size={16} />{ctaLabel}<Icon name="arrow-right" size={15} />
      </Button>
      <div className="mt-10 flex items-center gap-3.5 text-[10px] text-muted-foreground max-[760px]:flex-wrap max-[600px]:hidden">
        <span className="whitespace-nowrap"><b className="mr-1.5 inline-grid size-5 place-items-center rounded-full bg-secondary text-[9px] font-medium text-foreground">01</b>Pick a folder</span>
        <Icon name="chevron-right" size={13} />
        <span className="whitespace-nowrap"><b className="mr-1.5 inline-grid size-5 place-items-center rounded-full bg-secondary text-[9px] font-medium text-foreground">02</b>Add workflows</span>
        <Icon name="chevron-right" size={13} />
        <span className="whitespace-nowrap"><b className="mr-1.5 inline-grid size-5 place-items-center rounded-full bg-secondary text-[9px] font-medium text-foreground">03</b>Run your agents</span>
      </div>
    </div>
  );
}
