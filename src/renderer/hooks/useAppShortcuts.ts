import { useEffect } from 'react';

interface AppShortcutsOptions {
  canRun: boolean;
  onSave: () => void;
  onRun: () => void;
  canStop: boolean;
  onStop: () => void;
}

/** Save and run shortcuts. The effect re-registers each render so it always sees current state. */
export function useAppShortcuts({ canRun, onSave, onRun, canStop, onStop }: AppShortcutsOptions) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (window.document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key === 's') {
        event.preventDefault();
        onSave();
      }

      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && canStop) {
        event.preventDefault();
        onStop();
      } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && canRun) {
        event.preventDefault();
        onRun();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  });
}
