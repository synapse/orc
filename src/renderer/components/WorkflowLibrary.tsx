import { useState } from 'react';
import type { Workflow } from '../../core/schema.ts';
import type { CommunitySource } from '../../core/community.ts';
import './WorkflowLibrary.css';
import './node-colors.css';
import { Icon } from './Icon.tsx';
import { SearchInput } from './SearchInput.tsx';
import { CommunityBanner, CommunityBadge } from './CommunityBadge.tsx';
import type { CommunityState } from '../hooks/useCommunity.ts';
import { WorkflowPreview } from './WorkflowPreview.tsx';
import { communitySourceOf } from '../utils/community.ts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ScrollFade } from '@/components/ui/scroll-fade';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { workflowNodeIcons, type WorkflowNodeIcon } from '../utils/workflow-node-icons.ts';
import { cn } from '@/lib/utils';

/** One node chip in the card's icon row; the name shows in the tooltip on hover and focus.
 *  `relative` keeps the chip positioned so the connecting line behind the row paints under it. */
function NodeIconChip({ node }: { node: WorkflowNodeIcon }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} aria-label={node.name} className={`node-icon c-${node.color ?? 'slate'} relative size-6`} />}><Icon name={node.icon} size={12} /></TooltipTrigger>
      <TooltipContent side="top">{node.name}</TooltipContent>
    </Tooltip>
  );
}

/** The card's glyph, derived from the template id — review/debug/design/blank get their own icons. */
const templateIcon = (id: string) => {
  if (id.includes('review')) return 'scan-eye';
  if (id.includes('debug')) return 'bug';
  if (id.includes('design')) return 'panels-top-left';
  if (id.includes('blank')) return 'plus';
  return 'workflow';
};

/** One workflow card. The click target opens the preview; the interactive rows carry z-10 + pointer-events above it. */
function WorkflowCard({ template, source, disabled, onPreview, onAdd }: {
  template: Workflow;
  source?: CommunitySource;
  disabled: boolean;
  onPreview: () => void;
  onAdd: (template: Workflow) => void;
}) {
  const nodeIcons = workflowNodeIcons(template);
  return (
    <Card
      className={cn(
        'workflow-card relative flex h-full min-w-0 flex-col gap-0 rounded-lg py-0 transition-colors',
        source ? 'border-amber-500/50 hover:border-amber-500/70' : 'hover:border-ring/60',
      )}
      data-testid="workflow-card"
    >
      {/* The card's click target: opens the read-only graph preview. The interactive rows carry
          z-10 + pointer-events so they stay clickable above it; everything else falls through. */}
      <button
        type="button"
        className="absolute inset-0 z-0 cursor-pointer rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        data-testid="workflow-inspect"
        aria-label={`Inspect ${template.name}`}
        title={`Inspect ${template.name} — nodes and connections`}
        onClick={onPreview}
      />
      <div className="pointer-events-none relative z-10 flex items-center justify-between px-3.5 pt-3.5">
        <span className="grid size-9 place-items-center rounded-md bg-secondary text-foreground"><Icon name={templateIcon(template.id)} size={17} /></span>
        <span className="flex items-center gap-1.5">
          <Badge variant="secondary" className="font-normal">{template.nodes.length} nodes</Badge>
          {source && <CommunityBadge source={source} variant="pill" />}
        </span>
      </div>
      <div className="flex-1 px-3.5 pt-2.5">
        <h3 className="text-sm font-semibold">{template.name}</h3>
        <p className="mt-1 min-h-9 text-[11px] leading-[1.6] text-muted-foreground">{template.description || 'Your saved workflow, ready to reuse in any project.'}</p>
      </div>
      {nodeIcons.length > 0 && (
        <div className="workflow-node-icons pointer-events-auto relative z-10 px-3.5 py-2.5" data-testid="workflow-node-icons">
          <ScrollFade edges={['right']} fadeFrom="var(--card)" className="min-w-0">
            <div className="node-icon-row overflow-x-auto">
              <div className="relative flex w-max items-center gap-1">
                {/* Connecting line behind the chips; the track is w-max so the line spans the
                    full scrollable width, and the chips carry `relative` to paint above it. */}
                <span className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-border" aria-hidden="true" data-testid="node-icon-line" />
                {nodeIcons.map((node) => (
                  <NodeIconChip key={node.id} node={node} />
                ))}
              </div>
            </div>
          </ScrollFade>
        </div>
      )}
      <div className="pointer-events-none relative z-10 px-3.5 pb-3.5">
        <Button variant="outline" size="sm" className="add-workflow pointer-events-auto w-full text-xs" data-testid="add-workflow" onClick={() => onAdd(template)} disabled={disabled}>
          <Icon name="plus" size={14} /> Add to project<Icon name="arrow-right" size={13} className="ml-auto" />
        </Button>
      </div>
    </Card>
  );
}

