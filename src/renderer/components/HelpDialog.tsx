import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { marked } from 'marked';
import helpSource from '../help.md?raw';
import { SearchInput } from './SearchInput.tsx';
import { Modal } from './Modal.tsx';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import './HelpDialog.css';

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

/** Searchable in-app guide: a section TOC on the left, the rendered Markdown section on the right. */
export function HelpDialog({ initialSection, onClose }: { initialSection?: string; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(() => SECTIONS.some((section) => section.id === initialSection) ? initialSection! : SECTIONS[0].id);
  const content = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? SECTIONS.filter((section) => `${section.title}\n${section.body}`.toLowerCase().includes(needle)) : SECTIONS;
  }, [query]);
  const active = matches.find((section) => section.id === selected) ?? matches[0];

  useEffect(() => { if (content.current) highlight(content.current, query); }, [active?.html, query]);

  const select = (id: string) => { setSelected(id); setQuery(''); };
  const followLink = (event: MouseEvent<HTMLDivElement>) => {
    const href = (event.target as HTMLElement).closest('a')?.getAttribute('href');
    if (!href?.startsWith('#')) return;
    const id = href.slice(1);
    if (!SECTIONS.some((section) => section.id === id)) return;
    event.preventDefault();
    select(id);
  };

  return <Modal title="Help & docs" description="Pick a section or search the guide." onClose={onClose} className="help-dialog sm:w-[min(900px,calc(100vw-48px))] sm:max-w-250" bodyScroll={false}>
    <div className="grid h-[min(64vh,600px)] min-h-0 grid-cols-[190px_1fr] gap-5 max-[760px]:h-[min(72vh,640px)] max-[760px]:grid-cols-1 max-[760px]:grid-rows-[auto_1fr]">
      <aside className="flex min-h-0 flex-col gap-2 max-[760px]:max-h-44">
        <SearchInput value={query} onChange={setQuery} placeholder="Search help" />
        <p role="status" className="text-[11px] text-muted-foreground">{query ? `${matches.length} matching ${matches.length === 1 ? 'section' : 'sections'}` : `${SECTIONS.length} sections`}</p>
        <nav aria-label="Help sections" className="scrollbar-thin flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pr-1 max-[760px]:flex-row max-[760px]:flex-wrap max-[760px]:content-start">
          {matches.map((section) => {
            const isActive = section.id === active?.id;
            return <Button key={section.id} variant="ghost" size="sm" aria-current={isActive ? 'page' : undefined} className={cn('h-auto justify-start rounded-md px-2 py-1.5 text-left text-xs font-normal whitespace-normal max-[760px]:w-auto', isActive ? 'bg-primary/10 text-foreground' : 'text-muted-foreground')} onClick={() => setSelected(section.id)}>{section.title}</Button>;
          })}
          {!matches.length && <p className="text-xs text-muted-foreground">No sections match “{query}”.</p>}
        </nav>
      </aside>
      <section aria-label="Help content" className="flex min-h-0 flex-col">
        {active ? <>
          <h2 className="mb-2 shrink-0 text-base font-semibold">{active.title}</h2>
          <div ref={content} className="help-markdown scrollbar-thin min-h-0 flex-1 overflow-y-auto pr-2" onClick={followLink} dangerouslySetInnerHTML={{ __html: active.html }} />
        </> : <div className="grid min-h-40 flex-1 place-items-center rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No sections match “{query}”. Try a shorter word such as <strong>loop</strong>, <strong>provider</strong> or <strong>output</strong>.</div>}
      </section>
    </div>
  </Modal>;
}
