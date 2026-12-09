import { useEffect, useRef, useState } from 'react';
import type { CommunitySource } from '../../core/community.ts';
import { Icon } from './Icon.tsx';
import { communityProvenance, communitySourceUrl } from '../utils/community.ts';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/**
 * Hover-intent windows (ms): the open delay keeps quick mouse-overs from flashing the popover;
 * the close delay gives the pointer time to travel from the globe into the popover.
 */
const OPEN_DELAY_MS = 300;
const CLOSE_DELAY_MS = 250;

/** Shared trigger chrome: a hover-intent target that keeps its space and shows a focus ring. */
const TRIGGER_BASE = 'community-badge pointer-events-auto inline-flex shrink-0 cursor-pointer items-center transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

const ICON_TRIGGER_CLASS = `${TRIGGER_BASE} rounded-md p-1 text-amber-600 hover:bg-amber-500/15 hover:text-amber-700 dark:text-amber-400`;

const PILL_TRIGGER_CLASS = `${TRIGGER_BASE} gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300`;

/**
 * Provenance mark for a community entry, in two presentations: the compact amber globe
 * (`variant="icon"`, the default — beside the action buttons in node and skill library rows,
 * where the row reveals it on hover or focus) and the labelled pill (`variant="pill"` — used on
 * community workflow cards). Hovering either — or focusing it and pressing Enter — opens, after
 * a short delay, the review note, the exact provenance and a link to the source file
 * centered above the mark; the amber border on the row or card carries the "community" signal at a glance.
 * The untrusted warning itself fires once, as a toast at adopt time — not as a strip under every row.
 */
export function CommunityBadge({ source, variant = 'icon' }: { source: CommunitySource; variant?: 'icon' | 'pill' }) {
  const [open, setOpen] = useState(false);
  const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const url = communitySourceUrl(source);
  const provenance = communityProvenance(source);
  const isPill = variant === 'pill';

  const cancelOpen = () => {
    if (openTimer.current !== undefined) clearTimeout(openTimer.current);
    openTimer.current = undefined;
  };

  const cancelClose = () => {
    if (closeTimer.current !== undefined) clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  };

  const scheduleOpen = () => {
    cancelOpen();
    cancelClose();
    openTimer.current = setTimeout(() => setOpen(true), OPEN_DELAY_MS);
  };

  const scheduleClose = () => {
    cancelOpen();
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };

  // A click or Radix dismissal resolves the hover intent immediately; cancel any pending timer so
  // it cannot reopen (or close) the popover behind the interaction.
  const handleOpenChange = (next: boolean) => {
    cancelOpen();
    cancelClose();
    setOpen(next);
  };

  // Clear pending timers when the badge unmounts.
  useEffect(() => () => {
    cancelOpen();
    cancelClose();
  }, []);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={isPill ? PILL_TRIGGER_CLASS : ICON_TRIGGER_CLASS}
          aria-label={`Community content from ${provenance} — details`}
          data-testid="community-badge"
          onMouseEnter={scheduleOpen}
          onMouseLeave={scheduleClose}
        >
          <Icon name="globe" size={12} />
          {isPill && 'Community'}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="center"
        collisionPadding={12}
        className="w-72 space-y-2 text-xs"
        data-testid="community-popover"
        onMouseEnter={cancelClose}
        onMouseLeave={scheduleClose}
      >
        <p className="font-medium">Community content</p>
        <p className="leading-relaxed text-muted-foreground">Shared through the community catalog. Check what it does before you run it.</p>
        <p className="font-mono text-[10px] break-all text-muted-foreground">{provenance}</p>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-amber-700 underline-offset-2 hover:underline dark:text-amber-300"
          >
            <Icon name="link" size={12} /> View source on GitHub
          </a>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function CommunityBanner({ status, stale, error, fetchedAt, onRefresh, busy = false }: {
  status: 'loading' | 'ready' | 'error';
  stale: boolean;
  error?: string;
  fetchedAt: string | null;
  onRefresh: () => void;
  busy?: boolean;
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-[11px]" data-testid="community-banner">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <Icon name="globe" size={13} />
        {status === 'loading' && <span>Loading community content…</span>}
        {status !== 'loading' && stale && <span className="text-amber-700 dark:text-amber-300">Offline — showing cached content</span>}
        {status !== 'loading' && !stale && error && <span className="text-amber-700 dark:text-amber-300">{error}</span>}
        {status === 'ready' && !stale && !error && <span title={fetchedAt ? `Fetched ${new Date(fetchedAt).toLocaleString()}` : undefined}>Community catalog</span>}
      </span>
      <button
        type="button"
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-medium hover:bg-accent disabled:opacity-50"
        disabled={busy || status === 'loading'}
        onClick={onRefresh}
        data-testid="community-refresh"
      >
        <Icon name="refresh-cw" size={11} className={status === 'loading' ? 'animate-spin' : undefined} /> Refresh
      </button>
    </div>
  );
}
