import { useMemo } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { RunEvent } from '../../core/schema.ts';
import { liveEntries, liveGroups, liveGroupHeader, messageParts, type LiveEntry, type LiveGroup } from '../live.ts';
import { Icon } from './Icon.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

const TOKENS = /("(?:\\.|[^"\\])*"|(?<![\w])'(?:\\.|[^'\\\n])*'(?![\w])|`(?:\\.|[^`\\])*`)|(\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*)|\b(true|false|null|undefined|const|let|var|function|return|if|else|for|while|class|new|import|from|export|async|await|throw|try|catch|finally|type|interface|extends|implements|public|private|static|def|elif|then|fi|do|done|case|esac|in|not|and|or|True|False|None)\b|\b(\d+(?:\.\d+)?)\b/g;

/** Small, dependency-free highlighter: comments, strings, keywords, and numbers. */
export function highlightCode(code: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of code.matchAll(TOKENS)) {
    const index = match.index ?? 0;
    if (index > last) nodes.push(code.slice(last, index));
    const className = match[1] ? 'text-success'
      : match[2] ? 'text-muted-foreground italic'
      : match[3] ? 'text-info'
      : 'text-warning';
    nodes.push(<span key={`${index}-${match[0].length}`} className={className}>{match[0]}</span>);
    last = index + match[0].length;
  }
  if (last < code.length) nodes.push(code.slice(last));
  return nodes;
}

function inline(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={index}>{part.slice(1, -1)}</code>;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={index}>{part.slice(2, -2)}</strong>;
    return part;
  });
}

function MessageContent({ text }: { text: string }) {
  return <div className="space-y-2">
    {messageParts(text).map((part, index) => part.code
      ? <pre key={index} className="live-code-block mt-0 min-w-0 overflow-auto rounded-sm bg-secondary p-2 text-[10px] leading-relaxed"><code className="bg-transparent p-0 text-inherit">{highlightCode(part.text)}</code></pre>
      : part.text.trim() && <div key={index} className="whitespace-pre-wrap wrap-break-word leading-relaxed">{inline(part.text)}</div>)}
  </div>;
}

function CodeBlock({ text }: { text: string }) {
  return <pre className="live-code-block min-w-0 overflow-auto rounded-sm bg-secondary p-2 text-[10px] leading-relaxed"><code className="bg-transparent p-0 text-inherit">{highlightCode(text)}</code></pre>;
}

function timeLabel(ts: string): string | null {
  const time = new Date(ts);
  if (Number.isNaN(time.getTime())) return null;
  return time.toLocaleTimeString();
}

function previewLine(text: string): string {
  return text.split('\n').find((line) => line.trim())?.trim() ?? '';
}

function HeaderRow({ icon, header, time, badge }: { icon: string; header: string; time: string | null; badge?: string }) {
  return <div className="flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
    <Icon name={icon} size={12} className="shrink-0" />
    <span className="min-w-0 truncate font-medium text-foreground/80">{header}</span>
    {badge && <span className="shrink-0 rounded-sm border border-border px-1 text-[9px]">{badge}</span>}
    {time && <time className="ml-auto shrink-0 text-[9px]">{time}</time>}
  </div>;
}

/** Chat: the agent's own reply, always visible. */
function ChatView({ entry, nodeName }: { entry: LiveEntry; nodeName: string }) {
  return <article className="live-message rounded-md border bg-background/40 px-2.5 py-1.5">
    <HeaderRow icon="bot" header={liveGroupHeader(nodeName, { key: entry.key, kind: 'chat', entries: [entry] })} time={timeLabel(entry.ts)} />
    <div className="mt-1.5 text-[11px]"><MessageContent text={entry.text} /></div>
  </article>;
}

/** Thinking: standalone block, expanded by default so the process stays visible. */
function ThinkingView({ entry, nodeName }: { entry: LiveEntry; nodeName: string }) {
  const time = timeLabel(entry.ts);
  return <Collapsible defaultOpen className="live-thinking min-w-0 rounded-md border border-dashed bg-background/40">
    <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left hover:bg-muted/50">
      <Icon name="brain" size={12} className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 shrink truncate text-[10px] font-medium text-foreground/80">{liveGroupHeader(nodeName, { key: entry.key, kind: 'thinking', entries: [entry] })}</span>
      <span className="min-w-0 flex-1 truncate text-[9px] text-muted-foreground/80">{previewLine(entry.text)}</span>
      {time && <time className="ml-auto shrink-0 text-[9px] text-muted-foreground">{time}</time>}
      <Icon name="chevron-down" size={12} className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <div className="min-w-0 border-t px-2.5 py-2 text-[11px] text-muted-foreground"><MessageContent text={entry.text} /></div>
    </CollapsibleContent>
  </Collapsible>;
}

