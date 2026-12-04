import type { ReactNode } from 'react';
import type { NodeRun, RunRecord } from '../../core/schema.ts';
import { formatUsage } from '../../core/usage.ts';
import './run-states.css';
import { Elapsed, formatElapsed } from './elapsed.tsx';
import { portsInto } from './node-wiring.ts';
import { nodeOutputPorts } from './workflow-model.ts';
import { Icon } from './Icon.tsx';
import { MarkdownBlock } from './MarkdownText.tsx';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

/** Folded detail matches the collapsible sections in the config panel. */
function FoldedSection({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <Collapsible className={className}>
      <CollapsibleTrigger asChild>
        <Button variant="outline" size="xs" className="group flex h-auto w-full items-center justify-between gap-2 whitespace-nowrap py-1 text-left">
          <span className="min-w-0 truncate">{title}</span>
          <Icon name="chevron-down" size={13} className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}

const inputText = (value: unknown): string => typeof value === 'string' ? value
  : Array.isArray(value) ? value.map((item) => inputText(item)).join(' ')
  : value && typeof value === 'object' ? JSON.stringify(value, null, 2)
  : String(value);

/** Run header shared by the input and output panels; appends a live elapsed time while the node runs. */
const RunHeader = ({ run, node }: { run: RunRecord; node: NodeRun }) => {
  const stopped = node.waiting?.kind === 'stopped';
  const startedAt = node.status === 'running' ? node.startedAt : undefined;
  const runningClock = startedAt ? <> · <Elapsed since={startedAt} /></> : '';
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={cn('status-label inline-flex items-center gap-1 font-sans text-[10px] capitalize', stopped ? 'st-stopped' : `st-${node.status}`)} data-testid="status-label" data-status={stopped ? 'stopped' : node.status}>
          {stopped ? 'stopped' : node.status}{runningClock}
        </span>
        <span className="font-sans text-[10px] text-muted-foreground">{new Date(run.startedAt).toLocaleString()}</span>
      </div>
      <p className="font-sans text-[10px] text-muted-foreground">{run.snapshot.name} · Run {run.id.slice(0, 8)}</p>
    </>
  );
};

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
  if (!run || !run.nodes[nodeId]) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia><Icon name="terminal" /></EmptyMedia>
          <EmptyTitle>No output for this node</EmptyTitle>
          <EmptyDescription>{run ? 'This node is not present in the selected run.' : 'Run this workflow or select a previous run in Run history.'}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  const node = run.nodes[nodeId];
  const stopped = node.waiting?.kind === 'stopped';
  const text = node.outputs?.text ?? '';
  let empty: string;
  if (node.status === 'running') empty = 'Running… output will appear when this node finishes.';
  else if (node.status === 'pending') empty = 'This node has not run yet.';
  else if (node.status === 'skipped') empty = 'This node was skipped.';
  else if (stopped) empty = 'Stopped. Start it again from Node details to run it with its current settings.';
  else empty = 'This node produced no text output.';
  return (
    <div className="inspector-output min-w-0 text-[11px]" data-testid="inspector-output">
      <RunHeader run={run} node={node} />
      {node.reusedFromRunId && <p className="font-sans text-[10px] text-muted-foreground">Saved output reused from the previous run.</p>}
      {node.usage && <p className="node-usage font-sans text-[10px] text-muted-foreground">{formatUsage(node.usage)}</p>}
      {node.sessionId && <p className="font-sans text-[10px] text-muted-foreground">Provider session {node.sessionId.slice(0, 8)}{node.inputs?.sessionResumed ? ' · continued' : ''}</p>}
      {node.error && <p className="mt-1 text-destructive" role="alert">{node.error}</p>}
      {node.outputs?.verdict && <p className="font-sans">Verdict: <strong>{node.outputs.verdict.toUpperCase()}</strong></p>}
      {blockingIssues(node.outputs).map((issue, index) => (
        <p key={index} className="review-issue font-sans text-[10px]">
          <strong className="text-destructive">{String(issue.severity)}</strong>
          {!!issue.role && <span className="text-muted-foreground"> [{String(issue.role)}]</span>}
          {' '}{String(issue.title ?? '')}
        </p>
      ))}
      <div className="node-output-toolbar mt-3 flex items-center justify-between gap-2 font-sans" data-testid="node-output-toolbar">
        <strong className="text-xs font-semibold">Output</strong>
        <Button variant="outline" size="xs" type="button" disabled={!text} onClick={() => onCopy(text)}>
          <Icon name="copy" size={12} /> Copy output
        </Button>
      </div>
      {text
        ? <MarkdownBlock className="mt-1.5" maxHeightClass="max-h-80" testId="node-output-text" text={text} />
        : <p className="mt-1 font-sans text-muted-foreground">{empty}</p>}
      {node.outputs?.stderr && (
        <FoldedSection title="Standard error" className="mt-3">
          <pre className="mt-1">{node.outputs.stderr}</pre>
        </FoldedSection>
      )}
      <NamedOutputs run={run} nodeId={nodeId} node={node} onCopy={onCopy} />
      {node.history?.map((round, index) => (
        <RoundSection key={index} index={index} round={round} />
      ))}
    </div>
  );
}

