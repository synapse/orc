import { getSmoothStepPath, Position } from '@xyflow/react';

type Connection = {
  sourceX: number; sourceY: number; targetX: number; targetY: number;
  sourcePosition?: Position; targetPosition?: Position; loop?: boolean; top?: number;
};

/** Rounded orthogonal legs, with a clear top lane for loops and backward connections. */
export function getConnectionPath({ loop, top, ...connection }: Connection): [string, number, number] {
  const { sourceX, sourceY, targetX, targetY } = connection;
  if (!loop && (targetX > sourceX || Math.abs(targetY - sourceY) >= 120)) {
    const [path, x, y] = getSmoothStepPath({ sourcePosition: Position.Right, targetPosition: Position.Left, ...connection, borderRadius: 12, offset: 28 });
    return [path, x, y];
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
