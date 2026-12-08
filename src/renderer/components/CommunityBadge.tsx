import type { CommunitySource } from '../../core/community.ts';
import { Icon } from './Icon.tsx';
import { communityProvenance } from '../utils/community.ts';

/** Provenance badge for a community entry: repo/subpath · sha, in the node/skill row. */
export function CommunityBadge({ source }: { source: CommunitySource }) {
  return (
    <span className="community-badge inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300" title={`Community · ${communityProvenance(source)}`}>
      <Icon name="globe" size={12} /> Community
    </span>
  );
}

/** Amber strip under the row of an untrusted/executable community entry. */
export function UntrustedStrip({ source }: { source?: CommunitySource }) {
  return (
    <div className="untrusted-strip flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10px] leading-snug text-amber-800 dark:text-amber-200" role="note">
      <Icon name="circle-alert" size={12} className="mt-px shrink-0" />
      <span>
        Untrusted community content — review before use.
        {source && <span className="mt-0.5 block font-normal opacity-80">{communityProvenance(source)}</span>}
      </span>
    </div>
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
    <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-[11px]" data-testid="community-banner">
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
