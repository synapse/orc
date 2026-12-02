import { useState } from 'react';
import type { LibraryEntry } from '../../core/library.ts';
import type { NodeColor } from '../../core/schema.ts';
import { draftAgent } from '../../core/agent-gen.ts';
import { Field } from '../form.tsx';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AppSelect } from '../form.tsx';
import { Modal } from './Modal.tsx';

/**
 * Draft an agent from a name and a purpose: the prompt body, the node type and its defaults are written for you, and the
 * node lands in the library (and on the canvas) ready to configure. Pasting a prompt keeps it verbatim.
 */
export function AgentWizard({ canPlace, taken = [], onSave, onClose }: {
  canPlace: boolean;
  taken?: string[];
  onSave: (entry: LibraryEntry, place: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [prompt, setPrompt] = useState('');
  const [type, setType] = useState<'agent' | 'review'>('agent');
  const [place, setPlace] = useState(canPlace);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const color: NodeColor = type === 'review' ? 'purple' : 'teal';

  // Preview exactly what saving writes; an invalid draft reports itself instead of throwing.
  let draft: LibraryEntry | undefined;
  try { draft = draftAgent({ name, purpose, prompt: prompt.trim() || undefined, type, color, taken }); }
  catch (e) { draft = undefined; void e; }

  const save = async () => {
    if (!draft) return setError('The draft needs a name of letters, digits, spaces, _ or -.');
    setSaving(true); setError('');
    try { await onSave(draft, place && canPlace); } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };

  return <Modal title="Draft an agent" description="Describe what it should do; Orc writes the node and its prompt."
    className="sm:max-w-150" onClose={() => { if (!saving) onClose(); }}
    footer={<>
      <span className="flex-1" /><Button variant="outline" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
      <Button size="sm" className="primary" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save agent'}</Button>
    </>}>
    {error && <p role="alert" className="mb-4 text-xs text-destructive">{error}</p>}
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><Input value={name} placeholder="Security reviewer" onChange={(event) => setName(event.target.value)} data-autofocus /></Field>
        <Field label="Kind"><AppSelect ariaLabel="Kind" value={type} onValueChange={(value) => setType(value === 'review' ? 'review' : 'agent')} options={[{ value: 'agent', label: 'Agent · one output' }, { value: 'review', label: 'Review · good / bad exits' }]} /></Field>
      </div>
      <Field label="Purpose" hint="One or two sentences: what it does and what it should look for. The first sentence becomes the node's description.">
        <Textarea rows={4} value={purpose} placeholder="Review the change for injection, secret leakage and missing authorization." onChange={(event) => setPurpose(event.target.value)} />
      </Field>
      <Field label="Existing prompt" hint="Optional. Paste a prompt you already use and it is kept verbatim — only the node's wiring is drafted.">
        <Textarea className="prompt" rows={6} value={prompt} placeholder="Leave empty to draft the body from the purpose." onChange={(event) => setPrompt(event.target.value)} />
      </Field>
      <Field label="Preview" hint="What the node's prompt will be.">
        <pre className="scrollbar-thin max-h-40 overflow-y-auto rounded-lg border bg-secondary p-3 text-[11px] whitespace-pre-wrap">{draft?.config.prompt ?? '—'}</pre>
      </Field>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2 text-sm"><Checkbox id="place-agent" checked={place} disabled={!canPlace} onCheckedChange={(checked) => setPlace(checked === true)} /><Label htmlFor="place-agent" className="font-normal">Add it to the current workflow</Label></div>
        <span className="text-xs text-muted-foreground">Saved to the node library either way.</span>
      </div>
    </div>
  </Modal>;
}
