import { useState } from 'react';
import { orc } from '../api.ts';
import { Field } from '../form.tsx';
import { errorMessage } from '../utils/errors.ts';
import { Icon } from './Icon.tsx';
import { Modal } from './Modal.tsx';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface ProjectDialogProps {
  onClose: () => void;
  onCreate: (name: string, cwd: string) => Promise<void>;
}

export function ProjectDialog({ onClose, onCreate }: ProjectDialogProps) {
  const [name, setName] = useState('');
  const [cwd, setCwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const pick = async () => {
    setError('');
    try {
      const folder = await orc.pickDirectory();
      if (folder) {
        setCwd(folder);
        if (!name.trim()) setName(folder.split(/[\\/]/).filter(Boolean).pop() || 'My project');
      }
    } catch (error) {
      setError(errorMessage(error));
    }
  };
  const create = async () => {
    setBusy(true);
    setError('');
    try { await onCreate(name.trim(), cwd); } catch (error) { setError(errorMessage(error)); } finally { setBusy(false); }
  };

  return (
    <Modal
      title="Create a project"
      description="Name your project and choose the folder your agents will work in."
      onClose={() => { if (!busy) onClose(); }}
      footer={(
        <>
          <span className="flex-1" />
          <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button size="sm" className="primary" data-testid="primary-action" disabled={busy || !name.trim() || !cwd} onClick={create}>
            <Icon name="plus" size={14} />
            {busy ? 'Creating…' : 'Create project'}
          </Button>
        </>
      )}
      className="project-dialog" dataTestId="project-dialog"
    >
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex flex-col gap-4">
        <Field label="Project name">
          <Input autoFocus maxLength={120} placeholder="e.g. Website redesign" value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Project folder" hint="Every workflow in this project runs in this folder.">
          <Button type="button" variant="outline" className="folder-picker h-auto w-full min-h-14 justify-start gap-3 border-dashed p-3 font-normal" data-testid="folder-picker" disabled={busy} onClick={() => void pick()}>
            <Icon name="folder-open" size={16} className="shrink-0" />
            <span className="min-w-0 flex-1 text-left text-sm break-all">{cwd || 'Choose a folder…'}</span>
            <Icon name="chevron-right" size={14} className="shrink-0 text-muted-foreground" />
          </Button>
        </Field>
        <Alert><Icon name="info" size={15} /><AlertDescription>Add as many workflows as you need, including multiple copies of the same one. Runs continue when you switch projects.</AlertDescription></Alert>
      </div>
    </Modal>
  );
}
