import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { RunRecord } from '../../core/schema.ts';
import { liveGroupHeader, messageParts, type LiveEntry, type LiveGroup } from '../live.ts';
import { eventLog, useLiveProjection } from '../eventLog.ts';
import { livePlaceholder } from '../utils/activity.ts';
import { liveWindow, shouldAutoOpenError } from '../utils/live-view-policy.ts';
import type { FollowState } from '../utils/tail-follow.ts';
import { Icon } from './Icon.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { Trace, TraceItem } from '@/components/ui/trace';
import { TranscriptViewport } from './activity/TranscriptViewport.tsx';

const TOKENS = /("(?:\\.|[^"\\])*"|(?<![\w])'(?:\\.|[^'\\\n])*'(?![\w])|`(?:\\.|[^`\\])*`)|(\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*)|\b(true|false|null|undefined|const|let|var|function|return|if|else|for|while|class|new|import|from|export|async|await|throw|try|catch|finally|type|interface|extends|implements|public|private|static|def|elif|then|fi|do|done|case|esac|in|not|and|or|True|False|None)\b|\b(\d+(?:\.\d+)?)\b/g;

// Match groups: 1 string/template, 2 comment, 3 keyword/bool, otherwise number.
function tokenClass(match: RegExpMatchArray): string {
  if (match[1]) return 'text-success';
  if (match[2]) return 'text-muted-foreground italic';
  if (match[3]) return 'text-info';
  return 'text-warning';
}

/** Small, dependency-free highlighter: comments, strings, keywords, and numbers. */
export function highlightCode(code: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of code.matchAll(TOKENS)) {
    const index = match.index ?? 0;
    if (index > last) nodes.push(code.slice(last, index));
    nodes.push(<span key={`${index}-${match[0].length}`} className={tokenClass(match)}>{match[0]}</span>);
    last = index + match[0].length;
  }
  if (last < code.length) nodes.push(code.slice(last));
  return nodes;
}

