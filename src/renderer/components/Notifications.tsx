import { useCallback, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';

export type NoticeKind = 'success' | 'error' | 'warning' | 'info';

export type Notify = (title: string, kind?: NoticeKind, message?: string) => void;

/** App-wide notifications. Same `notify(title, kind, message)` contract as before, rendered by Sonner. */
export function useNotifications() {
  const notify = useCallback((title: string, kind: NoticeKind = 'info', message?: string) => {
    const options = { description: message, duration: kind === 'error' ? Infinity : 6500 }; // errors stay until dismissed
    if (kind === 'error') toast.error(title, options);
    else if (kind === 'success') toast.success(title, options);
    else if (kind === 'warning') toast.warning(title, options);
    else toast.info(title, options);
  }, []);
  return { notify };
}

export function Notifications({ children }: { children?: ReactNode }) {
  return <>
    <Toaster position="bottom-right" closeButton richColors={false} visibleToasts={4} data-testid="notifications" />
    {children}
  </>;
}
