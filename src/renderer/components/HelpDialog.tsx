import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { marked } from 'marked';
import helpSource from '../help.md?raw';
import { SearchInput } from './SearchInput.tsx';
import { Modal } from './Modal.tsx';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@/components/ui/sidebar';
import { DOCS_TREE } from '../docs-navigation';
import './markdown.css';

type HelpSection = { id: string; title: string; body: string; html: string };

const slug = (title: string) => title.toLowerCase().replace(/&/g, 'and').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');

/** Split the help document at `##` headings so every section is a TOC entry and a searchable unit. */
function sectionsOf(source: string): HelpSection[] {
  const parts = source.split(/^## /m);
  const intro = parts.shift()?.trim() ?? '';
  const sections: HelpSection[] = parts.map((part) => {
    const breakAt = part.indexOf('\n');
    const title = (breakAt === -1 ? part : part.slice(0, breakAt)).trim();
    const body = breakAt === -1 ? '' : part.slice(breakAt + 1).trim();
    return { id: slug(title), title, body, html: marked.parse(body, { async: false }) };
  });
  if (intro) sections.unshift({ id: 'overview', title: 'Overview', body: intro, html: marked.parse(intro, { async: false }) });
  return sections;
}

const SECTIONS = sectionsOf(helpSource);
const SECTION_BY_ID = new Map(SECTIONS.map((section) => [section.id, section]));

/** Mark the current search term in the rendered section, without touching markup or earlier marks. */
function highlight(root: HTMLElement, query: string) {
  for (const mark of root.querySelectorAll('mark[data-help-hit]')) mark.replaceWith(document.createTextNode(mark.textContent ?? ''));
  root.normalize();
  const needle = query.trim().toLowerCase();
  if (!needle) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.nodeValue?.toLowerCase().includes(needle) && !node.parentElement?.closest('mark[data-help-hit]')) nodes.push(node);
  }
  for (const node of nodes) {
    const text = node.nodeValue ?? '';
    const lower = text.toLowerCase();
    const fragment = document.createDocumentFragment();
    let from = 0;
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
      if (at > from) fragment.append(text.slice(from, at));
      const mark = document.createElement('mark');
      mark.dataset.helpHit = 'true';
      mark.textContent = text.slice(at, at + needle.length);
      fragment.append(mark);
      from = at + needle.length;
    }
    if (from === 0) continue;
    if (from < text.length) fragment.append(text.slice(from));
    node.replaceWith(fragment);
  }
}

const matches = (section: HelpSection, needle: string) => `${section.title}\n${section.body}`.toLowerCase().includes(needle);

