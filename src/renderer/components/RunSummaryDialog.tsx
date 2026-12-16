import type { RunRecord, TokenUsage } from '../../core/schema.ts';
import { formatUsage, totalTokens } from '../../core/usage.ts';
import { buildRunSummary } from '../utils/run-summary.ts';
import { buildDiagnostics, buildRunReport } from '../utils/run-report.ts';
import { errorMessage } from '../utils/errors.ts';
import { formatElapsed } from './elapsed.tsx';
import { Modal } from './Modal.tsx';
import { Button } from '@/components/ui/button';
import { orc } from '../api.ts';
import { toast } from 'sonner';

/** One token figure for a dense row: the billable total, marked ≈ when estimated, cost when reported. */
const compactUsage = (usage: TokenUsage) =>
  `${totalTokens(usage).toLocaleString('en-US')}${usage.estimated ? ' ≈' : ''}${usage.costUsd !== undefined ? ` · $${usage.costUsd.toFixed(4)}` : ''}`;

const time = (iso: string) => new Date(iso).toLocaleTimeString();

const OUTCOME_LABEL: Record<string, string> = { succeeded: 'Succeeded', failed: 'Failed' };

/**
 * The run summary the End node's "Show summary" checkbox opts into: total time, token spend split by
 * node and provider, cost when the CLI reported one, and the outcome. Opened once, when the run of the
 * open workflow finishes (succeeded or failed) — a background run only notifies.
 */
export function RunSummaryDialog({ run, onClose }: { run: RunRecord; onClose: () => void }) {
  const summary = buildRunSummary({ ...run, graph: run.snapshot.nodes });
  const outcome = OUTCOME_LABEL[summary.status] ?? summary.status;
  const exportReport = async (safe = false) => {
    if (typeof orc.exportReport !== 'function') {
      toast.error('Export report needs an app restart to pick up the new bridge method.');
      return;
    }
    try {
      const name = safe ? 'run-diagnostics' : `${run.snapshot.name}-${new Date(run.startedAt).toISOString().replace(/[:.]/g, '-')}`;
      if (await orc.exportReport({ name, text: safe ? buildDiagnostics(run) : buildRunReport(run) })) toast.success('Report saved', { description: 'Markdown report written to the chosen file.' });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  return (
    <Modal
      title={`${run.snapshot.name} — run summary`}
      description={`${outcome} · started ${time(summary.startedAt)}${summary.finishedAt ? ` · finished ${time(summary.finishedAt)}` : ''}`}
      onClose={onClose}
      dataTestId="run-summary-dialog"
      footer={(
        <>
          <span className="flex-1 text-xs text-muted-foreground">
            {summary.succeeded} succeeded · {summary.failed} failed · {summary.skipped} skipped
          </span>
          <Button size="sm" variant="outline" data-testid="summary-export-report" onClick={() => exportReport()}>Export full report</Button>
          <Button size="sm" variant="outline" data-testid="summary-diagnostics" onClick={() => exportReport(true)}>Export anonymous counts</Button>
          <Button size="sm" data-testid="summary-close" onClick={onClose}>Close</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-4">
        {run.originalCwd && run.snapshot.cwd !== run.originalCwd && <p className="break-all text-xs">Retained Git worktree · {run.snapshot.cwd}</p>}
        {summary.error && <p className="text-xs text-destructive">{summary.error}</p>}
        <div className="grid grid-cols-3 gap-3">
          <div>
            <p className="text-xs text-muted-foreground">Total time</p>
            <p className="text-lg font-semibold tabular-nums">{summary.ms !== undefined ? formatElapsed(summary.ms) : '—'}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Tokens</p>
            <p className="text-lg font-semibold tabular-nums">{summary.usage ? compactUsage(summary.usage) : '—'}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Providers</p>
            <p className="text-lg font-semibold tabular-nums">{summary.providers.length || '—'}</p>
          </div>
        </div>
        {summary.usage && <p className="text-xs text-muted-foreground">{formatUsage(summary.usage)}</p>}
        {summary.providers.length > 0 && (
          <section>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Token spend by provider</h3>
            <ul className="flex flex-col gap-1">
              {summary.providers.map((provider) => (
                <li key={provider.id} className="flex items-baseline justify-between gap-2 text-xs">
                  <span>{provider.id}</span>
                  <span className="tabular-nums text-muted-foreground">{formatUsage(provider.usage)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Per node</h3>
          <ul className="divide-y rounded-md border">
            {summary.nodes.map((node) => (
              <li key={node.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate font-medium">{node.name}</span>
                <span className="text-muted-foreground">{node.type}</span>
                {node.rounds > 1 && <span className="text-muted-foreground">×{node.rounds} rounds</span>}
                <span className={node.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>
                  {node.status}{node.ms !== undefined ? ` · ${formatElapsed(node.ms)}` : ''}
                </span>
                <span className="tabular-nums text-muted-foreground">{node.usage ? compactUsage(node.usage) : '—'}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Modal>
  );
}
