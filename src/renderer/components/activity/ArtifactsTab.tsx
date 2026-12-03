import { useCallback, useEffect, useState } from 'react';
import type { RunRecord } from '../../../core/schema.ts';
import { orc, type ArtifactFile } from '../../api.ts';
import { formatDateTime } from '../../utils/activity.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The per-run folder the engine writes: one Markdown file per producing node, code sources, and manifest.json. */
export function ArtifactsTab({ run }: { run: RunRecord | null }) {
  const [files, setFiles] = useState<ArtifactFile[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const runId = run?.id;
  const load = useCallback(() => {
    if (!runId) { setFiles([]); return; }
    setLoading(true); setError('');
    orc.listArtifacts(runId).then(setFiles)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [runId]);
  useEffect(() => { load(); }, [load]);
  const open = (name: string) => {
    if (!run) return;
    void orc.openArtifact({ runId: run.id, name })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };

  const reveal = () => {
    if (!run) return;
    void orc.revealArtifacts(run.id)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };
  return <>
    <div className="flex h-8 shrink-0 items-center gap-1.5 px-4 text-[10px] text-muted-foreground">
      <span className="min-w-0 flex-1 truncate">Run artifacts · plans, reviews, scripts and node output</span>
      <Button variant="ghost" size="icon-xs" title="Refresh artifacts" aria-label="Refresh artifacts" onClick={load}><Icon name="refresh-cw" size={13} className={loading ? 'animate-spin' : ''} /></Button>
      <Button variant="ghost" size="icon-xs" title="Open artifacts folder" aria-label="Open artifacts folder" disabled={!files.length} onClick={reveal}><Icon name="folder-open" size={13} /></Button>
    </div>
    <ScrollArea className="min-h-0 flex-1" aria-label="Run artifacts">
      <div className="px-2.5 py-2">
        {error && <p role="alert" className="px-2 py-1 text-xs text-destructive">{error}</p>}
        {!run && <div className="px-2 py-6 text-center text-xs text-muted-foreground">Select a run to see its artifacts.</div>}
        {run && !files.length && !loading && <div className="px-2 py-6 text-center text-xs text-muted-foreground">No artifacts for this run yet. New runs write one Markdown file per producing node and a manifest here.</div>}
        {files.map((file) => <button key={file.name} type="button" className="flex w-full items-center gap-2 border-b px-2 py-2 text-left hover:bg-accent" data-testid="run-artifact" onClick={() => open(file.name)} title={`Open ${file.name}`}>
          <Icon name="file-text" size={13} className="shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{file.name}</span>
          <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{fileSize(file.size)}</span>
          <time className="shrink-0 text-[10px] text-muted-foreground">{formatDateTime(file.modifiedAt)}</time>
        </button>)}
      </div>
    </ScrollArea>
  </>;
}
