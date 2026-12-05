import type { ConfirmOptions } from '../components/ConfirmProvider.tsx';

export const STOP_WORKFLOW_CONFIRM_OPTIONS = {
  title: 'Stop workflow?',
  description: 'The running workflow will be cancelled and terminated. The active process group will be killed.',
  confirmLabel: 'Stop',
  cancelLabel: 'Cancel',
  destructive: true,
} as const satisfies ConfirmOptions;

type Confirm = (options: ConfirmOptions) => Promise<boolean>;

/** Gate a workflow stop behind the confirm dialog; only proceed when the user confirms. */
export async function confirmWorkflowStop(confirm: Confirm, onStop: () => void): Promise<boolean> {
  const ok = await confirm(STOP_WORKFLOW_CONFIRM_OPTIONS);
  if (!ok) return false;
  onStop();
  return true;
}
