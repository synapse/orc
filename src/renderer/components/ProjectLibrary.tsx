import { useState } from 'react';
import type { ProjectSummary } from '../../core/projects.ts';
import type { RunSummary } from '../api.ts';
import './library.css';
import { Icon } from './Icon.tsx';
import { ProjectCard } from './ProjectCard.tsx';
import { SearchInput } from './SearchInput.tsx';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ScrollFade } from '@/components/ui/scroll-fade';

export function ProjectLibrary({ projects, runs, currentProject, currentWorkflow, onSelect, onNew, onRemove, disabled }: {
  projects: ProjectSummary[]; runs: RunSummary[]; currentProject?: string; currentWorkflow?: string;
  onSelect: (projectId: string, workflowId?: string) => void; onNew: () => void; onRemove: (project: ProjectSummary) => void; disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const filtered = projects.filter((project) => `${project.name} ${project.cwd} ${project.workflows.map((workflow) => workflow.name).join(' ')}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="library-heading flex items-center justify-between px-4 pb-3.5 pt-5 text-muted-foreground" data-testid="library-heading">
        <div><h2 className="text-base font-semibold tracking-tight text-foreground">Projects</h2><p className="text-[11px]">A home for every set of workflows</p></div>
        <Icon name="folder-open" size={17} />
      </div>
      <div className="library-search px-3 pb-2"><SearchInput value={query} onChange={setQuery} placeholder="Search projects…" /></div>
      <ScrollFade edges={['bottom']} fadeFrom="var(--sidebar)" className="flex min-h-0 flex-1 flex-col">
        <ScrollArea className="library-scroll min-h-0 flex-1" data-testid="library-scroll">
          <div className="px-3 pb-3.5 pt-2">
            <div className="library-section-title mb-2 flex items-center justify-between px-1 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground"><span>YOUR PROJECTS</span><span className="tabular-nums">{filtered.length}</span></div>
            {filtered.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                activeRuns={runs.filter((run) => run.status === 'running' && project.workflows.some((workflow) => workflow.id === run.workflowId))}
                currentProject={currentProject}
                currentWorkflow={currentWorkflow}
                disabled={disabled}
                onSelect={onSelect}
                onRemove={onRemove}
              />
            ))}
            {!filtered.length && (
              <Empty className="py-6">
                <EmptyHeader>
                  <EmptyMedia><Icon name="folder" /></EmptyMedia>
                  <EmptyTitle>{projects.length ? 'No matching projects' : 'Your projects live here'}</EmptyTitle>
                  <EmptyDescription>{projects.length ? 'Search by project, folder, or workflow name.' : 'Give a project a name and choose the folder your agents will work in.'}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </div>
        </ScrollArea>
      </ScrollFade>
      <div className="library-footer border-t px-3.5 pb-3.5 pt-2.5" data-testid="library-footer">
        <p className="mb-3 flex items-center gap-1.5 text-[10px] text-muted-foreground"><Icon name="activity" size={13} className="shrink-0" /><span className="min-w-0">Agents keep running when you switch</span></p>
        <div><Button variant="outline" size="sm" className="w-full text-xs" onClick={onNew} disabled={disabled}><Icon name="plus" size={14} /> New project</Button></div>
      </div>
    </div>
  );
}
