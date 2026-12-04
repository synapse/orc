import { useState } from 'react';
import type { Workflow } from '../../core/schema.ts';
import './WorkflowLibrary.css';
import './node-colors.css';
import { Icon } from './Icon.tsx';
import { SearchInput } from './SearchInput.tsx';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';

const templateIcon = (id: string) => id.includes('review') ? 'scan-eye' : id.includes('debug') ? 'bug' : id.includes('design') ? 'panels-top-left' : id.includes('blank') ? 'plus' : 'workflow';

export function WorkflowLibrary({ templates, onAdd, onNew, onImport, disabled = false, scrollList = false, twoColumn = false }: {
  templates: Workflow[]; onAdd: (template: Workflow) => void; onNew: () => void; onImport: () => void; disabled?: boolean;
  /** Bound the template list to the available height so the modal's search and actions stay put. */
  scrollList?: boolean;
  /** Pair template cards two per row; wide hosts only (the sidebar pane stays single-column). */
  twoColumn?: boolean;
}) {
  const [query, setQuery] = useState('');
  const filtered = templates.filter((workflow) => `${workflow.name} ${workflow.description ?? ''}`.toLowerCase().includes(query.toLowerCase()));
  const cards = (
    <>
      <div className={`workflow-cards grid gap-3 ${twoColumn ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
        {filtered.map((template) => (
          <Card className="workflow-card flex h-full min-w-0 flex-col gap-0 rounded-lg py-0 transition-colors hover:border-ring/60" key={template.id} data-testid="workflow-card">
            <div className="flex items-center justify-between px-3.5 pt-3.5">
              <span className="grid size-9 place-items-center rounded-md bg-secondary text-foreground"><Icon name={templateIcon(template.id)} size={17} /></span>
              <Badge variant="secondary" className="font-normal">{template.nodes.length} nodes</Badge>
            </div>
            <div className="flex-1 px-3.5 pt-2.5">
              <h3 className="text-sm font-semibold">{template.name}</h3>
              <p className="mt-1 min-h-9 text-[11px] leading-[1.6] text-muted-foreground">{template.description || 'Your saved workflow, ready to reuse in any project.'}</p>
            </div>
            <div className="recipe-dots flex items-center px-3.5 py-3" aria-hidden="true">
              {template.nodes.slice(0, 6).map((node, index) => (
                <span key={node.id} className="flex items-center">
                  <i className={`c-${node.ui?.color ?? 'slate'}`}><Icon name={node.ui?.icon || 'bot'} size={12} /></i>
                  {index < Math.min(template.nodes.length, 6) - 1 && <b className="mx-1 inline-block h-px w-3 bg-border" />}
                </span>
              ))}
            </div>
            <div className="px-3.5 pb-3.5">
              <Button variant="outline" size="sm" className="add-workflow w-full text-xs" data-testid="add-workflow" onClick={() => onAdd(template)} disabled={disabled}>
                <Icon name="plus" size={14} /> Add to project<Icon name="arrow-right" size={13} className="ml-auto" />
              </Button>
            </div>
          </Card>
        ))}
      </div>
      {!filtered.length && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia><Icon name="search" /></EmptyMedia>
            <EmptyTitle>No matching workflows</EmptyTitle>
            <EmptyDescription>Try a different name or create your own.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </>
  );

  return (
    <div className={scrollList ? 'flex h-full min-h-0 flex-col' : undefined}>
      <div className="library-section-title mb-1.5 mt-4 flex items-center justify-between px-1 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground"><span>WORKFLOW TEMPLATES</span><span className="tabular-nums">{templates.length}</span></div>
      <p className="library-intro mb-3 text-xs text-muted-foreground">A starting point for your next task. Add as many copies as you need.</p>
      <div className="mb-3 shrink-0">
        <SearchInput value={query} onChange={setQuery} placeholder="Search workflows…" />
      </div>
      {scrollList ? <ScrollArea className="min-h-0 flex-1">{cards}</ScrollArea> : cards}
      <div className="mt-4 flex shrink-0 flex-wrap gap-2">
        <Button variant="outline" size="sm" className="flex-1 text-xs" onClick={onNew} disabled={disabled}><Icon name="plus" size={14} /> Blank workflow</Button>
        <Button variant="outline" size="sm" className="flex-1 text-xs" onClick={onImport}><Icon name="arrow-down-to-line" size={14} /> Import</Button>
      </div>
    </div>
  );
}
