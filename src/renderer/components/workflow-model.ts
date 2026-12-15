import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type { LibraryEntry } from '../../core/library.ts';
import type { CommunitySource } from '../../core/community.ts';
import { EXHAUSTED_EXIT, type NodeColor, type NodeRun, type NodeStatus, type NodeType, type Workflow } from '../../core/schema.ts';

// `source` is the in-memory community provenance marker — never persisted (toDoc drops it).
export type Data = { skillIds?: string[]; name: string; description?: string; config: any; ui?: { icon?: string; color?: NodeColor }; source?: CommunitySource };
export type FNode = Node<Data, NodeType>;
export type Meta = Omit<Workflow, 'nodes' | 'edges'>;
export type Loop = { maxCycles: number; onExhausted: 'fail' | 'continue' | 'exit' };

export const STATUS: Record<NodeStatus, { icon: string; label: string }> = {
  pending: { icon: '○', label: 'Pending' },
  running: { icon: '◐', label: 'Running' },
  succeeded: { icon: '✓', label: 'Succeeded' },
  failed: { icon: '✕', label: 'Failed' },
  skipped: { icon: '↷', label: 'Skipped' },
  cancelled: { icon: '⊘', label: 'Cancelled' },
};

export const TYPE_LABEL: Record<NodeType, string> = {
  start: 'Start',
  end: 'End',
  agent: 'Agent',
  review: 'Review',
  script: 'Script',
  code: 'Code',
  router: 'Router',
  condition: 'Condition',
  foreach: 'For each',
  loop: 'Loop',
  parallel: 'Parallel',
  serial: 'Serial',
  merge: 'Merge',
  vote: 'Best of N',
  approval: 'Approval',
  plan: 'Plan review',
  subworkflow: 'Sub-workflow',
  text: 'Text',
  notify: 'Notify',
  redact: 'Redact',
  validate: 'Validate',
  compare: 'Compare',
  assert: 'Assert',
  discover: 'Discover',
  'quality-gate': 'Design Quality Gate',
  http: 'HTTP request',
  wait: 'Wait',
  'file-read': 'File read',
  'file-write': 'File write',
  git: 'Git',
  json: 'JSON extract',
  filter: 'Filter',
  replace: 'Replace',
  variable: 'Variable',
};

export const KIND: Record<NodeType, string> = {
  start: '▶',
  end: '■',
  agent: '✦',
  review: '⚖',
  script: '›_',
  code: 'file-code',
  router: 'split',
  condition: 'git-branch',
  foreach: 'repeat',
  loop: 'refresh-cw',
  parallel: 'git-fork',
  serial: 'route',
  merge: 'merge',
  vote: 'trophy',
  approval: 'user-check',
  plan: 'list-checks',
  subworkflow: 'workflow',
  text: 'type',
  notify: 'bell',
  redact: 'shield-check',
  validate: 'target',
  compare: 'scale',
  assert: 'list-checks',
  discover: 'file-search',
  'quality-gate': 'shield-check',
  http: 'globe',
  wait: 'clock',
  'file-read': 'file-text',
  'file-write': 'download',
  git: 'git-branch',
  json: 'braces',
  filter: 'list-filter',
  replace: 'shuffle',
  variable: 'database',
};

/** Short id for a new node, edge, or workflow. */
export const newId = () => crypto.randomUUID().slice(0, 8);

/** React Flow handle id of a node's output port. Dragging from it labels the new wire with that port. */
export const PORT_HANDLE = 'port:';
/** Port names a node publishes. Mirrors outputPortsOf in core/graph.ts: agent templates, else a script's printed names. */
export const nodeOutputPorts = (config: unknown): string[] => {
  if (!config || typeof config !== 'object') return [];
  const ports = config as { outputPorts?: Record<string, string>; outputs?: string[] };
  return 'outputPorts' in ports ? Object.keys(ports.outputPorts ?? {}) : 'outputs' in ports ? ports.outputs ?? [] : [];
};
export const portHandles = (config: unknown) =>
  nodeOutputPorts(config).map((port) => `${PORT_HANDLE}${port}`);

// ---------- document <-> canvas ----------

export const toFlow = (workflow: Workflow): [FNode[], Edge[]] => {
  const ports = new Map(workflow.nodes.map((node) => [node.id, nodeOutputPorts(node.config)]));
  return [
    workflow.nodes.map((node) => ({ id: node.id, type: node.type, position: node.position, data: { skillIds: node.skillIds, name: node.name, description: node.description, config: node.config, ui: node.ui } })),
    workflow.edges.map((edge) => flowEdge(edge, ports.get(edge.source))),
  ];
};

