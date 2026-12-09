import { useEffect } from 'react';
import type { WorkspaceMode } from '../components/NavRail.tsx';
import { matchAppShortcut } from '../utils/app-shortcuts.ts';

interface AppShortcutsOptions {
  canRun: boolean;
  onSave: () => void;
  onRun: () => void;
  canStop: boolean;
  onStop: () => void;
  onOpenPreferences: () => void;
  onToggleSidebar: () => void;
  onFocusSearch: () => void;
  onSelectMode: (mode: WorkspaceMode) => void;
}

const DIALOG_SELECTOR = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

function isDialogOpen(): boolean {
  return window.document.querySelector(DIALOG_SELECTOR) !== null;
}

/** Save, run, navigation and preferences shortcuts. The effect re-registers each render so it always sees current state. */
export function useAppShortcuts({
  canRun, onSave, onRun, canStop, onStop,
  onOpenPreferences, onToggleSidebar, onFocusSearch, onSelectMode,
}: AppShortcutsOptions) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isDialogOpen()) {
        return;
      }

      const shortcut = matchAppShortcut(event, { canRun, canStop });
      if (!shortcut) {
        return;
      }
      event.preventDefault();

      if (shortcut === 'save') {
        onSave();
      } else if (shortcut === 'stop') {
        onStop();
      } else if (shortcut === 'run') {
        onRun();
      } else if (shortcut === 'preferences') {
        onOpenPreferences();
      } else if (shortcut === 'toggleSidebar') {
        onToggleSidebar();
      } else if (shortcut === 'focusSearch') {
        onFocusSearch();
      } else {
        onSelectMode(shortcut.mode);
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  });
}