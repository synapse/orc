import { useState } from 'react';
import type { LibraryEntry } from '../../core/library.ts';
import type { Workflow } from '../../core/schema.ts';
import './library.css';
import './node-colors.css';
import { Icon } from './Icon.tsx';
import { SearchInput } from './SearchInput.tsx';
import { WorkflowLibrary } from './WorkflowLibrary.tsx';
import { CommunityBanner } from './CommunityBadge.tsx';
import { LibraryRow } from './LibraryRow.tsx';
import type { CommunityState } from '../hooks/useCommunity.ts';
import { NODE_FILTERS, nodeMatchesFilter, nodeSummary } from '../utils/library-nodes.ts';
import { communitySourceOf } from '../utils/community.ts';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ScrollFade } from '@/components/ui/scroll-fade';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

function AddNodeButton({ entry, disabled, onAddNode }: {
  entry: LibraryEntry;
  disabled: boolean;
  onAddNode: (entry: LibraryEntry) => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className="icon-button add-node opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      data-testid="icon-button"
      title={`Add ${entry.name} to workflow`}
      aria-label={`Add ${entry.name} to workflow`}
      onClick={() => onAddNode(entry)}
      disabled={disabled}
    >
      <Icon name="plus" size={14} />
    </Button>
  );
}

interface LibraryProps {
  library: LibraryEntry[];
  templates: Workflow[];
  mode: 'nodes' | 'workflows';
  onEdit: (entry: LibraryEntry) => void;
  onAddNode: (entry: LibraryEntry) => void;
  onNewNode: () => void;
  onDraftAgent: () => void;
  onImportNode: () => void;
  onAddWorkflow: (template: Workflow) => void;
  onNewWorkflow: () => void;
  onImportWorkflow: () => void;
  disabled: boolean;
  community?: CommunityState;
}

