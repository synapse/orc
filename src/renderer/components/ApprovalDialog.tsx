import { useState } from 'react';
import { Modal } from './Modal.tsx';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export interface ApprovalDecision { approved: boolean; note?: string; text?: string }

/** Full approval message in a scrollable pane, with one response field for either decision. */
export function ApprovalDialog({ nodeName, message, defaultText, onDecide, onClose }: {
  nodeName: string; message: string; defaultText: string;
  onDecide: (decision: ApprovalDecision) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState(defaultText);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const decide = async (approved: boolean) => {
    if (pending) return;
    setPending(true); setError('');
    // An untouched field keeps the node input as-is; an edited one is a template rendered by the engine.
    const response = text === defaultText ? undefined : text;
    try { await onDecide(approved ? { approved, text: response } : { approved, note: response }); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setPending(false); }
  };
  const close = () => { if (!pending) onClose(); };

  return <Modal title={`Approval needed: ${nodeName}`} description="This run is paused. Read the full text, then edit the response and approve or reject."
    className="approval-dialog sm:max-w-[min(900px,calc(100vw-32px))]" onClose={close}
    footer={<>
      <Button variant="outline" size="sm" onClick={close} disabled={pending}>Decide later</Button>
      <span className="flex-1" />
      <Button variant="outline" size="sm" onClick={() => void decide(false)} disabled={pending}>Reject</Button>
      <Button size="sm" className="primary" onClick={() => void decide(true)} disabled={pending}>{pending ? 'Saving…' : 'Approve'}</Button>
    </>}>
    <div className="approval-message scrollbar-thin mb-4 max-h-[min(46dvh,420px)] max-[600px]:max-h-[34dvh] overflow-y-auto rounded-lg border bg-secondary" role="document" aria-label="Approval text" tabIndex={0} data-autofocus>
      <div className="whitespace-pre-wrap p-3.5 font-mono text-xs leading-[1.7] wrap-break-word">{message || 'This step has no message.'}</div>
    </div>
    {error && <p className="mb-3 text-xs text-destructive" role="alert">{error}</p>}
    <div className="approval-fields grid gap-4">
      <div className="field">
        <div className="field-heading mb-1.5 flex items-center justify-between gap-2 text-sm font-medium"><span>Response</span>
          {text !== defaultText && <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={pending} onClick={() => setText(defaultText)}>Restore original</Button>}
        </div>
        <Textarea rows={7} aria-label="Approval response" value={text} disabled={pending} onChange={(event) => setText(event.target.value)} />
        <small className="mt-1.5 block text-xs text-muted-foreground">On approve, passed to the next node. On reject, sent back as feedback. Supports <code>{'{{input}}'}</code>, <code>{'{{nodes.<id>.output}}'}</code> and other references.</small>
      </div>
    </div>
  </Modal>;
}
