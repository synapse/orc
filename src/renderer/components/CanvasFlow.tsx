import { useContext, useEffect, useMemo, useRef } from 'react';
import {
  useReactFlow, Background, ControlButton, Controls, MiniMap, ReactFlow,
  type Connection, type Edge, type EdgeChangeset, type NodeChangeset, type Viewport,
} from '@xyflow/react';
import { Icon } from './Icon.tsx';
import { type FNode, type Loop, type Meta } from './workflow-model.ts';
import './CanvasFlow.css';
import './node-colors.css';
import { edgeTypes } from './OrcEdge.tsx';
import { RunCtx } from './RunContext.tsx';
import { useInterfacePreferences } from '../interface-preferences.ts';
import { connectionLineTypeFor, createRunningFocusState, observeRunningFocus, runningNodeId, shouldAnimateEdge } from '../utils/interface-preferences.ts';
import { nodeTypes } from './OrcNode.tsx';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export function CanvasFlow({ meta, nodes, edges, selectedNode, selectedEdge, initialViewport, onNodesChange, onEdgesChange, onConnect, onNodeDragStop, onSelectNode, onViewportChange, onDuplicateNode, onDeleteNode, onDeleteEdge, onLoopExhaustedChange, onStopNode, onRestartNode }: {
  meta: Meta;
  nodes: FNode[];
  edges: Edge[];
  selectedNode?: FNode;
  selectedEdge?: Edge;
  initialViewport?: Viewport;
  onNodesChange: (changes: NodeChangeset<FNode>) => void;
  onEdgesChange: (changes: EdgeChangeset<Edge>) => void;
  onConnect: (connection: Connection) => void;
  onNodeDragStop: (event: MouseEvent | TouchEvent, node: FNode, nodes: FNode[]) => void;
  onSelectNode: (id: string | null) => void;
  onViewportChange: (viewport: Viewport) => void;
  onDuplicateNode: (node: FNode) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onLoopExhaustedChange: (edgeId: string, value: Loop['onExhausted']) => void;
  onStopNode: (nodeId: string) => void;
  onRestartNode: (nodeId: string) => void;
}) {
  const rf = useReactFlow();
  // Run state drives which edges animate; interface preferences drive the canvas chrome.
  const { nodes: runNodes, runId, runStatus } = useContext(RunCtx);
  const { edgeType, animateRunEdges, showBackground, showControls, showMinimap, focusRunningNode } = useInterfacePreferences();
  const animatedEdges = useMemo(() => edges.map((edge) => ({ ...edge, animated: shouldAnimateEdge(edge, runNodes, animateRunEdges) })), [edges, runNodes, animateRunEdges]);
  const connectionLineType = connectionLineTypeFor(edgeType);
  const runActive = runStatus === 'running';
  const runningId = runningNodeId(nodes, runNodes);
  // The ReactFlow instance identity changes per render, but its methods read the store at call time.
  const rfRef = useRef(rf);
  rfRef.current = rf;

  /** Centre the viewport on a node at zoom 1. Viewport-only: never selects the node. */
  const focusNode = (nodeId: string) => {
    const node = rfRef.current.getNode(nodeId);
    if (!node) return;
    // React Flow measures a node after its first layout; fall back to the standard node card size
    // (224×80) so an early focus still centres on the node instead of its top-left corner.
    const width = node.measured?.width ?? 224;
    const height = node.measured?.height ?? 80;
    void rfRef.current.setCenter(node.position.x + width / 2, node.position.y + height / 2, { zoom: 1, duration: 300 });
  };

  // The tracker owns turn identity (keyed by loop history length), seeding, and the parallel queue;
  // see observeRunningFocus. The effect only translates its next node into a viewport move.
  const focusStateRef = useRef(createRunningFocusState());
  useEffect(() => {
    const observation = observeRunningFocus(focusStateRef.current, {
      workflowId: meta.id,
      runId: runId ?? null,
      nodes,
      runNodes,
      enabled: focusRunningNode,
    });
    focusStateRef.current = observation.state;
    if (observation.focusNodeId) focusNode(observation.focusNodeId);
  }, [meta.id, runId, runNodes, nodes, focusRunningNode]);

  // Apply the remembered viewport after the canvas (re)mounts: the FlowRenderer's passive
  // mount effect creates the panZoom instance only after layout effects have run, so a layout
  // effect here would hit a null panZoom and silently drop the restore. A passive effect runs
  // after that mount, for both the first canvas and each workflow switch.
  useEffect(() => {
    if (!initialViewport) return;

    void rfRef.current.setViewport(initialViewport);
  }, [meta.id, initialViewport]);

  return (
    <>
      <ReactFlow
        key={meta.id}
        nodes={nodes}
        edges={animatedEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStop={onNodeDragStop}
        connectionLineType={connectionLineType}
        onNodeClick={(_event, node) => onSelectNode(node.id)}
        onNodeDoubleClick={(_event, node) => onSelectNode(node.id)}
        onPaneClick={() => onSelectNode(null)}
        onViewportChange={onViewportChange}
        fitView={!initialViewport}
        fitViewOptions={{ padding: '60px', maxZoom: 1 }}
        minZoom={.2}
        maxZoom={2}
        deleteKeyCode={['Backspace', 'Delete']}
      >
        {showBackground && <Background gap={24} size={1} />}
        {showControls && (
          <Controls showInteractive={false}>
            {runActive && (
              <ControlButton aria-label="Focus running node" title="Focus running node" disabled={!runningId} onClick={() => { if (runningId) focusNode(runningId); }}>
                <Icon name="locate-fixed" size={16} />
              </ControlButton>
            )}
          </Controls>
        )}
        {showMinimap && <MiniMap pannable zoomable nodeColor={(node) => node.selected ? 'var(--foreground)' : 'var(--minimap-node)'} />}
      </ReactFlow>
      <div className="pointer-events-none absolute top-4 left-5 flex items-center gap-1.5 text-[10px] text-muted-foreground max-[960px]:text-[9px]"><Icon name="git-branch" size={13} /> Drag to arrange <span>·</span> Connect handles <span>·</span> Click a node to customize</div>
      {selectedNode && (
        <div className="absolute bottom-6 left-1/2 z-5 flex max-w-[95%] -translate-x-1/2 items-center gap-2 rounded-lg border bg-card p-2 text-card-foreground shadow-md max-[600px]:gap-1">
          <span className={cn('node-icon size-7 rounded-md', `c-${selectedNode.data.ui?.color || 'slate'}`)}><Icon name={selectedNode.data.ui?.icon || 'bot'} size={15} /></span>
          <strong className="max-w-37.5 overflow-hidden text-xs text-ellipsis whitespace-nowrap max-[600px]:max-[90px] max-[600px]:hidden">{selectedNode.data.name}</strong>
          <Button variant="ghost" size="icon-xs" aria-label="Duplicate selected node" disabled={['start', 'end'].includes(selectedNode.type!)} onClick={() => onDuplicateNode(selectedNode)}><Icon name="copy" size={14} /></Button>
          {runNodes[selectedNode.id]?.status === 'running' ? (
            <Button variant="ghost" size="icon-xs" className="text-destructive hover:text-destructive" aria-label="Stop running node" onClick={() => onStopNode(selectedNode.id)}><Icon name="square" size={14} /></Button>
          ) : runNodes[selectedNode.id]?.waiting?.kind === 'stopped' ? (
            <Button variant="ghost" size="icon-xs" aria-label="Start again" onClick={() => onRestartNode(selectedNode.id)}><Icon name="play" size={14} /></Button>
          ) : (
            <Button variant="ghost" size="icon-xs" className="text-destructive hover:text-destructive" aria-label="Delete selected node" onClick={() => onDeleteNode(selectedNode.id)}><Icon name="trash-2" size={14} /></Button>
          )}
        </div>
      )}
      {selectedEdge && !selectedNode && (
        <div className="absolute bottom-6 left-1/2 z-5 flex max-w-[95%] -translate-x-1/2 items-center gap-2 rounded-lg border bg-card p-2 text-card-foreground shadow-md">
          <Icon name="git-branch" size={15} className="text-muted-foreground" />
          <strong className="text-xs">Connection</strong>
          {selectedEdge.data?.loop ? (
            <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              When rounds run out
              <Select value={(selectedEdge.data.loop as Loop).onExhausted} onValueChange={(value) => { if (value) onLoopExhaustedChange(selectedEdge.id, value as Loop['onExhausted']); }}>
                <SelectTrigger aria-label="When rounds run out" className="h-7 w-auto min-w-27.5"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="fail">Fail run</SelectItem>
                  <SelectItem value="continue">Continue</SelectItem>
                  <SelectItem value="exit">Take exhausted exit</SelectItem>
                </SelectContent>
              </Select>
            </label>
          ) : <span className="text-[11px] text-muted-foreground">Forward connection</span>}
          <Button variant="ghost" size="icon-xs" className="text-destructive hover:text-destructive" aria-label="Delete selected connection" onClick={() => onDeleteEdge(selectedEdge.id)}><Icon name="trash-2" size={14} /></Button>
        </div>
      )}
    </>
  );
}
