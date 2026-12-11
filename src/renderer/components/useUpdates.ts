import { useCallback, useEffect, useState } from 'react';
import type { DesktopUpdateAction, DesktopUpdateState } from '../../core/updates.ts';
import { orc } from '../api.ts';

export function useUpdates() {
  const [state, setState] = useState<DesktopUpdateState>({ status: 'idle', visible: false, message: '' });
  useEffect(() => {
    let active = true;
    let received = false;
    const unsubscribe = orc.onUpdateState(next => { received = true; setState(next); });
    void orc.getUpdateState().then(next => {
      if (active && !received) setState(next);
    }).catch(error => {
      if (active && !received) setState({ status: 'error', visible: true, message: String(error.message ?? error) });
    });
    return () => { active = false; unsubscribe(); };
  }, []);
  const action = useCallback(async (value: DesktopUpdateAction) => {
    try { await orc.updateAction(value); }
    catch (error) { setState({ status: 'error', visible: true, message: error instanceof Error ? error.message : String(error) }); }
  }, []);
  return { state, action, busy: ['checking', 'downloading', 'installing'].includes(state.status) };
}

export function useUpdatePreferences() {
  const [autoUpdate, setAutoUpdateState] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void orc.getUpdatePreferences().then(next => {
      if (active) setAutoUpdateState(next.autoUpdate);
    }).catch(() => { /* keep the default until the next open */ });
    return () => { active = false; };
  }, []);
  const setAutoUpdate = async (value: boolean) => {
    const previous = autoUpdate;
    setSaving(true);
    setError('');
    setAutoUpdateState(value);
    try { setAutoUpdateState((await orc.setAutoUpdate(value)).autoUpdate); }
    catch (failure) {
      setAutoUpdateState(previous);
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally { setSaving(false); }
  };
  return { autoUpdate, saving, error, setAutoUpdate };
}
