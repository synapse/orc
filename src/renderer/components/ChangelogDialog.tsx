import { useMemo, type MouseEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from './Modal.tsx';
import { useChangelog } from './useChangelog.ts';
import { renderMarkdown } from '../markdown.ts';
import './markdown.css';

/** One dialog for the release that is running, whether opened by launch or the app menu. */
export function ChangelogDialog() {
  const { state, action } = useChangelog();
  const html = useMemo(
    () => state.status === 'ready' && state.markdown ? renderMarkdown(state.markdown, { images: 'link' }) : '',
    [state.status, state.markdown],
  );
  if (!state.open) return null;

  const close = () => void action('close');
  const followLink = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest('a');
    if (!anchor) return;
    event.preventDefault();
    const href = anchor.getAttribute('href') ?? '';
    try {
      const url = new URL(href, window.location.href);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        // The window-open handler sends only these schemes to the system browser and denies a window.
        window.open(url.href, '_blank', 'noopener,noreferrer');
      }
    } catch { /* a relative or malformed link stays inert */ }
  };

  return (
    <Modal
      title={`What’s new in Orc ${state.version}`}
      onClose={close}
      className="changelog-dialog sm:w-[min(680px,calc(100vw-48px))] sm:max-w-170"
      bodyScroll={false}
      dataTestId="changelog-dialog"
      footer={<div className="ml-auto"><Button variant="outline" size="sm" onClick={close} data-testid="changelog-close">Close</Button></div>}
    >
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-6 py-5 max-[600px]:px-3.5 max-[600px]:py-3.5" data-testid="changelog-body">
        {state.status === 'loading' && (
          <div role="status" className="py-10 text-center text-sm text-muted-foreground">Loading release notes…</div>
        )}
        {state.status === 'empty' && (
          <div role="status" className="py-10 text-center text-sm text-muted-foreground">This release didn’t include any release notes.</div>
        )}
        {state.status === 'error' && (
          <div className="py-6">
            <div role="alert" className="text-sm text-destructive">{state.message || 'The release notes couldn’t be loaded.'}</div>
            <Button className="mt-4" variant="outline" size="sm" onClick={() => void action('retry')}>Retry</Button>
          </div>
        )}
        {state.status === 'ready' && (
          <div
            className="markdown-body text-sm"
            data-testid="changelog-markdown"
            onClick={followLink}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        )}
      </div>
    </Modal>
  );
}
