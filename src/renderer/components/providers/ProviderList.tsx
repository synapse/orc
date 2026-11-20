import type { ProviderDef } from '../../../core/schema.ts';
import type { ProviderInfo } from '../../api.ts';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { KIND_LABEL } from './labels.ts';

export function ProviderList({ providers, selectedId, info, onSelect, onAdd, onRestoreBuiltins, removedBuiltinsCount }: {
  providers: ProviderDef[];
  selectedId?: string;
  info: (id: string) => ProviderInfo | undefined;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRestoreBuiltins: () => void;
  removedBuiltinsCount: number;
}) {
  return (
    <nav aria-label="Providers" className="min-h-0 border-r bg-sidebar max-[600px]:border-b max-[600px]:border-r-0">
      <ScrollArea className="h-full">
        <div className="flex flex-col gap-1 p-1.5">
          {providers.map((provider) => {
            const status = info(provider.id);
            return (
              <Button variant="ghost" key={provider.id} aria-current={provider.id === selectedId ? 'true' : undefined} className={cn('h-auto w-full min-h-9 justify-start gap-2 rounded-md px-2 py-1.5 text-left', provider.id === selectedId && 'bg-accent text-accent-foreground')} onClick={() => onSelect(provider.id)}>
                <span className={cn('w-3.5 shrink-0 text-center text-xs', provider.enabled === false ? 'text-muted-foreground' : status?.available ? 'text-success' : status?.error ? 'text-destructive' : 'text-muted-foreground')}>
                  {provider.enabled === false ? '–' : status ? (status.available ? '✓' : status.error ? '✕' : '·') : '·'}
                </span>
                <span className="pname min-w-0 flex-1 overflow-hidden">
                  <span className="block truncate text-xs font-medium">{provider.name}</span>
                  <small className="block truncate text-[10px] text-muted-foreground">{KIND_LABEL[provider.kind]}{provider.builtin ? ' · built-in' : ''}{provider.enabled === false ? ' · Disabled' : ''}</small>
                </span>
              </Button>
            );
          })}
          <Button variant="outline" className="h-9 w-full justify-center border-dashed text-xs" onClick={onAdd}>+ Add provider</Button>
          {!!removedBuiltinsCount && <Button variant="outline" className="h-9 w-full justify-center border-dashed text-xs" onClick={onRestoreBuiltins}>Restore built-in providers</Button>}
        </div>
      </ScrollArea>
    </nav>
  );
}
