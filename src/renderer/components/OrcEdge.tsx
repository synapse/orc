import { memo, useContext, useCallback } from 'react';
import { BaseEdge, EdgeLabelRenderer, useNodesStore, useReactFlow, type EdgeProps, type NodesStore } from '@xyflow/react';
import { getConnectionPath } from './connection-path.ts';
import { RunCtx } from './RunContext.tsx';
import { useInterfacePreferences } from '../interface-preferences.ts';
import './OrcEdge.css';
import { exitTone, type Loop } from './workflow-model.ts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** Edge with its verdict label; the × to remove it appears while the edge is selected. */
const MemoizedOrcEdge = memo(function OrcEdge({ id, sourceX, sourceY, targetX, targetY, target, sourcePosition, targetPosition, label, selected, markerEnd, style, data }: EdgeProps) {
  const { edgeType } = useInterfacePreferences();
  const { deleteElements } = useReactFlow();
  const loop = (data as { loop?: Loop } | undefined)?.loop;
  const topSelector = useCallback((state: NodesStore) => {
    let y = Math.min(sourceY, targetY);
    for (const node of state.nodeLookup.values()) {
      const position = node.internals.positionAbsolute;
      if (position.x <= Math.max(sourceX, targetX) + 48 && position.x + (node.measured.width ?? 0) >= Math.min(sourceX, targetX) - 48) y = Math.min(y, position.y);
    }
    return y;
  }, [sourceX, targetX, sourceY, targetY]);
  const top = useNodesStore(topSelector);
  const [path, x, y] = getConnectionPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, loop: !!loop, top }, edgeType);
  // A For each and a Loop node hold their own round budget, so the connection's max would be a second, ignored number.
  const selfBoundedSelector = useCallback((state: NodesStore) => state.nodeLookup.get(target)?.type === 'foreach' || state.nodeLookup.get(target)?.type === 'loop', [target]);
  const selfBounded = useNodesStore(selfBoundedSelector);
  const { edgeCounts, setLoopMax } = useContext(RunCtx);
  const count = edgeCounts[id];
  const tone = exitTone(label as string);

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={24} data-testid="edge-path" data-loop={loop ? 'true' : undefined} />
      <EdgeLabelRenderer>
        <div className="edge-ctl nodrag nopan flex items-center gap-1" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
          {(label || loop) && (
            <Badge variant="outline" className={cn('rounded-md bg-card px-1.5 py-0 text-[10px] font-normal shadow-xs', loop ? 'text-foreground' : tone === 'good' ? 'text-success' : tone === 'bad' ? 'text-destructive' : tone === 'warn' ? 'text-warning' : 'text-info')}>
              {loop ? '↺ ' : ''}{label}
            </Badge>
          )}
          {loop && !selfBounded ? (
            <label className="flex items-center gap-1 rounded-md border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground shadow-xs" title="Maximum rounds this loop may run">
              {count !== undefined && <span title={`Work passed along this line ${count} time(s) in the shown run`}>{count}/</span>}
              <span>max</span>
              <Input
                type="number"
                min={1}
                className="h-5 w-10.5 border-none bg-transparent px-0 text-[10px] shadow-none focus-visible:ring-0"
                value={loop.maxCycles}
                aria-label="Maximum loop rounds"
                onChange={(event) => setLoopMax(id, Math.max(1, Number(event.target.value) || 1))}
              />
            </label>
          ) : count !== undefined && <span className="rounded-md border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground shadow-xs" title={`Work passed along this line ${count} time(s) in the shown run`}>×{count}</span>}
          {selected && (
            <Button variant="ghost" size="icon-xs" className="size-5 rounded-full text-destructive" aria-label="Remove connection" title="Remove connection" onClick={() => deleteElements({ edges: [{ id }] })}>×</Button>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
});

export const edgeTypes = { orc: MemoizedOrcEdge };
