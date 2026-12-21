import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addEdge, useEdgesState, useNodesState, useReactFlow, type Connection, type Edge, type EdgeChangeset, type NodeChangeset, type Viewport } from '@xyflow/react';
import type { LibraryEntry } from '../../core/library.ts';
import type { Project } from '../../core/projects.ts';
import type { Issue } from '../../core/graph.ts';
import { renameWorkflowNode } from '../../core/workflow-edits.ts';
import { firstEnabledProvider } from '../../core/adapters.ts';
import type { Workflow, ProviderDef } from '../../core/schema.ts';
import { orc } from '../api.ts';
import { errorMessage } from '../utils/errors.ts';
import type { Notify } from '../components/Notifications.tsx';
import { PORT_HANDLE, flowEdge, newId, toDoc, toFlow, type FNode, type Loop, type Meta } from '../components/workflow-model.ts';
import { communitySourceOf } from '../utils/community.ts';
import { createCanvasViewportMemory } from '../utils/canvas-viewports.ts';
import { getInterfacePreferences } from '../interface-preferences.ts';
import { resolveCollision, resolveDragCollisions } from '../utils/interface-preferences.ts';
import type { CommunitySource } from '../../core/community.ts';

const LOOP_COST_WARNING_AT = 20;
const NEW_NODE_SIZE = { width: 224, height: 80 };
const flowSize = (node: FNode) => ({ width: node.measured?.width ?? NEW_NODE_SIZE.width, height: node.measured?.height ?? NEW_NODE_SIZE.height });

/** Canvas node data for a library entry; the in-memory provenance marker rides along when present. */
const nodeData = (entry: LibraryEntry, source?: CommunitySource) => ({
  skillIds: entry.skillIds ?? [],
  name: entry.name,
  description: entry.description,
  config: entry.config,
  ui: { icon: entry.icon, color: entry.color },
  ...(source ? { source } : {}),
});

