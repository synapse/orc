import { useEffect, useState } from 'react';
import type { DesktopUpdateAction, DesktopUpdateState } from '../../core/updates.ts';
import { orc } from '../api.ts';
import { Icon } from './Icon.tsx';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function useUpdates() {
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
  const action = async (value: DesktopUpdateAction) => {
    try { await orc.updateAction(value); }
    catch (error) { setState({ status: 'error', visible: true, message: error instanceof Error ? error.message : String(error) }); }
  };
  return { state, action, busy: ['checking', 'downloading'].includes(state.status) };
}

function actionLabel(state: DesktopUpdateState, busy: boolean) {
  if (!busy) return 'Check for updates';
  return state.status === 'checking' ? 'Checking…' : 'Downloading…';
}

export function UpdatePreferences() {
  const { state, action, busy } = useUpdates();
  return <section className="update-preferences mt-6 border-t pt-5" aria-labelledby="updates-title">
    <h3 id="updates-title" className="text-sm font-semibold">Updates</h3>
    <p className="mt-1 text-xs text-muted-foreground">Orc checks for updates at startup and every six hours, and downloads new versions in the background. Installation is manual.</p>
    <p className="text-xs text-muted-foreground">Private updates require GitHub CLI signed in to your GitHub Enterprise account.</p>
    <div className="update-actions mt-3 flex flex-wrap gap-2">
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void action('check')}>{actionLabel(state, busy)}</Button>
      {state.status === 'ready' && <Button size="sm" className="primary" onClick={() => void action('show_download')}>Show download</Button>}
    </div>
    <p role="status" className={cn('update-status mt-2 break-all text-xs', state.status === 'error' ? 'text-destructive' : 'text-muted-foreground')}>{state.version && <strong>Version {state.version}. </strong>}{state.message}</p>
  </section>;
}

export function UpdateNotice() {
  const { state, action, busy } = useUpdates();
  if (!state.visible) return null;
  return <Alert className={cn('update-notice fixed bottom-11 right-5 z-100 w-[min(390px,calc(100vw-32px))] gap-2 border-l-4 py-3 pl-3 pr-2 shadow-lg', state.status === 'error' ? 'border-l-destructive' : 'border-l-primary')} role={state.status === 'error' ? 'alert' : 'status'}>
    <Icon name={state.status === 'error' ? 'circle-alert' : 'download'} size={16} className={state.status === 'error' ? 'text-destructive' : 'text-foreground'} />
    <div className="min-w-0 flex-1">
      <AlertTitle className="text-xs font-semibold">{state.status === 'ready' ? `Orc ${state.version} is ready` : 'Orc updates'}</AlertTitle>
      <AlertDescription className="text-[11px] leading-relaxed text-muted-foreground">
        <p className="wrap-break-word text-[11px] leading-relaxed">{state.message}</p>
        {state.status === 'ready' && <Button size="sm" className="primary mt-2" onClick={() => void action('show_download')}>Show download</Button>}
        {state.status === 'error' && <Button variant="outline" size="sm" className="mt-2" disabled={busy} onClick={() => void action('check')}>Retry</Button>}
      </AlertDescription>
    </div>
    <Button variant="ghost" size="icon-xs" aria-label="Dismiss update notification" onClick={() => void action('dismiss')}><Icon name="x" size={14} /></Button>
  </Alert>;
}