/** One tool call inside a tools group: a collapsed-by-default toggle. */
function ToolItemView({ entry }: { entry: LiveEntry }) {
  const preview = previewLine(entry.text);
  const time = timeLabel(entry.ts);
  return <Collapsible className="min-w-0 rounded-md border border-dashed bg-background/60">
    <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left hover:bg-muted/50">
      <Icon name="wrench" size={11} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-foreground/80">{preview || 'tool call'}</span>
      {entry.language && <span className="shrink-0 rounded-sm border border-border px-1 font-mono text-[9px] text-muted-foreground">{entry.language}</span>}
      {time && <time className="shrink-0 text-[9px] text-muted-foreground">{time}</time>}
      <Icon name="chevron-down" size={11} className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <div className="min-w-0 border-t px-2 py-1.5"><CodeBlock text={entry.text} /></div>
    </CollapsibleContent>
  </Collapsible>;
}

/** A run of consecutive tool calls gathered under one dropdown; each call toggles itself. */
function ToolsGroupView({ group, nodeName }: { group: LiveGroup; nodeName: string }) {
  const time = timeLabel(group.entries[group.entries.length - 1].ts);
  return <Collapsible className="live-tools-group min-w-0 rounded-md border border-dashed bg-background/40">
    <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left hover:bg-muted/50">
      <Icon name="wrench" size={12} className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate text-[10px] font-medium text-foreground/80">{liveGroupHeader(nodeName, group)}</span>
      <span className="shrink-0 rounded-sm border border-border px-1 text-[9px] text-muted-foreground">{group.entries.length} {group.entries.length === 1 ? 'call' : 'calls'}</span>
      {time && <time className="ml-auto shrink-0 text-[9px] text-muted-foreground">{time}</time>}
      <Icon name="chevron-down" size={12} className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <div className="min-w-0 space-y-1.5 border-t px-2.5 py-2">
        {group.entries.map((entry) => <ToolItemView key={entry.key} entry={entry} />)}
      </div>
    </CollapsibleContent>
  </Collapsible>;
}

/** A flat block for error/log lines — no dropdown. */
function FlatView({ group, nodeName }: { group: LiveGroup; nodeName: string }) {
  const entry = group.entries[0];
  const time = timeLabel(entry.ts);
  return <div className={cn('live-message min-w-0 font-mono text-[10px] leading-relaxed', entry.kind === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
    <div className="flex min-w-0 items-center gap-1.5 text-[9px]">
      <Icon name={entry.kind === 'error' ? 'circle-alert' : 'terminal'} size={11} className="shrink-0" />
      <span className="min-w-0 truncate font-medium text-foreground/80">{liveGroupHeader(nodeName, group)}</span>
      {time && <time className="ml-auto shrink-0">{time}</time>}
    </div>
    <div className="mt-1 min-w-0 whitespace-pre-wrap wrap-break-word">{entry.text}</div>
  </div>;
}

/** Only the newest messages render; the rest stay in the capped event ring (shared with the Output tab). */
const VISIBLE_GROUPS = 100;

export function LiveOutput({ events, nodeName, end }: {
  events: RunEvent[];
  nodeName: (nodeId: string) => string;
  end: RefObject<HTMLDivElement | null>;
}) {
  const entries = useMemo(() => liveEntries(events), [events]);
  const groups = useMemo(() => liveGroups(entries), [entries]);
  const hidden = Math.max(0, groups.length - VISIBLE_GROUPS);
  const visible = hidden ? groups.slice(hidden) : groups;
  return <ScrollArea className="min-h-0 min-w-0 flex-1" role="log" aria-label="Live agent output">
    <div className="live-output max-w-full min-w-0 px-3 pb-3 pt-2">
      {hidden ? <div className="pb-2 text-[9px] italic text-muted-foreground">{hidden} earlier message{hidden === 1 ? '' : 's'} hidden — the newest {VISIBLE_GROUPS} are shown</div> : null}
      {visible.length ? visible.map((group) => <div key={group.key} className="mb-2 min-w-0 last:mb-0">
        {group.kind === 'tools'
          ? <ToolsGroupView group={group} nodeName={nodeName(group.entries[0].nodeId)} />
          : group.kind === 'chat'
            ? <ChatView entry={group.entries[0]} nodeName={nodeName(group.entries[0].nodeId)} />
            : group.kind === 'thinking'
              ? <ThinkingView entry={group.entries[0]} nodeName={nodeName(group.entries[0].nodeId)} />
              : <FlatView group={group} nodeName={nodeName(group.entries[0].nodeId)} />}
      </div>)
        : <div className="flex items-start gap-3 pt-4 font-sans"><Icon name="sparkles" size={17} className="mt-0.5 text-muted-foreground" /><div><strong className="text-xs font-medium">No live messages yet</strong><p className="mt-1 text-[11px] text-muted-foreground">Agent replies, thinking, and tool calls appear here as the run streams them.</p></div></div>}
      <div ref={end} />
    </div>
  </ScrollArea>;
}
