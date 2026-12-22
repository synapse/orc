import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from '../Icon.tsx';
import { cn } from '@/lib/utils';
import {
  onJump,
  onUserScroll,
  showJumpButton,
  withAnchor,
  type FollowState,
  type ReadingAnchor,
} from '../../utils/tail-follow.ts';

const VIEWPORT_SELECTOR = '[data-slot="scroll-area-viewport"]';
const SCROLLBAR_SELECTOR = '[data-slot="scroll-area-scrollbar"]';
const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ']);
/** A gesture that produces no scroll (wheel at the top) must not leave the flag armed, or a
 * later programmatic write would be misread as user-origin. */
const GESTURE_EXPIRY_MS = 250;

interface TranscriptViewportProps {
  state: FollowState;
  onStateChange: (next: FollowState) => void;
  ariaLabel: string;
  children: ReactNode;
  className?: string;
  /** Records exist past the rendered window even though they are not in the DOM. */
  hasContentAfter?: boolean;
}

/**
 * The one scroll owner for transcript views. Following snaps to the tail in a layout
 * effect (and on ResizeObserver layout changes) with at most one snap per frame; pausing
 * is decided only by user-origin gestures, never by programmatic writes or layout shifts.
 * Children mark stable rows with `data-anchor` so a paused view restores its reading
 * position after remount. Anchor lookup matches `dataset.anchor` directly — never a
 * CSS selector built from the key, which cannot represent NUL separators.
 */
