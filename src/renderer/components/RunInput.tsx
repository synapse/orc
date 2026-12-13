import { useState } from 'react';
import type { AskDefinition } from '../../core/asks.ts';
import { orc } from '../api.ts';
import { useConfirm } from './ConfirmProvider.tsx';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { AppSelect } from '../form.tsx';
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
 * The answer control for one run input: a textarea for `{{ask}}` text, radio/select and checkbox
 * lists for `{{chooseOne}}` / `{{chooseMany}}` (labels shown, values stored), and a path input with a
 * Browse button for both file kinds — `{{filePath}}` passes the picked path to the run, while
 * `{{fileRead}}` collects the path the same way and the run reads its contents (the dialog never shows them).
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
  if (ask.kind === 'singleChoice' || ask.kind === 'multiChoice') {
    const options = ask.options ?? [];
    const slug = (s: string) => s.replace(/[^\w-]+/g, '-');
    if (ask.kind === 'singleChoice') {
      const selected = options.some((o) => o.value === value) ? value : '';
      if (options.length <= 5) {
        return (
          <RadioGroup aria-label={ask.title} id={id} aria-describedby={describedBy} value={selected} disabled={disabled} onValueChange={onChange} className="flex flex-col gap-1.5" data-testid="choose-one">
            {options.map((option) => {
              const optionId = `${id ?? ask.key}-${slug(option.value)}`;
              return (
                <div className="flex items-center gap-2" key={option.value}>
                  <RadioGroupItem id={optionId} value={option.value} disabled={disabled} />
                  <Label htmlFor={optionId} className="font-normal">{option.label}</Label>
                </div>
              );
            })}
          </RadioGroup>
        );
      }
      return (
        <div data-testid="choose-one">
          <AppSelect ariaLabel={ask.title} value={selected} disabled={disabled} onValueChange={onChange} options={options.map((o) => ({ value: o.value, label: o.label }))} />
        </div>
      );
    }
    const selected = value.split(/[,\n]/).map((v) => v.trim()).filter(Boolean);
    return (
      <div className="grid gap-1.5" role="group" aria-label={ask.title} id={id} aria-describedby={describedBy} data-testid="choose-many">
        {options.map((option) => {
          const optionId = `${id ?? ask.key}-${slug(option.value)}`;
          const next = selected.includes(option.value) ? selected.filter((v) => v !== option.value) : [...selected, option.value];
          return (
            <div className="flex items-center gap-2" key={option.value}>
              <Checkbox id={optionId} checked={selected.includes(option.value)} disabled={disabled} onCheckedChange={() => onChange(next.join(', '))} />
              <Label htmlFor={optionId} className="font-normal">{option.label}</Label>
            </div>
          );
        })}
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
