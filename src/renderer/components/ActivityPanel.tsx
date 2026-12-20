import { useCallback, useEffect, useRef, useState } from 'react';
import type { UIEvent } from 'react';
import type { RunRecord, Workflow } from '../../core/schema.ts';
import type { RunSummary } from '../api.ts';
import { followDelay, isAtBottom, statusIcon } from '../utils/activity.ts';
import { retryTargetNodeId } from '../../core/retry-visibility.ts';
import './run-states.css';
import { Icon } from './Icon.tsx';
import { LiveOutput } from './LiveOutput.tsx';
import { ArtifactsTab } from './activity/ArtifactsTab.tsx';
import { NodeDetailsTab } from './activity/NodeDetailsTab.tsx';
import { OutputTab } from './activity/OutputTab.tsx';
import { RunsTab } from './activity/RunsTab.tsx';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useEventLogEvents } from '../eventLog.ts';

type ActivityTab = 'output' | 'live' | 'runs' | 'node' | 'files';

const TAB_LABELS: Record<ActivityTab, string> = {
  output: 'Output',
  live: 'Live',
  runs: 'Run history',
  node: 'Node details',
  files: 'Files',
};

interface ActivityPanelProps {
  runs: RunSummary[];
  workflows: Workflow[];
  run: RunRecord | null;
  /** A run is starting or its record is loading, so live output is expected but not there yet. */
  runPending: boolean;
  selectedNode: string | null;
  collapsed: boolean;
  onToggle: () => void;
  onOpenRun: (id: string) => void;
  onCancel: (id: string) => void;
  onCopy: (text: string) => void;
  onDownload: (text: string) => void;
  onRetry: (nodeId: string) => void;
  retryDisabled: boolean;
  onStopNode: (nodeId: string) => void;
  onRestartNode: (nodeId: string) => void;
}