/** One loop round: a single-line status button; tokens, session and the rest of the run record sit above the output. */
function RoundSection({ round, index }: { round: Omit<NodeRun, 'history'>; index: number }) {
  const duration = round.startedAt && round.finishedAt
    ? formatElapsed(new Date(round.finishedAt).getTime() - new Date(round.startedAt).getTime())
    : undefined;
  return (
    <FoldedSection className="mt-3" title={`Round ${index + 1} ${round.status}`}>
      <div className="mt-2 space-y-0.5 font-sans text-[10px] text-muted-foreground" data-testid="round-meta">
        {round.usage && <p className="node-usage">{formatUsage(round.usage)}</p>}
        {round.sessionId && <p>Provider session {round.sessionId.slice(0, 8)}{round.inputs?.sessionResumed ? ' · continued' : ''}</p>}
        {round.attempt > 1 && <p>Attempt {round.attempt}</p>}
        {round.exitCode != null && <p>Exit code {round.exitCode}</p>}
        {round.exit && <p>Exit {round.exit}</p>}
        {duration && <p>Duration {duration}</p>}
        {round.reusedFromRunId && <p>Output reused from the previous run.</p>}
        {round.error && <p className="text-destructive" role="alert">{round.error}</p>}
      </div>
      <p className="mt-2 font-sans text-[10px] font-medium text-muted-foreground">Output</p>
      <MarkdownBlock className="mt-1" maxHeightClass="max-h-60" text={round.outputs?.text || round.error || '(empty)'} />
    </FoldedSection>
  );
}

/** Output keys this panel already renders on their own line, so the port list must not repeat them. */
const SHOWN_ELSEWHERE = new Set(['text', 'stdout', 'stderr', 'verdict', 'review', 'issues']);

/**
 * Values the node published by name: its declared ports first, then anything else it produced. A declared port with no
 * value is worth showing — that is a script that forgot to print `NAME=value`, or an agent that has not run yet.
 */
