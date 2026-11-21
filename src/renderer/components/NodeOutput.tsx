import { useEffect, useState, type ReactNode } from 'react';
import type { NodeRun, RunRecord } from '../../core/schema.ts';
import { formatUsage } from '../../core/usage.ts';
import './run-states.css';
import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

/** Folded detail matches the collapsible sections in the config panel. */
function FoldedSection({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return <Collapsible className={className}>
    <CollapsibleTrigger asChild><Button variant="outline" size="xs" className="group flex h-auto w-full items-center justify-between gap-2 whitespace-normal py-1 text-left">{title}<Icon name="chevron-down" size={13} className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" /></Button></CollapsibleTrigger>
    <CollapsibleContent>{children}</CollapsibleContent>
  </Collapsible>;
}

const inputText = (value: unknown): string => typeof value === 'string' ? value
  : Array.isArray(value) ? value.map((item) => inputText(item)).join(' ')
  : value && typeof value === 'object' ? JSON.stringify(value, null, 2)
  : String(value);

const formatElapsed = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
};

/** Ticks once a second so a running node shows how long it has been running. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums"> · {formatElapsed(now - new Date(since).getTime())}</span>;
}

/** Run header shared by the input and output panels; appends a live elapsed time while the node runs. */
const RunHeader = ({ run, node }: { run: RunRecord; node: NodeRun }) => <>
  <div className="flex flex-wrap items-center justify-between gap-2">
    <span className={cn('status-label inline-flex items-center gap-1 font-sans text-[10px] capitalize', `st-${node.status}`)}>{node.status}{node.status === 'running' && node.startedAt ? <Elapsed since={node.startedAt} /> : ''}</span>
    <span className="font-sans text-[10px] text-muted-foreground">{new Date(run.startedAt).toLocaleString()}</span>
  </div>
  <p className="font-sans text-[10px] text-muted-foreground">{run.snapshot.name} · Run {run.id.slice(0, 8)}</p>
</>;

/** The blocking issues a review published, when this run has them (older runs have none). */
function blockingIssues(outputs: Record<string, string> | undefined) {
  if (!outputs?.review) return [];
  try {
    const review = JSON.parse(outputs.review) as { issues?: { severity?: unknown; title?: unknown; role?: unknown }[] };
    return (Array.isArray(review.issues) ? review.issues : []).filter((issue) => issue.severity === 'critical' || issue.severity === 'major');
  } catch { return []; }
}