export function ActivityPanel({
  runs,
  workflows,
  run,
  runPending,
  selectedNode,
  collapsed,
  onToggle,
  onOpenRun,
  onCancel,
  onCopy,
  onDownload,
  onRetry,
  retryDisabled,
  onStopNode,
  onRestartNode,
}: ActivityPanelProps) {
  const [tab, setTab] = useState<ActivityTab>('output');
  const [raw, setRaw] = useState(false);
  // The live tabs follow new output only while the user stays pinned to the bottom; scrolling up pauses the follow.
  const [stick, setStick] = useState(true);
  // Mirror of `stick` for the trailing timer, which can fire before React commits a scroll-up.
  const stickRef = useRef(true);
  const end = useRef<HTMLDivElement>(null);
  // The latest capped events for the focused run; re-renders only this panel, at most once per flush.
  const events = useEventLogEvents();
  const lastScroll = useRef(0);
  const followTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A fresh tab or a new run starts pinned to the bottom, as before.
  useEffect(() => {
    setStick(true);
    stickRef.current = true;
    lastScroll.current = 0;
  }, [tab, run?.id]);

  const stopFollow = useCallback(() => {
    if (followTimer.current === null) return;
    clearTimeout(followTimer.current);
    followTimer.current = null;
  }, []);

  /** Scroll the Radix viewport to its bottom edge. */
  const scrollToEnd = useCallback(() => {
    lastScroll.current = Date.now();
    // The viewport is the element that actually scrolls; nearest-ancestor scrollIntoView can
    // resolve to the overflow-hidden .live-output wrapper instead.
    const viewport = end.current?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (viewport) viewport.scrollTop = viewport.scrollHeight;
  }, []);

  // Follow the tail, throttled to 250ms so a fast stream never forces a layout per incoming event.
  // The timer survives new batches — clearing it per event would starve the follow until the stream
  // paused — and fires once on the newest content.
  useEffect(() => {
    const isLiveTab = tab === 'output' || tab === 'live';
    if (collapsed || !stick || !isLiveTab) {
      stopFollow();
      return;
    }

    // One timer at a time: it lands the tail on the newest content when it fires.
    if (followTimer.current !== null) return;

    followTimer.current = setTimeout(() => {
      followTimer.current = null;
      // The user may have scrolled up after this batch landed; never override that.
      if (!stickRef.current) return;
      scrollToEnd();
    }, followDelay(Date.now() - lastScroll.current));
  }, [events, collapsed, tab, stick, run?.id, stopFollow, scrollToEnd]);

  // Cancel a pending follow timer when the panel unmounts.
  useEffect(() => () => stopFollow(), [stopFollow]);

  const node = selectedNode && run?.nodes[selectedNode];
  const failedNode = retryTargetNodeId(run);
  // F1: a node the human stopped pauses the run; the header offers to start it again.
  const stoppedNode = run && run.status === 'running'
    ? Object.keys(run.nodes).find((id) => run.nodes[id].waiting?.kind === 'stopped')
    : undefined;
  // A running run with no live message yet is still about to stream, not empty.
  const livePending = runPending || run?.status === 'running';

  const handleScrollCapture = (event: UIEvent<HTMLDivElement>) => {
    // Scroll does not bubble; the capture phase still sees the scrolled element. Only the Radix
    // viewport itself counts — scrolling a code block inside a message must not pause the follow.
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (!target.matches('[data-slot="scroll-area-viewport"]')) return;

    const pinned = isAtBottom(target.scrollTop, target.scrollHeight, target.clientHeight);
    // Update the ref synchronously so a due follow timer cannot re-pin the view before React commits.
    stickRef.current = pinned;
    setStick(pinned);
    if (!pinned) stopFollow();
  };

  return (
    <section className="activity-panel flex h-full min-h-0 flex-col bg-card" aria-label="Workflow activity" data-testid="activity-panel">
      <header className="activity-header flex h-10 min-h-10 shrink-0 items-center gap-2.5 border-b px-3.5 max-[600px]:gap-1.5 max-[600px]:px-2.5">
        <Icon name="terminal" size={15} className="max-[600px]:hidden text-muted-foreground" />
        <Tabs value={collapsed ? '' : tab} className="h-full min-w-0" onValueChange={(value) => { setTab(value as ActivityTab); if (collapsed) onToggle(); }}>
          <TabsList variant="line" className="activity-tabs h-full min-w-0 items-stretch justify-start gap-3 overflow-x-auto overflow-y-hidden rounded-none bg-transparent p-0 max-[600px]:gap-2" data-testid="activity-tabs">
            {(['output', 'live', 'runs', 'node', 'files'] as const).map((item) => (
              <TabsTrigger key={item} value={item} className="h-full shrink-0 rounded-none border-0 px-0.5 text-xs whitespace-nowrap max-[600px]:px-0 max-[600px]:text-[9px]">
                {TAB_LABELS[item]}
                {item === 'runs' && <Badge variant="secondary" className="h-4 rounded-sm px-1 text-[9px] font-normal max-[600px]:hidden">{runs.length}</Badge>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <span className="flex-1" />
        {run && (
          <span className={cn('status-label inline-flex items-center gap-1.5 text-[10px] capitalize max-[600px]:hidden', `st-${run.status}`)} data-testid="status-label" data-status={run.status}>
            <Icon name={statusIcon(run.status)} size={13} className={run.status === 'running' ? 'animate-spin' : ''} />{run.status}
          </span>
        )}
        {failedNode && (
          <Button variant="outline" size="sm" className="retry-failed-node h-7 max-[600px]:h-6 max-[600px]:min-h-0 max-[600px]:px-1" disabled={retryDisabled} onClick={() => onRetry(failedNode)} title="Start a new run from the failed node using saved upstream outputs and its current settings" aria-label="Retry failed node">
            <Icon name="refresh-cw" size={12} /><span className="max-[600px]:hidden">Retry failed node</span>
          </Button>
        )}
        {stoppedNode && (
          <Button variant="outline" size="sm" className="restart-stopped-node h-7 max-[600px]:h-6 max-[600px]:min-h-0 max-[600px]:px-1" onClick={() => onRestartNode(stoppedNode)} title={`Start ${run?.snapshot.nodes.find((snapshotNode) => snapshotNode.id === stoppedNode)?.name || stoppedNode} again, or Stop the run to end it`} aria-label="Restart stopped node">
            <Icon name="play" size={12} /><span className="max-[600px]:hidden">Restart {run?.snapshot.nodes.find((snapshotNode) => snapshotNode.id === stoppedNode)?.name || stoppedNode}</span>
          </Button>
        )}
        <Button variant="ghost" size="icon-xs" aria-label={collapsed ? 'Expand activity panel' : 'Collapse activity panel'} onClick={onToggle}><Icon name={collapsed ? 'chevron-up' : 'chevron-down'} size={15} /></Button>
      </header>
      {!collapsed && (
        <div className="flex min-h-0 flex-1 flex-col" onScrollCapture={handleScrollCapture}>
          {tab === 'output' && (
            <OutputTab
              run={run}
              events={events}
              raw={raw}
              onRawChange={setRaw}
              onCopy={onCopy}
              onDownload={onDownload}
              end={end}
            />
          )}
          {tab === 'live' && (
            <LiveOutput events={events} end={end} pending={livePending} />
          )}
          {tab === 'runs' && (
            <RunsTab
              runs={runs}
              workflows={workflows}
              currentRunId={run?.id}
              onOpenRun={onOpenRun}
              onCancel={onCancel}
            />
          )}
          {tab === 'node' && (
            <NodeDetailsTab
              run={run}
              selectedNode={selectedNode}
              node={node || undefined}
              failedNode={failedNode}
              retryDisabled={retryDisabled}
              onRetry={onRetry}
              onStopNode={onStopNode}
              onRestartNode={onRestartNode}
              onCopy={onCopy}
            />
          )}
          {tab === 'files' && <ArtifactsTab run={run} />}
        </div>
      )}
    </section>
  );
}