function inline(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

function MessageContent({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const truncated = !expanded && text.length > 2000;
  const shown = truncated ? text.slice(0, 2000) : text;
  return (
    <div className="space-y-2">
      {messageParts(shown).map((part, index) => part.code
        ? (
          <pre key={index} className="live-code-block mt-0 max-w-full min-w-0 overflow-auto rounded-sm bg-secondary p-2 text-[10px] leading-relaxed">
            <code className="bg-transparent p-0 text-inherit">{highlightCode(part.text)}</code>
          </pre>
        )
        : part.text.trim() && <div key={index} className="whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed">{inline(part.text)}</div>)}
      {truncated && (
        <button type="button" aria-expanded={expanded} className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setExpanded(true)}>
          Show more
        </button>
      )}
    </div>
  );
}

function CodeBlock({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const truncated = !expanded && text.length > 2000;
  return (
    <>
      <pre className="live-code-block max-w-full min-w-0 overflow-auto rounded-sm bg-secondary p-2 text-[10px] leading-relaxed">
        <code className="bg-transparent p-0 text-inherit">{highlightCode(truncated ? text.slice(0, 2000) : text)}</code>
      </pre>
      {truncated && (
        <button type="button" aria-expanded={expanded} className="mt-1 text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setExpanded(true)}>
          Show more
        </button>
      )}
    </>
  );
}

/** The pulsing "still receiving updates" marker, with a text alternative for assistive tech. */
function ActiveDot() {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <span className="size-1.5 animate-pulse rounded-full bg-info motion-reduce:animate-none" aria-hidden="true" />
      <span className="sr-only">Streaming</span>
    </span>
  );
}

function timeLabel(ts: string): string | null {
  const time = new Date(ts);
  if (Number.isNaN(time.getTime())) return null;
  return time.toLocaleTimeString();
}

function previewLine(text: string): string {
  return text.split('\n').find((line) => line.trim())?.trim() ?? '';
}

function HeaderRow({ icon, header, nodeName, active, time, badge }: { icon: string; header: string; nodeName?: string; active?: boolean; time: string | null; badge?: string }) {
  return <div className="flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
    {active && <ActiveDot />}
    <Icon name={icon} size={12} className="shrink-0" />
    <span className="min-w-0 flex-1 truncate font-medium text-foreground/80">{header}{nodeName && nodeName !== header ? ` · ${nodeName}` : ''}</span>
    {badge && <span className="shrink-0 rounded-sm border border-border px-1 text-[9px]">{badge}</span>}
    {time && <time className="ml-auto shrink-0 text-[9px]">{time}</time>}
  </div>
}

/** Chat: the agent's own reply, always visible. */
function ChatView({ group, nodeName, active }: { group: LiveGroup; nodeName?: string; active?: boolean }) {
  const entry = group.entries[0];
  return <article className="live-message min-w-0 overflow-hidden rounded-md border bg-background/40 px-2.5 py-1.5">
    <HeaderRow icon="bot" header={liveGroupHeader(group)} nodeName={nodeName} active={active} time={timeLabel(entry.ts)} />
    <div className="mt-1.5 text-[11px]"><MessageContent text={entry.text} /></div>
  </article>;
}

/** Thinking: collapsed by default so long reasoning does not fill the viewport. */
function ThinkingView({ group, nodeName, active }: { group: LiveGroup; nodeName?: string; active?: boolean }) {
  const entry = group.entries[0];
  const time = timeLabel(entry.ts);
  return <Collapsible className="live-thinking min-w-0 rounded-md border border-dashed bg-background/40">
    <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left hover:bg-muted/50">
      {active && <ActiveDot />}
      <Icon name="brain" size={12} className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 shrink truncate text-[10px] font-medium text-foreground/80">{liveGroupHeader(group)}{nodeName ? ` · ${nodeName}` : ''}</span>
      <span className="min-w-0 flex-1 truncate text-[9px] text-muted-foreground/80">{previewLine(entry.text)}</span>
      {time && <time className="ml-auto shrink-0 text-[9px] text-muted-foreground">{time}</time>}
      <Icon name="chevron-down" size={12} className="shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <div className="min-w-0 border-t px-2.5 py-2 text-[11px] text-muted-foreground"><MessageContent text={entry.text} /></div>
    </CollapsibleContent>
  </Collapsible>;
}

/** One tool call inside a tools group: a collapsed-by-default toggle. */
function ToolItemView({ entry, nodeName }: { entry: LiveEntry; nodeName?: string }) {
  const preview = previewLine(entry.text);
  const time = timeLabel(entry.ts);
  return <Collapsible className="min-w-0 rounded-md border border-dashed bg-background/60">
    <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left hover:bg-muted/50">
      <Icon name="wrench" size={11} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-foreground/80">{nodeName ? `${nodeName} · ` : ''}{preview || 'tool call'}</span>
      {entry.status && <span className="shrink-0 rounded-sm border border-border px-1 capitalize text-[9px]">{entry.status}</span>}
      {entry.language && <span className="shrink-0 rounded-sm border border-border px-1 font-mono text-[9px] text-muted-foreground">{entry.language}</span>}
      {time && <time className="shrink-0 text-[9px] text-muted-foreground">{time}</time>}
      <Icon name="chevron-down" size={11} className="shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <div className="min-w-0 border-t px-2 py-1.5"><CodeBlock text={entry.text} /></div>
    </CollapsibleContent>
  </Collapsible>;
}

/** A run of consecutive tool calls gathered under one dropdown; each call toggles itself. */
function ToolsGroupView({ group, nodeName, active }: { group: LiveGroup; nodeName?: string; active?: boolean }) {
  const [visibleCount, setVisibleCount] = useState(40);
  const visible = liveWindow(group.entries, visibleCount);
  const time = timeLabel(group.entries[group.entries.length - 1].ts);
  return <Collapsible className="live-tools-group min-w-0 rounded-md border border-dashed bg-background/40">
    <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left hover:bg-muted/50">
      {active && <ActiveDot />}
      <Icon name="wrench" size={12} className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-foreground/80">{liveGroupHeader(group)}{nodeName ? ` · ${nodeName}` : ''}</span>
      <span className="shrink-0 rounded-sm border border-border px-1 text-[9px] text-muted-foreground">{group.entries.length} {group.entries.length === 1 ? 'call' : 'calls'}</span>
      {time && <time className="ml-auto shrink-0 text-[9px] text-muted-foreground">{time}</time>}
      <Icon name="chevron-down" size={12} className="shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <div className="min-w-0 space-y-1.5 border-t px-2.5 py-2">
        {visible.hasEarlier && (
          <button
            type="button"
            data-testid="show-earlier-tool-calls"
            className="text-[10px] text-muted-foreground hover:text-foreground"
            onClick={() => setVisibleCount((count) => count + 40)}
          >
            Show earlier calls ({visible.hiddenCount} hidden)
          </button>
        )}
        {visible.groups.map((entry) => <ToolItemView key={entry.key} entry={entry} nodeName={nodeName} />)}
      </div>
    </CollapsibleContent>
  </Collapsible>
}

/** A flat block for error/log/stderr lines: collapsed by default, except genuine errors and
 * stderr from a failed node, which open so failures are not hidden behind a toggle. */
function FlatView({ group, nodeName, active, failedNodeIds }: { group: LiveGroup; nodeName?: string; active?: boolean; failedNodeIds: ReadonlySet<string> }) {
  const entry = group.entries[0];
  const isError = entry.kind === 'error';
  const isStderr = entry.source === 'stderr';
  const failed = failedNodeIds.has(group.nodeId);
  const [open, setOpen] = useState(isError || (isStderr && failed));
  const userTouchedRef = useRef(false);
  // A node's stderr usually mounts while the node is still running, so defaultOpen would
  // freeze it closed; open it on the running→failed transition unless the user toggled it.
  useEffect(() => {
    if (shouldAutoOpenError(failed, userTouchedRef.current)) setOpen(true);
  }, [failed]);
  const time = timeLabel(entry.ts);
  const isFailure = isError || (isStderr && failed);
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => { userTouchedRef.current = true; setOpen(next); }}
      className={cn(
        'live-message min-w-0 rounded-md border border-dashed bg-background/60 font-mono text-[10px] leading-relaxed',
        isFailure ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left hover:bg-muted/50">
        {active && <ActiveDot />}
        <Icon name={isFailure ? 'circle-alert' : isStderr ? 'terminal' : 'info'} size={11} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground/80">{liveGroupHeader(group)}{nodeName ? ` · ${nodeName}` : ''}</span>
        {time && <time className="ml-auto shrink-0 text-[9px] text-muted-foreground">{time}</time>}
        <Icon name="chevron-down" size={12} className="shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="min-w-0 border-t px-2.5 py-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{entry.text}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Dispatch a group to the view for its kind; flat groups carry logs and errors. Memoised:
 * sealed groups keep their identity across batches, so unchanged groups skip re-rendering. */
const LiveGroupView = memo(function LiveGroupView({ group, nodeName, active, failedNodeIds }: { group: LiveGroup; nodeName?: string; active?: boolean; failedNodeIds: ReadonlySet<string> }) {
  switch (group.kind) {
    case 'tools':
      return <ToolsGroupView group={group} nodeName={nodeName} active={active} />;
    case 'chat':
      return <ChatView group={group} nodeName={nodeName} active={active} />;
    case 'thinking':
      return <ThinkingView group={group} nodeName={nodeName} active={active} />;
    default:
      return <FlatView group={group} nodeName={nodeName} active={active} failedNodeIds={failedNodeIds} />;
  }
});

/** The trace marker for a group kind; flat groups fall back to error/log icons. */
const TRACE_ICON_BY_KIND: Partial<Record<LiveGroup['kind'], string>> = { chat: 'bot', thinking: 'brain', tools: 'wrench' };

function traceIcon(group: LiveGroup): string {
  const kindIcon = TRACE_ICON_BY_KIND[group.kind];
  if (kindIcon) return kindIcon;
  return group.entries[0]?.kind === 'error' ? 'circle-alert' : 'terminal';
}

/** Neutral placeholder while a starting run may still stream its first message. */
function PendingState() {
  return (
    <div className="flex items-start gap-3 pt-4 font-sans" aria-live="polite">
      <Icon name="sparkles" size={17} className="mt-0.5 text-muted-foreground" />
      <p className="text-[11px] text-muted-foreground">Waiting for the first message…</p>
    </div>
  );
}

/** Shown only when the view is settled and nothing was streamed. */
function EmptyState() {
  return (
    <div className="flex items-start gap-3 pt-4 font-sans">
      <Icon name="sparkles" size={17} className="mt-0.5 text-muted-foreground" />
      <div>
        <strong className="text-xs font-medium">No live messages yet</strong>
        <p className="mt-1 text-[11px] text-muted-foreground">Agent replies, thinking, and tool calls appear here as the run streams them.</p>
      </div>
    </div>
  );
}

interface LiveOutputProps {
  run: RunRecord | null;
  /** A run is starting or running, so its first live message is still expected. */
  pending: boolean;
  state: FollowState;
  onStateChange: (next: FollowState) => void;
}

export function LiveOutput({ run, pending, state, onStateChange }: LiveOutputProps) {
  // Groups come from the incremental projection fed before the raw event cap.
  const { groups, activeKeys } = useLiveProjection();
  const nodeNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const def of run?.snapshot.nodes ?? []) map.set(def.id, def.name?.trim() || def.id);
    return map;
  }, [run]);
  const failedNodeIds = useMemo(() => new Set(
    Object.entries(run?.nodes ?? {}).filter(([, node]) => node.status === 'failed').map(([id]) => id),
  ), [run]);
  const placeholder = livePlaceholder(groups.length, pending);
  // Finality is explicit: only when the run record settles does the projection seal, so
  // a finished run never keeps a pulsing indicator. Seeded historical runs are finalised
  // by eventLog.seed instead.
  useEffect(() => {
    if (run && run.status !== 'running') eventLog.finalizeLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.status]);
  const anchorIndex = state.mode === 'paused' && state.anchor
    ? groups.findIndex((group) => group.key === state.anchor?.key)
    : -1;
  const window = useMemo(
    () => liveWindow(groups, 40, anchorIndex >= 0 ? anchorIndex : null),
    [groups, anchorIndex],
  );

  let content: ReactNode;
  if (placeholder === 'messages') {
    content = window.groups.map((group) => (
      <TraceItem key={group.key} icon={traceIcon(group)}>
        <div data-anchor={group.key}>
          <LiveGroupView group={group} nodeName={nodeNames.get(group.nodeId)} active={activeKeys.has(group.key)} failedNodeIds={failedNodeIds} />
        </div>
      </TraceItem>
    ));
  } else if (placeholder === 'pending') {
    content = <PendingState />;
  } else {
    content = <EmptyState />;
  }

  return (
    <TranscriptViewport
      state={state}
      onStateChange={onStateChange}
      ariaLabel="Live agent output"
      hasContentAfter={state.mode === 'paused' && window.hasAfter}
    >
      <div className="live-output max-w-full min-w-0 overflow-hidden px-3 pt-2">
        {placeholder === 'messages' ? <Trace>{content}</Trace> : content}
      </div>
    </TranscriptViewport>
  );
}
