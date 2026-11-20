import { useState } from 'react';
import { Field } from '../form.tsx';
import { Icon } from './Icon.tsx';
import { Modal } from './Modal.tsx';
import type { Meta } from './workflow-model.ts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

export function WorkflowSettings({ meta, onClose, onSave, onRemove, onDuplicate, onExport, onSaveTemplate }: {
  meta: Meta;
  onClose: () => void;
  onSave: (meta: Meta) => void;
  onRemove: () => void;
  onDuplicate: (meta: Meta) => void;
  onExport: (meta: Meta) => void;
  onSaveTemplate: (meta: Meta) => void;
}) {
  const [draft, setDraft] = useState(meta);

  return (
    <Modal
      title="Workflow settings"
      onClose={onClose}
      footer={(
        <>
          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onRemove}><Icon name="trash-2" size={14} /> Remove</Button>
          <span className="flex-1" />
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={!draft.name.trim()} onClick={() => onSave({ ...draft, name: draft.name.trim() })}>Save changes</Button>
        </>
      )}
    >
      <Field label="Workflow name"><Input aria-label="Workflow name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
      <Field label="Description"><Textarea rows={3} value={draft.description ?? ''} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></Field>
      <Field label="Default node timeout · seconds"><Input type="number" min={1} value={draft.settings.defaultTimeoutMs / 1000} onChange={(event) => setDraft({ ...draft, settings: { defaultTimeoutMs: Math.max(1, Number(event.target.value)) * 1000 } })} /></Field>
      <div className="flex flex-col items-stretch gap-2 border-t pt-3">
        <Button variant="outline" size="sm" className="justify-start" onClick={() => onDuplicate(draft)}><Icon name="copy" size={15} /> Duplicate in project</Button>
        <Button variant="outline" size="sm" className="justify-start" onClick={() => onSaveTemplate(draft)}><Icon name="layers" size={15} /> Save to workflow library</Button>
        <Button variant="outline" size="sm" className="justify-start" onClick={() => onExport(draft)}><Icon name="upload" size={15} /> Export workflow</Button>
      </div>
    </Modal>
  );
}
