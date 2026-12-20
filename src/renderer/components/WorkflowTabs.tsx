import { useState, type DragEvent } from 'react';
import type { Workflow } from '../../core/schema.ts';
import type { RunSummary } from '../api.ts';
import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

const TAB_DRAG = 'application/orc-tab';

export function WorkflowTabs({ workflows, currentId, currentName, dirty, busy, runs, onAdd, onReorder }: {
  workflows: Workflow[];
  currentId?: string;
  currentName: string;
  dirty: boolean;
  busy: boolean;
  runs: RunSummary[];
  onAdd: () => void;
  onReorder: (id: string, toIndex: number) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropX, setDropX] = useState<number | null>(null);
  const canDrag = !busy && workflows.length > 1;

  if (!workflows.length) return null;

  const dragging = (event: DragEvent<HTMLElement>) => event.dataTransfer.types.includes(TAB_DRAG);

  // Insertion point for a cursor: x position relative to the strip's content,
  // plus the insertion index derived from tab midpoints.
  const insertionAt = (event: DragEvent<HTMLElement>) => {
    const strip = event.currentTarget;
    const tabs = Array.from(strip.querySelectorAll('.workflow-tab'));
    const stripRect = strip.getBoundingClientRect();
    for (const [index, tab] of tabs.entries()) {
      const rect = tab.getBoundingClientRect();
      if (event.clientX < rect.left + rect.width / 2) {
        return { index, x: rect.left - stripRect.left + strip.scrollLeft - (index > 0 ? 4 : 0) };
      }
    }
    const last = tabs[tabs.length - 1];
    const lastRect = last ? last.getBoundingClientRect() : null;
    return { index: tabs.length, x: lastRect ? lastRect.right - stripRect.left + strip.scrollLeft + 4 : 0 };
  };

  const clearDrag = () => {
    setDragId(null);
    setDropX(null);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!dragging(event)) return;
    event.preventDefault();
    setDropX(insertionAt(event).x);
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node)) setDropX(null);
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!dragging(event)) return;
    event.preventDefault();
    const id = event.dataTransfer.getData(TAB_DRAG);
    const insertion = insertionAt(event).index;
    clearDrag();
    if (!id) return;

    const from = workflows.findIndex((workflow) => workflow.id === id);
    if (from === -1) return;

    // The insertion point is measured against the current strip; removal of the dragged tab shifts it back.
    const to = insertion > from ? insertion - 1 : insertion;
    const target = Math.max(0, Math.min(to, workflows.length - 1));
    if (target === from) return;

    onReorder(id, target);
  };

  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-sidebar py-0.5 pr-2 pl-2">
      <div
        className="scrollbar-thin min-w-0 flex-1 overflow-x-auto overflow-y-hidden"
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onDragLeave={handleDragLeave}
      >
        <TabsList aria-label="Project workflows" className="relative flex-none">
          {dropX !== null && (
            <span aria-hidden className="pointer-events-none absolute top-1 bottom-1 w-0.5 rounded-full bg-primary" style={{ left: dropX }} />
          )}
          {workflows.map((workflow) => {
            const running = runs.some((run) => run.workflowId === workflow.id && run.status === 'running');
            return (
              <span key={workflow.id} className="flex shrink-0 items-center">
                <TabsTrigger
                  value={workflow.id}
                  disabled={busy}
                  draggable={canDrag}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(TAB_DRAG, workflow.id);
                    event.dataTransfer.effectAllowed = 'move';
                    setDragId(workflow.id);
                  }}
                  onDragEnd={clearDrag}
                  data-testid="workflow-tab"
                  data-workflow-id={workflow.id}
                  className={cn(
                    'workflow-tab flex-none max-[960px]:px-2.5',
                    canDrag && 'cursor-grab',
                    dragId === workflow.id && 'cursor-grabbing opacity-60',
                  )}
                >
                  <Icon name="workflow" size={14} className="text-muted-foreground" />
                  <span className="max-w-40 truncate">
                    {workflow.id === currentId ? currentName || 'Untitled workflow' : workflow.name}
                  </span>
                  {running && <span role="img" aria-label="Running" className="size-1.5 shrink-0 rounded-full bg-info" />}
                  {workflow.id === currentId && dirty && <i role="img" aria-label="Unsaved changes" className="size-1 shrink-0 rounded-full bg-warning" />}
                </TabsTrigger>
              </span>
            );
          })}
        </TabsList>
      </div>
      <Button variant="ghost" size="sm" className="new-workflow-tab flex-none text-xs text-muted-foreground" data-testid="new-workflow-tab" disabled={busy} onClick={onAdd}>
        <Icon name="plus" size={14} /> Add workflow
      </Button>
    </div>
  );
}
