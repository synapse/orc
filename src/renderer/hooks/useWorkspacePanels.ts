import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ImperativePanelHandle } from 'react-resizable-panels';
import { COLLAPSED_PANEL_PX, pxToPct } from '../utils/panels.ts';
import { useGroupSize, useTrackedPanel } from './usePanelLayout.ts';
import { useMediaQuery } from './useMediaQuery.ts';

/**
 * Owns the resizable workspace panes: the library sidebar, the node inspector,
 * and the activity panel. Persists their pixel sizes and keeps the collapsed
 * library panel mounted so the canvas keeps its viewport.
 */
export function useWorkspacePanels({ hasSelection }: { hasSelection: boolean }) {
  const isPhone = useMediaQuery('(max-width: 600px)');
  const isCompact = useMediaQuery('(max-width: 1180px)');

  const [attachShell, shellWidth] = useGroupSize('width');
  const [attachBody, bodyWidth] = useGroupSize('width');
  const [attachColumn, columnHeight] = useGroupSize('height');

  const shellPane = useTrackedPanel({ key: 'orc-library-width', initial: 300, min: 240, max: 480 });
  const libraryHandle = useRef<ImperativePanelHandle | null>(null);
  const [libraryHidden, setLibraryHiddenState] = useState(() => window.innerWidth <= 600);
  const libraryHiddenRef = useRef(libraryHidden);
  libraryHiddenRef.current = libraryHidden;

  const setLibraryHidden = useCallback((next: boolean) => {
    // Flip before the panel's synchronous onLayout gate reads the ref.
    libraryHiddenRef.current = next;
    setLibraryHiddenState(next);
  }, []);

  const setLibraryCollapsed = useCallback((next: boolean) => {
    setLibraryHidden(next);

    if (isPhone) {
      return;
    }

    if (next) {
      libraryHandle.current?.collapse();
    } else {
      libraryHandle.current?.resize(pxToPct(shellPane.size, shellWidth));
    }
  }, [isPhone, setLibraryHidden, shellPane.size, shellWidth]);

  const inspectorPane = useTrackedPanel({ key: 'orc-inspector-width', initial: 360, min: 320, max: 560 });

  const [collapsed, setCollapsed] = useState(false);
  const collapsedRef = useRef(false);
  const activityPane = useTrackedPanel({ key: 'orc-activity-height', initial: 220, min: 130, max: 520 });
  const activityHandle = useRef<ImperativePanelHandle | null>(null);

  const setActivityCollapsed = useCallback((next: boolean) => {
    // Flip before the imperative call: the panel's synchronous onLayout gate reads the ref.
    collapsedRef.current = next;
    setCollapsed(next);

    if (next) {
      activityHandle.current?.collapse();
    } else {
      activityHandle.current?.expand();
    }
  }, []);

  // Re-apply persisted pixel sizes whenever the measured group changes (window resizes,
  // panel splits). Layout effects keep the correction ahead of paint: a passive effect
  // would paint the stale percentage layout at the new width first, and the app wobbles.
  useLayoutEffect(() => {
    shellPane.apply(shellWidth, (px) => libraryHiddenRef.current
      ? [0, 100]
      : [pxToPct(px, shellWidth), 100 - pxToPct(px, shellWidth)]);
  }, [shellWidth, shellPane.apply]);

  useLayoutEffect(() => {
    if (hasSelection) {
      inspectorPane.apply(bodyWidth, (px) => [100 - pxToPct(px, bodyWidth), pxToPct(px, bodyWidth)]);
    }
  }, [bodyWidth, hasSelection, inspectorPane.apply]);

  useLayoutEffect(() => {
    activityPane.apply(columnHeight, (px) => collapsedRef.current
      ? [100 - pxToPct(COLLAPSED_PANEL_PX, columnHeight), pxToPct(COLLAPSED_PANEL_PX, columnHeight)]
      : [100 - pxToPct(px, columnHeight), pxToPct(px, columnHeight)]);
  }, [columnHeight, activityPane.apply]);

  return {
    isPhone,
    isCompact,
    attachShell,
    shellWidth,
    shellPane,
    libraryHandle,
    libraryHidden,
    libraryHiddenRef,
    setLibraryHidden,
    setLibraryCollapsed,
    attachBody,
    bodyWidth,
    inspectorPane,
    attachColumn,
    columnHeight,
    collapsed,
    collapsedRef,
    activityPane,
    activityHandle,
    setActivityCollapsed,
  };
}

export type WorkspacePanels = ReturnType<typeof useWorkspacePanels>;