/** Searchable in-app guide: a hierarchical sidebar on the left, the rendered Markdown section on the right. */
export function HelpDialog({ initialSection, onClose }: { initialSection?: string; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(() => SECTIONS.some((section) => section.id === initialSection) ? initialSection! : SECTIONS[0].id);
  const content = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLowerCase();
  const filtered = useMemo(() => needle ? SECTIONS.filter((section) => matches(section, needle)) : SECTIONS, [needle]);
  const visibleGroups = useMemo(() => {
    if (!needle) return DOCS_TREE;
    return DOCS_TREE.map((group) => ({
      ...group,
      entries: group.entries.flatMap((entry) => {
        const entrySection = SECTION_BY_ID.get(entry.id);
        const entryMatch = entrySection ? matches(entrySection, needle) : false;
        const children = (entry.children ?? []).filter((child) => {
          const section = SECTION_BY_ID.get(child.id);
          return section ? matches(section, needle) : false;
        });
        if (!entryMatch && children.length === 0) return [];
        // A matching parent keeps its whole sub-section list as context.
        return [{ ...entry, children: entryMatch ? entry.children : children }];
      }),
    })).filter((group) => group.entries.length > 0);
  }, [needle]);
  const active = filtered.find((section) => section.id === selected) ?? filtered[0];

  useEffect(() => { if (content.current) highlight(content.current, query); }, [active?.html, query]);

  const sectionCountLabel = query
    ? `${filtered.length} matching ${filtered.length === 1 ? 'section' : 'sections'}`
    : `${SECTIONS.length} sections`;

  const select = (id: string) => { setSelected(id); setQuery(''); };
  const followLink = (event: MouseEvent<HTMLDivElement>) => {
    const href = (event.target as HTMLElement).closest('a')?.getAttribute('href');
    if (!href?.startsWith('#')) return;
    const id = href.slice(1);
    if (!SECTIONS.some((section) => section.id === id)) return;
    event.preventDefault();
    select(id);
  };

  return <Modal title="Help & docs" description="Pick a section or search the guide." onClose={onClose} className="help-dialog sm:w-[min(900px,calc(100vw-48px))] sm:max-w-250" bodyScroll={false} dataTestId="help-dialog">
    <div className="grid h-[min(64vh,600px)] min-h-0 grid-cols-[280px_1fr] gap-5 max-[760px]:h-[min(72vh,640px)] max-[760px]:grid-cols-1 max-[760px]:grid-rows-[auto_1fr]">
      <aside
        className="flex min-h-0 flex-col gap-2 py-5 pl-6 max-[600px]:py-3.5 max-[600px]:pl-3.5 max-[760px]:max-h-48 min-[761px]:border-r min-[761px]:border-border"
      >
        <div className="flex flex-col gap-2 pr-5">
          <SearchInput value={query} onChange={setQuery} placeholder="Search help" />
          <p role="status" className="text-[11px] text-muted-foreground">{sectionCountLabel}</p>
        </div>
        <nav aria-label="Documentation sections" className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto pr-4">
          {visibleGroups.map((group) => (
            <SidebarGroup key={group.id} className="px-1 py-1.5">
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarMenu>
                {group.entries.map((entry) => {
                  const section = SECTION_BY_ID.get(entry.id);
                  const isActive = entry.id === active?.id;
                  return <SidebarMenuItem key={entry.id}>
                    <SidebarMenuButton isActive={isActive} aria-current={isActive ? 'page' : undefined} onClick={() => select(entry.id)}>{section?.title ?? entry.id}</SidebarMenuButton>
                    {entry.children && entry.children.length > 0 && <SidebarMenuSub>
                      {entry.children.map((child) => {
                        const childSection = SECTION_BY_ID.get(child.id);
                        const childActive = child.id === active?.id;
                        return <SidebarMenuSubItem key={child.id}>
                          <SidebarMenuSubButton aria-current={childActive ? 'page' : undefined} onClick={() => select(child.id)}>{childSection?.title ?? child.id}</SidebarMenuSubButton>
                        </SidebarMenuSubItem>;
                      })}
                    </SidebarMenuSub>}
                  </SidebarMenuItem>;
                })}
              </SidebarMenu>
            </SidebarGroup>
          ))}
          {!visibleGroups.length && <p className="px-2 text-xs text-muted-foreground">No sections match “{query}”.</p>}
        </nav>
      </aside>
      <section aria-label="Help content" className="flex min-h-0 flex-col py-5 max-[600px]:py-3.5">
        {active ? <>
          <h2 className="mb-2 shrink-0 pr-6 text-base font-semibold max-[600px]:pr-3.5">{active.title}</h2>
          <div ref={content} className="markdown-body scrollbar-thin min-h-0 flex-1 overflow-y-auto pr-6 max-[600px]:pr-3.5" data-testid="markdown-body" onClick={followLink} dangerouslySetInnerHTML={{ __html: active.html }} />
        </> : <div className="grid min-h-40 flex-1 place-items-center rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground max-[600px]:mr-3.5 mr-6"><p>No sections match “{query}”. Try a shorter word such as <strong>loop</strong>, <strong>provider</strong> or <strong>output</strong>.</p></div>}
      </section>
    </div>
  </Modal>;
}
