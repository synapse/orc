import type { RefObject } from 'react';
import type { RunEvent, RunRecord } from '../../../core/schema.ts';
import { MAX_EVENTS } from '../../eventLog.ts';
import { eventText, formatTime, outputEvents, outputLines } from '../../utils/activity.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

/** Rows are capped at the newest slice so a long run never renders a thousand lines per flush;
 * copy/download still cover the retained events (up to MAX_EVENTS), computed on click. */
const VISIBLE_ROWS = 200;

export function OutputTab({ run, events, raw, onRawChange, onCopy, onDownload, end }: {
  run: RunRecord | null;
  events: RunEvent[];
  raw: boolean;
  onRawChange: (raw: boolean) => void;
  onCopy: (text: string) => void;
  onDownload: (text: string) => void;
  end: RefObject<HTMLDivElement | null>;
}) {
  // Raw mode shows the unparsed stream verbatim (one row per event, no chunk folding);
  // plain mode folds consecutive streamed chunks into one row.
  const shown = raw
    ? outputEvents(events, true)
    : outputLines(outputEvents(events, false));
  const hidden = Math.max(0, shown.length - VISIBLE_ROWS);
  const visible = hidden ? shown.slice(hidden) : shown;
  const fullText = () => shown.map(eventText).join('\n');

  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-2 px-4 text-[10px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {run ? run.snapshot.name : 'Workflow output'}
          {run && ` · ${formatTime(run.startedAt)}`}
          {run?.retryOf && ' · Retried with saved context'}
        </span>
        <Label className="flex cursor-pointer items-center gap-1.5 text-[10px]">
          <Checkbox aria-label="Raw logs" checked={raw} onCheckedChange={(value) => onRawChange(value === true)} /> Raw logs
        </Label>
        <Button variant="ghost" size="icon-xs" title="Copy output" aria-label="Copy output" disabled={!shown.length} onClick={() => onCopy(fullText())}><Icon name="copy" size={13} /></Button>
        <Button variant="ghost" size="icon-xs" title="Save output to file" aria-label="Save output to file" disabled={!shown.length} onClick={() => onDownload(fullText())}><Icon name="download" size={13} /></Button>
      </div>
      <ScrollArea className="min-h-0 flex-1" role="log" aria-label="Run output">
        <div className="px-4 pb-3 pt-1 font-mono text-[10px] leading-[1.8]">
          {hidden ? (
            <div className="pb-2 text-[9px] italic text-muted-foreground">
              {hidden} earlier event{hidden === 1 ? '' : 's'} hidden — copy or save saves the retained events (newest {MAX_EVENTS})
            </div>
          ) : null}
          {visible.length ? visible.map((event, index) => (
            <div key={`${event.runId}-${event.seq}-${index}`} className={cn('flex items-start gap-4', event.type === 'stderr' && 'text-warning', ('status' in event) && event.status === 'succeeded' && 'text-success', ('status' in event) && event.status === 'failed' && 'text-destructive')}>
              <time className="min-w-17.5 shrink-0 text-[9px] whitespace-nowrap text-muted-foreground">{formatTime(event.ts)}</time>
              <span className="min-w-0 whitespace-pre-wrap wrap-break-word">{eventText(event)}</span>
            </div>
          )) : (
            <div className="flex items-start gap-3 pt-6 font-sans">
              <Icon name="terminal" size={17} className="mt-0.5 text-muted-foreground" />
              <div><strong className="text-xs font-medium">Ready when you are</strong><p className="mt-1 text-[11px] text-muted-foreground">Run a workflow to follow agent output and progress here.</p></div>
            </div>
          )}
          <div ref={end} />
        </div>
      </ScrollArea>
    </>
  );
}
