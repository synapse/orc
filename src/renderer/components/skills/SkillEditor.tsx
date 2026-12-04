import { useState } from 'react';
import { SkillDefinition } from '../../../core/schema.ts';
import { ColorPicker, Field, IconPicker } from '../../form.tsx';
import { Icon } from '../Icon.tsx';
import { Modal } from '../Modal.tsx';
import { useConfirm } from '../ConfirmProvider.tsx';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { MarkdownTextarea } from '../MarkdownText.tsx';

export function SkillEditor({ skill, onSave, onClose, onDelete, onReset, onDuplicate, onExport }: {
  skill: SkillDefinition; onSave: (skill: SkillDefinition) => Promise<void>; onClose: () => void;
  onDelete?: () => Promise<void>; onReset?: () => Promise<void>; onDuplicate: (skill: SkillDefinition) => void; onExport: (skill: SkillDefinition) => Promise<void>;
}) {
  const confirm = useConfirm();
  const [draft, setDraft] = useState(() => structuredClone(skill));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const update = (patch: Partial<SkillDefinition>) => setDraft((value) => ({ ...value, ...patch }));
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); } catch (error) { setError((error as Error).message); } finally { setBusy(false); }
  };
  const close = () => {
    if (busy) return;
    if (JSON.stringify(draft) === JSON.stringify(skill)) return onClose();
    void confirm({ title: 'Discard skill changes?', description: 'Unsaved instruction and appearance edits will be lost.', confirmLabel: 'Discard', destructive: true }).then((ok) => { if (ok) onClose(); });
  };
  const save = () => perform(async () => {
    const parsed = SkillDefinition.parse(draft);
    await onSave(parsed);
  });

  return (
    <Modal
      title="Edit skill"
      description="Reusable instructions. Saving updates every attachment for future runs."
      onClose={close}
      className="skill-editor sm:max-w-[min(800px,calc(100vw-48px))]" dataTestId="skill-editor"
      footer={(
        <>
          {onDelete && <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => void perform(onDelete)}>Delete</Button>}
          {onReset && <Button variant="outline" size="sm" disabled={busy} onClick={() => void perform(onReset)}>Reset defaults</Button>}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void perform(() => onExport(draft))}>Export .md</Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onDuplicate(draft)}>Duplicate</Button>
          <span className="flex-1" />
          <Button variant="outline" size="sm" disabled={busy} onClick={close}>Cancel</Button>
          <Button size="sm" className="primary" data-testid="primary-action" disabled={busy} onClick={() => void save()}>Save skill</Button>
        </>
      )}
    >
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      <div className="flex flex-col gap-4">
        <Field label="Skill name"><Input value={draft.name} onChange={(event) => update({ name: event.target.value })} /></Field>
        <Field label="Description"><Input value={draft.description} onChange={(event) => update({ description: event.target.value })} /></Field>
        <Field label="Instructions" hint="Markdown added literally to the node’s agent prompt. Execution settings belong to the node."><MarkdownTextarea className="prompt min-h-80" previewClassName="min-h-80" data-testid="prompt-textarea" rows={16} value={draft.instructions} onChange={(instructions) => update({ instructions })} /></Field>
        <Collapsible className="advanced rounded-lg border px-3">
          <CollapsibleTrigger className="advanced-summary group flex w-full items-center justify-between py-2.5 text-left text-sm font-medium">Appearance<Icon name="chevron-down" size={15} className="text-muted-foreground transition-transform group-data-[state=open]:rotate-180" /></CollapsibleTrigger>
          <CollapsibleContent>
            <div className="flex flex-col gap-4 pb-3">
              <Field label="Icon"><IconPicker value={draft.icon} onChange={(icon) => update({ icon })} /></Field>
              <Field label="Color"><ColorPicker value={draft.color} onChange={(color) => update({ color })} /></Field>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>
    </Modal>
  );
}
