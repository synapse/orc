import { useState } from 'react';
import type { SkillDefinition } from '../../../core/schema.ts';
import type { CommunitySkill } from '../../../core/community.ts';
import '../library.css';
import '../node-colors.css';
import { Icon } from '../Icon.tsx';
import { SearchInput } from '../SearchInput.tsx';
import { SKILL_DRAG } from './SkillsContext.tsx';
import { CommunityBanner, CommunityBadge, UntrustedStrip } from '../CommunityBadge.tsx';
import type { CommunityState } from '../../hooks/useCommunity.ts';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

function CommunitySkillRow({ skill, selectedNode, onAttach, onSaveCommunitySkill }: {
  skill: CommunitySkill;
  selectedNode?: { id: string; name: string; skillIds: string[] };
  onAttach: (nodeId: string, skillId: string) => void;
  onSaveCommunitySkill?: (skill: CommunitySkill) => void;
}) {
  return (
    <li className="library-node library-skill group relative flex flex-col gap-1.5 rounded-lg p-2 transition-colors hover:bg-accent" data-testid="library-skill">
      <div className="flex items-center">
        <div className="lib-item h-auto min-w-0 flex-1 justify-start gap-2.5 rounded-lg px-2 py-2 text-left" data-testid="lib-item" title={`${skill.description}\nCommunity skill · not editable`}>
          <span className={cn('node-icon size-7 rounded-md', `c-${skill.color}`)}><Icon name={skill.icon} size={14} /></span>
          <span className="min-w-0"><strong className="block truncate text-xs leading-snug font-medium">{skill.name}</strong><small className="block text-[10px] text-muted-foreground">Community skill</small></span>
        </div>
        <Button variant="ghost" size="icon-xs" className="icon-button mr-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" data-testid="icon-button" disabled={!selectedNode || selectedNode.skillIds.includes(skill.id)} aria-label={`Attach ${skill.name} to selected node`} title={selectedNode ? `Attach to ${selectedNode.name}` : 'Select a node to attach this skill'} onClick={() => selectedNode && onAttach(selectedNode.id, skill.id)}><Icon name="plus" size={14} /></Button>
        {onSaveCommunitySkill && (
          <Button variant="ghost" size="icon-xs" className="icon-button mr-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" data-testid="save-community-skill" aria-label={`Save ${skill.name} to library`} title={`Save ${skill.name} to library`} onClick={() => onSaveCommunitySkill(skill)}><Icon name="download" size={13} /></Button>
        )}
      </div>
      <CommunityBadge source={skill.source} />
      <UntrustedStrip source={skill.source} />
    </li>
  );
}

export function SkillsLibrary({ skills, onEdit, onNew, onImport, selectedNode, onAttach, community, onSaveCommunitySkill }: {
  skills: SkillDefinition[]; onEdit: (skill: SkillDefinition) => void; onNew: () => void; onImport: () => void;
  selectedNode?: { id: string; name: string; skillIds: string[] }; onAttach: (nodeId: string, skillId: string) => void;
  community?: CommunityState; onSaveCommunitySkill?: (skill: CommunitySkill) => void;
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
      <ScrollArea className="library-scroll min-h-0 flex-1" data-testid="library-scroll">
        <div className="px-3 pb-3.5">
          <div className="library-section-title mb-2 mt-2 flex items-center justify-between px-1 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground"><span>{isCommunity ? 'COMMUNITY SKILLS' : 'SKILLS'}</span><span className="tabular-nums">{entries.length}</span></div>
          <ul className="library-nodes space-y-1" aria-label="Skills library">
            {isCommunity
              ? (entries as CommunitySkill[]).map((skill) => <CommunitySkillRow key={skill.id} skill={skill} selectedNode={selectedNode} onAttach={onAttach} onSaveCommunitySkill={onSaveCommunitySkill} />)
              : (entries as SkillDefinition[]).map((skill) => (
                <li className="library-node library-skill group relative flex items-center rounded-lg transition-colors hover:bg-accent" data-testid="library-skill" key={skill.id} draggable onDragStart={(event) => { event.dataTransfer.setData(SKILL_DRAG, skill.id); event.dataTransfer.effectAllowed = 'copy'; }}>
                  <Button variant="ghost" className="lib-item h-auto min-w-0 flex-1 justify-start gap-2.5 rounded-lg px-2 py-2 text-left" data-testid="lib-item" onClick={() => onEdit(skill)} title={`${skill.description}\nClick to edit · drag onto a node`}>
                    <span className={cn('node-icon size-7 rounded-md', `c-${skill.color}`)}><Icon name={skill.icon} size={14} /></span>
                    <span className="min-w-0"><strong className="block truncate text-xs leading-snug font-medium">{skill.name}</strong><small className="block text-[10px] text-muted-foreground">{skill.builtin ? 'Built-in skill' : 'Custom skill'}</small></span>
                  </Button>
                  <Button variant="ghost" size="icon-xs" className="icon-button mr-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" data-testid="icon-button" disabled={!selectedNode || selectedNode.skillIds.includes(skill.id)} aria-label={`Attach ${skill.name} to selected node`} title={selectedNode ? `Attach to ${selectedNode.name}` : 'Select a node to attach this skill'} onClick={() => selectedNode && onAttach(selectedNode.id, skill.id)}><Icon name="plus" size={14} /></Button>
                </li>
              ))}
          </ul>
          {!entries.length && (
            <Empty className="py-6">
              <EmptyHeader><EmptyMedia><Icon name="search" /></EmptyMedia><EmptyTitle>{emptyTitle}</EmptyTitle><EmptyDescription>{emptyDescription}</EmptyDescription></EmptyHeader>
            </Empty>
          )}
        </div>
      </ScrollArea>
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
