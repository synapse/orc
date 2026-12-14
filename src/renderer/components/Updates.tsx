import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type { DesktopUpdateState } from '../../core/updates.ts';
import { useUpdatePreferences, useUpdates } from './useUpdates.ts';
import { Icon } from './Icon.tsx';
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

const UPDATE_TOAST_ID = 'orc-update-notice';

/**
 * Update notices ride the same Sonner toasts as every other notification (and their corner ×) instead of a
 * bespoke alert. One toast id is updated in place as the download moves checking → downloading → ready/error;
 * closing it (× or swipe) also dismisses in the main process so the same state doesn't resurrect it.
 */
export function UpdateNotice() {
  const { state, action, busy } = useUpdates();
  const visibleRef = useRef(state.visible);
  useEffect(() => {
    visibleRef.current = state.visible;
    if (!state.visible) { toast.dismiss(UPDATE_TOAST_ID); return; }
    const options = {
      id: UPDATE_TOAST_ID,
      testId: 'update-notice',
      description: state.message,
      duration: Infinity,
      closeButton: true,
      // Programmatic dismissal fires this too; visibleRef is already false in that path, so it cannot loop.
      onDismiss: () => { if (visibleRef.current) void action('dismiss'); },
    };
    if (state.status === 'ready') {
      toast.success(`Orc ${state.version} is ready`, {
        ...options,
        // Sonner lays a toast out as one flex row (icon, content, action) and renders a JSX action
        // bare in it; two nowrap buttons there crush the flex:1/min-width:0 content to a few px wide.
        // Wrapping the row and giving the buttons their own full-width row keeps the text readable.
        classNames: { toast: 'flex-wrap' },
        action: <span className="flex basis-full flex-wrap gap-2">
          <Button size="sm" className="primary" onClick={() => void action('install')}>Restart to update</Button>
          <Button variant="outline" size="sm" onClick={() => void action('show_download')}>Show download</Button>
        </span>,
      });
    } else if (state.status === 'error') {
      toast.error('Orc updates', {
        ...options,
        classNames: { toast: 'flex-wrap' },
        action: <span className="flex basis-full flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void action('check')}>Retry</Button>
          {state.version && <Button variant="outline" size="sm" onClick={() => void action('show_download')}>Show download</Button>}
        </span>,
      });
    } else {
      toast.info('Orc updates', options);
    }
  }, [state, action, busy]);
  return null;
}
