import { useState } from 'react';
import { LibraryEntry } from '../../core/library.ts';
import { type ProviderDef } from '../../core/schema.ts';
import { NodeFields } from './NodeFields.tsx';
import { Icon } from './Icon.tsx';
import { Modal } from './Modal.tsx';
import { useConfirm } from './ConfirmProvider.tsx';
import { Button } from '@/components/ui/button';

export const newNodeEntry = (): LibraryEntry => ({
  id: `node-${crypto.randomUUID().slice(0, 8)}`, name: 'Untitled agent', type: 'agent', icon: 'bot', color: 'teal',
  description: '', config: { prompt: '{{start}}\n\n{{input}}', args: [], retries: 0 }, builtin: false,
});
export function NodeEditor({ entry, title, providers, defaultProvider = 'claude', library = false, allowTypeChange = false, onSave, onClose, onDelete, onExport, onReset, onDuplicate }: {
  entry: LibraryEntry; title: string; providers: ProviderDef[]; defaultProvider?: string; library?: boolean; allowTypeChange?: boolean;
  onSave: (entry: LibraryEntry) => Promise<void>; onClose: () => void; onDelete?: () => void; onExport?: (entry: LibraryEntry) => void; onReset?: () => void; onDuplicate?: (entry: LibraryEntry) => void;
}) {
  const confirm = useConfirm();
  const [draft, setDraft] = useState<LibraryEntry>(() => structuredClone(entry));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const update = (patch: Partial<LibraryEntry>) => setDraft((d) => ({ ...d, ...patch }));
  const close = () => {
    if (saving) return;
    if (JSON.stringify(draft) === JSON.stringify(entry)) return onClose();
    void confirm({ title: 'Discard node changes?', description: 'Unsaved configuration, appearance, and prompt edits will be lost.', confirmLabel: 'Discard', destructive: true }).then((ok) => { if (ok) onClose(); });
  };
  const save = async () => {
    const result = LibraryEntry.safeParse({ ...draft, name: draft.name.trim(), config: { ...draft.config, ...(draft.config.args ? { args: draft.config.args.filter(Boolean) } : {}), ...(draft.config.routes ? { routes: draft.config.routes.map((r: string) => r.trim()).filter(Boolean) } : {}) } });
    if (!result.success) return setError(result.error.issues.map((issue) => issue.message).join('; '));
    setSaving(true); setError('');
    try { await onSave(result.data as LibraryEntry); } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };
  return <Modal title={title} description={library ? 'Reusable defaults. Workflow nodes keep their own copies.' : 'Configure this node for the current workflow.'}
    onClose={close} className="node-editor sm:max-w-185" footer={<>
      {onDelete && <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onDelete}><Icon name="trash-2" size={14} /> Delete</Button>}
      {onExport && <Button variant="outline" size="sm" onClick={() => onExport(draft)}><Icon name="upload" size={14} /> Export</Button>}
      {onDuplicate && <Button variant="outline" size="sm" onClick={() => onDuplicate(draft)}><Icon name="copy" size={14} /> Duplicate</Button>}
      {onReset && <Button variant="outline" size="sm" onClick={onReset}>Reset defaults</Button>}
      <span className="flex-1" /><Button variant="outline" size="sm" onClick={close}>Cancel</Button><Button size="sm" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save node'}</Button>
    </>}>
    {error && <p role="alert" className="mb-4 text-xs text-destructive">{error}</p>}
    <NodeFields draft={draft} update={update} providers={providers} defaultProvider={defaultProvider} library={library} allowTypeChange={allowTypeChange} />
  </Modal>;
}
