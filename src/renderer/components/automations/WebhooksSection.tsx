import { useState } from 'react';
import type { ProjectSummary } from '../../../core/projects.ts';
import type { WebhookTrigger } from '../../../core/webhook.ts';
import { maskToken, webhookUrl } from '../../utils/webhooks.ts';
import { errorMessage } from '../../utils/errors.ts';
import { useConfirm } from '../ConfirmProvider.tsx';
import { useNotifications } from '../Notifications.tsx';
import { Icon } from '../Icon.tsx';
import { AppSelect, Field } from '../../form.tsx';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Modal } from '../Modal.tsx';
import { workflowChoices, type WorkflowChoice } from './AutomationDialog.tsx';

const formatWhen = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
};

/** One webhook trigger row: URL + masked token, active toggle, edit, delete. Mirrors AutomationRow. */
function WebhookRow({ trigger, port, workflow, save, remove, onEdit }: {
  trigger: WebhookTrigger;
  port: number | null;
  workflow?: WorkflowChoice;
  save: (draft: unknown) => Promise<WebhookTrigger>;
  remove: (id: string) => Promise<void>;
  onEdit: () => void;
}) {
  const confirm = useConfirm();
  const { notify } = useNotifications();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showToken, setShowToken] = useState(false);

  const url = webhookUrl(port, trigger.id);
  const title = workflow ? `${workflow.projectName} · ${workflow.workflowName}` : 'Workflow unavailable';

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${label} copied to clipboard`, 'success');
    } catch (reason) {
      notify(`Could not copy the ${label.toLowerCase()}`, 'error', errorMessage(reason));
    }
  };

  const toggle = async () => {
    setBusy(true);
    setError('');
    try { await save({ id: trigger.id, workflowId: trigger.workflowId, projectId: trigger.projectId, active: !trigger.active }); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  const removeRow = async () => {
    const confirmed = await confirm({
      title: `Delete webhook ${trigger.id}?`,
      description: 'The endpoint stops accepting requests. The workflow and its run history are kept.',
      confirmLabel: 'Delete webhook',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    setError('');
    try { await remove(trigger.id); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  return (
    <div className="rounded-lg border bg-card/40 p-2.5" data-testid="webhook-row">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium">{title}</p>
          <p className="truncate font-mono text-[11px] text-muted-foreground" data-testid="webhook-url">
            {url ?? 'Webhook server not running'}
          </p>
        </div>
        <span className={`mt-0.5 shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${trigger.active ? 'bg-primary/10 text-primary' : 'border text-muted-foreground'}`}>
          {trigger.active ? 'On' : 'Paused'}
        </span>
      </div>

      <div className="mt-1.5 flex items-center gap-1">
        <code className="min-w-0 flex-1 truncate rounded bg-muted/50 px-1.5 py-0.5 font-mono text-[11px]" data-testid="webhook-token">
          {showToken ? trigger.token : maskToken(trigger.token)}
        </code>
        <Button variant="ghost" size="icon-xs" aria-label={showToken ? 'Hide token' : 'Show token'} onClick={() => setShowToken((value) => !value)}>
          <Icon name={showToken ? 'eye-off' : 'eye'} size={12} />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label="Copy token" onClick={() => void copy(trigger.token, 'Token')}>
          <Icon name="copy" size={12} />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label="Copy URL" disabled={!url} onClick={() => { if (url) void copy(url, 'URL'); }}>
          <Icon name="link" size={12} />
        </Button>
      </div>

      {trigger.lastRun && (
        <p className="mt-1 text-[11px] text-muted-foreground">Last run {formatWhen(trigger.lastRun.startedAt)} · {trigger.lastRun.runId}</p>
      )}
      {trigger.skipReason && <p className="mt-1 text-[11px] text-warning" title={trigger.skipReason}>Skipped: {trigger.skipReason}</p>}
      {error && <p role="alert" className="mt-1 text-[11px] text-destructive">{error}</p>}

      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="xs" disabled={busy || !workflow} onClick={() => void toggle()}>{trigger.active ? 'Pause' : 'Resume'}</Button>
        <Button variant="ghost" size="xs" disabled={busy || !workflow} onClick={onEdit}><Icon name="settings" size={12} /> Edit</Button>
        <Button variant="ghost" size="xs" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => void removeRow()} aria-label={`Delete webhook ${trigger.id}`}><Icon name="trash-2" size={12} /></Button>
      </div>
    </div>
  );
}

/** Create/edit dialog: pick the workflow, optionally rotate the token. Mirrors AutomationDialog. */
function WebhookDialog({ trigger, choices, onClose, save }: {
  trigger?: WebhookTrigger;
  choices: WorkflowChoice[];
  onClose: () => void;
  save: (draft: unknown) => Promise<WebhookTrigger>;
}) {
  const [chosen, setChosen] = useState(trigger?.workflowId ?? '');
  const [rotateToken, setRotateToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choice = choices.find((item) => item.workflowId === chosen);

  const submit = async () => {
    if (!choice) return;
    setBusy(true);
    setError('');
    try {
      await save(trigger
        ? { id: trigger.id, workflowId: choice.workflowId, projectId: choice.projectId, active: trigger.active, rotateToken }
        : { workflowId: choice.workflowId, projectId: choice.projectId, active: true });
      onClose();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={trigger ? 'Edit webhook' : 'New webhook'}
      description="POST JSON to the endpoint to start the workflow while Orc is open."
      onClose={onClose}
      className="automation-dialog"
      footer={(
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={!choice || busy} onClick={() => void submit()}>{trigger ? 'Save webhook' : 'Create webhook'}</Button>
        </div>
      )}
    >
      <div className="mb-4">
        <Field label="Workflow">
          <AppSelect
            ariaLabel="Workflow"
            value={chosen}
            onValueChange={setChosen}
            placeholder="Choose a workflow…"
            options={choices.map((item) => ({
              value: item.workflowId,
              label: `${item.projectName} · ${item.workflowName}`,
            }))}
          />
        </Field>
      </div>
      {trigger && (
        <div className="mb-4 flex items-center gap-2 text-xs">
          <Checkbox id="rotate-webhook-token" checked={rotateToken} onCheckedChange={(value) => setRotateToken(value === true)} />
          <label htmlFor="rotate-webhook-token" className="text-muted-foreground">Rotate token — the URL stays the same, the old secret stops working</label>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </Modal>
  );
}

/** The webhooks section of the Automations pane: every HTTP trigger across projects. */
export function WebhooksSection({ projects, port, webhooks, loading, save, remove, query }: {
  projects: ProjectSummary[];
  port: number | null;
  webhooks: WebhookTrigger[];
  loading: boolean;
  save: (draft: unknown) => Promise<WebhookTrigger>;
  remove: (id: string) => Promise<void>;
  query: string;
}) {
  const [dialog, setDialog] = useState<{ trigger?: WebhookTrigger } | null>(null);
  const choices = workflowChoices(projects);
  const byWorkflow = new Map(choices.map((choice) => [choice.workflowId, choice]));
  const needle = query.trim().toLowerCase();
  const filtered = webhooks.filter((trigger) => {
    const choice = byWorkflow.get(trigger.workflowId);
    return `${trigger.id} ${choice?.workflowName ?? ''} ${choice?.projectName ?? ''}`.toLowerCase().includes(needle);
  });

  // Loading, empty, and no-match are mutually exclusive states, checked in that order (an empty
  // list also matches "no matches", so the empty check must come first). Guard clauses keep each
  // message and the row list scannable instead of one nested ternary.
  const listBody = () => {
    if (loading) {
      return <p className="px-1 text-[11px] text-muted-foreground">Loading webhooks…</p>;
    }
    if (!webhooks.length) {
      return <p className="px-1 text-[11px] text-muted-foreground">No webhooks yet. An HTTP POST to a webhook URL starts its workflow.</p>;
    }
    if (!filtered.length) {
      return <p className="px-1 text-[11px] text-muted-foreground">No matching webhooks.</p>;
    }
    return filtered.map((trigger) => (
      <WebhookRow
        key={trigger.id}
        trigger={trigger}
        port={port}
        workflow={byWorkflow.get(trigger.workflowId)}
        save={save}
        remove={remove}
        onEdit={() => setDialog({ trigger })}
      />
    ));
  };

  return (
    <>
      <div className="library-section-title mb-2 flex items-center justify-between border-t px-1 pt-4 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground">
        <span>WEBHOOKS</span>
        <span className="tabular-nums">{filtered.length}</span>
      </div>
      {listBody()}
      <div className="px-1 pt-2">
        <Button variant="outline" size="xs" className="w-full text-xs" disabled={loading || !choices.length} onClick={() => setDialog({})}>
          <Icon name="plus" size={14} /> New webhook
        </Button>
        {!loading && !choices.length && <p className="mt-1.5 text-[10px] text-muted-foreground">Add a workflow to a project first.</p>}
      </div>
      {dialog && (
        <WebhookDialog
          trigger={dialog.trigger}
          choices={choices}
          onClose={() => setDialog(null)}
          save={save}
        />
      )}
    </>
  );
}
