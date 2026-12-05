import { useState } from 'react';
import type { RunningWorkflow } from '../../core/running-workflows.ts';
import { Icon } from './Icon.tsx';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

interface RunningWorkflowsProps {
  items: RunningWorkflow[];
  disabled: boolean;
  onSelect: (item: RunningWorkflow) => Promise<void>;
}

export function RunningWorkflows({ items, disabled, onSelect }: RunningWorkflowsProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState('');

  const label = `${items.length} running workflow${items.length === 1 ? '' : 's'}`;
  const labelClasses = cn(
    'running-workflows-label ml-0 max-w-0 -translate-x-1 overflow-hidden whitespace-nowrap opacity-0 transition-all duration-200 motion-reduce:transition-none',
    'group-hover:ml-1.5 group-hover:max-w-40 group-hover:translate-x-0 group-hover:opacity-100',
    'group-focus-within:ml-1.5 group-focus-within:max-w-40 group-focus-within:translate-x-0 group-focus-within:opacity-100',
    open && 'ml-1.5 max-w-40 translate-x-0 opacity-100',
  );

  const countClasses = cn(
    'running-workflows-count ml-1 max-w-10 overflow-hidden text-xs font-medium tabular-nums transition-all duration-200 motion-reduce:transition-none',
    'group-hover:ml-0 group-hover:max-w-0 group-hover:opacity-0',
    'group-focus-within:ml-0 group-focus-within:max-w-0 group-focus-within:opacity-0',
    open && 'ml-0 max-w-0 opacity-0',
  );

  const select = async (item: RunningWorkflow) => {
    setPending(item.runId); setError('');
    try { await onSelect(item); setOpen(false); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setPending(null); }
  };

  return <div className="running-workflows">
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setError(''); }}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="xs"
          className={cn(
            'group running-workflows-trigger gap-0',
            items.length ? 'border-info/40 bg-info/10 text-info' : 'text-muted-foreground',
          )}
          aria-haspopup="dialog"
          aria-label={label}
          data-testid="running-workflows-trigger"
        >
          <Icon name="activity" size={12} />
          {items.length >= 1 && (
            <span
              aria-hidden="true"
              data-testid="running-workflows-count"
              className={countClasses}
            >
              {items.length}
            </span>
          )}
          <span
            aria-hidden="true"
            data-testid="running-workflows-label"
            className={labelClasses}
          >
            {label}
          </span>
          <Icon name="chevron-down" size={10} className="ml-1" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="running-workflows-popover w-[min(360px,calc(100vw-24px))] p-0" role="dialog" aria-label="Running workflows" data-testid="running-workflows-popover">
        <header className="flex items-center justify-between border-b px-3.5 py-3">
          <div><h2 className="text-sm font-semibold">Running workflows</h2><p className="text-[11px] text-muted-foreground">Across all projects</p></div>
          <Badge variant="secondary">{items.length}</Badge>
        </header>
        {error && <p className="px-3.5 pt-2 text-xs text-destructive" role="alert">{error}</p>}
        <div className="scrollbar-thin max-h-[min(480px,calc(100dvh-160px))] overflow-y-auto">
          {items.length ? <ul className="p-1.5">{items.map((item) => <li key={item.runId}>
            <Button variant="ghost" className="running-workflow-item h-auto w-full items-start justify-start gap-3 rounded-md px-2 py-2 text-left" data-testid="running-workflow-item" disabled={disabled || pending !== null || !item.projectId} onClick={() => void select(item)}>
              <span className="grid size-8 shrink-0 place-items-center rounded-md bg-info/10 text-info"><Icon name="workflow" size={16} /></span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <strong className="text-xs font-semibold break-all">{item.workflowName}</strong>
                <span className="text-[11px] break-all text-muted-foreground">{item.projectName}</span>
                <small className="text-[10px] text-muted-foreground">
                  Started <time dateTime={item.startedAt}>{new Date(item.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time> · Run {item.runId.slice(0, 8)}
                </small>
              </span>
              {pending === item.runId ? <Icon name="refresh-cw" className="animate-spin text-muted-foreground" size={14} /> : <Icon name="arrow-right" size={14} className="text-muted-foreground" />}
            </Button>
          </li>)}</ul> : <div className="running-workflows-empty flex flex-col items-center gap-1 px-6 py-7 text-center" data-testid="running-workflows-empty"><Icon name="workflow" size={22} className="text-muted-foreground" /><strong className="text-xs text-foreground">No workflows running</strong><p className="text-[11px] text-muted-foreground">Start a workflow in any project to follow it here.</p></div>}
        </div>
        {items.length > 0 && <footer className="border-t px-3.5 py-2 text-[10px] text-muted-foreground">Select a run to open its workflow and live output.</footer>}
      </PopoverContent>
    </Popover>
  </div>;
}
