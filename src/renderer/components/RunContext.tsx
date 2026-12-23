import { createContext } from 'react';
import type { NodeRun, RunStatus } from '../../core/schema.ts';

export const RunCtx = createContext<{
  nodes: Record<string, NodeRun>;
  issues: Set<string>;
  edgeCounts: Record<string, number>;
  setLoopMax: (edgeId: string, max: number) => void;
  /** The run the canvas is showing — lets gate cards link to the report inside its artifacts folder. */
  runId?: string | null;
  /** Status of that run: the focus-running control is only offered while it is active. */
  runStatus?: RunStatus;
  defaultProvider: string;
  providerNames?: Record<string, string>;
  onRetry?: (nodeId: string) => void;
  retrying?: boolean;
  onReviewApproval?: (nodeId: string) => void;
}>({
  nodes: {},
  issues: new Set(),
  edgeCounts: {},
  setLoopMax: () => {},
  runId: null,
  runStatus: undefined,
  defaultProvider: '',
});
