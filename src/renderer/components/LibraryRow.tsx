import type { DragEvent, ReactNode } from 'react';
import type { CommunitySource } from '../../core/community.ts';
import { Icon } from './Icon.tsx';
import { CommunityBadge } from './CommunityBadge.tsx';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface LibraryRowProps {
  /** Which library owns the row — drives the row test id and the `library-skill` marker class. */
  kind: 'node' | 'skill';
  icon: string;
  color: string;
  name: string;
  summary: string;
  tooltip: string;
  /** Community provenance — its presence marks the row as community content (amber border + globe). */
  source?: CommunitySource;
  /** Opens the entry for editing. Omit for rows that are not editable. */
  onActivate?: () => void;
  draggable?: boolean;
  onDragStart?: (event: DragEvent<HTMLLIElement>) => void;
  /** Secondary trailing icon buttons — rendered before the globe, after the title. */
  actions?: ReactNode;
  /** Primary trailing icon button (add to workflow / attach to node) — always the last item in the row. */
  primary?: ReactNode;
}

/**
 * One row of the nodes or skills library. Built-in, custom and community entries all render through
 * this component — the row carries a rounded card surface like a workflow card (`bg-card` and
 * border, no drop shadow) so it reads as a distinct item against the sidebar. Community entries
 * differ only by props: an amber border around the row and a provenance globe that reveals on
 * hover between the secondary buttons and the primary action.
 * Rows that cannot be edited (community skills) pass no `onActivate`, so the title renders as a plain
 * element instead of a button.
 */
export function LibraryRow({
  kind,
  icon,
  color,
  name,
  summary,
  tooltip,
  source,
  onActivate,
  draggable,
  onDragStart,
  actions,
  primary,
}: LibraryRowProps) {
  const title = (
    <>
      <span className={cn('node-icon size-7 rounded-md', `c-${color}`)}>
        <Icon name={icon} size={14} />
      </span>
      <span className="min-w-0">
        <strong className="block truncate text-xs leading-snug font-medium">{name}</strong>
        <small className="block truncate text-[10px] text-muted-foreground">{summary}</small>
      </span>
    </>
  );

  // The title stretches so the trailing actions stay pinned to the row edge; min-w-0 keeps long
  // names truncating instead of pushing the actions out.
  const titleClasses = 'lib-item h-auto min-w-0 flex-1 items-center justify-start gap-2.5 rounded-lg px-2 py-2 text-left';

  return (
    <li
      className={cn(
        'library-node group relative flex items-center rounded-lg border bg-card pr-2 text-card-foreground transition-colors hover:border-ring/60 hover:bg-accent',
        kind === 'skill' && 'library-skill',
        source && 'border border-amber-500/40 hover:border-amber-500/70',
      )}
      data-testid={`library-${kind}`}
      draggable={draggable}
      onDragStart={onDragStart}
    >
      {onActivate ? (
        <Button variant="ghost" className={titleClasses} data-testid="lib-item" onClick={onActivate} title={tooltip}>
          {title}
        </Button>
      ) : (
        <div className={cn(titleClasses, 'flex')} data-testid="lib-item" title={tooltip}>
          {title}
        </div>
      )}
      {actions}
      {/* The globe reveals on hover or focus — like the row actions — and keeps its space while
          hidden, so a long title never reflows when the pointer enters the row. It sits between the
          secondary buttons and the primary action, so the + button is always the last item. */}
      {source && (
        <span className="inline-flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          <CommunityBadge source={source} />
        </span>
      )}
      {primary}
    </li>
  );
}
