import { useState } from 'react';
import type { ProviderDef } from '../../../core/schema.ts';
import type { ProviderInfo } from '../../api.ts';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { KIND_LABEL } from './labels.ts';
import { ProviderIcon } from './ProviderIcon.tsx';

const DROP_TYPE = 'application/orc-provider';
const POPOVER_ITEM_CLASS = 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground';

/** Right-side mark for a provider row: checkmark for active providers, dash for disabled, ✕ for a probe error. */
function statusMark(provider: ProviderDef, status: ProviderInfo | undefined) {
  if (provider.enabled === false) return { mark: '–', className: 'text-muted-foreground' };
  if (status?.error) return { mark: '✕', className: 'text-destructive' };
  return { mark: '✓', className: 'text-success' };
}

/** Secondary line under the provider name. */
function metaLine(provider: ProviderDef) {
  return [
    KIND_LABEL[provider.kind],
    provider.execution === 'acp' ? 'ACP' : provider.execution === 'auto' ? 'ACP auto' : null,
    provider.builtin ? 'built-in' : null,
    provider.enabled === false ? 'Disabled' : null,
  ].filter(Boolean).join(' · ');
}

interface ProviderListProps {
  providers: ProviderDef[];
  builtins: ProviderDef[];
  selectedId?: string;
  info: (id: string) => ProviderInfo | undefined;
  onSelect: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onAdd: () => void;
  onAddBuiltin: (id: string) => void;
}

export function ProviderList({ providers, builtins, selectedId, info, onSelect, onMove, onAdd, onAddBuiltin }: ProviderListProps) {
  const [dropAt, setDropAt] = useState<{ index: number; after: boolean } | null>(null);
  const [open, setOpen] = useState(false);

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

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    if (!dragging(event)) return;
    event.preventDefault();
    setDropAt(positionAt(event));
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    if (!dragging(event)) return;
    event.preventDefault();
    const id = event.dataTransfer.getData(DROP_TYPE);
    const pos = positionAt(event);
    setDropAt(null);
    if (id) onMove(id, pos.after ? pos.index + 1 : pos.index);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropAt(null);
  };

  const pickBuiltin = (id: string) => {
    setOpen(false);
    onAddBuiltin(id);
  };

  const pickCustom = () => {
    setOpen(false);
    onAdd();
  };

  return (
    <nav aria-label="Providers" className="flex min-h-0 flex-col border-r bg-sidebar max-[600px]:border-b max-[600px]:border-r-0">
      <ScrollArea className="min-h-0 flex-1">
        <div
          className="flex flex-col gap-1 p-1.5"
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          onDragLeave={handleDragLeave}
        >
          {providers.map((provider, index) => {
            const status = info(provider.id);
            const { mark, className } = statusMark(provider, status);
            return (
              <li
                key={provider.id}
                className="relative"
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(DROP_TYPE, provider.id);
                  event.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => setDropAt(null)}
              >
                {dropAt?.index === index && (
                  <span
                    className={cn('absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary', dropAt.after ? 'bottom-0' : 'top-0')}
                    aria-hidden
                  />
                )}
                <Button
                  variant="ghost"
                  aria-current={provider.id === selectedId ? 'true' : undefined}
                  className={cn(
                    'h-auto w-full min-h-9 justify-start gap-2 rounded-md px-2 py-1.5 text-left',
                    provider.id === selectedId && 'bg-accent text-accent-foreground',
                  )}
                  onClick={() => onSelect(provider.id)}
                >
                  <ProviderIcon kind={provider.kind} size={16} />
                  <span className="pname min-w-0 flex-1 overflow-hidden" data-testid="pname">
                    <span className="block truncate text-xs font-medium">{provider.name}</span>
                    <small className="block truncate text-[10px] text-muted-foreground">{metaLine(provider)}</small>
                  </span>
                  <span className={cn('ml-auto w-3.5 shrink-0 text-center text-xs', className)}>{mark}</span>
                </Button>
              </li>
            );
          })}
        </div>
      </ScrollArea>

      <div data-testid="providers-footer" className="shrink-0 border-t p-1.5">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="h-9 w-full justify-center border-dashed text-xs">
              + Add provider
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" side="top" className="w-64 p-1.5" data-testid="providers-add-popover">
            <div className="flex flex-col gap-0.5">
              {builtins.map((builtin) => (
                <button
                  key={builtin.id}
                  type="button"
                  aria-label={`Add ${builtin.name}`}
                  className={POPOVER_ITEM_CLASS}
                  onClick={() => pickBuiltin(builtin.id)}
                >
                  <ProviderIcon kind={builtin.kind} size={16} />
                  <span className="min-w-0 flex-1 truncate">{builtin.name}</span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{KIND_LABEL[builtin.kind]}</span>
                </button>
              ))}
            </div>
            <Separator className="my-1.5" />
            <button
              type="button"
              className={POPOVER_ITEM_CLASS}
              onClick={pickCustom}
            >
              <ProviderIcon kind="custom" size={16} />
              Custom CLI
            </button>
          </PopoverContent>
        </Popover>
      </div>
    </nav>
  );
}
