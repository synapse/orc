import type { DesktopUpdateState } from '../../core/updates.ts';
import { useUpdatePreferences, useUpdates } from './useUpdates.ts';
import { Icon } from './Icon.tsx';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';

function actionLabel(state: DesktopUpdateState, busy: boolean) {
  if (!busy) return 'Check for updates';
  if (state.status === 'checking') return 'Checking…';
  if (state.status === 'installing') return 'Restarting…';
  return 'Downloading…';
}

export function UpdatePreferences() {
  const { state, action, busy } = useUpdates();
  const { autoUpdate, saving, error, setAutoUpdate } = useUpdatePreferences();
  return <section className="update-preferences pt-5" aria-labelledby="updates-title">
    <h3 id="updates-title" className="text-sm font-semibold">Updates</h3>
    <p className="mt-1 text-xs text-muted-foreground">Orc checks for updates at startup and every six hours, and downloads new versions in the background. Restart when you are ready to install one.</p>
    <p className="text-xs text-muted-foreground">Private updates require GitHub CLI signed in to your GitHub Enterprise account.</p>
    <label className="mt-3 flex items-start gap-2 text-xs">
      <Checkbox
        className="mt-0.5"
        checked={autoUpdate}
        disabled={saving}
        onCheckedChange={(checked) => void setAutoUpdate(checked === true)}
        data-testid="auto-update"
        aria-label="Automatically check for updates"
      />
      <span>
        <strong className="font-medium text-foreground">Automatically check for updates</strong>
        <span className="block text-muted-foreground">Checks at startup and every six hours. Turning this off keeps manual checks available.</span>
      </span>
    </label>
    {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    <div className="update-actions mt-3 flex flex-wrap gap-2" data-testid="update-actions">
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void action('check')}>{actionLabel(state, busy)}</Button>
      {state.status === 'ready' && <Button size="sm" className="primary" onClick={() => void action('install')}><Icon name="refresh-cw" size={14} />Restart to update</Button>}
      {(state.status === 'ready' || (state.status === 'error' && state.version)) && <Button variant="outline" size="sm" onClick={() => void action('show_download')}>Show download</Button>}
      {state.status === 'installing' && <Button size="sm" className="primary" disabled><Icon name="refresh-cw" size={14} className="animate-spin" />Restarting…</Button>}
    </div>
    <p role="status" className={cn('update-status mt-2 break-all text-xs', state.status === 'error' ? 'text-destructive' : 'text-muted-foreground')} data-testid="update-status">{state.version && <strong>Version {state.version}. </strong>}{state.message}</p>
  </section>;
}

export function UpdateNotice() {
  const { state, action, busy } = useUpdates();
  if (!state.visible) return null;
  const isError = state.status === 'error';
  const isReady = state.status === 'ready';
  return (
    <Alert
      className={cn('update-notice fixed bottom-11 right-5 z-100 w-[min(390px,calc(100vw-32px))] gap-2 border-l-4 py-3 pl-3 pr-2 shadow-lg', isError ? 'border-l-destructive' : 'border-l-primary')}
      data-testid="update-notice"
      role={isError ? 'alert' : 'status'}
    >
      <Icon name={isError ? 'circle-alert' : 'download'} size={16} className={isError ? 'text-destructive' : 'text-foreground'} />
      <div className="min-w-0 flex-1">
        <AlertTitle className="text-xs font-semibold">{isReady ? `Orc ${state.version} is ready` : 'Orc updates'}</AlertTitle>
        <AlertDescription className="text-[11px] leading-relaxed text-muted-foreground">
          <p className="wrap-break-word text-[11px] leading-relaxed">{state.message}</p>
          {isReady && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" className="primary" onClick={() => void action('install')}>Restart to update</Button>
              <Button variant="outline" size="sm" onClick={() => void action('show_download')}>Show download</Button>
            </div>
          )}
          {isError && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void action('check')}>Retry</Button>
              {state.version && <Button variant="outline" size="sm" onClick={() => void action('show_download')}>Show download</Button>}
            </div>
          )}
        </AlertDescription>
      </div>
      <Button variant="ghost" size="sm" onClick={() => void action('dismiss')}>Dismiss</Button>
    </Alert>
  );
}
