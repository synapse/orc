import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { activeFadeEdges, type FadeEdge, type FadeEdgeSet } from '@/utils/scroll-fade.ts';

const VERTICAL_EDGES = new Set<FadeEdge>(['top', 'bottom']);

const SCROLL_VIEWPORT_SELECTOR = '[data-slot="scroll-area-viewport"]';

interface ScrollFadeProps {
  children: ReactNode;
  className?: string;
  /** Edges to fade, all on one axis (see FadeEdgeSet). */
  edges?: FadeEdgeSet;
  /** CSS color the fade gradient runs from/to; pass the owning pane's background token. */
  fadeFrom?: string;
}

const OVERLAY_CLASS: Record<FadeEdge, string> = {
  bottom: 'inset-x-0 bottom-0 h-8',
  top: 'inset-x-0 top-0 h-8',
  right: 'inset-y-0 right-0 w-8',
  left: 'inset-y-0 left-0 w-8',
};

const OVERLAY_GRADIENT: Record<FadeEdge, string> = {
  bottom: 'to top',
  top: 'to bottom',
  right: 'to left',
  left: 'to right',
};

/**
 * Fade masks for a scrollable or clipped region — the shadcn scroll-fade pattern. Fade edges
 * appear only while the region actually overflows, and each hides itself when the user pins
 * the scroller to that edge. Pointer events pass through the fade overlays.
 */
export function ScrollFade({ children, className, edges = ['bottom'], fadeFrom = 'var(--background)' }: ScrollFadeProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState<FadeEdge[]>([]);

  // No dependency array: edges is a fresh array every render, so re-measure on each render
  // and let the cleanup remove the old listeners. Harmless because measure() bails out
  // without setState when the active edges are unchanged.
  useLayoutEffect(() => {
    const wrap = ref.current;
    if (!wrap) return;
    const target = (wrap.querySelector(SCROLL_VIEWPORT_SELECTOR) as HTMLElement | null) ?? (wrap.firstElementChild as HTMLElement | null);
    if (!target) return;

    const watched: FadeEdge[] = edges; // single-axis set, widened only for reading
    const vertical = watched.some((edge) => VERTICAL_EDGES.has(edge));
    const measure = () => {
      const next = activeFadeEdges({
        scrollSize: vertical ? target.scrollHeight : target.scrollWidth,
        clientSize: vertical ? target.clientHeight : target.clientWidth,
        offset: vertical ? target.scrollTop : target.scrollLeft,
        edges,
      });
      setActive((prev) => (prev.join(',') === next.join(',') ? prev : next));
    };

    measure();
    target.addEventListener('scroll', measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(target);
    if (target.firstElementChild) ro.observe(target.firstElementChild);
    window.addEventListener('resize', measure);
    return () => {
      target.removeEventListener('scroll', measure);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  });

  return (
    <div ref={ref} data-testid="scroll-fade" className={cn('relative', className)}>
      {children}
      {active.map((edge) => (
        <div
          key={edge}
          aria-hidden="true"
          data-slot="scroll-fade-edge"
          data-edge={edge}
          className={cn('pointer-events-none absolute z-10', OVERLAY_CLASS[edge])}
          style={{ background: `linear-gradient(${OVERLAY_GRADIENT[edge]}, ${fadeFrom}, transparent)` }}
        />
      ))}
    </div>
  );
}
