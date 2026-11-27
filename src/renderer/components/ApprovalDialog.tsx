import { useState } from 'react';
import { planPaneText, renderMarkdown } from '../markdown.ts';
import { Modal } from './Modal.tsx';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AppSelect } from '../form.tsx';
import './markdown.css';

export interface ApprovalDecision { approved: boolean; note?: string; text?: string; form?: Record<string, string | number | boolean | string[]> }
type FormSpec = NonNullable<NonNullable<import('../../core/schema.ts').NodeRun['waiting']>['form']>;
type Answer = string | number | boolean | string[];

/** Coerce the typed answer each field expects; an empty field stays empty so the engine can report it. */
const coerce = (field: FormSpec['fields'][number], value: string): Answer => {
  if (field.type === 'note') return '';
  if (field.type === 'multiselect') return value.split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
  if (field.type === 'boolean') return value === 'true';
  if (field.type === 'slider') return value.trim() ? Number(value) : field.min ?? 0;
  if (field.type === 'number' && value.trim()) return Number(value);
  return value;
};

const visible = (field: FormSpec['fields'][number], values: Record<string, Answer>) => {
  if (!field.showWhen) return true;
  const value = values[field.showWhen.key];
  return Array.isArray(value) ? value.includes(String(field.showWhen.equals)) : String(value ?? '') === String(field.showWhen.equals);
};

/** The control for one answer. Notes are shown as a callout and never collected. */
function Control({ field, values, setValue, disabled }: {
  field: FormSpec['fields'][number]; values: Record<string, Answer>; setValue: (key: string, value: Answer) => void; disabled: boolean;
}) {
  const id = `approval-${field.key}`;
  const label = field.label || field.key;
  const raw = String(values[field.key] ?? '');
  switch (field.type) {
    case 'note':
      return <div className="rounded-lg border bg-secondary px-3 py-2 text-xs leading-relaxed">
        {field.label && <strong className="block text-[11px] font-medium">{field.label}</strong>}
        <span className="text-muted-foreground">{field.description || 'No answer needed.'}</span>
      </div>;
    case 'boolean':
      return <div className="flex items-center gap-2 text-sm"><Checkbox id={id} checked={values[field.key] === true || raw === 'true'} disabled={disabled} onCheckedChange={(checked) => setValue(field.key, checked === true)} /><Label htmlFor={id} className="font-normal">{values[field.key] === true || raw === 'true' ? 'yes' : 'no'}</Label></div>;
    case 'enum':
      return <AppSelect ariaLabel={label} value={raw} disabled={disabled} onValueChange={(value) => setValue(field.key, value)} options={(field.options ?? []).map((option) => ({ value: option, label: option }))} />;
    case 'multiselect': {
      const selected = Array.isArray(values[field.key]) ? values[field.key] as string[] : [];
      return <div className="grid gap-1.5" role="group" aria-label={label}>
        {(field.options ?? []).map((option) => {
          const optionId = `${id}-${option.replace(/[^\w-]+/g, '-')}`;
          return <div className="flex items-center gap-2" key={option}>
            <Checkbox id={optionId} checked={selected.includes(option)} disabled={disabled} onCheckedChange={(checked) => setValue(field.key, checked === true ? [...selected, option] : selected.filter((item) => item !== option))} />
            <Label htmlFor={optionId} className="font-normal">{option}</Label>
          </div>;
        })}
      </div>;
    }
    case 'slider': {
      const number = raw.trim() ? Number(raw) : field.min ?? 0;
      return <div className="flex items-center gap-3">
        <input aria-label={label} type="range" min={field.min ?? 0} max={field.max ?? 100} step={field.step ?? 1} value={number} disabled={disabled} onChange={(event) => setValue(field.key, Number(event.target.value))} className="h-1.5 flex-1 accent-primary" />
        <span className="min-w-6 text-right text-xs tabular-nums text-muted-foreground">{number}</span>
      </div>;
    }
    case 'date':
      return <Input id={id} type="date" value={raw} disabled={disabled} onChange={(event) => setValue(field.key, event.target.value)} />;
    case 'number':
      return <Input id={id} type="number" min={field.min} max={field.max} step={field.step} value={raw} disabled={disabled} onChange={(event) => setValue(field.key, event.target.value)} />;
    case 'file':
      return <Input id={id} value={raw} disabled={disabled} placeholder="/path/to/file" onChange={(event) => setValue(field.key, event.target.value)} />;
    default:
      return <Textarea id={id} rows={3} value={raw} disabled={disabled} onChange={(event) => setValue(field.key, event.target.value)} />;
  }
}

