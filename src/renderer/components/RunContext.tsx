import { createContext } from 'react';
import type { NodeRun } from '../../core/schema.ts';

export const RunCtx = createContext<{
  nodes: Record<string, NodeRun>;
  issues: Set<string>;
  edgeCounts: Record<string, number>;
  setLoopMax: (edgeId: string, max: number) => void;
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
  defaultProvider: 'claude',
});
