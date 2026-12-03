import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Icon } from './Icon.tsx';
import { cn } from '@/lib/utils';

/**
 * App dialog shell on shadcn's Radix Dialog: full-height scrollable body,
 * focus restore to the trigger, Escape/close-button behavior, and `[data-autofocus]`.
 */
export function Modal({ title, description, children, footer, onClose, className = '', bodyScroll = true, dataTestId }: {
  title: string; description?: string; children: ReactNode; footer?: ReactNode; onClose: () => void; className?: string;
  /** false when the content owns its own scrolling (e.g. a fixed list with pinned actions). */
  bodyScroll?: boolean;
  /** Optional stable selector for tests; falls back to the shared 'dialog' testid. */
  dataTestId?: string;
}) {
  const titleId = useId();
  // Remember the trigger before Radix moves focus, and restore it when the dialog unmounts.
  const restoreTo = useRef<HTMLElement | null>(null);
  if (restoreTo.current === null) restoreTo.current = document.activeElement as HTMLElement | null;
  useEffect(() => () => { if (restoreTo.current?.isConnected) restoreTo.current.focus(); }, []);
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent
      data-testid={dataTestId ?? 'dialog'}
      showCloseButton={false}
      aria-labelledby={titleId}
      aria-describedby={description ? `${titleId}-description` : undefined}
      className={cn('flex max-h-[calc(100dvh-64px)] w-[min(600px,calc(100vw-32px))] flex-col gap-0 overflow-hidden p-0 sm:max-w-150 max-[600px]:max-h-[calc(100dvh-24px)] max-[600px]:w-[calc(100vw-16px)]', className)}
      onOpenAutoFocus={(event) => {
        const body = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[data-autofocus], input:not([type="checkbox"]):not([readonly]), textarea');
        if (body) { event.preventDefault(); body.focus(); }
      }}
    >
      <div className="modal-header flex shrink-0 items-start gap-3 border-b px-6 pb-4 pt-5 max-[600px]:px-3.5 max-[600px]:pb-3 max-[600px]:pt-4">
        <div className="min-w-0 flex-1">
          <DialogTitle className="text-base leading-tight font-semibold">{title}</DialogTitle>
          {description && <DialogDescription id={`${titleId}-description`} className="mt-1 text-xs">{description}</DialogDescription>}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close dialog" onClick={onClose}><Icon name="x" size={16} /></Button>
      </div>
      {bodyScroll ? <div className="modal-body scrollbar-thin min-h-0 flex-1 overflow-y-auto" data-testid="modal-body">
        <div className="px-6 py-5 text-sm max-[600px]:px-3.5 max-[600px]:py-3.5">{children}</div>
      </div> : <div className="modal-body flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5 text-sm max-[600px]:px-3.5 max-[600px]:py-3.5" data-testid="modal-body">{children}</div>}
      {footer && <div className="modal-footer flex shrink-0 items-center gap-2 border-t px-6 py-3 max-[600px]:flex-wrap max-[600px]:px-3.5 max-[600px]:py-2.5" data-testid="dialog-footer">{footer}</div>}
    </DialogContent>
  </Dialog>;
}