/** One field per declared answer; fields whose showWhen no longer matches are hidden. */
function FormFields({ form, values, setValue, disabled }: {
  form: FormSpec; values: Record<string, Answer>; setValue: (key: string, value: Answer) => void; disabled: boolean;
}) {
  return <div className="approval-fields grid gap-4">
    {form.fields.filter((field) => visible(field, values)).map((field) => <div className="field" key={field.key}>
      {field.type === 'note' ? <Control field={field} values={values} setValue={setValue} disabled={disabled} /> : <>
        <div className="field-heading mb-1.5 flex items-center gap-1.5 text-sm font-medium">
          <Label htmlFor={`approval-${field.key}`}>{field.label || field.key}</Label>
          {field.required && <span className="text-destructive" aria-label="required">*</span>}
        </div>
        <Control field={field} values={values} setValue={setValue} disabled={disabled} />
        {field.description && <small className="mt-1.5 block text-xs text-muted-foreground">{field.description}</small>}
      </>}
    </div>)}
  </div>;
}

/** Full approval message in a scrollable pane, the form to fill in, and one response field for either decision. */
export function ApprovalDialog({ nodeName, message, defaultText, form, markdown, onDecide, onClose }: {
  nodeName: string; message: string; defaultText: string; form?: FormSpec; markdown?: boolean;
  onDecide: (decision: ApprovalDecision) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState(defaultText);
  const [view, setView] = useState<'rendered' | 'edit'>('rendered');
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => Object.fromEntries(
    (form?.fields ?? []).filter((field) => field.type !== 'note').map((field) => [field.key, coerce(field, form?.values[field.key] ?? '')]),
  ));
  // The rendered pane shows the message framing (e.g. "Review this plan: <plan>") until the user edits the text.
  const markdownDocument = planPaneText(text, defaultText, message);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const setValue = (key: string, value: Answer) => setAnswers((current) => ({ ...current, [key]: value }));

  const decide = async (approved: boolean) => {
    if (pending) return;
    setPending(true); setError('');
    // An untouched field keeps the node input as-is; an edited one is a template rendered by the engine.
    const response = text === defaultText ? undefined : text;
    const decision = form ? { form: answers } : {};
    try {
      await onDecide({ ...(approved ? { approved, text: response, ...decision } : { approved, note: response, ...decision }) });
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setPending(false); }
  };
  const close = () => { if (!pending) onClose(); };

  return <Modal title={`Approval needed: ${nodeName}`} description={form?.title || 'This run is paused. Read the full text, then edit the response and approve or reject.'}
    className="approval-dialog sm:max-w-[min(900px,calc(100vw-32px))]" onClose={close}
    footer={<>
      <Button variant="outline" size="sm" onClick={close} disabled={pending}>Decide later</Button>
      <span className="flex-1" />
      <Button variant="outline" size="sm" onClick={() => void decide(false)} disabled={pending}>Reject</Button>
      <Button size="sm" className="primary" onClick={() => void decide(true)} disabled={pending}>{pending ? 'Saving…' : 'Approve'}</Button>
    </>}>
    {markdown && (
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Plan</span>
        <div className="flex overflow-hidden rounded-md border border-border text-xs" role="group" aria-label="Plan view">
          <button type="button" className={`px-2 py-1 transition-colors ${view === 'rendered' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary'}`} aria-pressed={view === 'rendered'} onClick={() => setView('rendered')}>Rendered</button>
          <button type="button" className={`px-2 py-1 transition-colors ${view === 'edit' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary'}`} aria-pressed={view === 'edit'} onClick={() => setView('edit')}>Edit</button>
        </div>
      </div>
    )}
    <div className="approval-message scrollbar-thin mb-4 max-h-[min(46dvh,420px)] max-[600px]:max-h-[34dvh] overflow-y-auto rounded-lg border bg-secondary" role="document" aria-label={markdown ? 'Plan text' : 'Approval text'} tabIndex={0} data-autofocus>
      {markdown ? (
        view === 'rendered'
          ? <div className="markdown-body p-3.5 text-sm" dangerouslySetInnerHTML={{ __html: renderMarkdown(markdownDocument) }} />
          : <div className="whitespace-pre-wrap p-3.5 font-mono text-xs leading-[1.7] wrap-break-word">{text || 'This step has no message.'}</div>
      ) : (
        <div className="whitespace-pre-wrap p-3.5 font-mono text-xs leading-[1.7] wrap-break-word">{message || 'This step has no message.'}</div>
      )}
    </div>
    {error && <p className="mb-3 text-xs text-destructive" role="alert">{error}</p>}
    {form && <FormFields form={form} values={answers} setValue={setValue} disabled={pending} />}
    <div className="approval-fields mt-4 grid gap-4">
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
