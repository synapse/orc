import { useMemo } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { RunEvent } from '../../core/schema.ts';
import { liveEntries, messageParts, type LiveEntry } from '../live.ts';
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
      ? <pre key={index} className="live-code-block mt-0 overflow-auto rounded-sm bg-secondary p-2 text-[10px] leading-relaxed"><code className="bg-transparent p-0 text-inherit">{highlightCode(part.text)}</code></pre>
      : part.text.trim() && <div key={index} className="whitespace-pre-wrap wrap-break-word leading-relaxed">{inline(part.text)}</div>)}
  </div>;
}

function EntryHeader({ entry, nodeName, icon }: { entry: LiveEntry; nodeName: string; icon: string }) {
  const label = entry.kind === 'thinking' ? 'Thinking' : entry.kind === 'code' ? (entry.language || 'Code') : entry.kind === 'error' ? 'Error' : 'Agent';
  const time = new Date(entry.ts);
  return <div className="flex min-w-0 items-center gap-1.5 text-[9px] text-muted-foreground">
    <Icon name={icon} size={11} className="shrink-0" />
    <span className="truncate font-medium text-foreground/80">{nodeName}</span>
    <span className="shrink-0 capitalize">{label}</span>
    {!Number.isNaN(time.getTime()) && <time className="ml-auto shrink-0">{time.toLocaleTimeString()}</time>}
  </div>;
}

/** A collapsed-by-default stream block (thinking or tool call) with a one-line preview. */
function CollapsibleEntry({ entry, nodeName, icon, label, className, children }: {
  entry: LiveEntry;
  nodeName: string;
  icon: string;
  label: string;
  className: string;
  children: ReactNode;
}) {
  return <Collapsible className={cn('rounded-md border border-dashed bg-background/40', className)}>
    <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-[10px] text-muted-foreground hover:bg-muted/50">
      <Icon name={icon} size={12} className="shrink-0" />
      <span className="shrink-0 font-medium text-foreground/80">{nodeName}</span>
      <span className="shrink-0 capitalize">{label}</span>
      <span className="min-w-0 flex-1 truncate text-[9px] opacity-70">{entry.text.split('\n').find((line) => line.trim()) ?? ''}</span>
      <Icon name="chevron-down" size={12} className="shrink-0 transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent>{children}</CollapsibleContent>
  </Collapsible>;
}

function LiveEntryView({ entry, nodeName }: { entry: LiveEntry; nodeName: string }) {
  if (entry.kind === 'thinking') {
    return <CollapsibleEntry entry={entry} nodeName={nodeName} icon="brain" label="Thinking" className="live-thinking">
      <div className="border-t px-2.5 py-2 text-[11px] text-muted-foreground"><MessageContent text={entry.text} /></div>
    </CollapsibleEntry>;
  }
  if (entry.kind === 'code') {
    return <CollapsibleEntry entry={entry} nodeName={nodeName} icon="code" label={entry.language || 'Code'} className="live-tool">
      <div className="border-t px-2.5 py-2">
        <pre className="live-code-block overflow-auto rounded-sm bg-secondary p-2 text-[10px] leading-relaxed"><code className="bg-transparent p-0 text-inherit">{highlightCode(entry.text)}</code></pre>
      </div>
    </CollapsibleEntry>;
  }
  if (entry.kind === 'error' || entry.kind === 'log') {
    return <div className={cn('live-message font-mono text-[10px] leading-relaxed', entry.kind === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
      <EntryHeader entry={entry} nodeName={nodeName} icon={entry.kind === 'error' ? 'circle-alert' : 'terminal'} />
      <div className="mt-1 whitespace-pre-wrap wrap-break-word">{entry.text}</div>
    </div>;
  }
  return <article className="live-message rounded-md border bg-background/40 px-2.5 py-1.5">
    <EntryHeader entry={entry} nodeName={nodeName} icon="bot" />
    <div className="mt-1.5 text-[11px]"><MessageContent text={entry.text} /></div>
  </article>;
}

export function LiveOutput({ events, nodeName, end }: {
  events: RunEvent[];
  nodeName: (nodeId: string) => string;
  end: RefObject<HTMLDivElement | null>;
}) {
  const entries = useMemo(() => liveEntries(events), [events]);
  return <ScrollArea className="min-h-0 flex-1" role="log" aria-label="Live agent output">
    <div className="live-output px-4 pb-3 pt-2">
      {entries.length ? entries.map((entry) => <div key={entry.key} className="mb-2 last:mb-0"><LiveEntryView entry={entry} nodeName={nodeName(entry.nodeId)} /></div>)
        : <div className="flex items-start gap-3 pt-4 font-sans"><Icon name="sparkles" size={17} className="mt-0.5 text-muted-foreground" /><div><strong className="text-xs font-medium">No live messages yet</strong><p className="mt-1 text-[11px] text-muted-foreground">Agent replies, thinking, and code appear here as the run streams them.</p></div></div>}
      <div ref={end} />
    </div>
  </ScrollArea>;
}
