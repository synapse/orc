import { useState } from 'react';
import type { ProjectSummary } from '../../../core/projects.ts';
import type { Automation } from '../../../core/schedule.ts';
import { describeTiming } from '../../../core/schedule.ts';
import { useAutomations } from '../../hooks/useAutomations.ts';
import { useWebhooks } from '../../hooks/useWebhooks.ts';
import { useCompanion } from '../../hooks/useCompanion.ts';
import { errorMessage } from '../../utils/errors.ts';
import { useConfirm } from '../ConfirmProvider.tsx';
import { Icon } from '../Icon.tsx';
import { SearchInput } from '../SearchInput.tsx';
import { AutomationDialog, workflowChoices, type WorkflowChoice } from './AutomationDialog.tsx';
import { WebhooksSection } from './WebhooksSection.tsx';
import { CompanionSection } from './CompanionSection.tsx';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ScrollFade } from '@/components/ui/scroll-fade';

const formatWhen = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
};

function AutomationRow({ automation, workflow, onEdit, save, remove, runNow }: {
  automation: Automation;
  workflow?: WorkflowChoice;
  onEdit: () => void;
  save: (draft: unknown) => Promise<Automation>;
  remove: (id: string) => Promise<void>;
  runNow: (id: string) => Promise<string>;
}) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toggle = async () => {
    setBusy(true);
    setError('');
    try { await save({ ...automation, active: !automation.active }); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  const run = async () => {
    setBusy(true);
    setError('');
    try { await runNow(automation.id); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  const removeRow = async () => {
    const confirmed = await confirm({
      title: `Delete “${automation.title}”?`,
      description: 'The schedule is removed. Runs already saved in history are kept.',
      confirmLabel: 'Delete automation',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    setError('');
    try { await remove(automation.id); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  return (
    <div className="rounded-lg border bg-card/40 p-2.5" data-testid="automation-row">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium">{automation.title}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {workflow ? `${workflow.projectName} · ${workflow.workflowName}` : 'Workflow unavailable'}
          </p>
        </div>
        <span className={`mt-0.5 shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${automation.active ? 'bg-primary/10 text-primary' : 'border text-muted-foreground'}`}>
          {automation.active ? 'On' : 'Paused'}
        </span>
      </div>

      <p className="mt-1 text-[11px] text-muted-foreground">{describeTiming(automation.timing)}</p>
      <p className="text-[11px] text-muted-foreground">
        {automation.active ? `Next ${formatWhen(automation.nextOccurrence)}` : 'Paused'}
        {automation.lastRun ? ` · Last ${automation.lastRun.status}` : ''}
      </p>
      {automation.skipReason && <p className="mt-1 text-[11px] text-warning" title={automation.skipReason}>Skipped: {automation.skipReason}</p>}
      {error && <p role="alert" className="mt-1 text-[11px] text-destructive">{error}</p>}

      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Button variant="outline" size="xs" disabled={busy || !workflow} onClick={() => void run()}><Icon name="play" size={12} /> Run now</Button>
        <Button variant="ghost" size="xs" disabled={busy || !workflow} onClick={() => void toggle()}>{automation.active ? 'Pause' : 'Resume'}</Button>
        <Button variant="ghost" size="xs" disabled={busy || !workflow} onClick={onEdit}><Icon name="settings" size={12} /> Edit</Button>
        <Button variant="ghost" size="xs" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => void removeRow()} aria-label={`Delete ${automation.title}`}><Icon name="trash-2" size={12} /></Button>
      </div>
    </div>
  );
}

/** The sidebar Automations section: every schedule across projects. */
export function AutomationsPane({ projects }: { projects: ProjectSummary[] }) {
  const { automations, loading, refresh, save, remove, runNow } = useAutomations();
  const { webhooks, port, loading: webhooksLoading, save: saveWebhook, remove: removeWebhook } = useWebhooks();
  const companion = useCompanion();
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<{ automation?: Automation } | null>(null);

  const choices = workflowChoices(projects);
  const byWorkflow = new Map(choices.map((choice) => [choice.workflowId, choice]));
  const automated = new Set(automations.map((automation) => automation.workflowId));
  const available = choices.filter((choice) => !automated.has(choice.workflowId));
  const filtered = automations.filter((automation) => {
    const choice = byWorkflow.get(automation.workflowId);
    return `${automation.title} ${choice?.workflowName ?? ''} ${choice?.projectName ?? ''}`.toLowerCase().includes(query.toLowerCase());
  });

  const hasAutomations = automations.length > 0;
  const emptyTitle = hasAutomations ? 'No matching automations' : 'Nothing scheduled yet';
  const emptyDescription = hasAutomations
    ? 'Search by title, workflow, or project.'
    : 'Pick a workflow and let Orc start it on a schedule or from an HTTP webhook while the app is open.';

  const sectionTitle = (
    <div className="library-section-title mb-2 flex items-center justify-between px-1 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground">
      <span>SCHEDULES</span>
      <span className="tabular-nums">{filtered.length}</span>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="library-heading flex items-center justify-between px-4 pb-3.5 pt-5 text-muted-foreground">
        <div><h2 className="text-base font-semibold tracking-tight text-foreground">Automations</h2><p className="text-[11px]">Workflows on a schedule or by webhook</p></div>
        <Icon name="calendar" size={17} />
      </div>
      <div className="library-search px-3 pb-2"><SearchInput value={query} onChange={setQuery} placeholder="Search automations…" /></div>
      {!loading && !filtered.length && !webhooks.length ? (
        <div className="flex min-h-0 flex-1 flex-col px-3 pb-3.5 pt-2">
          {sectionTitle}
          <Empty className="flex-1 py-6">
            <EmptyHeader>
              <EmptyMedia><Icon name="calendar" /></EmptyMedia>
              <EmptyTitle>{emptyTitle}</EmptyTitle>
              <EmptyDescription>{emptyDescription}</EmptyDescription>
            </EmptyHeader>
          </Empty>
          {/* The first webhook has to be creatable from the empty state too: this is the default
              view for a fresh install, and the description above offers webhooks by name. The
              section renders its own "No webhooks yet" state with the create button. */}
          <WebhooksSection
            projects={projects}
            port={port}
            webhooks={webhooks}
            loading={webhooksLoading}
            save={saveWebhook}
            remove={removeWebhook}
            query={query}
          />
          <CompanionSection
            status={companion.status}
            devices={companion.devices}
            port={companion.port}
            loading={companion.loading}
            setEnabled={companion.setEnabled}
            regenerate={companion.regenerate}
            revoke={companion.revoke}
          />
        </div>
      ) : (
        <ScrollFade edges={['bottom']} fadeFrom="var(--sidebar)" className="flex min-h-0 flex-1 flex-col">
          <ScrollArea className="library-scroll min-h-0 flex-1">
            <div className="space-y-2 px-3 pb-3.5 pt-2">
              {sectionTitle}
              {filtered.length ? (
                filtered.map((automation) => (
                  <AutomationRow
                    key={automation.id}
                    automation={automation}
                    workflow={byWorkflow.get(automation.workflowId)}
                    onEdit={() => setDialog({ automation })}
                    save={save}
                    remove={remove}
                    runNow={runNow}
                  />
                ))
              ) : (
                <p className="px-1 text-[11px] text-muted-foreground">No matching automations.</p>
              )}
              <WebhooksSection
                projects={projects}
                port={port}
                webhooks={webhooks}
                loading={webhooksLoading}
                save={saveWebhook}
                remove={removeWebhook}
                query={query}
              />
              <CompanionSection
                status={companion.status}
                devices={companion.devices}
                port={companion.port}
                loading={companion.loading}
                setEnabled={companion.setEnabled}
                regenerate={companion.regenerate}
                revoke={companion.revoke}
              />
            </div>
          </ScrollArea>
        </ScrollFade>
      )}
      <div className="library-footer border-t px-3.5 pb-3.5 pt-2.5">
        <p className="mb-3 flex items-center gap-1.5 text-[10px] text-muted-foreground"><Icon name="info" size={13} className="shrink-0" /><span className="min-w-0">Runs only while Orc is open</span></p>
        <Button variant="outline" size="sm" className="w-full text-xs" disabled={loading || !available.length} onClick={() => setDialog({})}>
          <Icon name="plus" size={14} /> New automation
        </Button>
        {!loading && !available.length && <p className="mt-2 text-[10px] text-muted-foreground">{choices.length ? 'Every workflow already has a schedule.' : 'Add a workflow to a project first.'}</p>}
      </div>
      {dialog && (
        <AutomationDialog
          automation={dialog.automation}
          choices={dialog.automation
            ? choices.filter((choice) => choice.workflowId === dialog.automation!.workflowId)
            : available}
          onClose={() => setDialog(null)}
          onChanged={() => void refresh()}
        />
      )}
    </div>
  );
}
