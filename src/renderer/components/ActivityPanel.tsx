import { useEffect, useRef, useState } from 'react';
import type { RunRecord, Workflow } from '../../core/schema.ts';
import type { RunSummary } from '../api.ts';
import { statusIcon, isAtBottom } from '../utils/activity.ts';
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

export function ActivityPanel({ runs, workflows, run, selectedNode, collapsed, onToggle, onOpenRun, onCancel, onCopy, onDownload, onRetry, retryDisabled, onStopNode, onRestartNode }: ActivityPanelProps) {
  const [tab, setTab] = useState<ActivityTab>('output');
  const [raw, setRaw] = useState(false);
  // The live tabs follow new output only while the user stays pinned to the bottom; scrolling up pauses the follow.
  const [stick, setStick] = useState(true);
  const end = useRef<HTMLDivElement>(null);
  // The latest capped events for the focused run; re-renders only this panel, at most once per flush.
  const events = useEventLogEvents();
  const lastScroll = useRef(0);

  // A fresh tab or a new run starts pinned to the bottom, as before.
  useEffect(() => { setStick(true); }, [tab, run?.id]);

  // Follow the tail, throttled to 250ms so a fast stream never forces a layout per incoming
  // event; a trailing scroll lands the tail even after the stream settles.
  const scrollNow = () => {
    lastScroll.current = Date.now();
    end.current?.scrollIntoView({ block: 'nearest' });
  };
  useEffect(() => {
    if (!collapsed && stick && (tab === 'output' || tab === 'live')) {
      const since = Date.now() - lastScroll.current;
      if (since >= 250) { scrollNow(); return; }
      const timer = setTimeout(scrollNow, 250 - since);
      return () => clearTimeout(timer);
    }
  }, [events, collapsed, tab, stick]);

  const node = selectedNode && run?.nodes[selectedNode];
  const failedNode = retryTargetNodeId(run);
  // F1: a node the human stopped pauses the run; the header offers to start it again.
  const stoppedNode = run && run.status === 'running'
    ? Object.keys(run.nodes).find((id) => run.nodes[id].waiting?.kind === 'stopped')
    : undefined;

  return (
    <section className="activity-panel flex h-full min-h-0 flex-col bg-card" aria-label="Workflow activity">
      <header className="activity-header flex h-10 min-h-10 shrink-0 items-center gap-2.5 border-b px-3.5 max-[600px]:gap-1.5 max-[600px]:px-2.5">
        <Icon name="terminal" size={15} className="max-[600px]:hidden text-muted-foreground" />
        <Tabs value={tab} className="min-w-0" onValueChange={(value) => { setTab(value as ActivityTab); if (collapsed) onToggle(); }}>
          <TabsList variant="line" className="activity-tabs h-auto min-w-0 items-stretch justify-start gap-3 overflow-x-auto rounded-none bg-transparent p-0 max-[600px]:gap-2">
            {(['output', 'live', 'runs', 'node', 'files'] as const).map((item) => (
              <TabsTrigger key={item} value={item} className="shrink-0 rounded-none border-0 px-0.5 text-xs whitespace-nowrap max-[600px]:px-0 max-[600px]:text-[9px]">
                {TAB_LABELS[item]}
                {item === 'runs' && <Badge variant="secondary" className="h-4 rounded-sm px-1 text-[9px] font-normal max-[600px]:hidden">{runs.length}</Badge>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <span className="flex-1" />
        {run && (
          <span className={cn('status-label inline-flex items-center gap-1.5 text-[10px] capitalize max-[600px]:hidden', `st-${run.status}`)}>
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
        <div className="flex min-h-0 flex-1 flex-col" onScrollCapture={(event) => {
          // Scroll does not bubble; the capture phase still sees the Radix viewport that scrolled.
          if (event.target instanceof HTMLElement) setStick(isAtBottom(event.target.scrollTop, event.target.scrollHeight, event.target.clientHeight));
        }}>
          {tab === 'output' && <OutputTab run={run} events={events} raw={raw} onRawChange={setRaw} onCopy={onCopy} onDownload={onDownload} end={end} />}
          {tab === 'live' && <LiveOutput events={events} end={end} />}
          {tab === 'runs' && <RunsTab runs={runs} workflows={workflows} currentRunId={run?.id} onOpenRun={onOpenRun} onCancel={onCancel} />}
          {tab === 'node' && <NodeDetailsTab run={run} selectedNode={selectedNode} node={node || undefined} failedNode={failedNode} retryDisabled={retryDisabled} onRetry={onRetry} onStopNode={onStopNode} onRestartNode={onRestartNode} onCopy={onCopy} />}
          {tab === 'files' && <ArtifactsTab run={run} />}
        </div>
      )}
    </section>
  );
}
