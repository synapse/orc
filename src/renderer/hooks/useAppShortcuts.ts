import { useEffect } from 'react';
import type { WorkspaceMode } from '../components/NavRail.tsx';
import { matchAppShortcut } from '../utils/app-shortcuts.ts';
import { isTypingTarget } from '../utils/typing-target.ts';

interface AppShortcutsOptions {
  canRun: boolean;
  onSave: () => void;
  onRun: () => void;
  canStop: boolean;
  onStop: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenPreferences: () => void;
  onToggleSidebar: () => void;
  onFocusSearch: () => void;
  onSelectMode: (mode: WorkspaceMode) => void;
}

const DIALOG_SELECTOR = '[role="dialog"][data-open], [role="alertdialog"][data-open]';

function isDialogOpen(): boolean {
  return window.document.querySelector(DIALOG_SELECTOR) !== null;
}

/** Save, undo, run, navigation and preferences shortcuts. The effect re-registers each render so it always sees current state. */
export function useAppShortcuts({
  canRun, onSave, onRun, canStop, onStop, canUndo, canRedo, onUndo, onRedo,
  onOpenPreferences, onToggleSidebar, onFocusSearch, onSelectMode,
}: AppShortcutsOptions) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isDialogOpen()) {
        return;
      }

      const shortcut = matchAppShortcut(event, { canRun, canStop, canUndo, canRedo });
      if (!shortcut) {
        return;
      }
      // Undo and redo yield to text fields: their own native undo must keep working.
      if ((shortcut === 'undo' || shortcut === 'redo') && isTypingTarget(window.document.activeElement)) {
        return;
      }
      event.preventDefault();

      if (shortcut === 'save') {
        onSave();
      } else if (shortcut === 'undo') {
        onUndo();
      } else if (shortcut === 'redo') {
        onRedo();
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