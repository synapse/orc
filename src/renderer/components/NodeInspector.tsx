import { useState } from 'react';
import type { LibraryEntry } from '../../core/library.ts';
import type { ProviderDef, RunRecord } from '../../core/schema.ts';
import { Field } from '../form.tsx';
import { Icon } from './Icon.tsx';
import { NodeFields, type SettingsTab } from './NodeFields.tsx';
import { NodeInput, NodeOutput } from './NodeOutput.tsx';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';

export function NodeInspector({ entry, providers, defaultProvider, defaultModel = '', defaultEffort = '', defaultTimeoutMs = 30 * 60_000, run, onCopy, onChange, onRename, onClose, onExport, onDuplicate, wiredPorts, loopModes, onOpenHelp, tab, onTabChange }: {
  entry: LibraryEntry; providers: ProviderDef[]; defaultProvider: string; defaultModel?: string; defaultEffort?: string; defaultTimeoutMs?: number; run: RunRecord | null; onCopy: (text: string) => void;
  onChange: (patch: Partial<LibraryEntry>) => void; onRename: (id: string) => void; onClose: () => void; onExport?: () => void; onDuplicate?: () => void;
  wiredPorts?: string[]; loopModes?: string[]; onOpenHelp?: () => void;
  tab?: SettingsTab; onTabChange?: (tab: SettingsTab) => void;
}) {
  const [id, setId] = useState(entry.id);
  const [error, setError] = useState('');
  const rename = () => {
    try { onRename(id.trim()); setError(''); } catch (e) { setError((e as Error).message); }
  };
  return <aside className="node-inspector flex h-full w-full flex-col bg-card" data-testid="node-inspector" aria-label="Workflow node inspector" onKeyDown={(e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); onClose(); }
  }}>
    <header className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
      <div><h2 className="text-sm font-semibold">Node settings</h2><p className="mt-0.5 text-[11px] text-muted-foreground">This workflow only</p></div>
      <div className="flex items-center gap-1">
        {onOpenHelp && <Button variant="ghost" size="icon-sm" aria-label="Help with node settings" title="Help with node settings" onClick={onOpenHelp}><Icon name="circle-help" size={17} /></Button>}
        {(onExport || onDuplicate) && <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="More node actions" title="More node actions"><Icon name="more-vertical" size={17} /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            {onExport && <DropdownMenuItem onClick={onExport}><Icon name="upload" size={14} /> Export</DropdownMenuItem>}
            {onDuplicate && <DropdownMenuItem onClick={onDuplicate}><Icon name="copy" size={14} /> Duplicate</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>}
        <Button variant="ghost" size="icon-sm" aria-label="Close node inspector" title="Close · Escape" onClick={onClose}><Icon name="x" size={17} /></Button>
      </div>
    </header>
    <ScrollArea className="inspector-body min-h-0 flex-1" data-testid="inspector-body">
      <div className="px-4 pt-3 pb-4 text-sm">
        <NodeFields compact draft={entry} update={onChange} providers={providers} defaultProvider={defaultProvider} defaultModel={defaultModel} defaultEffort={defaultEffort} defaultTimeoutMs={defaultTimeoutMs} wiredPorts={wiredPorts} loopModes={loopModes} tab={tab} onTabChange={onTabChange} runPanels={{ input: <NodeInput run={run} nodeId={entry.id} onCopy={onCopy} />, output: <NodeOutput run={run} nodeId={entry.id} onCopy={onCopy} /> }} idField={
          <Field label="Node ID" hint="Renaming also updates connections and prompt references in this workflow.">
            <div className="flex gap-2">
              <Input aria-label="Node ID" aria-invalid={!!error} value={id} onChange={(e) => { setId(e.target.value); setError(''); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); rename(); } }} />
              <Button variant="outline" className="h-9 shrink-0" disabled={id.trim() === entry.id} onClick={rename}>Rename</Button>
            </div>
            {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
          </Field>
        } />
      </div>
    </ScrollArea>
  </aside>;
}
