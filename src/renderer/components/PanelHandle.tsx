import React, { useEffect, useRef, useState } from 'react';
import type { TrackedPanel } from '../hooks/usePanelLayout.ts';
import { ResizableHandle } from './ui/resizable.tsx';

// +1 = the panel before the handle grows (handle moves right, or moves down).
const VERTICAL_SIGN: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
const HORIZONTAL_SIGN: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };

/**
 * Resize handle with app-level keyboard steps. react-resizable-panels' own keyboardResizeBy
 * prop is never re-read after mount (v2 committed-values bug), so arrow keys are intercepted
 * here (capture phase, before the library's own handler) and driven through
 * group.setLayout in exact pixel steps. Pointer drags stay native.
 *
 * Semantics follow the ARIA window-splitter pattern: moving the handle right (or up) grows the
 * panel before it; moving left (or down) grows the panel after it. Home/End jump the tracked
 * panel to its stored pixel bounds — the pane owns those bounds, so a resize never restates them.
 */
export function PanelHandle({ pane, vertical = false, homePanel, step = 20, ...props }: {
  pane: TrackedPanel; vertical?: boolean;
  homePanel: 'first' | 'second'; step?: number;
} & { 'aria-label': string } & Omit<React.ComponentProps<typeof ResizableHandle>, 'onDragging'>) {
  const { groupRef, size, min: homeMin, max: homeMax, setDragging } = pane;
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const handler = useRef<((event: KeyboardEvent) => void) | null>(null);
  handler.current = (event) => {
    const key = event.key;
    const sign = (vertical ? VERTICAL_SIGN : HORIZONTAL_SIGN)[key] ?? 0;
    if (!sign && key !== 'Home' && key !== 'End') return;
    event.preventDefault();
    event.stopPropagation();
    const group = groupRef.current;
    if (!group) return;
    // Measure the live group so pixel steps are exact regardless of prior state updates.
    const groupEl = node?.closest('[data-panel-group]') as HTMLElement | null;
    const live = groupEl?.getBoundingClientRect()[vertical ? 'height' : 'width'] ?? size;
    if (live <= 0) return;
    const layout = group.getLayout();
    if (layout.length < 2) return;
    const next = [...layout];
    if (key === 'Home' || key === 'End') {
      // A group only accepts a layout that adds up to 100%, so the tracked panel takes the target
      // size and the others share what is left, in proportion to their current widths.
      const target = homePanel === 'first' ? 0 : 1;
      const homeBound = key === 'Home' ? homeMin : homeMax;
      const percent = Math.max(0, Math.min(100, (homeBound / live) * 100));
      const rest = layout.reduce((sum, value, index) => index === target ? sum : sum + value, 0);
      next[target] = percent;
      for (let index = 0; index < next.length; index++) {
        if (index === target) continue;
        next[index] = rest > 0 ? (layout[index] / rest) * (100 - percent) : (100 - percent) / (next.length - 1);
      }
    } else {
      const deltaPct = (sign / live) * step * 100;
      next[0] = layout[0] + deltaPct;
      next[1] = layout[1] - deltaPct;
    }
    group.setLayout(next);
  };
  useEffect(() => {
    if (!node) return;
    const listener = (event: KeyboardEvent) => handler.current?.(event);
    node.addEventListener('keydown', listener, true);
    return () => node.removeEventListener('keydown', listener, true);
  }, [node]);
  return <div className="contents" ref={setNode}><ResizableHandle {...props} onDragging={setDragging} /></div>;
}
