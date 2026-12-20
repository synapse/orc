import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import './components/node-colors.css';
import { Icon } from './components/Icon.tsx';
import { Help } from './components/Help.tsx';
import { NODE_ICONS } from '../core/library.ts';
import { NODE_COLORS, type NodeColor } from '../core/schema.ts';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { RunInput } from './components/RunInput.tsx';
import { cn } from '@/lib/utils';

type ControlProps = { id?: string; 'aria-describedby'?: string };

export function Field({ label, children, hint, help }: {
  label: string;
  children: ReactNode;
  hint?: ReactNode;
  help?: ReactNode;
}) {
  const id = useId();
  const control = isValidElement(children)
    && ([Text, Lines, KV, Seconds, Input, Textarea, RunInput].includes(children.type as typeof Text)
      || typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type));
  const labelNode = control ? <Label htmlFor={id}>{label}</Label> : <Label>{label}</Label>;

  return (
    <div className="field grid min-w-0 content-start gap-1.5 text-sm" data-testid="field">
      <div className="flex items-center gap-1.5">
        {labelNode}
        {help && <Help label={`About ${label}`}>{help}</Help>}
      </div>

      {control
        ? cloneElement(children as ReactElement<ControlProps>, {
          id,
          'aria-describedby': hint ? `${id}-hint` : undefined,
        })
        : children}

      {hint && (
        <small id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">
          {hint}
        </small>
      )}
    </div>
  );
}

/** Text input that maps an empty value to `undefined`. */
export const Text = ({ value, onChange, ...p }: {
  value?: string;
  onChange: (v: string | undefined) => void;
  placeholder?: string;
  id?: string;
}) => (
  <Input value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} {...p} />
);

export const Lines = ({ value, onChange, rows = 3, id }: {
  value: string[];
  onChange: (v: string[]) => void;
  rows?: number;
  id?: string;
}) => {
  const [text, setText] = useState(() => value.join('\n')); // local text so partial lines survive typing
  const committed = useRef(value.join('\n'));

  // An outside change (reset defaults, a type switch) replaces the text; this component's own commits do not.
  useEffect(() => {
    const next = value.join('\n');
    if (next === committed.current) return;
    committed.current = next;
    setText(next);
  }, [value]);

  return (
    <Textarea
      id={id}
      rows={rows}
      value={text}
      spellCheck={false}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        committed.current = t;
        onChange(t.split('\n'));
      }}
    />
  );
};

const kvText = (r: Record<string, string>) => Object.entries(r).map(([k, v]) => `${k}=${v}`).join('\n');
const parseKv = (s: string) => Object.fromEntries(s.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1)]));

export function KV({ value, onChange, id }: {
  value: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
  id?: string;
}) {
  const [text, setText] = useState(kvText(value)); // local text so partial lines survive typing

  return (
    <Textarea
      id={id}
      rows={3}
      value={text}
      spellCheck={false}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseKv(e.target.value));
      }}
    />
  );
}

/** Advanced structured settings: edit the JSON in place; a half-typed value stays visible, valid JSON commits. */
export function JsonValue({ value, onChange, rows = 5, id, valid = () => true }: {
  value: unknown;
  onChange: (v: any) => void;
  rows?: number;
  id?: string;
  valid?: (v: any) => boolean;
}) {
  const [text, setText] = useState(() => JSON.stringify(value ?? null, null, 2));

  return (
    <Textarea
      id={id}
      rows={rows}
      spellCheck={false}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        try {
          const parsed = JSON.parse(e.target.value || 'null');
          if (valid(parsed)) onChange(parsed);
        } catch {
          /* keep typing */
        }
      }}
    />
  );
}

/** One row of a named list: `draft` is what the name input shows, `key` the last committed name. */
type NamedRow = { uid: string; key: string; draft: string; value: string };
const NAME_PATTERN = /^[\w-]+$/;

/**
 * Structured editor for a name → text map (output ports, mode directives). A valid, unique name commits as it is typed;
 * an invalid or duplicate draft keeps the last valid name and shows why until it is fixed. Value edits commit at once.
 * `suggestions` fills a datalist of names already present in the graph.
 */
