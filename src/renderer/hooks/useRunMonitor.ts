import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NodeRun, RunRecord } from '../../core/schema.ts';
import { orc, type RunSummary } from '../api.ts';
import type { ApprovalDecision } from '../components/ApprovalDialog.tsx';
import type { Notify } from '../components/Notifications.tsx';
import { approvalWaiting } from '../components/workflow-model.ts';
import { eventLog } from '../eventLog.ts';

export type WaitingApproval = { id: string; attempt: number; message: string; text: string; form?: NonNullable<NodeRun['waiting']>['form'] };

/** Title and notification kind for a run that left the running state. */
function completionMessage(name: string, status: string): { title: string; kind: 'error' | 'success' | 'info' } {
  if (status === 'succeeded') return { title: `${name} completed`, kind: 'success' };
  if (status === 'cancelled') return { title: `${name} cancelled`, kind: 'info' };
  if (status === 'failed') return { title: `${name} failed`, kind: 'error' };
  return { title: `${name} failed`, kind: 'info' };
}

/** The run on screen, the run list, and the approval flow that pauses a run. */
export function useRunMonitor({ notify, workflowId, projectNameOf, onReveal }: {
  notify: Notify;
  /** The workflow currently open; a run of any other workflow is not shown on the canvas. */
  workflowId?: string;
  projectNameOf: (workflowId: string) => string | undefined;
  /** Called whenever the on-screen run starts or changes, so the caller can reveal the activity panel. */
  onReveal: () => void;
}) {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [run, setRun] = useState<RunRecord | null>(null);
  // True from the moment a run is armed (or its record is being fetched) until it is on screen, so
  // the Live tab can hold a pending state instead of flashing "no messages" during the start gap.
  const [runPending, setRunPending] = useState(false);
  const [approval, setApproval] = useState<{ runId: string; nodeId: string; attempt: number } | null>(null);
  // The finished run whose summary dialog is open: only an End node with "Show summary" checked earns one.
  const [summary, setSummary] = useState<RunRecord | null>(null);
  const focusRun = useRef<string | null>(null);
  const pendingWorkflow = useRef<string | null>(null);
  const completed = useRef(new Set<string>());
  const dismissedApprovals = useRef(new Set<string>());

  const openRun = useCallback(async (id: string) => {
    focusRun.current = id;
    eventLog.setFocus(id);
    setRunPending(true);
    try {
      const result = await orc.getRun(id);
      if (focusRun.current !== id) return; // another run was opened while this one loaded
      setRun(result.run);
      eventLog.seed(result.events);
      onReveal();
    } finally {
      if (focusRun.current === id) setRunPending(false);
    }
  }, [onReveal]);

  /** Seed the run list at startup. */
  const hydrateRuns = useCallback((list: RunSummary[]) => setRuns(list), []);

  /** Clear the screen for another workflow: its runs and approvals are not this workflow's. */
  const reset = useCallback(() => {
    setRun(null);
    setRunPending(false);
    eventLog.setFocus(null);
    setApproval(null);
    setSummary(null);
    focusRun.current = null;
  }, []);

  /** Arm the next run of this workflow so its first update focuses it, before the id is known. */
  const beginRun = useCallback((id: string) => {
    pendingWorkflow.current = id;
    setRunPending(true);
    // Release any run still loading: its openRun must not win the focus race and clear this run's
    // pending flag once its record arrives.
    focusRun.current = null;
    eventLog.setFocus(null);
    setRun(null);
  }, []);

  /** Forget the armed run when it never started. */
  const abandonRun = useCallback(() => {
    pendingWorkflow.current = null;
    setRunPending(false);
  }, []);

  useEffect(() => {
    const offEvent = orc.onRunEvent((batch) => {
      eventLog.push(batch);
      for (const event of batch) {
        if (event.type === 'run' && event.status === 'failed' && event.seq === -1) {
          pendingWorkflow.current = null;
          notify('Workflow could not start', 'error', event.error);
        }
      }
    });
    const offUpdate = orc.onRunUpdate((record) => {
      setRuns((previous) => [
        {
          id: record.id,
          workflowId: record.workflowId,
          status: record.status,
          startedAt: record.startedAt,
          finishedAt: record.finishedAt,
          error: record.error,
        },
        ...previous.filter((item) => item.id !== record.id),
      ]);
      if (pendingWorkflow.current === record.workflowId) {
        focusRun.current = record.id;
        eventLog.setFocus(record.id);
        pendingWorkflow.current = null;
        // The run is on screen now; a running record keeps the Live tab pending on its own.
        setRunPending(false);
      }
      if (record.id === focusRun.current) setRun(record);
      if (record.status !== 'running' && !completed.current.has(record.id)) {
        completed.current.add(record.id);
        const completion = completionMessage(record.snapshot.name, record.status);
        notify(completion.title, completion.kind, [projectNameOf(record.workflowId), record.error].filter(Boolean).join(' · ') || undefined);
        // The summary dialog is opt-in per workflow and only for the run on screen: a background
        // workflow's run notifies like any other, but never raises a window over unrelated work.
        const didFinish = record.status === 'succeeded' || record.status === 'failed';
        const isOnScreen = record.workflowId === workflowId;
        const wantsSummary = record.snapshot.nodes.some((n) => n.type === 'end' && n.config.showSummary);
        if (didFinish && isOnScreen && wantsSummary) setSummary(record);
      }
    });
    return () => { offEvent(); offUpdate(); };
  }, [notify, projectNameOf, workflowId]);

  const waitingApprovals = useMemo<WaitingApproval[]>(() => run && run.workflowId === workflowId && run.status === 'running'
    ? Object.entries(run.nodes).flatMap(([id, nodeRun]) => {
      const waiting = approvalWaiting(nodeRun);
      return waiting ? [{ id, attempt: nodeRun.attempt, ...waiting }] : [];
    })
    : [], [run, workflowId]);

  const approvalKey = (item: { runId: string; nodeId: string; attempt: number }) => `${item.runId}/${item.nodeId}/${item.attempt}`;

  const decideApproval = useCallback(async ({ approved, note, text, form }: ApprovalDecision) => {
    if (!approval) return;
    await orc.approveRun({ runId: approval.runId, nodeId: approval.nodeId, approved, note, text, ...(form ? { form } : {}) });
    dismissedApprovals.current.add(approvalKey(approval));
    setApproval(null);
  }, [approval]);

  const closeApproval = useCallback(() => {
    if (approval) dismissedApprovals.current.add(approvalKey(approval));
    setApproval(null);
  }, [approval]);

  /** Open the window a node's "Review approval" button asks for. */
  const requestApproval = useCallback((nodeId: string) => {
    if (!run || !approvalWaiting(run.nodes[nodeId])) return;
    setApproval({ runId: run.id, nodeId, attempt: run.nodes[nodeId].attempt });
  }, [run]);

  // Close a window whose step moved on, then surface the next waiting approval for this run.
  useEffect(() => {
    if (approval && !waitingApprovals.some((item) => item.id === approval.nodeId && item.attempt === approval.attempt)) setApproval(null);
  }, [approval, waitingApprovals]);
  useEffect(() => {
    if (approval || !run || run.status !== 'running') return;
    const next = waitingApprovals.find((item) => !dismissedApprovals.current.has(`${run.id}/${item.id}/${item.attempt}`));
    if (next) setApproval({ runId: run.id, nodeId: next.id, attempt: next.attempt });
  }, [approval, waitingApprovals, run]);

  return {
    runs,
    run,
    runPending,
    approval,
    summary,
    waitingApprovals,
    approvalKey,
    hydrateRuns,
    openRun,
    reset,
    beginRun,
    abandonRun,
    decideApproval,
    closeApproval,
    requestApproval,
    closeSummary: () => setSummary(null),
  };
}
