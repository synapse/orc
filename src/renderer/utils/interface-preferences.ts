import { ConnectionLineType } from '@xyflow/react';
import type { InterfaceEdgeType } from '../../core/preferences.ts';
import type { NodeStatus } from '../../core/schema.ts';

export function isLatestCall(current: number, latest: number): boolean {
  return current === latest;
}

const CONNECTION_LINE_TYPES: Record<InterfaceEdgeType, ConnectionLineType> = {
  default: ConnectionLineType.Bezier,
  straight: ConnectionLineType.Straight,
  step: ConnectionLineType.Step,
  smoothstep: ConnectionLineType.SmoothStep,
};

export function connectionLineTypeFor(edgeType: InterfaceEdgeType): ConnectionLineType {
  return CONNECTION_LINE_TYPES[edgeType];
}

const RAN_STATUSES: NodeStatus[] = ['succeeded', 'failed', 'skipped', 'cancelled'];

export function shouldAnimateEdge(
  edge: { source: string; target: string; data?: { loop?: unknown } },
  runNodes: Record<string, { status: NodeStatus } | undefined>,
  enabled: boolean,
): boolean {
  if (!enabled || edge.data?.loop) return false;
  if (runNodes[edge.target]?.status !== 'running') return false;
  const sourceStatus = runNodes[edge.source]?.status;
  return sourceStatus !== undefined && RAN_STATUSES.includes(sourceStatus);
}

/** The first node in canvas order whose run state is running, if any. */
export function runningNodeId(
  nodes: readonly { id: string }[],
  runNodes: Record<string, { status: NodeStatus } | undefined>,
): string | undefined {
  return nodes.find((node) => runNodes[node.id]?.status === 'running')?.id;
}

/**
 * Identity of one running turn of a node. A loop rewind pushes the previous round into
 * `history`, so the key advances each loop round; an internal retry only bumps `attempt`,
 * leaving the key unchanged, as does a stop/start-again of the same turn.
 */
export function runningTurnKey(runId: string, nodeId: string, historyLength: number): string {
  return `${runId}/${nodeId}/${historyLength}`;
}

export interface RunningFocusState {
  /** The last observed workflow/run identity; a change seeds (or re-seeds) the turn memory. */
  seedKey: string | null;
  /** Turn keys already focused, or deliberately treated as seen while the preference was off. */
  focused: ReadonlySet<string>;
  /** Newly running turns still waiting their turn when several start in one observation. */
  pending: readonly { key: string; nodeId: string }[];
}

export function createRunningFocusState(): RunningFocusState {
  return { seedKey: null, focused: new Set(), pending: [] };
}

export interface RunningFocusObservation {
  workflowId: string;
  runId: string | null;
  /** Canvas order; the first running node that is not yet focused wins. */
  nodes: readonly { id: string }[];
  runNodes: Record<string, { status: NodeStatus; history?: readonly unknown[] } | undefined>;
  enabled: boolean;
}

/**
 * Advance the follow-running-node tracker by one observation and return the node to focus, if any.
 *
 * A turn is identified by `runningTurnKey`, so a loop rewind (history grows) is a new turn while
 * an attempt retry or a stop/start-again stays the same one. Turns are remembered by key rather
 * than by the single first running node, so parallel branches that both enter running in the same
 * snapshot queue up instead of the later branch being masked. Seeding — the first observation,
 * switching workflow, or switching to another run — treats already-running turns as seen. A run
 * appearing after the no-run seed is a fresh start instead, so its first running turn is focused.
 * Turns that run while the preference is off are also marked seen, so enabling it mid-run never
 * jumps the viewport.
 */
