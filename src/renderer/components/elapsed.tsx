import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/** Coarse duration: seconds under a minute, then minutes, then hours. */
export const formatElapsed = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
};

/** Ticks once a second so a running node or run shows how long it has been going. */
export function Elapsed({ since, className }: { since: string; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className={cn('tabular-nums', className)}>{formatElapsed(now - new Date(since).getTime())}</span>;
}