/** The workflow on the canvas: its nodes, edges, selection, validation, and save state. */
export function useWorkflowDocument({ project, saveProject, notify, providers, onOpened, onLatestRun }: {
  project: Project | null;
  saveProject: (project: Project) => Promise<Project>;
  notify: Notify;
  /** Providers, so the canvas shows the provider agents actually inherit (the first enabled one by default). */
  providers: ProviderDef[];
  /** Called when another workflow is loaded, so the run monitor can drop the previous one's run. */
  onOpened: () => void;
  /** Opens the newest run of a workflow that was just loaded. */
  onLatestRun: (runId: string) => Promise<void>;
}) {
  const rf = useReactFlow();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [nodes, setNodes, changeNodes] = useNodesState<FNode>([]);
  const [edges, setEdges, changeEdges] = useEdgesState<Edge>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirtyState] = useState(false);
  const [issues, setIssues] = useState<Issue[]>([]);
  const projectRef = useRef(project);
  projectRef.current = project;
  const revision = useRef(0);
  const dirtyRef = useRef(false);
  const viewports = useRef(createCanvasViewportMemory());
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const currentId = useRef<string | undefined>(undefined);
  currentId.current = meta?.id;
  // The workflow the committed canvas actually shows. open() sets currentId ahead of the render,
  // so a second open() in the same tick (switching project straight to one of its workflows) would
  // otherwise capture the outgoing workflow's live viewport under the pending workflow's id.
  const shownId = useRef<string | undefined>(undefined);

  useEffect(() => {
    shownId.current = meta?.id;
  }, [meta?.id]);

  // Keep the initial viewport stable during a visit, including the first automatic fit.
  const initialViewport = useMemo(() => meta ? viewports.current.get(meta.id) : undefined, [meta?.id]);

  const markDirty = useCallback((value = true) => {
    if (value) revision.current++;
    dirtyRef.current = value;
    setDirtyState(value);
    orc.setDirty(value);
  }, []);

  const document = useCallback(() => meta ? toDoc(meta, nodes, edges) as Workflow : null, [meta, nodes, edges]);

  const currentProject = useCallback((doc: Workflow | null = document()): Project | null => {
    const current = projectRef.current;
    if (!current) return null;
    return {
      ...current,
      workflows: current.workflows.map((workflow) => doc && workflow.id === doc.id ? doc : workflow),
    };
  }, [document]);

  /** Write the canvas back to the project, keeping the save state of edits made while it was saving. */
  const persist = useCallback(async () => {
    if (!dirtyRef.current) return projectRef.current;
    const next = currentProject();
    if (!next) return null;
    const version = revision.current;
    const saved = await saveProject(next);
    if (version === revision.current) markDirty(false);
    return saved;
  }, [currentProject, saveProject, markDirty]);

  /** Write explicit meta (e.g. the workflow name just edited in the settings modal) back to the project. */
  const persistWithMeta = useCallback(async (nextMeta: Meta) => {
    if (!meta) return null;
    const doc = toDoc(nextMeta, nodes, edges) as Workflow;
    const next = currentProject(doc);
    if (!next) return null;
    const version = revision.current;
    const saved = await saveProject(next);
    if (version === revision.current) markDirty(false);
    return saved;
  }, [meta, nodes, edges, currentProject, saveProject, markDirty]);

  /** Show a workflow on the canvas, remembering the viewport of the one being left behind. */
  const open = (workflow: Workflow | null, attachLatest = true) => {
    // Only capture when the live canvas shows the workflow being left; a pending switch that has
    // not rendered yet still displays its predecessor, whose viewport the earlier open() captured.
    const leavingId = currentId.current;
    const canvasShowsLeavingWorkflow =
      leavingId !== undefined && shownId.current === leavingId;

    if (canvasShowsLeavingWorkflow) {
      viewports.current.remember(leavingId, rf.getViewport());
    }
    currentId.current = workflow?.id;
    if (workflow) {
      const [flowNodes, flowEdges] = toFlow(workflow);
      const { nodes: _nodes, edges: _edges, ...workflowMeta } = workflow;
      const legacyProvider = workflow.nodes.find((node) => node.type === 'start')?.config.provider;
      setMeta({ ...workflowMeta, settings: { ...workflow.settings, provider: workflow.settings.provider ?? legacyProvider } });
      setNodes(flowNodes);
      setEdges(flowEdges);
    } else {
      setMeta(null);
      setNodes([]);
      setEdges([]);
    }
    setSelected(null);
    setIssues([]);
    onOpened();
    markDirty(false);
    if (workflow && attachLatest) {
      void orc.listRuns(workflow.id)
        .then((items) => { if (currentId.current === workflow.id && items[0]) return onLatestRun(items[0].id); })
        .catch((error) => notify('Something went wrong', 'error', errorMessage(error)));
    }
  };

  const validate = async () => {
    const doc = document();
    if (!doc) return [];
    const found = await orc.validate(doc);
    setIssues(found);
    return found;
  };

  const updateNode = (patch: Partial<LibraryEntry>) => {
    setNodes((items) => items.map((node) => node.id === selected ? {
      ...node,
      data: {
        ...node.data,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.skillIds !== undefined ? { skillIds: patch.skillIds } : {}),
        ...(patch.config !== undefined ? { config: patch.config } : {}),
        ui: { ...node.data.ui, ...(patch.icon !== undefined ? { icon: patch.icon } : {}), ...(patch.color !== undefined ? { color: patch.color } : {}) },
      },
    } : node));
    markDirty();
  };

  const renameSelected = (nextId: string) => {
    const doc = document();
    if (!doc || !selected) return;
    const changed = renameWorkflowNode(doc, selected, nextId);
    if (changed === doc) return;
    const [nextNodes, nextEdges] = toFlow(changed);
    setNodes(nextNodes.map((node) => ({ ...node, selected: node.id === nextId })));
    setEdges(nextEdges);
    setSelected(nextId);
    markDirty();
  };

  /** Add a skill to a node, unless it is already attached. */
  const addSkill = (nodeId: string, skillId: string) => {
    setNodes((items) => items.map((item) => {
      if (item.id !== nodeId) return item;
      const skillIds = item.data.skillIds ?? [];
      if (skillIds.includes(skillId)) return item;
      return { ...item, data: { ...item.data, skillIds: [...skillIds, skillId] } };
    }));
    markDirty();
  };

  /** A node type that may appear only once per workflow. */
  const isDuplicateSingleton = useCallback((type: string) => ['start', 'end'].includes(type) && nodes.some((node) => node.type === type), [nodes]);

  /** Insert a workflow node from a library entry at a canvas position. The in-memory provenance marker rides along. */
  const insertNode = useCallback((entry: LibraryEntry & { source?: CommunitySource }, position: { x: number; y: number }) => {
    if (!meta) return notify('Add a workflow first', 'info');
    if (isDuplicateSingleton(entry.type)) return notify(`This workflow already has a ${entry.type} node`, 'info');
    const source = communitySourceOf(entry);
    const obstacles = nodesRef.current.map((node) => ({ position: node.position, size: flowSize(node) }));
    const resolvedPosition = getInterfacePreferences().preventNodeCollision
      ? resolveCollision(position, NEW_NODE_SIZE, obstacles, 8)
      : position;
    setNodes((items) => [...items.map((node) => ({ ...node, selected: false })), { id: entry.id, type: entry.type, data: nodeData(entry, source), position: resolvedPosition, selected: true }]);
    setSelected(entry.id);
    markDirty();
  }, [meta, isDuplicateSingleton, notify, setNodes, markDirty]);

  /** Replace the data of an existing node, keeping its position and id. A re-validated entry drops the
   *  in-memory provenance marker, so the existing marker is kept when the refreshed entry has none. */
  const replaceNode = (nodeId: string, entry: LibraryEntry & { source?: CommunitySource }) => {
    setNodes((items) => items.map((node) => {
      if (node.id !== nodeId) return node;
      const source = communitySourceOf(entry) ?? node.data.source;
      return { ...node, data: nodeData(entry, source) };
    }));
    markDirty();
  };

  /** Whether this workflow is still the one on the canvas (an async result may belong to another). */
  const isCurrent = useCallback((workflowId: string) => currentId.current === workflowId, []);

  /** Remember where this workflow was scrolled to, so returning to it keeps its view. */
  const rememberViewport = useCallback((viewport: Viewport) => {
    if (currentId.current) viewports.current.remember(currentId.current, viewport);
  }, []);

  /** A viewport point on the canvas, or the middle of the canvas when no point is given. */
  const canvasPosition = (point?: { x: number; y: number }) => {
    if (point) return rf.screenToFlowPosition(point);
    const bounds = window.document.querySelector('.canvas')!.getBoundingClientRect();
    return rf.screenToFlowPosition({ x: bounds.x + bounds.width / 2 - 110, y: bounds.y + bounds.height / 2 - 50 });
  };

  // The ReactFlow instance's identity changes per render, but its methods read the store at call time.
  const rfRef = useRef(rf);
  rfRef.current = rf;
  const removeNode = useCallback((nodeId: string) => void rfRef.current.deleteElements({ nodes: [{ id: nodeId }] }), []);
  const removeEdge = useCallback((edgeId: string) => void rfRef.current.deleteElements({ edges: [{ id: edgeId }] }), []);

  const onNodesChange = useCallback((changes: NodeChangeset<FNode>) => {
    if (changes.toArray().every((change) => change.type === 'dimensions')) {
      // Measurement callbacks run during layout; defer state writes to avoid another resize delivery in the same frame.
      const workflowId = currentId.current;
      requestAnimationFrame(() => { if (currentId.current === workflowId) changeNodes(changes); });
    } else changeNodes(changes);
    for (const change of changes.toArray()) {
      if (change.type === 'select') setSelected((id) => change.selected ? change.id : id === change.id ? null : id);
      if (change.type === 'remove') setSelected((id) => id === change.id ? null : id);
      if (change.type === 'remove' || change.type === 'add' || change.type === 'position' && change.dragging === false) markDirty();
    }
  }, [changeNodes, markDirty]);

  const onEdgesChange = useCallback((changes: EdgeChangeset<Edge>) => {
    changeEdges(changes);
    if (changes.toArray().some((change) => change.type === 'add' || change.type === 'remove')) markDirty();
  }, [changeEdges, markDirty]);

  /** Drag end with collision avoidance on: each dragged node is moved to its nearest clear spot.
   *  The callback's nodes carry the final dragged positions; the ref still lags one render. */
  const onNodeDragStop = useCallback((_event: MouseEvent | TouchEvent, _node: FNode, dragged: FNode[]) => {
    if (!getInterfacePreferences().preventNodeCollision || dragged.length === 0) return;
    const finalPositions = new Map(dragged.map((node) => [node.id, node.position]));
    const all = nodesRef.current.map((node) => ({ id: node.id, position: finalPositions.get(node.id) ?? node.position, size: flowSize(node) }));
    const moved = resolveDragCollisions(dragged.map((node) => ({ id: node.id, position: node.position, size: flowSize(node) })), all);
    if (Object.keys(moved).length === 0) return;
    setNodes((items) => items.map((node) => (moved[node.id] ? { ...node, position: moved[node.id] } : node)));
    markDirty();
  }, [setNodes, markDirty]);

  /** Connect two nodes, detecting a loop when the target already reaches the source. */
  const onConnect = useCallback((connection: Connection) => {
    const seen = new Set([connection.target]);
    const stack = [connection.target];
    while (stack.length) {
      const current = stack.pop()!;
      for (const edge of edgesRef.current.filter((item) => !item.data?.loop)) {
        if (edge.source === current && !seen.has(edge.target)) {
          seen.add(edge.target);
          stack.push(edge.target);
        }
      }
    }
    const loop = seen.has(connection.source) ? { maxCycles: 3, onExhausted: 'fail' as const } : undefined;
    // A wire leaves an output port (not an exit): the port name becomes the wire's label, so {{in.<port>}} resolves.
    const handle = connection.sourceHandle ?? undefined;
    const port = handle?.startsWith(PORT_HANDLE) ? handle.slice(PORT_HANDLE.length) : undefined;
    setEdges((items) => addEdge(flowEdge({ ...connection, sourceHandle: port ? undefined : handle, targetPort: port, id: `edge-${newId()}`, loop }, port ? [port] : []), items));
    markDirty();
    if (loop) notify('Loop created', 'info', 'Set its maximum rounds on the connection.');
  }, [setEdges, markDirty, notify]);

  // Stable: the canvas reads this through RunCtx, so a new identity re-renders the whole canvas.
  const setLoopMax = useCallback((id: string, maxCycles: number) => {
    const previous = (edgesRef.current.find((edge) => edge.id === id)?.data as { loop?: Loop } | undefined)?.loop?.maxCycles;
    if (previous !== undefined && previous <= LOOP_COST_WARNING_AT && maxCycles > LOOP_COST_WARNING_AT)
      notify('High loop limit', 'warning', `Loops above ${LOOP_COST_WARNING_AT} rounds may be costly and take a long time.`);
    setEdges((items) => items.map((edge) => edge.id === id ? { ...edge, data: { ...edge.data, loop: { ...(edge.data?.loop as Loop), maxCycles } } } : edge));
    markDirty();
  }, [notify, markDirty]);

  const setLoopExhausted = useCallback((edgeId: string, onExhausted: Loop['onExhausted']) => {
    setEdges((items) => items.map((edge) => edge.id === edgeId ? { ...edge, data: { ...edge.data, loop: { ...(edge.data?.loop as Loop), onExhausted } } } : edge));
    markDirty();
  }, [markDirty]);

  return {
    meta, setMeta, nodes, edges, persistWithMeta, selected, setSelected, dirty, markDirty, issues, setIssues,
    initialViewport, document, currentProject, persist, open, validate, isCurrent, rememberViewport, canvasPosition,
    updateNode, renameSelected, addSkill, isDuplicateSingleton, insertNode, replaceNode, removeNode, removeEdge,
    onNodesChange, onEdgesChange, onConnect, onNodeDragStop, setLoopMax, setLoopExhausted,
    selectedNode: nodes.find((node) => node.id === selected),
    selectedEdge: edges.find((edge) => edge.selected),
    defaultProvider: meta?.settings.provider || firstEnabledProvider(providers) || '',
  };
}
