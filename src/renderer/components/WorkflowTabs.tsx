import type { Workflow } from '../../core/schema.ts';
import type { RunSummary } from '../api.ts';
import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';

export function WorkflowTabs({ workflows, currentId, currentName, dirty, busy, runs, onAdd }: {
  workflows: Workflow[];
  currentId?: string;
  currentName: string;
  dirty: boolean;
  busy: boolean;
  runs: RunSummary[];
  onAdd: () => void;
}) {
  if (!workflows.length) return null;

  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-sidebar py-0.5 pr-2 pl-2">
      <div className="scrollbar-thin min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
        <TabsList aria-label="Project workflows" className="flex-none">
          {workflows.map((workflow) => (
            <TabsTrigger key={workflow.id} value={workflow.id} disabled={busy} className="workflow-tab flex-none max-[960px]:px-2.5">
              <Icon name="workflow" size={14} className="text-muted-foreground" />
              <span className="max-w-40 truncate">{workflow.id === currentId ? currentName || 'Untitled workflow' : workflow.name}</span>
              {runs.some((run) => run.workflowId === workflow.id && run.status === 'running') && <span role="img" aria-label="Running" className="size-1.5 shrink-0 rounded-full bg-info" />}
              {workflow.id === currentId && dirty && <i role="img" aria-label="Unsaved changes" className="size-1 shrink-0 rounded-full bg-warning" />}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      <Button variant="ghost" size="sm" className="new-workflow-tab flex-none text-xs text-muted-foreground" disabled={busy} onClick={onAdd}><Icon name="plus" size={14} /> Add workflow</Button>
    </div>
  );
}