function NamedOutputs({ run, nodeId, node, onCopy }: { run: RunRecord; nodeId: string; node: NodeRun; onCopy: (text: string) => void }) {
  const declared = nodeOutputPorts(run.snapshot.nodes.find((entry) => entry.id === nodeId)?.config);
  const produced = Object.keys(node.outputs ?? {}).filter((key) => !SHOWN_ELSEWHERE.has(key));
  const names = [...new Set([...declared, ...produced])].sort();
  if (!names.length) return null;
  const pending = node.status === 'pending' || node.status === 'running';
  return (
    <div className="node-ports mt-3">
      <p className="font-sans text-xs font-semibold">Named outputs</p>
      <ul className="mt-1.5 space-y-2">
        {names.map((name) => {
          const value = node.outputs?.[name];
          return (
            <li key={name} className="node-port" data-testid="node-port">
              <div className="flex items-center justify-between gap-2">
                <span className="node-port-name font-mono text-[10px] text-muted-foreground" data-testid="node-port-name">{name}</span>
                <Button variant="ghost" size="icon-xs" type="button" aria-label={`Copy ${name} output`} disabled={value === undefined} onClick={() => onCopy(value ?? '')}>
                  <Icon name="copy" size={12} />
                </Button>
              </div>
              {value !== undefined
                ? (value
                  ? <MarkdownBlock className="mt-1" maxHeightClass="max-h-40" bodyClassName="text-[10px]" testId="node-port-value" text={value} />
                  : <p className="mt-1 text-[10px] text-muted-foreground">Empty value.</p>)
                : <p className="mt-1 text-[10px] text-muted-foreground">{pending ? 'Not produced yet.' : 'Declared, but this node published no value for it.'}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Named values the node read, per round: the ports its wired snapshot carries, the source each came from, and what
 * actually arrived — recorded at run time, so a loop round shows what that round saw.
 */
function NamedInputs({ run, nodeId, round, onCopy }: { run: RunRecord; nodeId: string; round: NodeRun; onCopy?: (text: string) => void }) {
  const ports = portsInto(run.snapshot.edges, nodeId);
  if (!ports.length) return null;
  const nameOf = (id: string) => run.snapshot.nodes.find((entry) => entry.id === id)?.name || id;
  const pending = round.status === 'pending' || round.status === 'running';
  return (
    <div className="node-ports node-ports-input mt-3" data-testid="node-ports-input">
      <p className="node-ports-title font-sans text-xs font-semibold">Named inputs</p>
      <ul className="mt-1.5 space-y-2">
        {ports.map(({ port, sources }) => {
          const value = round.ports?.[port];
          let missing = '';
          if (value === undefined) missing = round.ports ? 'did not arrive — that source did not succeed' : pending ? 'has not run yet' : 'not recorded in this run';
          return (
            <li key={port} className="node-port" data-testid="node-port">
              <div className="flex items-center justify-between gap-2">
                <p className="font-sans text-[10px]">
                  <span className="node-port-name font-mono" data-testid="node-port-name">{port}</span>
                  <span className="text-muted-foreground"> · from {sources.map(nameOf).join(', ')}</span>
                </p>
                {onCopy && value !== undefined && value !== '' && (
                  <Button variant="ghost" size="icon-xs" type="button" aria-label={`Copy ${port} input`} onClick={() => onCopy(value)}>
                    <Icon name="copy" size={12} />
                  </Button>
                )}
              </div>
              {value
                ? <MarkdownBlock className="mt-1" maxHeightClass="max-h-60" bodyClassName="text-[10px]" testId="node-port-value" text={value} />
                : <p className="mt-1 text-[10px] text-muted-foreground">{value === '' ? 'empty' : missing}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Resolved-input keys that hold prose; other keys (command, cwd, provider, model, permissionMode, …) are metadata. */
const PROSE_INPUTS = new Set(['prompt', 'input', 'message', 'text', 'note']);

/** The selected run's resolved inputs: what the previous step handed to this node, for every round it ran. */
export function NodeInput({ run, nodeId, onCopy }: { run: RunRecord | null; nodeId: string; onCopy?: (text: string) => void }) {
  if (!run || !run.nodes[nodeId]) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia><Icon name="arrow-right" /></EmptyMedia>
          <EmptyTitle>No input for this node</EmptyTitle>
          <EmptyDescription>{run ? 'This node is not present in the selected run.' : 'Run this workflow or select a previous run in Run history.'}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  const node = run.nodes[nodeId];
  const rounds = [...(node.history ?? []), node];
  const inputsOf = (round: { inputs?: Record<string, unknown> }) => Object.entries(round.inputs ?? {})
    .map(([key, value]) => [key, inputText(value)] as const)
    .filter(([, text]) => text !== '');
  let empty: string;
  if (node.status === 'running') empty = 'Running… the resolved input appears as soon as this node starts.';
  else if (node.status === 'pending') empty = 'This node has not run yet.';
  else empty = 'This node received no resolved inputs.';
  return (
    <div className="inspector-input min-w-0 text-[11px]">
      <RunHeader run={run} node={node} />
      {rounds.map((round, index) => {
        const inputs = inputsOf(round);
        const latest = index === rounds.length - 1;
        const title = rounds.length > 1 ? `Round ${index + 1} · ${round.status}` : 'Resolved input';
        const body = (
          <>
            <NamedInputs run={run} nodeId={nodeId} round={round} onCopy={onCopy} />
            {inputs.length ? (
              <div className="mt-1.5 space-y-2">
                {inputs.map(([key, text]) => (
                  <div key={key}>
                    <p className="font-sans text-[10px] font-medium text-muted-foreground">{key}</p>
                    {PROSE_INPUTS.has(key)
                      ? <MarkdownBlock className="mt-1" maxHeightClass="max-h-60" testId="node-input-text" text={text} />
                      : <div className="scrollbar-thin mt-1 max-h-60 overflow-y-auto rounded-lg border bg-secondary"><pre className="node-input-text p-3" data-testid="node-input-text">{text}</pre></div>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1 font-sans text-muted-foreground">{latest ? empty : 'No resolved inputs were recorded for this round.'}</p>
            )}
          </>
        );
        // Earlier rounds stay folded: a long loop keeps every prompt, so only the current round opens by default.
        return latest
          ? (
            <section key={index} className={index ? 'mt-3 border-t pt-2' : undefined}>
              <p className="node-input-title mt-3 font-sans text-xs font-semibold">{title}</p>
              {body}
            </section>
          )
          : <FoldedSection key={index} className="mt-3 border-t pt-2" title={title}>{body}</FoldedSection>;
      })}
    </div>
  );
}
