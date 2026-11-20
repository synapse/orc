import { cloneElement, isValidElement, useId, useState, type ReactElement, type ReactNode } from 'react';
import './components/node-colors.css';
import { Icon } from './components/Icon.tsx';
import { Help } from './components/Help.tsx';
import { NODE_ICONS } from '../core/library.ts';
import { NODE_COLORS, type NodeColor } from '../core/schema.ts';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

type ControlProps = { id?: string; 'aria-describedby'?: string };

export function Field({ label, children, hint, help }: { label: string; children: ReactNode; hint?: ReactNode; help?: ReactNode }) {
  const id = useId();
  const control = isValidElement(children)
    && ([Text, Lines, KV, Seconds, Input, Textarea].includes(children.type as typeof Text)
      || typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type));
  const labelNode = control ? <Label htmlFor={id}>{label}</Label> : <Label>{label}</Label>;
  return <div className="field grid min-w-0 gap-1.5 text-sm">
    <div className="flex items-center gap-1.5">{labelNode}{help && <Help label={`About ${label}`}>{help}</Help>}</div>
    {control ? cloneElement(children as ReactElement<ControlProps>, { id, 'aria-describedby': hint ? `${id}-hint` : undefined }) : children}
    {hint && <small id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">{hint}</small>}
  </div>;
}

/** Text input that maps an empty value to `undefined`. */
export const Text = ({ value, onChange, ...p }: { value?: string; onChange: (v: string | undefined) => void; placeholder?: string; id?: string }) => (
  <Input value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} {...p} />
);

export const Lines = ({ value, onChange, rows = 3, id }: { value: string[]; onChange: (v: string[]) => void; rows?: number; id?: string }) => (
  <Textarea id={id} rows={rows} value={value.join('\n')} onChange={(e) => onChange(e.target.value.split('\n'))} spellCheck={false} />
);

const kvText = (r: Record<string, string>) => Object.entries(r).map(([k, v]) => `${k}=${v}`).join('\n');
const parseKv = (s: string) => Object.fromEntries(s.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1)]));

export function KV({ value, onChange, id }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void; id?: string }) {
  const [text, setText] = useState(kvText(value)); // local text so partial lines survive typing
  return <Textarea id={id} rows={3} value={text} spellCheck={false} onChange={(e) => { setText(e.target.value); onChange(parseKv(e.target.value)); }} />;
}

export const Seconds = ({ value, onChange, id }: { value?: number; onChange: (v: number | undefined) => void; id?: string }) => (
  <Input id={id} type="number" min={1} value={value ? value / 1000 : ''} placeholder="workflow default"
    onChange={(e) => onChange(e.target.value ? Math.round(Number(e.target.value) * 1000) : undefined)} />
);

export interface AppSelectOption { value: string; label: string; disabled?: boolean }

/** Radix treats an empty string as "no selection", so an explicit empty option needs a sentinel. */
const EMPTY_VALUE = 'orc-empty';

/** Thin wrapper over shadcn Select for the app's option-array fields. */
export function AppSelect({ value, onValueChange, options, placeholder = 'Select…', ariaLabel, disabled, className }: {
  value?: string; onValueChange: (value: string) => void; options: AppSelectOption[];
  placeholder?: string; ariaLabel?: string; disabled?: boolean; className?: string;
}) {
  const hasEmptyOption = options.some((option) => option.value === '');
  const selection = hasEmptyOption ? (value ? value : EMPTY_VALUE) : value;
  return <Select value={selection} onValueChange={(next) => onValueChange(next === EMPTY_VALUE ? '' : next)} disabled={disabled}>
    <SelectTrigger aria-label={ariaLabel} className={cn('w-full min-w-0', className)}><SelectValue placeholder={placeholder} /></SelectTrigger>
    <SelectContent>{options.map((option) => <SelectItem key={option.value || EMPTY_VALUE} value={option.value || EMPTY_VALUE} disabled={option.disabled}>{option.label}</SelectItem>)}</SelectContent>
  </Select>;
}

/** Shared Lucide icon palette. */
export function IconPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <ToggleGroup type="single" value={value} onValueChange={(next) => { if (next) onChange(next); }} className="grid w-full grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1" aria-label="Icon">
      {NODE_ICONS.map((ic) => (
        <ToggleGroupItem key={ic} value={ic} aria-label={`Icon ${ic}`} title={ic} className="h-9 w-full rounded-md text-muted-foreground hover:text-foreground data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-foreground"><Icon name={ic} /></ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function ColorPicker({ value, onChange }: { value: NodeColor; onChange: (v: NodeColor) => void }) {
  return (
    <ToggleGroup type="single" value={value} onValueChange={(next) => { if (next) onChange(next as NodeColor); }} className="grid w-full grid-cols-6 gap-2" aria-label="Colour">
      {NODE_COLORS.map((c) => (
        <ToggleGroupItem key={c} value={c} aria-label={c} title={c} className={`swatch c-${c} size-6 justify-self-center rounded-full! border-3 border-card bg-(--nc) p-0 outline outline-1 outline-transparent data-[state=on]:outline-(--nc)`} />
      ))}
    </ToggleGroup>
  );
}
