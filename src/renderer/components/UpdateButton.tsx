import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';
import { useUpdates } from './useUpdates.ts';

export function UpdateButton() {
  const { state, action, busy } = useUpdates();
  const installing = state.status === 'installing';
  if (state.status !== 'ready' && !installing) return null;
  return (
    <Button
      size="xs"
      className="update-restart-button primary"
      disabled={busy}
      aria-label={state.version ? `Restart to update to Orc ${state.version}` : 'Restart to update'}
      onClick={() => void action('install')}
    >
      <Icon name="refresh-cw" size={12} className={installing ? 'animate-spin' : undefined} />
      <span>{installing ? 'Restarting…' : 'Restart to update'}</span>
    </Button>
  );
}
