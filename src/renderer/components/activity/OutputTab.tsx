import { useLayoutEffect, useRef, useState } from 'react';
import type { RunRecord } from '../../../core/schema.ts';
import { buildOutputDigest, formatOutputSummary, type OutputNodeCard } from '../../utils/output-summary.ts';
import { formatTime, statusIcon } from '../../utils/activity.ts';
import type { FollowState } from '../../utils/tail-follow.ts';
import { renderMarkdown } from '../../markdown.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { TranscriptViewport } from './TranscriptViewport.tsx';
import { RawLogView } from './RawLogView.tsx';

interface OutputTabProps {
  run: RunRecord | null;
  raw: boolean;
  onRawChange: (raw: boolean) => void;
  outputState: FollowState;
  onOutputStateChange: (next: FollowState) => void;
  rawState: FollowState;
  onRawStateChange: (next: FollowState) => void;
  onCopy: (text: string) => void;
  onDownload: (text: string) => void;
  onSelectNode: (nodeId: string) => void;
}

function durationLabel(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

function NodeCard({ card, onSelectNode }: { card: OutputNodeCard; onSelectNode: (nodeId: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  // Only offer Show more when the clamped rendering actually overflows.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [needsMore, setNeedsMore] = useState(false);
  useLayoutEffect(() => {
    // Measure only in the clamped state. Once expanded the browser reports no overflow, so
    // clearing needsMore here would remove the very button that offers Show less.
    if (expanded || !bodyRef.current) return;
    setNeedsMore(bodyRef.current.scrollHeight > bodyRef.current.clientHeight + 1);
  }, [card.text, expanded]);
  return (
    <article data-anchor={card.id} className="min-w-0 rounded-md border bg-background/40 px-2.5 py-1.5">
      <div className="flex min-w-0 items-center gap-1.5 text-[10px]">
        <Icon name={statusIcon(card.status)} size={12} className={cn('shrink-0', `st-${card.status}`)} />
        <button type="button" className="min-w-0 flex-1 truncate text-left font-medium text-foreground/80 hover:underline" onClick={() => onSelectNode(card.id)} title="Open in Node details">
          {card.name}
        </button>
        <span className="shrink-0 capitalize text-muted-foreground">{card.status}</span>
        {card.rounds > 1 && <span className="shrink-0 text-muted-foreground">{card.rounds} loop rounds</span>}
        {card.durationMs !== undefined && <span className="shrink-0 text-muted-foreground">{durationLabel(card.durationMs)}</span>}
      </div>
      {card.error && (
        <p className="mt-1.5 whitespace-pre-wrap wrap-break-word text-[11px] text-destructive">{card.error}</p>
      )}
      {card.text ? (
        <>
          <div
            ref={bodyRef}
            id={`output-${card.id}`}
            className={cn('markdown-body mt-1.5 text-[11px]', !expanded && 'line-clamp-4')}
            dangerouslySetInnerHTML={{ __html: renderMarkdown(card.text) }}
          />
          {needsMore && (
            <button type="button" aria-expanded={expanded} aria-controls={`output-${card.id}`} className="mt-1 text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setExpanded((value) => !value)}>
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </>
      ) : !card.error ? (
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          {card.status === 'running' ? 'Final output will appear here when this step finishes.' : 'No text output.'}
        </p>
      ) : null}
      {card.extraOutputs > 0 && (
        <p className="mt-1.5 text-[10px] text-muted-foreground">
          {card.extraOutputs} additional output{card.extraOutputs === 1 ? '' : 's'} — see Node details.
        </p>
      )}
    </article>
  );
}

export function OutputTab({ run, raw, onRawChange, outputState, onOutputStateChange, rawState, onRawStateChange, onCopy, onDownload, onSelectNode }: OutputTabProps) {
  if (raw) {
    return <RawLogView state={rawState} onStateChange={onRawStateChange} onBack={() => onRawChange(false)} onCopy={onCopy} onDownload={onDownload} />;
  }
  const digest = buildOutputDigest(run);
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-2 px-4 text-[10px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {digest.runName}
          {run && ` · ${formatTime(run.startedAt)}`}
          {run?.retryOf && ' · Retried with saved context'}
        </span>
        <Button variant="ghost" size="sm" className="h-7 text-[10px]" onClick={() => onRawChange(true)}>View raw event log</Button>
        <Button variant="ghost" size="icon-xs" title="Copy output summary" aria-label="Copy output summary" disabled={!run} onClick={() => onCopy(formatOutputSummary(run))}><Icon name="copy" size={13} /></Button>
        <Button variant="ghost" size="icon-xs" title="Save output summary" aria-label="Save output summary" disabled={!run} onClick={() => onDownload(formatOutputSummary(run))}><Icon name="download" size={13} /></Button>
      </div>
      <TranscriptViewport state={outputState} onStateChange={onOutputStateChange} ariaLabel="Run output">
        <div className="space-y-2 px-3 pt-2">
          {digest.runError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
              <strong>Run error</strong>
              <p className="mt-0.5 whitespace-pre-wrap wrap-break-word">{digest.runError}</p>
            </div>
          )}
          {digest.cards.map((card) => <NodeCard key={card.id} card={card} onSelectNode={onSelectNode} />)}
          {digest.pendingCount > 0 && (
            <p className="px-0.5 text-[10px] text-muted-foreground">{digest.pendingCount} step{digest.pendingCount === 1 ? '' : 's'} not started</p>
          )}
          {digest.state === 'no-run' && (
            <div className="flex items-start gap-3 pt-6 font-sans">
              <Icon name="terminal" size={17} className="mt-0.5 text-muted-foreground" />
              <div>
                <strong className="text-xs font-medium">No run selected</strong>
                <p className="mt-1 text-[11px] text-muted-foreground">Finished step results appear here after a run.</p>
              </div>
            </div>
          )}
          {digest.state === 'starting' && (
            <p className="pt-4 text-[11px] text-muted-foreground">Run starting — step results will appear here as they finish.</p>
          )}
          {digest.state === 'running' && (
            <p className="pt-1 text-[11px] text-muted-foreground">Output is still being produced — results appear here as steps finish.</p>
          )}
          {digest.state === 'no-text' && digest.cards.length > 0 && !digest.runError && (
            <p className="pt-1 text-[11px] text-muted-foreground">This run produced no textual output.</p>
          )}
        </div>
      </TranscriptViewport>
    </>
  );
}
