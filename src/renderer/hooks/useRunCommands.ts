import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Workflow } from '../../core/schema.ts';
import { orc } from '../api.ts';
import type { Notify } from '../components/Notifications.tsx';
import type { useRunMonitor } from './useRunMonitor.ts';
import type { useWorkflowDocument } from './useWorkflowDocument.ts';

interface RunCommandsOptions {
  doc: ReturnType<typeof useWorkflowDocument>;
  monitor: ReturnType<typeof useRunMonitor>;
  notify: Notify;
  report: (error: unknown) => void;
  setBusy: Dispatch<SetStateAction<boolean>>;
  revealActivity: () => void;
  setShowRun: Dispatch<SetStateAction<boolean>>;
}

/**
 * The run controls: validating and launching a workflow, retrying a node,
 * copying output, and saving a run log.
 */
export function useRunCommands({
  doc,
  monitor,
  notify,
  report,
  setBusy,
  revealActivity,
  setShowRun,
}: RunCommandsOptions) {
  const perform = (fn: () => Promise<unknown>) => {
    void fn().catch(report);
  };

  const runOnScreen = monitor.run?.workflowId === doc.meta?.id ? monitor.run : null;

  const prepareRun = async () => {
    if (await doc.persist()) {
      setShowRun(true);
    }
  };

  const launch = async (workflow: Workflow, answers: Record<string, string>) => {
    const problems = await orc.validate(workflow);

    if (workflow.id === doc.meta?.id) {
      doc.setIssues(problems);
    }

    const errors = problems.filter((problem) => problem.severity === 'error');

    if (errors.length) {
      throw new Error(`${workflow.name}: ${errors.map((problem) => problem.message).join('; ')}`);
    }

    monitor.beginRun(workflow.id);

    try {
      const id = await orc.startRun({ workflow, answers });
      await monitor.openRun(id);
    } catch (error) {
      monitor.abandonRun();
      report(error);
      throw error;
    }

    setShowRun(false);
    revealActivity();
    notify('Workflow started', 'info');
  };

  const retryNode = useCallback(async (nodeId: string) => {
    const workflow = doc.document();
    const source = monitor.run;

    if (!workflow || !source || workflow.id !== source.workflowId) {
      throw new Error('Open this run’s workflow before retrying a node.');
    }

    setBusy(true);

    try {
      await doc.persist();
      // A retry is a new run: clear the settled run now so the Live tab does not keep its empty copy
      // up until the retry's record arrives.
      monitor.beginRun(workflow.id);
      const id = await orc.retryRun({ runId: source.id, nodeId, workflow });

      if (doc.isCurrent(workflow.id)) {
        await monitor.openRun(id);
      } else {
        // The document moved on while the retry was in flight; do not leave the armed run behind.
        monitor.abandonRun();
      }

      notify('Retry started', 'info', 'Completed steps reuse their saved outputs. Steps that execute again use their current settings.');
    } catch (error) {
      monitor.abandonRun();
      throw error;
    } finally {
      setBusy(false);
    }
  }, [doc.document, doc.persist, doc.isCurrent, monitor.run, monitor.beginRun, monitor.openRun, monitor.abandonRun, notify, setBusy]);

  const stopNode = useCallback(async (nodeId: string) => {
    const source = monitor.run;
    if (!source) throw new Error('There is no active run to stop.');
    setBusy(true);
    try {
      await orc.stopNode({ runId: source.id, nodeId });
    } finally {
      setBusy(false);
    }
  }, [monitor.run, setBusy]);

  const restartNode = useCallback(async (nodeId: string) => {
    const source = monitor.run;
    if (!source) throw new Error('There is no active run to restart.');
    setBusy(true);
    try {
      await orc.restartNode({ runId: source.id, nodeId });
      notify('Node restarted', 'info', 'It is running again with its current settings.');
    } finally {
      setBusy(false);
    }
  }, [monitor.run, notify, setBusy]);

  const copy = (text: string) => perform(async () => {
    await navigator.clipboard.writeText(text);
    notify('Copied to clipboard', 'success');
  });

  const downloadLogs = (text: string) => perform(async () => {
    const run = monitor.run;
    const name = run
      ? `${run.snapshot.name}-${new Date(run.startedAt).toISOString().replace(/[:.]/g, '-')}`
      : 'workflow-output';

    if (await orc.exportLogs({ name, text })) {
      notify('Logs saved', 'success');
    }
  });

  return {
    runOnScreen,
    prepareRun,
    launch,
    retryNode,
    stopNode,
    restartNode,
    copy,
    downloadLogs,
  };
}