export function NamedValues({ label, value, onChange, addLabel, newName, namePlaceholder, valuePlaceholder, valueRows = 3, suggestions = [], description, help, empty, rowNote }: {
  label: string;
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  addLabel: string;
  newName: string;
  namePlaceholder?: string;
  valuePlaceholder?: string;
  valueRows?: number;
  suggestions?: string[];
  description?: ReactNode;
  help?: ReactNode;
  empty?: ReactNode;
  rowNote?: (key: string) => ReactNode;
}) {
  const listId = useId();
  const descriptionId = useId();
  const toRows = (record: Record<string, string>): NamedRow[] =>
    Object.entries(record).map(([key, text]) => ({ uid: crypto.randomUUID(), key, draft: key, value: text }));
  const [rows, setRows] = useState(() => toRows(value));
  const [focusUid, setFocusUid] = useState<string>();
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const committed = useRef(JSON.stringify(value));

  // An outside change (reset defaults, a type switch) replaces the rows; this component's own commits do not.
  useEffect(() => {
    const next = JSON.stringify(value);
    if (next === committed.current) return;
    committed.current = next;
    setRows(toRows(value));
  }, [value]);

  // A new row is named but not yet chosen: focus the name and select it, so typing replaces "port" instead of appending.
  useEffect(() => {
    if (!focusUid) return;
    const input = inputs.current[focusUid];
    input?.focus();
    input?.select();
    setFocusUid(undefined);
  }, [focusUid]);

  const publish = (nextRows: NamedRow[]) => {
    const next = Object.fromEntries(nextRows.map((row) => [row.key, row.value]));
    committed.current = JSON.stringify(next);
    setRows(nextRows);
    onChange(next);
  };

  const nameError = (row: NamedRow) => {
    const draft = row.draft.trim();
    if (!draft) return 'Give this a name.';
    if (!NAME_PATTERN.test(draft)) return 'Use letters, digits, _ and - only.';
    if (rows.some((other) => other.uid !== row.uid && other.key === draft)) return 'That name is already used.';
    return '';
  };

  const commitName = (row: NamedRow) => {
    const draft = row.draft.trim();
    if (nameError({ ...row, draft })) return;
    if (draft === row.draft && draft === row.key) return;
    publish(rows.map((other) => (other.uid === row.uid ? { ...other, key: draft, draft } : other)));
  };

  /** A valid, unique name commits as it is typed, so closing the panel never drops a rename; an invalid one waits. */
  const rename = (row: NamedRow, draft: string) => {
    const next = rows.map((other) => (other.uid === row.uid ? { ...other, draft } : other));
    if (nameError({ ...row, draft, key: row.key })) return setRows(next);
    publish(next.map((other) => (other.uid === row.uid ? { ...other, key: draft.trim(), draft } : other)));
  };

  const add = () => {
    let name = newName;
    for (let n = 2; rows.some((row) => row.key === name || row.draft === name); n++) name = `${newName}-${n}`;
    const uid = crypto.randomUUID();
    publish([...rows, { uid, key: name, draft: name, value: '' }]);
    setFocusUid(uid);
  };

  const names = [...new Set(suggestions.filter((name) => name && NAME_PATTERN.test(name)))];

  return (
    <div className="field grid min-w-0 content-start gap-2 text-sm" data-testid="field">
      <div className="flex items-center gap-1.5">
        <Label>{label}</Label>
        {help && <Help label={`About ${label}`}>{help}</Help>}
      </div>

      {description && (
        <small id={descriptionId} className="text-xs leading-relaxed text-muted-foreground">
          {description}
        </small>
      )}

      {names.length > 0 && (
        <datalist id={listId}>
          {names.map((name) => <option key={name} value={name} />)}
        </datalist>
      )}

      {rows.length === 0 && empty && (
        <p className="rounded-lg border border-dashed px-2.5 py-2 text-xs text-muted-foreground">
          {empty}
        </p>
      )}

      {rows.map((row, index) => {
        const error = nameError(row);
        return (
          <div key={row.uid} className="grid gap-1.5 rounded-lg border bg-secondary/30 p-2">
            <div className="flex items-center gap-1">
              <Input
                aria-label={`${label} name ${index + 1}`}
                aria-invalid={!!error}
                aria-describedby={description ? descriptionId : undefined}
                list={names.length ? listId : undefined}
                className="h-7 font-mono text-xs"
                value={row.draft}
                placeholder={namePlaceholder}
                ref={(node) => { inputs.current[row.uid] = node; }}
                onChange={(event) => rename(row, event.target.value)}
                onBlur={() => commitName(row)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${row.key}`}
                title="Remove"
                onClick={() => publish(rows.filter((other) => other.uid !== row.uid))}
              >
                <Icon name="x" size={14} />
              </Button>
            </div>

            {error && <span role="alert" className="text-[11px] text-destructive">{error}</span>}

            <Textarea
              aria-label={`${label} value ${index + 1}`}
              aria-describedby={description ? descriptionId : undefined}
              className="prompt text-xs"
              rows={valueRows}
              spellCheck={false}
              value={row.value}
              placeholder={valuePlaceholder}
              onChange={(event) => publish(rows.map((other) => (
                other.uid === row.uid ? { ...other, value: event.target.value } : other
              )))}
            />

            {!error && rowNote && (
              <div className="text-[11px] leading-relaxed text-muted-foreground">
                {rowNote(row.key)}
              </div>
            )}
          </div>
        );
      })}

      <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={add}><Icon name="plus" size={13} /> {addLabel}</Button>
    </div>
  );
}

export const Seconds = ({ value, onChange, id }: {
  value?: number;
  onChange: (v: number | undefined) => void;
  id?: string;
}) => (
  <Input
    id={id}
    type="number"
    min={1}
    value={value ? value / 1000 : ''}
    placeholder="workflow default"
    onChange={(e) => onChange(e.target.value ? Math.round(Number(e.target.value) * 1000) : undefined)}
  />
);

export interface AppSelectOption { value: string; label: string; disabled?: boolean }

/** Radix treats an empty string as "no selection", so an explicit empty option needs a sentinel. */
const EMPTY_VALUE = 'orc-empty';

/** Thin wrapper over shadcn Select for the app's option-array fields. */
export function AppSelect({ value, onValueChange, options, placeholder = 'Select…', ariaLabel, disabled, className }: {
  value?: string;
  onValueChange: (value: string) => void;
  options: AppSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const hasEmptyOption = options.some((option) => option.value === '');
  const selection = hasEmptyOption ? (value || EMPTY_VALUE) : value;

  return (
    <Select
      value={selection}
      // Base UI resolves the trigger label from `items`; without it the closed
      // trigger falls back to the placeholder instead of the selected label.
      items={options.map((option) => ({ value: option.value || EMPTY_VALUE, label: option.label }))}
      onValueChange={(next) => onValueChange(next == null || next === EMPTY_VALUE ? '' : String(next))}
      disabled={disabled}
    >
      <SelectTrigger aria-label={ariaLabel} className={cn('w-full min-w-0', className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>

      <SelectContent>
        {options.map((option) => (
          <SelectItem
            key={option.value || EMPTY_VALUE}
            value={option.value || EMPTY_VALUE}
            disabled={option.disabled}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Shared Lucide icon palette. */
export function IconPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(next) => { if (typeof next === 'string' && next) onChange(next); }}
      className="grid w-full grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1"
      aria-label="Icon"
    >
      {NODE_ICONS.map((ic) => (
        <ToggleGroupItem
          key={ic}
          value={ic}
          aria-label={`Icon ${ic}`}
          title={ic}
          className="h-9 w-full rounded-md text-muted-foreground hover:text-foreground data-pressed:border-primary data-pressed:bg-primary/10 data-pressed:text-foreground"
        >
          <Icon name={ic} />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function ColorPicker({ value, onChange }: { value: NodeColor; onChange: (v: NodeColor) => void }) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(next) => { if (next) onChange(next as NodeColor); }}
      className="grid w-full grid-cols-6 gap-2"
      aria-label="Colour"
    >
      {NODE_COLORS.map((c) => (
        <ToggleGroupItem
          key={c}
          value={c}
          aria-label={c}
          title={c}
          className={`swatch c-${c} size-6 justify-self-center rounded-full! border-3 border-card bg-(--nc) p-0 outline outline-1 outline-transparent data-pressed:outline-(--nc)`}
          data-testid="swatch"
        />
      ))}
    </ToggleGroup>
  );
}