export function TranscriptViewport({ state, onStateChange, ariaLabel, children, className, hasContentAfter = false }: TranscriptViewportProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<number | null>(null);
  const programmaticRef = useRef<number | null>(null);
  const gestureRef = useRef(false);
  const gestureTimerRef = useRef<number | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const hasContentAfterRef = useRef(hasContentAfter);
  hasContentAfterRef.current = hasContentAfter;
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const [jumpVisible, setJumpVisible] = useState(false);

  const viewportOf = () => rootRef.current?.querySelector<HTMLElement>(VIEWPORT_SELECTOR) ?? null;

  /** Write scrollTop and record the *clamped* target the browser actually lands on, so the
   * scroll handler can recognise its own write. */
  const writeScrollTop = (element: HTMLElement, target: number) => {
    const clamped = Math.max(0, Math.min(target, Math.max(0, element.scrollHeight - element.clientHeight)));
    programmaticRef.current = clamped;
    element.scrollTop = clamped;
  };

  const snapToTail = (element: HTMLElement) => {
    if (element.clientHeight === 0 || element.scrollHeight === 0) return;
    writeScrollTop(element, element.scrollHeight - element.clientHeight);
  };

  const scheduleSnap = () => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      if (stateRef.current.mode !== 'following' || gestureRef.current) return;
      const element = viewportOf();
      if (element) snapToTail(element);
    });
  };

  const cancelSnap = () => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  };

  const findAnchorRow = (element: HTMLElement, key: string | null): HTMLElement | null => {
    if (!key) return null;
    for (const row of element.querySelectorAll<HTMLElement>('[data-anchor]')) {
      if (!row.hidden && row.dataset.anchor === key) return row;
    }
    return null;
  };

  /** The first anchor actually visible in the viewport (not the first in the document),
   * so the stored key + offset identifies what the reader was looking at. */
  const captureAnchor = (element: HTMLElement): ReadingAnchor => {
    const viewTop = element.getBoundingClientRect().top;
    const viewBottom = viewTop + element.clientHeight;
    for (const row of element.querySelectorAll<HTMLElement>('[data-anchor]')) {
      if (row.hidden) continue;
      const rect = row.getBoundingClientRect();
      if (rect.bottom > viewTop && rect.top < viewBottom) {
        return { key: row.dataset.anchor ?? null, offset: rect.top - viewTop, scrollTop: element.scrollTop };
      }
    }
    const first = element.querySelector<HTMLElement>('[data-anchor]:not([hidden])');
    return {
      key: first?.dataset.anchor ?? null,
      offset: first ? first.getBoundingClientRect().top - viewTop : 0,
      scrollTop: element.scrollTop,
    };
  };

  /** The row's offset from the viewport top, via rects: `offsetTop` measures from the
   * nearest positioned ancestor, and Live anchor rows sit inside a positioned trace
   * item, so only rects match `captureAnchor`'s viewport-relative offset. */
  const rowViewportOffset = (element: HTMLElement, row: HTMLElement) =>
    row.getBoundingClientRect().top - element.getBoundingClientRect().top;

  /** Place the anchor row at its stored viewport offset. `measured` is that offset when the
   * caller has already measured the row, so a ResizeObserver pass does not measure it twice;
   * `null` means measure now. A row that is not rendered falls back to the stored scrollTop. */
  const restoreAnchor = (element: HTMLElement, anchor: ReadingAnchor, measured: number | null = null) => {
    const row = findAnchorRow(element, anchor.key);
    if (row) {
      writeScrollTop(element, (measured ?? rowViewportOffset(element, row)) + element.scrollTop - anchor.offset);
    } else {
      writeScrollTop(element, anchor.scrollTop);
    }
  };

  // Snap (following) or restore the reading anchor (paused) after every content commit.
  useLayoutEffect(() => {
    const element = viewportOf();
    if (!element || element.clientHeight === 0) return;
    if (state.mode === 'following') {
      // A user gesture is in flight; let the scroll it produces set the next state before
      // any automatic follow repositions the viewport.
      if (gestureRef.current) return;
      snapToTail(element);
    } else if (state.anchor) {
      restoreAnchor(element, state.anchor);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [children, state.mode]);

  useEffect(() => {
    const element = viewportOf();
    if (!element) return;
    setViewport(element);
    const observer = new ResizeObserver(() => {
      if (stateRef.current.mode === 'following') {
        scheduleSnap();
      } else if (stateRef.current.anchor) {
        // Layout changed under a paused reader (e.g. a child Collapsible opened or closed
        // itself, so no React commit reached this component). Restore the anchor — never
        // snap to the tail — unless the row is already where the anchor says it should be.
        const anchor = stateRef.current.anchor;
        const row = findAnchorRow(element, anchor.key);
        const offset = row ? rowViewportOffset(element, row) : null;
        const alreadyThere = offset !== null ? Math.abs(offset - anchor.offset) <= 2 : Math.abs(element.scrollTop - anchor.scrollTop) <= 2;
        if (!alreadyThere) restoreAnchor(element, anchor, offset);
      }
      setJumpVisible(showJumpButton(stateRef.current, element.scrollTop, element.scrollHeight, element.clientHeight, hasContentAfterRef.current));
    });
    observer.observe(element);
    const inner = element.firstElementChild;
    if (inner) observer.observe(inner);
    return () => { observer.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    if (gestureTimerRef.current !== null) window.clearTimeout(gestureTimerRef.current);
  }, []);

  useEffect(() => {
    const element = viewport;
    const root = rootRef.current;
    if (!element || !root) return;
    let pointerId: number | null = null;
    const clearGestureTimer = () => {
      if (gestureTimerRef.current !== null) {
        window.clearTimeout(gestureTimerRef.current);
        gestureTimerRef.current = null;
      }
    };
    const expireGesture = () => {
      gestureTimerRef.current = null;
      if (pointerId !== null) return;
      gestureRef.current = false;
      if (stateRef.current.mode === 'following') scheduleSnap();
    };
    const refreshJump = () => {
      setJumpVisible(showJumpButton(stateRef.current, element.scrollTop, element.scrollHeight, element.clientHeight, hasContentAfterRef.current));
    };
    const armGesture = () => {
      gestureRef.current = true;
      cancelSnap();
      clearGestureTimer();
      // A scrollbar drag keeps receiving pointer moves; only lose the gesture on a short
      // idle pause for wheel/key input. Holding or slowly dragging the thumb must not
      // turn the next programmatic scroll into an apparent user gesture.
      if (pointerId === null) gestureTimerRef.current = window.setTimeout(expireGesture, GESTURE_EXPIRY_MS);
    };
    const handleScroll = () => {
      // Recognise our own write first, regardless of whether a user gesture is armed. It must
      // not consume that gesture: the real user scroll may follow in the next event.
      if (programmaticRef.current !== null && Math.abs(element.scrollTop - programmaticRef.current) <= 2) {
        programmaticRef.current = null;
        refreshJump();
        return;
      }
      programmaticRef.current = null;
      const current = stateRef.current;
      // Once paused, any non-programmatic scroll is the reader moving. Updating the anchor
      // here also covers a continuing scrollbar drag after its first gesture was consumed,
      // and momentum/scrollbar input whose original gesture has expired.
      if (current.mode === 'paused') {
        clearGestureTimer();
        gestureRef.current = false;
        cancelSnap();
        const next = onUserScroll(current, element.scrollTop, element.scrollHeight, element.clientHeight);
        onStateChange(next.mode === 'paused' ? withAnchor(next, captureAnchor(element)) : next);
        refreshJump();
        return;
      }
      if (!gestureRef.current) { refreshJump(); return; }
      clearGestureTimer();
      gestureRef.current = false;
      cancelSnap();
      const next = onUserScroll(current, element.scrollTop, element.scrollHeight, element.clientHeight);
      onStateChange(next.mode === 'paused' ? withAnchor(next, captureAnchor(element)) : next);
      if (next.mode === 'following') scheduleSnap();
      refreshJump();
    };
    const handleWheel = (event: WheelEvent) => { if (event.deltaY !== 0) armGesture(); };
    const handleTouchMove = () => { armGesture(); };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) armGesture();
    };
    // The scrollbar is a sibling of the viewport, so the listener must live on the root
    // that contains both — wheel over the thumb and thumb drags otherwise bypass it.
    const handlePointerDown = (event: PointerEvent) => {
      if (pointerId !== null) return;
      if ((event.target as Element).closest(SCROLLBAR_SELECTOR)) {
        pointerId = event.pointerId;
        armGesture();
      }
    };
    const handlePointerMove = (event: PointerEvent) => {
      if (pointerId !== null && event.pointerId === pointerId) armGesture();
    };
    const releasePointer = (event: PointerEvent) => {
      if (pointerId === null || event.pointerId !== pointerId) return;
      pointerId = null;
      if (gestureRef.current) gestureTimerRef.current = window.setTimeout(expireGesture, GESTURE_EXPIRY_MS);
    };
    element.addEventListener('scroll', handleScroll, { passive: true });
    root.addEventListener('wheel', handleWheel, { passive: true });
    root.addEventListener('touchmove', handleTouchMove, { passive: true });
    root.addEventListener('keydown', handleKeyDown);
    root.addEventListener('pointerdown', handlePointerDown);
    root.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', releasePointer);
    window.addEventListener('pointercancel', releasePointer);
    return () => {
      element.removeEventListener('scroll', handleScroll);
      root.removeEventListener('wheel', handleWheel);
      root.removeEventListener('touchmove', handleTouchMove);
      root.removeEventListener('keydown', handleKeyDown);
      root.removeEventListener('pointerdown', handlePointerDown);
      root.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', releasePointer);
      window.removeEventListener('pointercancel', releasePointer);
    };
  }, [viewport, onStateChange]);

  // Keep the Jump button in sync when content grows while paused.
  useEffect(() => {
    if (!viewport) return;
    setJumpVisible(showJumpButton(state, viewport.scrollTop, viewport.scrollHeight, viewport.clientHeight, hasContentAfter));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [children, state.mode, hasContentAfter]);

  // A layout effect snaps before paint, but browser scroll anchoring can adjust the scroll
  // offset after a following window swaps its rendered rows. A post-paint pass keeps the
  // pinned view at the true tail even when that happens.
  useEffect(() => {
    if (state.mode === 'following' && !gestureRef.current) scheduleSnap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [children, state.mode, hasContentAfter]);

  const handleJump = () => {
    const element = viewportOf();
    onStateChange(onJump(stateRef.current));
    if (element) {
      snapToTail(element);
      rootRef.current?.querySelector<HTMLElement>('[data-testid="transcript-viewport"]')?.focus({ preventScroll: true });
    }
  };

  return (
    <div ref={rootRef} className={cn('relative min-h-0 min-w-0 flex-1', className)}>
      <ScrollArea className="transcript-scroll h-full" role="log" aria-label={ariaLabel}>
        <div className="pb-12" tabIndex={0} aria-label={ariaLabel} data-testid="transcript-viewport">
          {children}
        </div>
      </ScrollArea>
      {jumpVisible && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label="Jump to latest, resumes auto-scroll"
                data-testid="jump-to-latest"
                onClick={handleJump}
                className="absolute bottom-3 right-3 z-10 rounded-full shadow-md"
              />
            }
          >
            <Icon name="arrow-down" size={16} />
          </TooltipTrigger>
          <TooltipContent side="top" align="end" sideOffset={6}>Jump to latest</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
