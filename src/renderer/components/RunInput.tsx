import { useState } from 'react';
import type { AskDefinition } from '../../core/asks.ts';
import { orc } from '../api.ts';
import { useConfirm } from './ConfirmProvider.tsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Icon } from './Icon.tsx';
import { errorMessage } from '../utils/errors.ts';

function BrowseButton({ label, title, testId, disabled, picking, onPick, align = 'shrink-0' }: {
  label: string;
  title: string;
  testId: string;
  disabled: boolean;
  picking: boolean;
  onPick: () => void;
  align?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={align}
      data-testid={testId}
      aria-label={label}
      disabled={disabled || picking}
      title={title}
      onClick={() => void onPick()}
    >
      <Icon name="folder" size={14} />
      Browse…
    </Button>
  );
}

function Feedback({ error, unavailable }: { error: string; unavailable: string }) {
  return (
    <>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {unavailable && <p className="text-xs text-muted-foreground">File picker unavailable — restart Orc, {unavailable}.</p>}
    </>
  );
}

/**
 * The answer control for one run input: a textarea for `{{ask}}` text, and a path input with a Browse
 * button for both file kinds — `{{filePath}}` passes the picked path to the run, while `{{fileRead}}`
 * collects the path the same way and the run reads its contents (the dialog never shows them).
 * Shared by the run dialog and the schedule editor so both hosts collect the same inputs the same way. `id` / `aria-describedby` are injected by `Field` so the label and hint stay associated.
 */
export function RunInput({ ask, value, onChange, disabled, autoFocus, rows = 4, placeholder, id, 'aria-describedby': describedBy }: {
  ask: AskDefinition;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  rows?: number;
  placeholder?: string;
  id?: string;
  'aria-describedby'?: string;
}) {
  const confirm = useConfirm();
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  if (ask.kind === 'filePath' || ask.kind === 'fileRead') {
    const fileRead = ask.kind === 'fileRead';
    // A mixed build (renderer newer than the running main process) fails legibly instead of throwing.
    const canPick = typeof (fileRead ? orc.pickFileRead : orc.pickFile) === 'function';
    const pick = async () => {
      setPicking(true);
      setError('');
      try {
        const picked = fileRead ? await orc.pickFileRead() : await orc.pickFile();
        if (!picked) return; // cancel (or an empty pick) never wipes what is already typed
        if (value && !(await confirm({ title: `Replace the current path for “${ask.title}”?`, confirmLabel: 'Replace', cancelLabel: 'Keep it' }))) return;
        onChange(picked);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setPicking(false);
      }
    };
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <Input
            autoFocus={autoFocus}
            data-testid="file-path"
            value={value}
            placeholder="/path/to/file"
            disabled={disabled || picking}
            id={id}
            aria-describedby={describedBy}
            onChange={(e) => onChange(e.target.value)}
          />
          <BrowseButton
            label={`Browse for “${ask.title}”`}
            title={canPick ? (fileRead ? 'Pick a Markdown or text file' : 'Pick a file') : 'File picker unavailable — restart Orc, or type the path'}
            testId={fileRead ? 'pick-file-read-button' : 'pick-file-button'}
            disabled={disabled || !canPick}
            picking={picking}
            onPick={pick}
            align="shrink-0"
          />
        </div>
        <Feedback error={error} unavailable={canPick ? '' : 'or type the path'} />
      </div>
    );
  }
  return (
    <Textarea
      autoFocus={autoFocus}
      rows={rows}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      id={id}
      aria-describedby={describedBy}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
