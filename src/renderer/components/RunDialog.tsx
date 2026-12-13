import { useState } from 'react';
import { findAskDefinitions, type AskDefinition } from '../../core/asks.ts';
import type { Workflow } from '../../core/schema.ts';
import { Field } from '../form.tsx';
import { Icon } from './Icon.tsx';
import { Modal } from './Modal.tsx';
import { RunInput } from './RunInput.tsx';
import { errorMessage } from '../utils/errors.ts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

/** Under each run input: what it collects, plus, when the ask saves its answer, the `{{vars.name}}` it is stored as. */
function AskHint({ ask }: { ask: AskDefinition }) {
  const hint: Record<AskDefinition['kind'], string> = {
    text: 'Optional.',
    fileRead: 'Optional. Pick a Markdown or text file; its contents replace the tag.',
    filePath: 'Optional. Pick a file; its path replaces the tag.',
    singleChoice: 'Optional. Choose one.',
    multiChoice: 'Optional. Choose any that apply.',
  };
  return (
    <>
      {hint[ask.kind]}
      {ask.varName && (
        <span>
          {' '}Saved for this run as <code>{`{{vars.${ask.varName}}}`}</code>.
        </span>
      )}
    </>
  );
}

/** One line of the execution summary: what each step runs. */
function nodeDetail(node: Workflow['nodes'][number]) {
  if (node.type === 'script') return [node.config.command, ...node.config.args].join(' ');
  if (node.type === 'code') return node.config.language;
  if (node.type === 'start') return node.config.provider || 'Default';
  if ('provider' in node.config) return node.config.provider || 'Same as Start';
  return node.type;
}

/** Run the open workflow: shows its {{ask}} / {{fileRead}} / {{filePath}} run inputs, then starts the run. */
export function RunDialog({ workflow, onClose, onRun }: {
  workflow: Workflow;
  onClose: () => void;
  /** Answers are handed over unfilled: main reads each {{fileRead}} path before splicing, so contents never reach this dialog. */
  onRun: (workflow: Workflow, answers: Record<string, string>) => Promise<void>;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asks = findAskDefinitions(workflow);

  /** Send the run unfilled with its answers; main resolves {{fileRead}} paths and splices, defaulting unfilled fields to ''. */
  const launch = async () => {
    setBusy(true);
    setError('');
    try {
      await onRun(workflow, answers);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Run workflow"
      description="Optionally provide the run inputs."
      onClose={() => { if (!busy) onClose(); }}
      className="run-dialog"
      dataTestId="run-dialog"
      footer={(
        <>
          <span className="flex-1" />
          <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button size="sm" className="primary" data-testid="primary-action" disabled={busy} onClick={launch}>
            <Icon name="play" size={14} />
            {busy ? 'Starting…' : 'Run workflow'}
          </Button>
        </>
      )}
    >
      {error && <p role="alert" className="mb-3 text-xs text-destructive">{error}</p>}
      <section className="run-inputs flex flex-col gap-4" data-testid="run-inputs">
        {asks.length > 0 && asks.map((ask, index) => (
          <Field label={ask.title} key={ask.key} hint={<AskHint ask={ask} />}>
            <RunInput
              ask={ask}
              autoFocus={index === 0}
              rows={4}
              value={answers[ask.key] ?? ''}
              placeholder="Describe what you want the agents to do…"
              disabled={busy}
              onChange={(value) => setAnswers((a) => ({ ...a, [ask.key]: value }))}
            />
          </Field>
        ))}
        {!asks.length && <p className="mt-1 text-xs text-muted-foreground">This workflow asks no run inputs.</p>}
        <Collapsible className="mt-2">
          <CollapsibleTrigger className="advanced-summary text-left text-xs text-muted-foreground hover:text-foreground hover:underline">Execution details</CollapsibleTrigger>
          <CollapsibleContent>
            <p className="mt-1 font-mono text-[11px] break-all">{workflow.cwd}</p>
            <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
              {workflow.nodes.filter((n) => n.type !== 'end').map((n) => (
                <li key={n.id}>{n.name || n.id} · {nodeDetail(n)}</li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      </section>
      <Alert className="mt-5">
        <Icon name="info" size={16} />
        <AlertDescription>Runs execute locally with your user permissions in the project folder.</AlertDescription>
      </Alert>
    </Modal>
  );
}
