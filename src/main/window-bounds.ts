/** Pure geometry helper for window-state restore; no Electron import so tests can exercise it. */
export interface Rect { x: number; y: number; width: number; height: number }

/** True when a rectangle overlaps a work area (non-empty intersection). */
export function isVisibleOn(rect: Rect, workArea: Rect): boolean {
  const overlapX = Math.min(rect.x + rect.width, workArea.x + workArea.width) - Math.max(rect.x, workArea.x);
  const overlapY = Math.min(rect.y + rect.height, workArea.y + workArea.height) - Math.max(rect.y, workArea.y);
  return overlapX > 0 && overlapY > 0;
}