/** Saved output belongs to the selected run, independently of current node edits. */
export function NodeOutput({ run, nodeId, onCopy }: { run: RunRecord | null; nodeId: string; onCopy: (text: string) => void }) {
  const node = run?.nodes[nodeId];
  if (!run || !node) return <Empty>
    <EmptyHeader><EmptyMedia><Icon name="terminal" /></EmptyMedia><EmptyTitle>No output for this node</EmptyTitle>
      <EmptyDescription>{run ? 'This node is not present in the selected run.' : 'Run this workflow or select a previous run in Run history.'}</EmptyDescription></EmptyHeader>
  </Empty>;
  const text = node.outputs?.text ?? '';
  const empty = node.status === 'running' ? 'Running… output will appear when this node finishes.' : node.status === 'pending' ? 'This node has not run yet.' : node.status === 'skipped' ? 'This node was skipped.' : 'This node produced no text output.';
  return <div className="inspector-output min-w-0 text-[11px]">
    <RunHeader run={run} node={node} />
    {node.reusedFromRunId && <p className="font-sans text-[10px] text-muted-foreground">Saved output reused from the previous run.</p>}
    {node.usage && <p className="node-usage font-sans text-[10px] text-muted-foreground">{formatUsage(node.usage)}</p>}
    {node.sessionId && <p className="font-sans text-[10px] text-muted-foreground">Provider session {node.sessionId.slice(0, 8)}{node.inputs?.sessionResumed ? ' · continued' : ''}</p>}
    {node.error && <p className="mt-1 text-destructive" role="alert">{node.error}</p>}
    {node.outputs?.verdict && <p className="font-sans">Verdict: <strong>{node.outputs.verdict.toUpperCase()}</strong></p>}
    {blockingIssues(node.outputs).map((issue, index) => <p key={index} className="review-issue font-sans text-[10px]"><strong className="text-destructive">{String(issue.severity)}</strong>{issue.role ? <span className="text-muted-foreground"> [{String(issue.role)}]</span> : null} {String(issue.title ?? '')}</p>)}
    <div className="node-output-toolbar mt-3 flex items-center justify-between gap-2 font-sans"><strong className="text-xs font-semibold">Output</strong><Button variant="outline" size="sm" type="button" disabled={!text} onClick={() => onCopy(text)}><Icon name="copy" size={13} /> Copy output</Button></div>
    {text ? <div className="scrollbar-thin mt-1.5 max-h-80 overflow-y-auto rounded-lg border bg-secondary"><pre className="node-output-text p-3">{text}</pre></div> : <p className="mt-1 font-sans text-muted-foreground">{empty}</p>}
    {node.outputs?.stderr && <FoldedSection title="Standard error" className="mt-3"><pre className="mt-1">{node.outputs.stderr}</pre></FoldedSection>}
    {node.history?.map((round, index) => <FoldedSection key={index} className="mt-3" title={`Round ${index + 1} · ${round.status}${round.usage ? ` · ${formatUsage(round.usage)}` : ''}${round.inputs?.sessionResumed ? ' · resumed session' : ''}`}><pre className="mt-1">{round.outputs?.text || round.error || '(empty)'}</pre></FoldedSection>)}
  </div>;
}

/** The selected run's resolved inputs: what the previous step handed to this node, for every round it ran. */
export function NodeInput({ run, nodeId }: { run: RunRecord | null; nodeId: string }) {
  const node = run?.nodes[nodeId];
  if (!run || !node) return <Empty>
    <EmptyHeader><EmptyMedia><Icon name="arrow-right" /></EmptyMedia><EmptyTitle>No input for this node</EmptyTitle>
      <EmptyDescription>{run ? 'This node is not present in the selected run.' : 'Run this workflow or select a previous run in Run history.'}</EmptyDescription></EmptyHeader>
  </Empty>;
  const rounds = [...(node.history ?? []), node];
  const inputsOf = (round: { inputs?: Record<string, unknown> }) => Object.entries(round.inputs ?? {})
    .map(([key, value]) => [key, inputText(value)] as const).filter(([, text]) => text !== '');
  const empty = node.status === 'running' ? 'Running… the resolved input appears as soon as this node starts.' : node.status === 'pending' ? 'This node has not run yet.' : 'This node received no resolved inputs.';
  return <div className="inspector-input min-w-0 text-[11px]">
    <RunHeader run={run} node={node} />
    {rounds.map((round, index) => {
      const inputs = inputsOf(round);
      const latest = index === rounds.length - 1;
      const title = rounds.length > 1 ? `Round ${index + 1} · ${round.status}` : 'Resolved input';
      const body = inputs.length ? <div className="mt-1.5 space-y-2">{inputs.map(([key, text]) => <div key={key}>
        <p className="font-sans text-[10px] font-medium text-muted-foreground">{key}</p>
        <div className="scrollbar-thin mt-1 max-h-60 overflow-y-auto rounded-lg border bg-secondary"><pre className="node-input-text p-3">{text}</pre></div>
      </div>)}</div> : <p className="mt-1 font-sans text-muted-foreground">{latest ? empty : 'No resolved inputs were recorded for this round.'}</p>;
      // Earlier rounds stay folded: a long loop keeps every prompt, so only the current round opens by default.
      return latest
        ? <section key={index} className={index ? 'mt-3 border-t pt-2' : undefined}><p className="node-input-title mt-3 font-sans text-xs font-semibold">{title}</p>{body}</section>
        : <FoldedSection key={index} className="mt-3 border-t pt-2" title={title}>{body}</FoldedSection>;
    })}
  </div>;
}
