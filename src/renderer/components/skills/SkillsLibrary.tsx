import { useState } from 'react';
import type { SkillDefinition } from '../../../core/schema.ts';
import '../library.css';
import '../node-colors.css';
import { Icon } from '../Icon.tsx';
import { SearchInput } from '../SearchInput.tsx';
import { SKILL_DRAG } from './SkillsContext.tsx';
import { CommunityBanner } from '../CommunityBadge.tsx';
import { LibraryRow } from '../LibraryRow.tsx';
import type { CommunityState } from '../../hooks/useCommunity.ts';
import { communitySourceOf } from '../../utils/community.ts';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ScrollFade } from '@/components/ui/scroll-fade';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

function AttachSkillButton({ skill, selectedNode, onAttach }: {
  skill: SkillDefinition;
  selectedNode?: { id: string; name: string; skillIds: string[] };
  onAttach: (nodeId: string, skillId: string) => void;
}) {
  const disabled = !selectedNode || selectedNode.skillIds.includes(skill.id);
  const title = selectedNode ? `Attach to ${selectedNode.name}` : 'Select a node to attach this skill';

  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className="icon-button opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      data-testid="icon-button"
      disabled={disabled}
      aria-label={`Attach ${skill.name} to selected node`}
      title={title}
      onClick={() => selectedNode && onAttach(selectedNode.id, skill.id)}
    >
      <Icon name="plus" size={14} />
    </Button>
  );
}

export function SkillsLibrary({ skills, onEdit, onNew, onImport, selectedNode, onAttach, community }: {
  skills: SkillDefinition[]; onEdit: (skill: SkillDefinition) => void; onNew: () => void; onImport: () => void;
  selectedNode?: { id: string; name: string; skillIds: string[] }; onAttach: (nodeId: string, skillId: string) => void;
  community?: CommunityState;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const isCommunity = community !== undefined && filter === 'Community';
  const matchesSearch = (skill: SkillDefinition) =>
    `${skill.name} ${skill.description}`.toLowerCase().includes(query.toLowerCase());
  const communityEntries = community?.skills ?? [];
  const entries = isCommunity
    ? communityEntries.filter(matchesSearch)
    : skills.filter((skill) => (filter === 'All' || (filter === 'Built-in' ? skill.builtin : !skill.builtin)) && matchesSearch(skill));

  // Community and built-in skills render through the same shared row — community rows carry the
  // provenance source and are neither editable nor draggable.
  const renderRow = (skill: SkillDefinition) => {
    let summary: string;
    let tooltip: string;
    if (isCommunity) {
      summary = 'Community skill';
      tooltip = `${skill.description}\nCommunity skill · not editable`;
    } else {
      summary = skill.builtin ? 'Built-in skill' : 'Custom skill';
      tooltip = `${skill.description}\nClick to edit · drag onto a node`;
    }

    return (
      <LibraryRow
        key={skill.id}
        kind="skill"
        icon={skill.icon}
        color={skill.color}
        name={skill.name}
        summary={summary}
        tooltip={tooltip}
        source={isCommunity ? communitySourceOf(skill) : undefined}
        draggable={isCommunity ? undefined : true}
        onDragStart={isCommunity ? undefined : (event) => {
          event.dataTransfer.setData(SKILL_DRAG, skill.id);
          event.dataTransfer.effectAllowed = 'copy';
        }}
        onActivate={isCommunity ? undefined : () => onEdit(skill)}
        primary={<AttachSkillButton skill={skill} selectedNode={selectedNode} onAttach={onAttach} />}
      />
    );
  };

  const emptyTitle = isCommunity ? 'No community skills' : 'No matching skills';
  let emptyDescription = 'Try another search or create a skill.';
  if (isCommunity) {
    emptyDescription = community?.status === 'error' ? 'The community catalog could not be loaded.' : 'Try another search.';
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="library-heading flex items-center justify-between px-4 pb-3.5 pt-5 text-muted-foreground" data-testid="library-heading">
        <div><h2 className="text-base font-semibold tracking-tight text-foreground">Skills</h2><p className="text-[11px]">Reusable instructions for your nodes</p></div>
        <Icon name="book-open" size={17} />
      </div>
      <div className="library-search px-3 pb-2">
        <SearchInput value={query} onChange={setQuery} placeholder="Search skills…" />
        <Tabs value={filter} onValueChange={setFilter} className="mt-2.5">
          <TabsList aria-label="Filter skills" className="w-full">
            {['All', 'Built-in', 'Custom', ...(community ? ['Community'] : [])].map((item) => <TabsTrigger key={item} value={item} className="flex-1 text-[11px]">{item}</TabsTrigger>)}
          </TabsList>
        </Tabs>
      </div>
      {isCommunity && community && (
        <div className="shrink-0 px-3 pb-2">
          <CommunityBanner status={community.status} stale={community.stale} error={community.error} fetchedAt={community.fetchedAt} onRefresh={community.refresh} />
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="library-section-title mb-2 mt-2 flex items-center justify-between px-4 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground"><span>{isCommunity ? 'COMMUNITY SKILLS' : 'SKILLS'}</span><span className="tabular-nums">{entries.length}</span></div>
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
                <ul className="library-nodes space-y-1" aria-label="Skills library">
                  {entries.map((skill) => renderRow(skill))}
                </ul>
              </div>
            </ScrollArea>
          </ScrollFade>
        )}
      </div>
      {!isCommunity && (
        <div className="library-footer border-t px-3.5 pb-3.5 pt-2.5" data-testid="library-footer">
          <p className="mb-3 flex items-center gap-1.5 text-[10px] text-muted-foreground"><Icon name="info" size={13} /> Drag onto a node to attach</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="flex-1 text-xs" onClick={onNew}><Icon name="plus" size={14} /> Create skill</Button>
            <Button variant="outline" size="icon-sm" className="icon-button" aria-label="Import skill" title="Import skill" onClick={onImport}><Icon name="upload" size={15} /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
