import type { Viewport } from '@xyflow/react';

/**
 * Per-workflow canvas viewport memory.
 *
 * Kept in memory only, for the life of the renderer session. The entry for a
 * workflow is written when that workflow is left (or every time its canvas
 * moves), so returning to it restores exactly where it was.
 */
export interface CanvasViewportMemory {
  /** The viewport remembered for a workflow, or undefined when it was never visited. */
  get(id: string): Viewport | undefined;
  /** Remember a viewport for a workflow. Overwrites any viewport remembered earlier. */
  remember(id: string, viewport: Viewport): void;
}

const copyViewport = (viewport: Viewport): Viewport => ({
  x: viewport.x,
  y: viewport.y,
  zoom: viewport.zoom,
});

export function createCanvasViewportMemory(): CanvasViewportMemory {
  const viewports = new Map<string, Viewport>();
  return {
    get(id) {
      const viewport = viewports.get(id);
      return viewport ? copyViewport(viewport) : undefined;
    },

    remember(id, viewport) {
      viewports.set(id, copyViewport(viewport));
    },
  };
}
