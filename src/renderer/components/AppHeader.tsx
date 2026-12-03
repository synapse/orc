import type { Project } from '../../core/projects.ts';
import type { RunningWorkflow } from '../../core/running-workflows.ts';
import './AppHeader.css';
import logoUrl from '../../../assets/icons/orc-1024.png?url';
import { Icon } from './Icon.tsx';
import { RunningWorkflows } from './RunningWorkflows.tsx';
import { UpdateButton } from './UpdateButton.tsx';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export function AppHeader({ project, libraryHidden, onToggleLibrary, running, disabled, onOpenRunningWorkflow }: {
  project: Project | null;
  libraryHidden: boolean;
  onToggleLibrary: () => void;
  running: RunningWorkflow[];
  disabled: boolean;
  onOpenRunningWorkflow: (item: RunningWorkflow) => Promise<void>;
}) {
  return (
    <header className="titlebar flex h-12.5 min-h-12.5 items-center gap-3 border-b bg-card px-4" data-testid="titlebar">
      <div className="flex items-center gap-2">
        <span className="brand-symbol flex text-primary" data-testid="brand-symbol"><img src={logoUrl} width={27} height={27} alt="" /></span>
        <strong className="text-xl leading-none font-bold tracking-tight">Orchestrator</strong>
      </div>
      <span className="mx-1.5 h-4.5 w-px bg-border max-[760px]:hidden" />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground" aria-label={libraryHidden ? 'Show library' : 'Hide library'} data-testid="library-toggle" onClick={onToggleLibrary}>
            <Icon name={libraryHidden ? 'panel-left-open' : 'panel-left-close'} size={17} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{libraryHidden ? 'Show library' : 'Hide library'}</TooltipContent>
      </Tooltip>
      <Icon name="folder" size={16} className="shrink-0 text-muted-foreground max-[760px]:hidden" />
      <div className="flex min-w-0 items-baseline gap-2.5">
        <strong data-testid="project-name" data-project-id={project?.id} className="flex-shrink-0 text-sm font-semibold max-[600px]:hidden">{project?.name || 'Workspace'}</strong>
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground max-[1180px]:hidden" title={project?.cwd}>{project?.cwd || 'Choose a folder to start'}</span>
      </div>
      <span className="min-w-1 flex-1" />
      <UpdateButton />
      <RunningWorkflows items={running} disabled={disabled} onSelect={onOpenRunningWorkflow} />
    </header>
  );
}
