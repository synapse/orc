import type { ProviderDef } from '../../core/schema.ts';
import { approvalWaiting } from '../components/workflow-model.ts';
import type { useRunMonitor } from '../hooks/useRunMonitor.ts';
import type { useWorkflowDocument } from '../hooks/useWorkflowDocument.ts';

interface BuildRunContextOptions {
  doc: ReturnType<typeof useWorkflowDocument>;
  monitor: ReturnType<typeof useRunMonitor>;
  providerDefs: ProviderDef[];
  busy: boolean;
  perform: (fn: () => Promise<unknown>) => void;
  retryNode: (nodeId: string) => Promise<void>;
}

/** The value every canvas node and edge reads: run state, issues, and run controls. */
export function buildRunContext({ doc, monitor, providerDefs, busy, perform, retryNode }: BuildRunContextOptions) {
  const runOnScreen = monitor.run?.workflowId === doc.meta?.id ? monitor.run : null;

  return {
    nodes: runOnScreen ? runOnScreen.nodes : {},
    runId: runOnScreen?.id ?? null,
    runStatus: runOnScreen?.status,
    issues: new Set(doc.issues.flatMap((issue) => issue.nodeId ? [issue.nodeId] : [])),
    edgeCounts: runOnScreen ? runOnScreen.edgeCounts ?? {} : {},
    setLoopMax: doc.setLoopMax,
    defaultProvider: doc.defaultProvider,
    providerNames: Object.fromEntries(providerDefs.map((provider) => [provider.id, provider.name])),
    onRetry: runOnScreen && (runOnScreen.status === 'failed' || runOnScreen.status === 'cancelled')
      ? (nodeId: string) => perform(() => retryNode(nodeId))
      : undefined,
    retrying: busy,
    onReviewApproval: runOnScreen && runOnScreen.status === 'running'
      ? (nodeId: string) => {
        if (approvalWaiting(runOnScreen.nodes[nodeId])) {
          monitor.requestApproval(nodeId);
        }
      }
      : undefined,
  };
}