export function WorkflowLibrary({ templates, onAdd, onNew, onImport, disabled = false, scrollList = false, twoColumn = false, scrollPadding = false, community, fadeFrom = 'var(--sidebar)' }: {
  templates: Workflow[]; onAdd: (template: Workflow) => void; onNew: () => void; onImport: () => void; disabled?: boolean;
  /** Bound the template list to the available height so the modal's search and actions stay put. */
  scrollList?: boolean;
  /** Pair template cards two per row; wide hosts only (the sidebar pane stays single-column). */
  twoColumn?: boolean;
  /** Sidebar host only: own the pane's px-3/pb-3.5 so the ScrollArea spans the full pane width. */
  scrollPadding?: boolean;
  /** The validated community catalog; when present, a Library | Community toggle switches views. */
  community?: CommunityState;
  /** Background token the list fades run from; pass the host pane's background (sidebar vs. modal). */
  fadeFrom?: string;
}) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'library' | 'community'>('library');
  const [preview, setPreview] = useState<{ workflow: Workflow; community: boolean } | null>(null);
  const isCommunity = community !== undefined && view === 'community';
  const entries: Workflow[] = isCommunity && community ? community.workflows : templates;
  const filtered = entries.filter((workflow) => `${workflow.name} ${workflow.description ?? ''}`.toLowerCase().includes(query.toLowerCase()));

  const emptyTitle = isCommunity ? 'No matching community workflows' : 'No matching workflows';
  let emptyDescription = 'Try a different name or create your own.';
  if (isCommunity) {
    emptyDescription = community?.status === 'error' ? 'The community catalog could not be loaded.' : 'Try a different name.';
  }

  const renderCard = (template: Workflow) => {
    const source = isCommunity ? communitySourceOf(template) : undefined;
    return (
      <WorkflowCard
        key={template.id}
        template={template}
        source={source}
        disabled={disabled}
        onPreview={() => setPreview({ workflow: template, community: !!source })}
        onAdd={onAdd}
      />
    );
  };

  const cards = (
    <>
      <div className={`workflow-cards grid gap-3 ${twoColumn ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
        {filtered.map((template) => renderCard(template))}
      </div>
      {!filtered.length && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia><Icon name="search" /></EmptyMedia>
            <EmptyTitle>{emptyTitle}</EmptyTitle>
            <EmptyDescription>{emptyDescription}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </>
  );

  return (
    <div className={cn(scrollList && 'flex h-full min-h-0 flex-col', scrollPadding && 'px-3 pb-3.5') || undefined}>
      {community ? (
        <div className="mb-2 flex gap-1 rounded-lg border border-border/70 bg-muted/40 p-0.5" role="tablist" aria-label="Workflow source">
          {(['library', 'community'] as const).map((value) => (
            <button
              key={value}
              role="tab"
              aria-selected={value === view}
              className={`flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${value === view ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
              onClick={() => setView(value)}
            >
              {value === 'library' ? 'Library' : 'Community'}
            </button>
          ))}
        </div>
      ) : null}
      <div className="library-section-title mb-1.5 mt-4 flex items-center justify-between px-1 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground"><span>{isCommunity ? 'COMMUNITY WORKFLOWS' : 'WORKFLOW TEMPLATES'}</span><span className="tabular-nums">{entries.length}</span></div>
      <p className="library-intro mb-3 text-xs text-muted-foreground">{isCommunity ? 'Community-shared workflows, pre-validated by the catalog. Review before use.' : 'A starting point for your next task. Add as many copies as you need.'}</p>
      <div className="mb-3 shrink-0">
        <SearchInput value={query} onChange={setQuery} placeholder={isCommunity ? 'Search community workflows…' : 'Search workflows…'} />
      </div>
      {isCommunity && community && (
        <div className="mb-2 shrink-0">
          <CommunityBanner status={community.status} stale={community.stale} error={community.error} fetchedAt={community.fetchedAt} onRefresh={community.refresh} />
        </div>
      )}
      {scrollList ? (
        <ScrollFade edges={['top', 'bottom']} fadeFrom={fadeFrom} className={cn('flex min-h-0 flex-1 flex-col', scrollPadding && '-mx-3')}>
          {/* The cards re-take the root's horizontal inset inside the ScrollArea; the root's
              pb-3.5 already spaces them above the pinned buttons, so no bottom padding here. */}
          <ScrollArea className="min-h-0 flex-1">{scrollPadding ? <div className="px-3">{cards}</div> : cards}</ScrollArea>
        </ScrollFade>
      ) : cards}
      {!isCommunity && (
        <div className="mt-4 flex shrink-0 gap-2">
          <Button variant="outline" size="sm" className="flex-1 text-xs" onClick={onNew} disabled={disabled}><Icon name="plus" size={14} /> Blank workflow</Button>
          <Button variant="outline" size="icon-sm" className="icon-button" title="Import workflow" aria-label="Import workflow" onClick={onImport}><Icon name="upload" size={15} /></Button>
        </div>
      )}
      {preview && (
        <WorkflowPreview
          workflow={preview.workflow}
          skills={[...preview.workflow.skills, ...(community?.skills ?? [])]}
          community={preview.community}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}
