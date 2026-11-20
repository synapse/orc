import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/** `?` button that keeps reference text one click away, so panels stay readable. */
export function Help({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <Popover>
    <PopoverTrigger asChild>
      <Button type="button" variant="outline" size="icon-xs" className="rounded-full font-mono" aria-label={label} title={label}>?</Button>
    </PopoverTrigger>
    <PopoverContent align="start" collisionPadding={12} aria-label={label} className={cn('help-pop w-[min(340px,80vw)] text-xs leading-relaxed', className)}>{children}</PopoverContent>
  </Popover>;
}
