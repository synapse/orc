import { useCallback, useEffect, useRef, useState, type RefCallback } from 'react';
import { flushSync } from 'react-dom';
import type { ImperativePanelGroupHandle } from 'react-resizable-panels';
import { clamp } from '../utils/panels.ts';

/** Pixel size with localStorage persistence — the app-level resize contract (`orc-*-width/height`). */
export function usePanelSize(key: string, initial: number, min: number, max: number) {
  const [size, update] = useState(() => {
    try { const saved = Number(localStorage.getItem(key)); return saved ? clamp(saved, min, max) : initial; } catch { return initial; }
  });
  const setSize = useCallback((value: number) => {
    const next = clamp(Math.round(value), min, max);
    update(next);
    try { localStorage.setItem(key, String(next)); } catch { /* size still works without storage */ }
  }, [min, max]);
  return [size, setSize] as const;
}

/** Observed group size so percentage layouts can track persisted pixel sizes. */
export function useGroupSize(orientation: 'width' | 'height'): [RefCallback<HTMLElement>, number] {
  const [size, setSize] = useState(0);
  const observer = useRef<{ node: HTMLElement; ro: ResizeObserver } | null>(null);
  const attach = useCallback((node: HTMLElement | null) => {
    if (observer.current?.node === node) return;
    observer.current?.ro.disconnect();
    observer.current = null;
    if (node) {
      const measure = () => setSize(node.getBoundingClientRect()[orientation] || 0);
      // Browsers deliver RO notifications before paint, and the re-render includes
      // the layout-effect setLayout that pin sizes in px — without flushSync that
      // correction commits a frame late and the stale percentage layout paints at
      // the new width, which reads as a wobble while the window resizes.
      const ro = new ResizeObserver(() => flushSync(measure));
      ro.observe(node);
      observer.current = { node, ro };
      measure();
    }
  }, [orientation]);
  useEffect(() => () => observer.current?.ro.disconnect(), []);
  return [attach, size];
}

/**
 * Keeps one panel of a shadcn ResizablePanelGroup persisted in pixels under
 * a localStorage key, on top of the group's percentage layout:
 * - `apply` re-applies the stored pixel size whenever the measured group size
 *   changes (first measurement included), so the panel always renders at its
 *   saved size and window resizes keep it there;
 * - `track` handles later onLayout events and persists new pixel sizes from
 *   user interaction, skipping re-derives of the applied size.
 */
export function useTrackedPanel({ key, initial, min, max }: { key: string; initial: number; min: number; max: number }) {
  const [size, setSize] = usePanelSize(key, initial, min, max);
  const groupRef = useRef<ImperativePanelGroupHandle | null>(null);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const applied = useRef<{ group: number; px: number } | null>(null);
  // A pointer drag owns the layout: storing every intermediate width would re-render the app on
  // each frame, and re-applying the stored size mid-drag snaps the panel back under the pointer.
  const dragging = useRef(false);
  const pending = useRef<{ pct: number; group: number } | null>(null);

  const commit = useCallback((pct: number, groupSize: number) => {
    const next = clamp(Math.round((pct / 100) * groupSize), min, max);
    // Programmatic `apply` changes percentages without changing pixels; only real drags persist.
    if (applied.current && Math.abs(next - applied.current.px) < 1.5) return;
    applied.current = { group: groupSize, px: next };
    if (next !== sizeRef.current) setSize(next);
  }, [min, max, setSize]);

  /** Call from an effect watching the group's measured size. */
  const apply = useCallback((groupSize: number, compute: (px: number) => number[]) => {
    if (groupSize <= 0 || dragging.current) return;
    const last = applied.current;
    if (last && Math.abs(groupSize - last.group) <= 1) return;
    applied.current = { group: groupSize, px: sizeRef.current };
    const layout = compute(sizeRef.current);
    if (layout.length < 2) return;
    groupRef.current?.setLayout(layout);
  }, []);

  /** Call from the group's onLayout. Live drags are held until the pointer is released. */
  const track = useCallback((pct: number | undefined, groupSize: number, enabled = true) => {
    if (!enabled || groupSize <= 0 || pct == null || !Number.isFinite(pct)) return;
    if (dragging.current) { pending.current = { pct, group: groupSize }; return; }
    commit(pct, groupSize);
  }, [commit]);

  /** Call from the handle's onDragging: persists the final size once, on release. */
  const setDragging = useCallback((active: boolean) => {
    dragging.current = active;
    if (active) return;
    const last = pending.current;
    pending.current = null;
    if (last) commit(last.pct, last.group);
  }, [commit]);

  // min/max travel with the pane so handles and panels never restate them.
  return { size, setSize, min, max, apply, track, setDragging, groupRef };
}

export type TrackedPanel = ReturnType<typeof useTrackedPanel>;