/** Exits show their name on the edge; positive/negative ones are coloured like a Review's good/bad. */
export const exitTone = (handle?: string | null): 'good' | 'bad' | 'warn' | 'route' | undefined => !handle ? undefined
  : ['good', 'pass', 'true', 'approve', 'done', 'valid', 'match'].includes(handle) ? 'good'
  : ['bad', 'fail', 'false', 'reject', 'error', 'invalid', 'mismatch'].includes(handle) ? 'bad'
  : handle === EXHAUSTED_EXIT ? 'warn'
  : 'route';

/**
 * A wire is labelled by its exit or by its port. The document keeps only the label (`sourceHandle` is reserved for
 * exits); on the canvas a port wire also leaves that port's socket, so the dot it was dragged from is the one in use.
 */
export const flowEdge = (edge: { id: string; source: string; target: string; sourceHandle?: string | null; targetPort?: string | null; loop?: Loop }, sourcePorts: readonly string[] = []): Edge => {
  const tone = exitTone(edge.sourceHandle);
  const port = edge.targetPort ?? undefined;
  const anchor = edge.sourceHandle ?? (port && sourcePorts.includes(port) ? `${PORT_HANDLE}${port}` : undefined);
  return {
    id: edge.id,
    type: 'orc',
    source: edge.source,
    target: edge.target,
    sourceHandle: anchor ?? undefined,
    data: { ...(edge.loop ? { loop: edge.loop } : {}), ...(port ? { targetPort: port } : {}) },
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: tone === 'good' ? 'var(--success)' : tone === 'bad' ? 'var(--destructive)' : tone === 'warn' ? 'var(--warning)' : 'var(--edge)' },
    ...(edge.sourceHandle || port ? { label: edge.sourceHandle ?? port } : {}),
    ...(tone || edge.loop || port ? { className: [tone && `edge-${tone}`, edge.loop && 'edge-loop', port && 'edge-port'].filter(Boolean).join(' ') } : {}),
  };
};

const clean = (config: any) => ({
  ...config,
  ...(Array.isArray(config?.args) ? { args: config.args.filter((arg: string) => arg !== '') } : {}),
  ...(Array.isArray(config?.routes) ? { routes: config.routes.map((route: string) => route.trim()).filter(Boolean) } : {}),
});

export const toDoc = (meta: Meta, nodes: FNode[], edges: Edge[]) => ({
  ...meta,
  nodes: nodes.map((node) => ({
    id: node.id,
    type: node.type,
    skillIds: node.data.skillIds ?? [],
    name: node.data.name,
    description: node.data.description,
    position: node.position,
    config: clean(node.data.config),
    ...(node.data.ui ? { ui: node.data.ui } : {}),
  })),
  edges: edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    // A port socket is a canvas anchor: the document keeps the wire's label, never the derived handle.
    sourceHandle: edge.sourceHandle?.startsWith(PORT_HANDLE) ? undefined : edge.sourceHandle ?? undefined,
    targetPort: (edge.data as { targetPort?: string } | undefined)?.targetPort,
    loop: (edge.data as { loop?: Loop } | undefined)?.loop,
  })),
});

/** Runs saved before the approval payload existed stored only the message. */
export const approvalWaiting = (nodeRun: NodeRun): NonNullable<NodeRun['waiting']> | undefined => {
  const waiting = nodeRun.waiting as NonNullable<NodeRun['waiting']> | string | undefined;
  if (typeof waiting === 'string') return { message: waiting, text: waiting };
  if (waiting?.kind === 'stopped') return undefined; // F1: a stopped node is not an approval; the UI offers "Start again" instead
  return waiting;
};

/** A canvas node as the node editor and inspector expect it. The in-memory provenance marker rides along so duplicates stay community-marked. */
export const nodeEntry = (node: FNode): LibraryEntry & { source?: CommunitySource } => ({
  id: node.id,
  name: node.data.name || node.id,
  type: node.type!,
  icon: node.data.ui?.icon || 'bot',
  color: node.data.ui?.color || 'slate',
  description: node.data.description ?? '',
  skillIds: node.data.skillIds ?? [],
  config: node.data.config,
  builtin: false,
  ...(node.data.source ? { source: node.data.source } : {}),
});
