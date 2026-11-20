import { useState } from 'react';
import type { LibraryEntry } from '../../core/library.ts';
import type { ProviderDef, RunRecord } from '../../core/schema.ts';
import { Field } from '../form.tsx';
import { Icon } from './Icon.tsx';
import { NodeFields } from './NodeFields.tsx';
import { NodeInput, NodeOutput } from './NodeOutput.tsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';

export function NodeInspector({ entry, providers, defaultProvider, run, onCopy, onChange, onRename, onClose }: {
  entry: LibraryEntry; providers: ProviderDef[]; defaultProvider: string; run: RunRecord | null; onCopy: (text: string) => void;
  onChange: (patch: Partial<LibraryEntry>) => void; onRename: (id: string) => void; onClose: () => void;
}) {
  const [id, setId] = useState(entry.id);
  const [error, setError] = useState('');
  const rename = () => {
    try { onRename(id.trim()); setError(''); } catch (e) { setError((e as Error).message); }
  };
  return <aside className="node-inspector flex h-full w-full flex-col bg-card" aria-label="Workflow node inspector" onKeyDown={(e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); onClose(); }
  }}>
    <header className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
      <div><h2 className="text-sm font-semibold">Node settings</h2><p className="mt-0.5 text-[11px] text-muted-foreground">This workflow only</p></div>
      <Button variant="ghost" size="icon-sm" aria-label="Close node inspector" title="Close · Escape" onClick={onClose}><Icon name="x" size={17} /></Button>
    </header>
    <ScrollArea className="inspector-body min-h-0 flex-1">
      <div className="px-4 pt-3 pb-4 text-sm">
        <NodeFields compact draft={entry} update={onChange} providers={providers} defaultProvider={defaultProvider} runPanels={{ input: <NodeInput run={run} nodeId={entry.id} />, output: <NodeOutput run={run} nodeId={entry.id} onCopy={onCopy} /> }} idField={
          <Field label="Node ID" hint="Renaming also updates connections and prompt references in this workflow.">
            <div className="flex gap-2">
              <Input aria-label="Node ID" aria-invalid={!!error} value={id} onChange={(e) => { setId(e.target.value); setError(''); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); rename(); } }} />
              <Button variant="outline" size="sm" disabled={id.trim() === entry.id} onClick={rename}>Rename</Button>
            </div>
            {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
          </Field>
        } />
      </div>
    </ScrollArea>
  </aside>;
}