export function observeRunningFocus(
  state: RunningFocusState,
  { workflowId, runId, nodes, runNodes, enabled }: RunningFocusObservation,
): { state: RunningFocusState; focusNodeId?: string } {
  let seedKey = state.seedKey;
  let focused = state.focused;
  let pending = state.pending;

  const nextSeedKey = `${workflowId}\0${runId ?? ''}`;
  if (seedKey !== nextSeedKey) {
    const previousRunId = seedKey === null ? undefined : seedKey.slice(seedKey.indexOf('\0') + 1);
    seedKey = nextSeedKey;
    focused = new Set();
    pending = [];
    if (previousRunId !== '' || !runId) {
      // Seeding never jumps the viewport: whatever is running already counts as seen.
      const seeded = new Set<string>();
      for (const node of nodes) {
        const run = runNodes[node.id];
        if (run?.status === 'running') seeded.add(runningTurnKey(runId ?? '', node.id, run.history?.length ?? 0));
      }
      return { state: { seedKey, focused: seeded, pending: [] } };
    }
  }

  const running: { key: string; nodeId: string }[] = [];
  for (const node of nodes) {
    const run = runNodes[node.id];
    if (run?.status !== 'running') continue;
    running.push({ key: runningTurnKey(runId ?? '', node.id, run.history?.length ?? 0), nodeId: node.id });
  }
  const active = new Set(running.map((turn) => turn.key));
  pending = pending.filter((turn) => active.has(turn.key));

  const queued = new Set(pending.map((turn) => turn.key));
  const candidates = running.filter((turn) => !focused.has(turn.key) && !queued.has(turn.key));
  if (!enabled) {
    // Turns that run while the preference is off count as seen, so enabling it mid-run never jumps.
    focused = new Set([...focused, ...candidates.map((turn) => turn.key), ...pending.map((turn) => turn.key)]);
    return { state: { seedKey, focused, pending: [] } };
  }

  pending = [...pending, ...candidates];
  const [next, ...rest] = pending;
  if (!next) return { state: { seedKey, focused, pending } };
  return {
    state: { seedKey, focused: new Set([...focused, next.key]), pending: rest },
    focusNodeId: next.nodeId,
  };
}

export interface FlowRect { id: string; position: Point; size: Size }

/**
 * Resolve overlaps introduced by dragging: each dragged node moves to its nearest clear spot
 * (same rings as resolveCollision), one at a time against everything else, so two dragged nodes
 * cannot land on each other. Returns only the nodes whose position actually changed.
 */
export function resolveDragCollisions(dragged: FlowRect[], all: FlowRect[], gap = 8): Record<string, Point> {
  const moved: Record<string, Point> = {};
  let obstacles = all;
  for (const node of dragged) {
    const position = resolveCollision(node.position, node.size, obstacles.filter((other) => other.id !== node.id), gap);
    if (position.x !== node.position.x || position.y !== node.position.y) moved[node.id] = position;
    obstacles = obstacles.map((other) => (other.id === node.id ? { ...other, position } : other));
  }
  return moved;
}

type Point = { x: number; y: number };
type Size = { width: number; height: number };

/**
 * First free position in uncapped Chebyshev rings around the candidate.
 * A position is free when the candidate rect expanded by `gap` does not
 * strictly overlap any obstacle rect; rects exactly `gap` apart are free.
 * Row-major order (dy outer, dx inner); deterministic for identical inputs.
 */
export function resolveCollision(
  candidate: Point,
  candidateSize: Size,
  obstacles: { position: Point; size: Size }[],
  gap = 8,
): Point {
  const step = gap > 0 ? gap : 1;
  const isFree = (x: number, y: number) => !obstacles.some((obstacle) =>
    x - gap < obstacle.position.x + obstacle.size.width &&
    x + candidateSize.width + gap > obstacle.position.x &&
    y - gap < obstacle.position.y + obstacle.size.height &&
    y + candidateSize.height + gap > obstacle.position.y);
  if (isFree(candidate.x, candidate.y)) return { ...candidate };
  for (let ring = 1; ; ring++) {
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const position = { x: candidate.x + dx * step, y: candidate.y + dy * step };
        if (isFree(position.x, position.y)) return position;
      }
    }
  }
}
