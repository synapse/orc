import type { Workflow } from '../../../core/schema.ts';
import type { RunSummary } from '../../api.ts';
import { formatDateTime, formatRunCost, statusIcon } from '../../utils/activity.ts';
import '../run-states.css';
import { Icon } from '../Icon.tsx';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

export function RunsTab({ runs, workflows, currentRunId, onOpenRun, onCancel }: {
  runs: RunSummary[];
  workflows: Workflow[];
  currentRunId?: string;
  onOpenRun: (id: string) => void;
  onCancel: (id: string) => void;
}) {
  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="run-history px-2.5 py-2 font-normal">
        {!runs.length && (
          <Empty className="py-6">
            <EmptyHeader><EmptyMedia><Icon name="clock-3" /></EmptyMedia><EmptyTitle>No runs yet</EmptyTitle><EmptyDescription>Every run keeps its inputs, outputs, and logs.</EmptyDescription></EmptyHeader>
          </Empty>
        )}
        {runs.map((item) => (
          <div key={item.id} className={cn('run-history-item flex items-center border-b', currentRunId === item.id && 'bg-accent')} data-testid="run-history-item">
            <Button variant="ghost" className="h-auto min-w-0 flex-1 justify-start gap-3 rounded-none px-2 py-2 text-left" onClick={() => onOpenRun(item.id)}>
              <Icon name={statusIcon(item.status)} size={14} className={cn('shrink-0 font-sans', `st-${item.status}`)} />
              <strong className="min-w-0 flex-1 truncate text-xs font-medium">{workflows.find((workflow) => workflow.id === item.workflowId)?.name || item.workflowId}</strong>
              <span className={cn('status-label inline-flex shrink-0 font-sans text-[10px] capitalize', `st-${item.status}`)} data-testid="status-label" data-status={item.status}>{item.status}</span>
              {typeof item.costUsd === 'number' && (
                <span className="shrink-0 font-sans text-[10px] text-muted-foreground" data-testid="run-cost">
                  {formatRunCost(item.costUsd)}
                </span>
              )}
              <time className="shrink-0 font-sans text-[10px] text-muted-foreground">{formatDateTime(item.startedAt)}</time>
            </Button>
            {item.status === 'running' && <Button variant="ghost" size="icon-xs" className="mr-1 text-destructive" aria-label={`Cancel run ${item.id}`} onClick={() => onCancel(item.id)}><Icon name="square" size={13} /></Button>}
          </div>
        ))}
      </div>
    </ScrollArea>
  );
}
