export type ModeHotkey = 'workflows' | 'automations' | 'nodes' | 'skills' | 'projects';

export const MODE_HOTKEY_KEYS: Readonly<Record<string, ModeHotkey>> = {
  '1': 'workflows',
  '2': 'automations',
  '3': 'nodes',
  '4': 'skills',
  '5': 'projects',
};

export type AppShortcut =
  | 'save'
  | 'run'
  | 'stop'
  | 'undo'
  | 'redo'
  | 'preferences'
  | 'toggleSidebar'
  | 'focusSearch'
  | { mode: ModeHotkey };

/** Maps a keydown to the app shortcut it triggers, or null when unhandled. The caller prevents default on a match. */
export function matchAppShortcut(
  event: { key: string; metaKey: boolean; ctrlKey: boolean },
  state: { canRun: boolean; canStop: boolean; canUndo: boolean; canRedo: boolean },
): AppShortcut | null {
  if (!(event.metaKey || event.ctrlKey)) {
    return null;
  }

  if (event.key === 's') {
    return 'save';
  }

  if (event.key.toLowerCase() === 'z') {
    return state.canUndo ? 'undo' : null;
  }

  if (event.key.toLowerCase() === 'y') {
    return state.canRedo ? 'redo' : null;
  }

  if (event.key === 'Enter') {
    if (state.canStop) {
      return 'stop';
    }
    if (state.canRun) {
      return 'run';
    }
    return null;
  }

  if (event.key === ',') {
    return 'preferences';
  }

  if (event.key.toLowerCase() === 'b') {
    return 'toggleSidebar';
  }

  if (event.key.toLowerCase() === 'f') {
    return 'focusSearch';
  }

  const mode = MODE_HOTKEY_KEYS[event.key];
  if (mode) {
    return { mode };
  }

  return null;
}