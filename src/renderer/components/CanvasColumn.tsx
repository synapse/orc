import type { ReactNode, RefCallback, RefObject } from 'react';
import type { ImperativePanelHandle } from 'react-resizable-panels';
import type { TrackedPanel } from '../hooks/usePanelLayout.ts';
import { pxToPct } from '../utils/panels.ts';
import { PanelHandle } from './PanelHandle.tsx';
import { ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';

export function CanvasColumn({ attachColumn, activityPane, columnHeight, collapsedRef, activityHandle, canvas, activity, onActivityCollapse, onActivityExpand }: {
  attachColumn: RefCallback<HTMLElement>;
  activityPane: TrackedPanel;
  columnHeight: number;
  collapsedRef: RefObject<boolean>;
  activityHandle: RefObject<ImperativePanelHandle | null>;
  canvas: ReactNode;
  activity: ReactNode;
  onActivityCollapse: () => void;
  onActivityExpand: () => void;
}) {
  return (
    <div ref={attachColumn} className="canvas-column flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
      <ResizablePanelGroup
        ref={activityPane.groupRef}
        direction="vertical"
        id="orc-activity"
        className="min-h-0 min-w-0 flex-1"
        onLayout={(layout) => {
          // Layout percentages are relative to the group's own box. The column's measured state can
          // lag a window resize (ResizeObserver timing), and converting with that stale height
          // persists a wrong px — measure the live group instead, the same basis PanelHandle
          // keyboard steps use.
          const live = document.getElementById('orc-activity')?.getBoundingClientRect().height ?? columnHeight;
          activityPane.track(layout[1], live, !collapsedRef.current);
        }}
      >
        <ResizablePanel id="orc-canvas" minSize={Math.max(4, pxToPct(80, columnHeight) || 10)}>
          {canvas}
        </ResizablePanel>
        <PanelHandle aria-label="Resize activity panel" data-testid="activity-resize" pane={activityPane} vertical homePanel="second" />
        <ResizablePanel
          ref={activityHandle}
          id="orc-activity-panel"
          collapsible
          collapsedSize={Math.min(99, pxToPct(40, columnHeight) || 5)}
          minSize={Math.min(98, pxToPct(activityPane.min, columnHeight) || 17)}
          maxSize={Math.min(60, pxToPct(activityPane.max, columnHeight) || 55)}
          defaultSize={pxToPct(activityPane.size, columnHeight) || 28}
          onCollapse={onActivityCollapse}
          onExpand={onActivityExpand}
        >
          {activity}
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
