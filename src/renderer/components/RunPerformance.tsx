import { useEffect, useState } from 'react';
import { orc } from '../api.ts';
import { runPerformance, type PerformanceRow } from '../utils/run-performance.ts';

export function RunPerformance({ workflowId }: { workflowId:string }) {
  const [rows,setRows] = useState<PerformanceRow[]>([]);
  const [message,setMessage] = useState('Loading recent runs…');
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const recent = (await orc.listRuns(workflowId)).filter(r=>r.status !== 'running').slice(0,10);
      const records = [];
      for (const r of recent) {
        if (cancelled) return;
        try { records.push(await orc.getRunRecord(r.id)); } catch { /* a run may have been removed */ }
      }
      if (cancelled) return;
      setRows(runPerformance(records));
      setMessage(records.length ? `Last ${records.length} completed runs · sorted by token use. Select a revision to inspect its instructions.` : recent.length ? 'Run history unavailable.' : 'No completed runs yet.');
    }
    void load().catch(()=>{ if (!cancelled) setMessage('Run history unavailable.'); });
    return () => { cancelled = true; };
  },[workflowId]);
  return <section className="space-y-3 text-xs" data-testid="run-performance">
    <p className="text-muted-foreground">{message}</p>
    {rows.map(r => <article key={r.nodeId+'/'+r.version?.id} className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap justify-between gap-2"><b>{r.name}</b>
        <span className="tabular-nums">{r.estimated?'≈':''}{r.tokens.toLocaleString()} tokens {r.usd !== undefined && ' · $'+r.usd.toFixed(4)+' reported'}</span></div>
      <p>{r.calls} rounds · {r.repeats} repeats · {r.failures} failed or rejected · {r.bypassed} bypassed · {(r.ms/r.calls/1000).toFixed(1)}s average</p>
      {r.version && <details><summary className="cursor-pointer">Prompt revision {r.version.id}</summary>
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 select-text">{r.version.text}</pre>
      </details>}
    </article>)}
  </section>;
}
