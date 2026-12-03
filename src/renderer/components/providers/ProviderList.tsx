import { useState } from 'react';
import type { ProviderDef } from '../../../core/schema.ts';
import type { ProviderInfo } from '../../api.ts';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { KIND_LABEL } from './labels.ts';

const DROP_TYPE = 'application/orc-provider';

/** Status dot and its color for a provider row; disabled rows render as a plain dash. */
function statusMark(provider: ProviderDef, status: ProviderInfo | undefined) {
  if (provider.enabled === false) return { mark: '–', className: 'text-muted-foreground' };
  if (!status) return { mark: '·', className: 'text-muted-foreground' };
  if (status.available) return { mark: '✓', className: 'text-success' };
  if (status.error) return { mark: '✕', className: 'text-destructive' };
  return { mark: '·', className: 'text-muted-foreground' };
}

interface ProviderListProps {
  providers: ProviderDef[];
  selectedId?: string;
  info: (id: string) => ProviderInfo | undefined;
  onSelect: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onAdd: () => void;
  onRestoreBuiltins: () => void;
  removedBuiltinsCount: number;
}

export function ProviderList({ providers, selectedId, info, onSelect, onMove, onAdd, onRestoreBuiltins, removedBuiltinsCount }: ProviderListProps) {
  const [dropAt, setDropAt] = useState<{ index: number; after: boolean } | null>(null);
  const dragging = (event: React.DragEvent) => event.dataTransfer.types.includes(DROP_TYPE);
  /** Insertion position for a cursor point: above/below each row by its midpoint, below the last row for append. */
  const positionAt = (event: React.DragEvent<HTMLElement>) => {
    const rows = Array.from(event.currentTarget.querySelectorAll('li'));
    for (const [index, row] of rows.entries()) {
      const rect = row.getBoundingClientRect();
      if (event.clientY <= rect.bottom) return { index, after: event.clientY > rect.top + rect.height / 2 };
    }
    return { index: rows.length - 1, after: true };
  };

  return (
    <nav aria-label="Providers" className="min-h-0 border-r bg-sidebar max-[600px]:border-b max-[600px]:border-r-0">
      <ScrollArea className="h-full">
        <div className="flex flex-col gap-1 p-1.5" onDragOver={(event) => { if (!dragging(event)) return; event.preventDefault(); setDropAt(positionAt(event)); }} onDrop={(event) => { if (!dragging(event)) return; event.preventDefault(); const id = event.dataTransfer.getData(DROP_TYPE); const pos = positionAt(event); setDropAt(null); if (id) onMove(id, pos.after ? pos.index + 1 : pos.index); }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropAt(null); }}>
          {providers.map((provider, index) => {
            const status = info(provider.id);
            const { mark, className } = statusMark(provider, status);
            return (
              <li key={provider.id} className="relative" draggable onDragStart={(event) => { event.dataTransfer.setData(DROP_TYPE, provider.id); event.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDropAt(null)}>
                {dropAt?.index === index && <span className={cn('absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary', dropAt.after ? 'bottom-0' : 'top-0')} aria-hidden />}
                <Button variant="ghost" aria-current={provider.id === selectedId ? 'true' : undefined} className={cn('h-auto w-full min-h-9 justify-start gap-2 rounded-md px-2 py-1.5 text-left', provider.id === selectedId && 'bg-accent text-accent-foreground')} onClick={() => onSelect(provider.id)}>
                  <span className={cn('w-3.5 shrink-0 text-center text-xs', className)}>
                    {mark}
                  </span>
                  <span className="pname min-w-0 flex-1 overflow-hidden" data-testid="pname">
                    <span className="block truncate text-xs font-medium">{provider.name}</span>
                    <small className="block truncate text-[10px] text-muted-foreground">{KIND_LABEL[provider.kind]}{provider.builtin ? ' · built-in' : ''}{provider.enabled === false ? ' · Disabled' : ''}</small>
                  </span>
                </Button>
              </li>
            );
          })}
          <Button variant="outline" className="h-9 w-full justify-center border-dashed text-xs" onClick={onAdd}>+ Add provider</Button>
          {!!removedBuiltinsCount && <Button variant="outline" className="h-9 w-full justify-center border-dashed text-xs" onClick={onRestoreBuiltins}>Restore built-in providers</Button>}
        </div>
      </ScrollArea>
    </nav>
  );
}