export function Library({ library, templates, mode, onEdit, onAddNode, onNewNode, onDraftAgent, onImportNode, onAddWorkflow, onNewWorkflow, onImportWorkflow, disabled, community }: LibraryProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const isCommunity = community !== undefined && filter === 'Community';
  const matchesSearch = (entry: LibraryEntry) =>
    `${entry.name} ${entry.description} ${entry.type}`.toLowerCase().includes(query.toLowerCase());
  const communityEntries = community?.nodes ?? [];
  const entries = isCommunity
    ? communityEntries.filter(matchesSearch)
    : library.filter((entry) => nodeMatchesFilter(entry, filter) && matchesSearch(entry));

  // Community and built-in nodes render through the same shared row — they differ only in the
  // drag-type marker and the provenance source.
  const renderRow = (entry: LibraryEntry) => (
    <LibraryRow
      key={entry.id}
      kind="node"
      icon={entry.icon}
      color={entry.color}
      name={entry.name}
      summary={nodeSummary(entry)}
      tooltip={`${entry.description}\nClick to edit · drag to add`}
      source={isCommunity ? communitySourceOf(entry) : undefined}
      draggable={!disabled}
      onDragStart={(event) => {
        event.dataTransfer.setData(isCommunity ? 'application/orc-lib-community' : 'application/orc-lib', entry.id);
        event.dataTransfer.effectAllowed = 'copy';
      }}
      onActivate={() => onEdit(entry)}
      primary={<AddNodeButton entry={entry} disabled={disabled} onAddNode={onAddNode} />}
    />
  );

  const sectionTitle = (
    <div className="library-section-title mb-2 mt-2 flex items-center justify-between px-4 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground">
      <span>{filter === 'All' ? 'ALL NODES' : filter.toUpperCase()}</span>
      <span className="tabular-nums">{entries.length}</span>
    </div>
  );

  const catalogFailed = community?.status === 'error';
  const emptyTitle = isCommunity ? 'No community entries' : 'No matching nodes';
  let emptyDescription = 'Try another search or create a node.';
  if (isCommunity) {
    emptyDescription = catalogFailed ? 'The community catalog could not be loaded.' : 'Try another search.';
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="library-heading flex items-center justify-between px-4 pb-3.5 pt-5 text-muted-foreground" data-testid="library-heading">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-foreground">{mode === 'nodes' ? 'Nodes' : 'Workflows'}</h2>
          <p className="text-[11px]">{mode === 'nodes' ? 'Reusable agents and tools' : 'Ready to run, easy to make your own'}</p>
        </div>
        <Icon name={mode === 'nodes' ? 'blocks' : 'workflow'} size={18} />
      </div>
      {mode === 'nodes' && (
        <div className="library-search px-3 pb-2">
          <SearchInput value={query} onChange={setQuery} placeholder="Search nodes…" />
          <Tabs value={filter} onValueChange={setFilter} className="mt-2.5">
            <TabsList aria-label="Filter nodes" className="w-full gap-0.5">
              {[...NODE_FILTERS, ...(community ? ['Community'] : [])].map((item) => <TabsTrigger key={item} value={item} className="flex-1 px-1 text-[10px]"><span className="truncate">{item}</span></TabsTrigger>)}
            </TabsList>
          </Tabs>
        </div>
      )}
      {mode === 'nodes' && isCommunity && community && (
        <div className="shrink-0 px-3 pb-2">
          <CommunityBanner status={community.status} stale={community.stale} error={community.error} fetchedAt={community.fetchedAt} onRefresh={community.refresh} />
        </div>
      )}
      {mode === 'nodes' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {sectionTitle}
          {entries.length === 0 ? (
            <div className="flex min-h-0 flex-1 flex-col px-3 pb-3.5">
              <Empty className="flex-1 py-6">
                <EmptyHeader><EmptyMedia><Icon name="search" /></EmptyMedia><EmptyTitle>{emptyTitle}</EmptyTitle><EmptyDescription>{emptyDescription}</EmptyDescription></EmptyHeader>
              </Empty>
            </div>
          ) : (
            <ScrollFade edges={['top', 'bottom']} fadeFrom="var(--sidebar)" className="flex min-h-0 flex-1 flex-col">
              <ScrollArea className="library-scroll min-h-0 flex-1" data-testid="library-scroll">
                {/* The pane's horizontal and bottom padding lives inside the ScrollArea so the
                    scrollbar reaches the pane's right edge; rows keep their 12px inset. */}
                <div className="px-3 pb-3.5">
                  <ul className="library-nodes space-y-1" aria-label="Node library">
                    {entries.map((entry) => renderRow(entry))}
                  </ul>
                </div>
              </ScrollArea>
            </ScrollFade>
          )}
        </div>
      )}
      {mode === 'workflows' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <WorkflowLibrary scrollList scrollPadding templates={templates} onAdd={onAddWorkflow} onNew={onNewWorkflow} onImport={onImportWorkflow} disabled={disabled} community={community} />
        </div>
      )}
      {mode === 'nodes' && (
        isCommunity ? null : (
          <div className="library-footer border-t px-3.5 pb-3.5 pt-2.5" data-testid="library-footer">
            <p className="mb-3 flex items-center gap-1.5 text-[10px] text-muted-foreground"><Icon name="info" size={13} className="shrink-0" /><span className="min-w-0">Drag onto canvas or use + to add</span></p>
            <div className="flex min-w-0 gap-2">
              <div className="min-w-0 flex-1"><Button variant="outline" size="sm" className="w-full text-xs" onClick={onNewNode}><Icon name="plus" size={14} /><span className="truncate">Create node</span></Button></div>
              <div className="min-w-0 flex-1"><Button variant="outline" size="sm" className="w-full text-xs" onClick={onDraftAgent} disabled={disabled}><Icon name="sparkles" size={14} /><span className="truncate">Draft agent</span></Button></div>
              <Button variant="outline" size="icon-sm" className="icon-button" title="Import node" aria-label="Import node" onClick={onImportNode}><Icon name="upload" size={15} /></Button>
            </div>
          </div>
        )
      )}
    </div>
  );
}
