import { useCallback, useEffect, useState } from 'react';
import type { DesktopChangelogAction, DesktopChangelogState } from '../../core/changelog.ts';
import { orc } from '../api.ts';

const CLOSED: DesktopChangelogState = { open: false, version: '', status: 'idle' };

/** The main process owns visibility so the native menu and a launch notification share one dialog. */
export function useChangelog() {
  const [state, setState] = useState<DesktopChangelogState>(CLOSED);
  useEffect(() => {
    let active = true;
    let received = false;
    const unsubscribe = orc.onChangelogState(next => { received = true; setState(next); });
    void orc.getChangelogState().then(next => {
      if (active && !received) setState(next);
    }).catch(() => { /* keep the dialog closed if its state cannot be read */ });
    return () => { active = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (state.open) void orc.changelogAction('presented').catch(() => {});
  }, [state.open, state.version]);
  const action = useCallback(async (value: DesktopChangelogAction) => {
    try { await orc.changelogAction(value); }
    catch { /* the main process remains the owner; a stale snapshot will correct the view */ }
  }, []);
  return { state, action };
}
