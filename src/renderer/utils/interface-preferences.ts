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
