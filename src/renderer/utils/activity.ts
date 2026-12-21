export const statusIcon = (status?: string) => status === 'succeeded' ? 'circle-check'
  : status === 'failed' ? 'circle-alert'
  : status === 'running' ? 'refresh-cw'
  : status === 'cancelled' ? 'square'
  : 'circle-dashed';

/** Run and event timestamps, shown in the activity panel. */
export const formatTime = (value: string | number | Date) => new Date(value).toLocaleTimeString();

export const formatDateTime = (value: string | number | Date) => new Date(value).toLocaleString();

/** A run's total reported cost: cents normally, 4 decimals under a cent (decided on the rounded value). */
export const formatRunCost = (costUsd: number): string => {
  const cents = costUsd.toFixed(2);
  const roundsToZeroCents = cents === '0.00' || cents === '-0.00';
  return `$${roundsToZeroCents ? costUsd.toFixed(4) : cents}`;
};

export type LivePlaceholder = 'messages' | 'pending' | 'empty';

/** The Live tab's content state: messages whenever any exist, `pending` while a starting/running
 * run may still stream its first one, and `empty` only once the view is settled (no run, or a
 * finished run with nothing live). */
export const livePlaceholder = (groupCount: number, pending: boolean): LivePlaceholder => {
  if (groupCount > 0) return 'messages';
  return pending ? 'pending' : 'empty';
};
