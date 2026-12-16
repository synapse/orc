import type { NodeRun, RunRecord } from '../../../core/schema.ts';
import { formatUsage } from '../../../core/usage.ts';
import '../run-states.css';
import { Icon } from '../Icon.tsx';
import { MarkdownBlock } from '../MarkdownText.tsx';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

export function NodeDetailsTab({ run, selectedNode, node, failedNode, retryDisabled, onRetry, onCopy, onStopNode, onRestartNode }: {
  run: RunRecord | null;
  selectedNode: string | null;
  node: NodeRun | undefined;
  failedNode?: string;
  retryDisabled: boolean;
  onRetry: (nodeId: string) => void;
  onStopNode: (nodeId: string) => void;
  onRestartNode: (nodeId: string) => void;
  onCopy: (text: string) => void;
}) {
  const stopped = node?.waiting?.kind === 'stopped';
  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="node-run-details px-4 pt-3 pb-4 text-xs">
        {run?.originalCwd && run.snapshot.cwd !== run.originalCwd &&
          <p className="mb-2 break-all">Retained Git worktree · {run.snapshot.cwd}</p>}
        {!node ? (
          <Empty className="py-6">
            <EmptyHeader><EmptyMedia><Icon name="bot" /></EmptyMedia><EmptyTitle>Select a node from a run</EmptyTitle><EmptyDescription>Inspect its resolved inputs, output, and earlier review rounds.</EmptyDescription></EmptyHeader>
          </Empty>
        ) : (
          <>
            <strong className="font-medium">
              {run?.snapshot.nodes.find((snapshotNode) => snapshotNode.id === selectedNode)?.name || selectedNode} ·{' '}
              <span className={cn(stopped ? 'st-stopped' : `st-${node.status}`)}>{stopped ? 'stopped' : node.status}</span> · attempt {node.attempt}
            </strong>
            {node.bypassed && <p>Optional step skipped for a short task. Input passed through unchanged.</p>}
            {node.usage && <p className="node-usage mt-1 text-[11px] text-muted-foreground">{formatUsage(node.usage)}</p>}
            {node.sessionId && <p className="mt-1 text-[11px] text-muted-foreground">Provider session {node.sessionId.slice(0, 8)}{node.inputs?.sessionResumed ? ' · continued' : ''}</p>}
            {node.reusedFromRunId && <p className="mt-1 text-[11px] text-muted-foreground">Output reused from the previous run.</p>}
            {node.error && <p className="mt-1 text-[11px] text-destructive">{node.error}</p>}
            {failedNode === selectedNode && (
              <div className="retry-node-details mt-2" data-testid="retry-node-details">
                <Button variant="outline" size="sm" disabled={retryDisabled} onClick={() => onRetry(failedNode)}><Icon name="refresh-cw" size={13} /> Retry node</Button>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">Reuses the saved outputs of completed steps. This node and any later steps use their current settings; steps repeated by a loop do too. Creates a new run and preserves this history.</p>
              </div>
            )}
            {node.status === 'running' && (
              <div className="node-stop mt-2">
                <Button variant="outline" size="sm" onClick={() => onStopNode(selectedNode!)}><Icon name="square" size={13} /> Stop</Button>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">Stops this node in place and pauses it, so you can start it again without restarting the whole run.</p>
              </div>
            )}
            {stopped && (
              <div className="node-restart mt-2">
                <Button size="sm" onClick={() => onRestartNode(selectedNode!)}><Icon name="play" size={13} /> Start again</Button>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">Stopped. Start it again to run it with its current settings, or Stop the run to end it.</p>
              </div>
            )}
            {node.outputs && (
              <>
                <h3 className="mt-3 text-xs font-semibold">Output</h3>
                <MarkdownBlock className="mt-1.5" maxHeightClass="max-h-60" text={node.outputs.text || '(empty)'} />
                <Button variant="outline" size="xs" className="mt-1.5" onClick={() => onCopy(node.outputs!.text ?? '')}><Icon name="copy" size={12} /> Copy output</Button>
              </>
            )}
            <Collapsible className="mt-2">
              <CollapsibleTrigger className="advanced-summary text-left text-[11px] font-medium text-foreground hover:underline">Resolved inputs{node.history?.length ? ' · this round' : ''}</CollapsibleTrigger>
              <CollapsibleContent><pre className="mt-1">{JSON.stringify(node.inputs ?? {}, null, 2)}</pre></CollapsibleContent>
            </Collapsible>
            {node.history?.map((round, index) => (
              <Collapsible key={index} className="mt-2">
                <CollapsibleTrigger className="advanced-summary text-left text-[11px] font-medium text-foreground hover:underline">
                  {`Round ${index + 1} · ${round.status}${round.usage ? ` · ${formatUsage(round.usage)}` : ''}${round.inputs?.sessionResumed ? ' · resumed session' : ''}`}
                </CollapsibleTrigger>
                <CollapsibleContent>
                  {!!Object.keys(round.inputs ?? {}).length && <><p className="mt-1 text-[10px] font-medium text-muted-foreground">Inputs</p><pre className="mt-1">{JSON.stringify(round.inputs, null, 2)}</pre></>}
                  <p className="mt-1 text-[10px] font-medium text-muted-foreground">Output</p><MarkdownBlock className="mt-1" maxHeightClass="max-h-60" text={round.outputs?.text || round.error || '(empty)'} />
                </CollapsibleContent>
              </Collapsible>
            ))}
          </>
        )}
      </div>
    </ScrollArea>
  );
}
