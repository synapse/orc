import { useEffect, useMemo, useRef } from 'react';
import { MAX_EVENTS, useEventLogEvents } from '../../eventLog.ts';
import { extendRawText, rawAnchorIndex, rawEventLogScope, rawRecordAnchor, rawWindow, type RawTextCache } from '../../utils/raw-log.ts';
import type { FollowState } from '../../utils/tail-follow.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '@/components/ui/button';
import { TranscriptViewport } from './TranscriptViewport.tsx';

interface RawLogViewProps {
  state: FollowState;
  onStateChange: (next: FollowState) => void;
  onBack: () => void;
  onCopy: (text: string) => void;
  onDownload: (text: string) => void;
}

/**
 * The raw JSONL event log. A bounded window follows the tail, or is centred on the reader's
 * visible anchor while paused; scrolling moves the anchor, so all retained records remain
 * reachable. Rows render at their real heights (wrapped JSON is not assumed to be one line).
 * Each carries a stable `raw:<seq>` anchor so cap eviction above a paused viewport does not
 * change what the reader is looking at.
 */
export function RawLogView({ state, onStateChange, onBack, onCopy, onDownload }: RawLogViewProps) {
  const events = useEventLogEvents();
  const cacheRef = useRef<RawTextCache | null>(null);
  const text = useMemo(() => {
    cacheRef.current = extendRawText(cacheRef.current, events);
    return cacheRef.current.text;
  }, [events]);
  const anchorIndex = state.mode === 'paused' ? rawAnchorIndex(events, state.anchor?.key) : -1;
  const range = rawWindow(events.length, anchorIndex >= 0 ? anchorIndex : null);
  const windowEvents = useMemo(
    () => events.slice(range.start, range.end),
    [events, range.start, range.end],
  );

  // If the 5,000-record cap evicted the exact anchored record, continue on the nearest retained
  // successor instead of leaving the followed state pointing at a key that can never match.
  useEffect(() => {
    if (state.mode !== 'paused' || !state.anchor) return;
    const exact = events.some((event, index) => rawRecordAnchor(event, index) === state.anchor!.key);
    if (exact || anchorIndex < 0) return;
    onStateChange({
      ...state,
      anchor: {
        key: rawRecordAnchor(events[anchorIndex], anchorIndex),
        offset: 0,
        scrollTop: state.anchor.scrollTop,
      },
    });
  }, [events, state, anchorIndex, onStateChange]);

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-1 text-[10px] text-muted-foreground">
        <span className="font-medium text-foreground/80">Raw event log</span>
        <span data-testid="raw-scope" className="order-last basis-full">
          {rawEventLogScope(events.length, MAX_EVENTS)}
        </span>
        <span className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon-xs" title="Copy raw event log (JSONL)" aria-label="Copy raw event log (JSONL)" disabled={!events.length} onClick={() => onCopy(text)}><Icon name="copy" size={13} /></Button>
          <Button variant="ghost" size="icon-xs" title="Save raw event log (JSONL)" aria-label="Save raw event log (JSONL)" disabled={!events.length} onClick={() => onDownload(text)}><Icon name="download" size={13} /></Button>
          <Button variant="outline" size="sm" className="h-7 text-[10px]" onClick={onBack}>Back to output</Button>
        </span>
      </div>
      <TranscriptViewport
        state={state}
        onStateChange={onStateChange}
        ariaLabel="Raw event log"
        hasContentAfter={state.mode === 'paused' && range.hasAfter}
      >
        {events.length ? (
          <pre data-testid="raw-event-log" className="px-4 pt-1 font-mono text-[10px] leading-[1.8] whitespace-pre-wrap wrap-break-word">
            {windowEvents.map((event, offset) => (
              <span key={rawRecordAnchor(event, range.start + offset)} data-anchor={rawRecordAnchor(event, range.start + offset)} className="block">
                {JSON.stringify(event)}
              </span>
            ))}
          </pre>
        ) : (
          <p className="px-4 pt-2 text-[11px] text-muted-foreground">No stored events for this run yet.</p>
        )}
      </TranscriptViewport>
    </>
  );
}
