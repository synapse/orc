import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Icon } from '@/components/Icon.tsx';

/**
 * A vertical trace: an ordered run of segments joined by a rail, one marker per segment.
 * Implements the shadcn trace pattern (docs URL unreachable at implementation time —
 * conservative CSS-only version, no animation or external deps).
 */
export function Trace({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div data-slot="trace" className={cn('flex flex-col', className)}>
      {children}
    </div>
  );
}

/**
 * One trace segment. The marker is slotted on the rail; the connector line runs from the
 * marker to the next segment and stops at the last one.
 */
export function TraceItem({ icon, children, className }: { icon?: string; children: ReactNode; className?: string }) {
  return (
    <div data-slot="trace-item" className={cn('group relative flex gap-2.5 pb-3 last:pb-0', className)}>
      <span aria-hidden="true" className="relative flex w-4 shrink-0 flex-col items-center">
        <span className="grid size-4 shrink-0 place-items-center rounded-full border border-border bg-background text-muted-foreground">
          {icon ? <Icon name={icon} size={10} /> : <span className="size-1.5 rounded-full bg-muted-foreground" />}
        </span>
        <span className="mt-1 w-px flex-1 bg-border group-last:hidden" />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
