import { getBezierPath, getSmoothStepPath, getStraightPath, Position } from '@xyflow/react';
import type { InterfaceEdgeType } from '../../core/preferences.ts';

type Connection = {
  sourceX: number; sourceY: number; targetX: number; targetY: number;
  sourcePosition?: Position; targetPosition?: Position; loop?: boolean; top?: number;
};

/** Every edge follows the chosen edge type; only loops take a clear top lane. */
export function getConnectionPath({ loop, top, ...connection }: Connection, edgeType: InterfaceEdgeType = 'smoothstep'): [string, number, number] {
  const { sourceX, sourceY, targetX, targetY } = connection;
  if (!loop) {
    const base = { sourcePosition: Position.Right, targetPosition: Position.Left, ...connection };
    // The path helpers return [path, labelX, labelY, offsetX, offsetY]; edges only need the first three.
    if (edgeType === 'default') {
      const [path, labelX, labelY] = getBezierPath(base);
      return [path, labelX, labelY];
    }
    if (edgeType === 'straight') {
      const [path, labelX, labelY] = getStraightPath(connection);
      return [path, labelX, labelY];
    }
    const borderRadius = edgeType === 'step' ? 0 : 12;
    const [path, labelX, labelY] = getSmoothStepPath({ ...base, borderRadius, offset: 28 });
    return [path, labelX, labelY];
  }
  const laneY = Math.min(top ?? Infinity, sourceY, targetY) - 72 - Math.min(160, Math.abs(sourceX - targetX) * .12);
  const points = [[sourceX, sourceY], [sourceX + 48, sourceY], [sourceX + 48, laneY], [targetX - 48, laneY], [targetX - 48, targetY], [targetX, targetY]]
    .filter((point, index, all) => !index || point[0] !== all[index - 1][0] || point[1] !== all[index - 1][1]);
  let path = `M${sourceX} ${sourceY}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [previous, corner, next] = [points[i - 1], points[i], points[i + 1]];
    const before = Math.hypot(corner[0] - previous[0], corner[1] - previous[1]);
    const after = Math.hypot(next[0] - corner[0], next[1] - corner[1]);
    const radius = Math.min(12, before / 2, after / 2);
    const approach = corner.map((value, axis) => value + (previous[axis] - value) * radius / before);
    const leave = corner.map((value, axis) => value + (next[axis] - value) * radius / after);
    path += `L${approach.join(' ')}Q${corner.join(' ')} ${leave.join(' ')}`;
  }
  return [`${path}L${targetX} ${targetY}`, (sourceX + targetX) / 2, laneY];
}
