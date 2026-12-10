import { useId, useMemo, useState } from 'react';
import { findAskDefinitions, keptAnswersForKinds } from '../../../core/asks.ts';
import { useAutomations } from '../../hooks/useAutomations.ts';
import {
  describeTiming, nextOccurrence, validateTiming, type Automation, type TimingKind,
} from '../../../core/schedule.ts';
import type { Workflow } from '../../../core/schema.ts';
import { errorMessage } from '../../utils/errors.ts';
import { useConfirm } from '../ConfirmProvider.tsx';
import { AppSelect, Field } from '../../form.tsx';
import { Icon } from '../Icon.tsx';
import { RunInput } from '../RunInput.tsx';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const ZONES = [
  'UTC', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York',
  'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney',
];
const WEEKDAYS = [
  { value: 1, label: 'Mon' }, { value: 2, label: 'Tue' }, { value: 3, label: 'Wed' }, { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' }, { value: 7, label: 'Sun' },
];
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const defaultTiming = (kind: TimingKind['kind'], timeZone = localZone(), time = '09:00'): TimingKind => {
  switch (kind) {
    case 'after': return { kind, afterSeconds: 3600 };
    case 'at': return { kind, at: new Date(Date.now() + 3_600_000).toISOString() };
    case 'every': return { kind, everySeconds: 3600 };
    case 'daily': return { kind, time, timeZone };
    case 'weekly': return { kind, time, timeZone, weekdays: [1, 2, 3, 4, 5] };
  }
};

const toLocalInput = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** One schedule's form, shared by the Workflow settings tab and the sidebar Automations pane. */
export function AutomationEditor({ workflow, projectId, automation, onSaved, onDeleted, onCancel }: {
  workflow: Workflow;
  projectId: string;
  automation?: Automation;
  onSaved: (automation: Automation) => void;
  onDeleted?: () => void;
  onCancel?: () => void;
}) {
  const { save, remove, runNow } = useAutomations();
  const confirm = useConfirm();
  const zoneListId = useId();
  const [title, setTitle] = useState(automation?.title ?? workflow.name);
  const [timing, setTiming] = useState<TimingKind>(automation?.timing ?? defaultTiming('daily'));
  const asks = findAskDefinitions(workflow);
  // Saved answers collected for a different kind of input under the same title are dropped on open, not
  // silently re-labelled with the workflow's current kind on save (which would defeat the fire-time check).
  const [answers, setAnswers] = useState<Record<string, string>>(() => keptAnswersForKinds(automation?.answers ?? {}, automation?.answersKinds, asks).answers);
  const droppedTitles = asks
    .filter((ask) => (
      automation?.answers?.[ask.key] !== undefined
      && answers[ask.key] === undefined
      && automation.answersKinds?.[ask.key] !== undefined
      && automation.answersKinds[ask.key] !== ask.kind
    ))
    .map((ask) => ask.title);
  const [active, setActive] = useState(automation?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pausesForApproval = workflow.nodes.some((node) => node.type === 'approval' || node.type === 'plan');
  const timingError = validateTiming(timing);
  const preview = useMemo(() => {
    if (timingError) return timingError;
    const next = nextOccurrence(timing, new Date());
    return `Next run: ${next.toLocaleString()}`;
  }, [timing, timingError]);

  const changeKind = (kind: TimingKind['kind']) => {
    const zone = 'timeZone' in timing ? timing.timeZone : localZone();
    const time = 'time' in timing ? timing.time : '09:00';
    setTiming(defaultTiming(kind, zone, time));
  };

  const changeWallTime = (time: string) => {
    if (timing.kind === 'daily') setTiming({ kind: 'daily', time, timeZone: timing.timeZone });
    else if (timing.kind === 'weekly') setTiming({ kind: 'weekly', time, timeZone: timing.timeZone, weekdays: timing.weekdays });
  };

  const changeZone = (timeZone: string) => {
    if (timing.kind === 'daily') setTiming({ kind: 'daily', time: timing.time, timeZone });
    else if (timing.kind === 'weekly') setTiming({ kind: 'weekly', time: timing.time, timeZone, weekdays: timing.weekdays });
  };

  const toggleDay = (day: number) => {
    if (timing.kind !== 'weekly') return;
    const selected = timing.weekdays.includes(day);
    setTiming({
      kind: 'weekly', time: timing.time, timeZone: timing.timeZone,
      weekdays: selected ? timing.weekdays.filter((value) => value !== day) : [...timing.weekdays, day],
    });
  };

  const intervalMinutes = Math.max(1, Math.round((timing.kind === 'after' ? timing.afterSeconds : timing.kind === 'every' ? timing.everySeconds : 3600) / 60));
  const changeInterval = (minutes: number) => {
    const seconds = Math.max(1, minutes) * 60;
    if (timing.kind === 'after') setTiming({ kind: 'after', afterSeconds: seconds });
    else if (timing.kind === 'every') setTiming({ kind: 'every', everySeconds: seconds });
  };

  const persist = async () => {
    setBusy(true);
    setError('');
    try {
      if (!title.trim()) throw new Error('Give this automation a title.');
      if (timingError) throw new Error(timingError);
      const saved = await save({
        ...(automation ? { id: automation.id } : {}),
        title: title.trim(),
        workflowId: workflow.id,
        projectId,
        timing,
        answers: Object.fromEntries(asks.map((ask) => [ask.key, answers[ask.key] ?? ''])),
        answersKinds: Object.fromEntries(asks.map((ask) => [ask.key, ask.kind])),
        active,
      });
      onSaved(saved);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const deleteAutomation = async () => {
    if (!automation) return;
    const confirmed = await confirm({
      title: `Delete “${automation.title}”?`,
      description: 'The schedule is removed. Runs already saved in history are kept.',
      confirmLabel: 'Delete automation',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      await remove(automation.id);
      onDeleted?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!automation) return;
    setBusy(true);
    setError('');
    try {
      await runNow(automation.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="automation-editor">
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

      <Field label="Title">
        <Input aria-label="Automation title" value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} />
      </Field>

      <Field label="Repeat" hint={describeTiming(timing)}>
        <AppSelect
          ariaLabel="Repeat"
          value={timing.kind}
          onValueChange={(value) => changeKind(value as TimingKind['kind'])}
          options={[
            { value: 'after', label: 'Once, after a delay' },
            { value: 'at', label: 'Once, at a specific time' },
            { value: 'every', label: 'Every N minutes' },
            { value: 'daily', label: 'Every day' },
            { value: 'weekly', label: 'Every week' },
          ]}
        />
      </Field>

      {(timing.kind === 'after' || timing.kind === 'every') && (
        <Field label="Minutes">
          <Input
            aria-label="Minutes"
            type="number"
            min={1}
            value={intervalMinutes}
            onChange={(event) => changeInterval(Math.max(1, Number(event.target.value) || 1))}
          />
        </Field>
      )}

      {timing.kind === 'at' && (
        <Field label="Date and time" hint={`Your local time (${localZone()}).`}>
          <Input
            aria-label="Date and time"
            type="datetime-local"
            value={toLocalInput(timing.at)}
            onChange={(event) => {
              const date = new Date(event.target.value);
              if (!Number.isNaN(date.getTime())) setTiming({ kind: 'at', at: date.toISOString() });
            }}
          />
        </Field>
      )}

      {(timing.kind === 'daily' || timing.kind === 'weekly') && (
        <>
          <Field label="Time" hint="24-hour clock, in the time zone below.">
            <Input
              aria-label="Time"
              type="time"
              value={timing.time.slice(0, 5)}
              onChange={(event) => changeWallTime(event.target.value)}
            />
          </Field>
          <Field label="Time zone" hint="Stored explicitly so daylight-saving changes behave the same next year.">
            <Input
              aria-label="Time zone"
              list={zoneListId}
              spellCheck={false}
              value={timing.timeZone}
              onChange={(event) => changeZone(event.target.value)}
            />
            <datalist id={zoneListId}>
              {[...new Set([localZone(), ...ZONES])].map((zone) => <option key={zone} value={zone} />)}
            </datalist>
          </Field>
        </>
      )}

      {timing.kind === 'weekly' && (
        <div className="grid gap-1.5">
          <Label>Days</Label>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Days">
            {WEEKDAYS.map((day) => {
              const selected = timing.weekdays.includes(day.value);
              return (
                <Button
                  key={day.value}
                  type="button"
                  size="sm"
                  variant={selected ? 'default' : 'outline'}
                  aria-pressed={selected}
                  onClick={() => toggleDay(day.value)}
                >
                  {day.label}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      <p className="rounded-md bg-secondary/40 px-3 py-2 text-xs text-muted-foreground" data-testid="automation-preview">{preview}</p>

      <label className="flex items-center gap-2 text-sm">
        <Checkbox aria-label="Enabled" checked={active} onCheckedChange={(value) => setActive(value === true)} /> Enabled
      </label>

      {pausesForApproval && (
        <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          This workflow pauses at an approval step. A scheduled run waits for your decision until you answer it.
        </p>
      )}

      {asks.length > 0 && (
        <section className="space-y-3">
          <p className="text-xs text-muted-foreground">Run inputs are saved now and used every time this automation fires.</p>
          {droppedTitles.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Saved answer{droppedTitles.length > 1 ? 's' : ''} for {droppedTitles.join(', ')} cleared: the workflow now asks for a different kind of input under that title — please re-answer.
            </p>
          )}
          {asks.map((ask) => (
            <Field key={ask.key} label={ask.title}>
              <RunInput
                ask={ask}
                rows={3}
                value={answers[ask.key] ?? ''}
                onChange={(value) => setAnswers({ ...answers, [ask.key]: value })}
              />
            </Field>
          ))}
        </section>
      )}

      {automation && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant={automation.active ? 'secondary' : 'outline'}>{automation.active ? 'Scheduled' : 'Paused'}</Badge>
          <span>{automation.deliveryCount} run{automation.deliveryCount === 1 ? '' : 's'}</span>
          {automation.lastRun && <span>Last run: {automation.lastRun.status}</span>}
          {automation.skipReason && <span title={automation.skipReason}>Last skipped: {automation.skipReason}</span>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy} onClick={() => void persist()}>
          <Icon name="save" size={14} /> {automation ? 'Save schedule' : 'Create schedule'}
        </Button>
        {automation && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void run()}><Icon name="play" size={14} /> Run now</Button>
        )}
        {automation && (
          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => void deleteAutomation()}>
            <Icon name="trash-2" size={14} /> Delete
          </Button>
        )}
        {onCancel && <Button variant="outline" size="sm" disabled={busy} onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  );
}
