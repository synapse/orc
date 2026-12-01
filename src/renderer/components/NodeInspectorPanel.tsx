import type { Edge } from '@xyflow/react';
import type { LibraryEntry } from '../../core/library.ts';
import type { ProviderDef, RunRecord } from '../../core/schema.ts';
import { loopModesInto, wiredPortsFrom, type Wire } from './node-wiring.ts';
import { NodeInspector } from './NodeInspector.tsx';
import type { SettingsTab } from './NodeFields.tsx';
import { nodeEntry, type FNode } from './workflow-model.ts';

interface NodeInspectorPanelProps {
  node: FNode;
  edges: Edge[];
  providers: ProviderDef[];
  defaultProvider: string;
  defaultModel?: string;
  defaultEffort?: string;
  defaultTimeoutMs?: number;
  run: RunRecord | null;
  onCopy: (text: string) => void;
  onChange: (patch: Partial<LibraryEntry>) => void;
  onRename: (id: string) => void;
  onClose: () => void;
  onExport: () => void;
  onDuplicate: () => void;
  onOpenHelp: () => void;
  tab?: SettingsTab;
  onTabChange?: (tab: SettingsTab) => void;
}

/** The selected node's inspector, with the ports and loop modes its wires carry. */
export function NodeInspectorPanel({ node, edges, providers, defaultProvider, defaultModel, defaultEffort, defaultTimeoutMs, run, onCopy, onChange, onRename, onClose, onExport, onDuplicate, onOpenHelp, tab, onTabChange }: NodeInspectorPanelProps) {
  // A loop wire's label names a mode directive; a wire out of an output port marks that port as read.
  const wires: Wire[] = edges.map((edge) => ({
    source: edge.source,
    target: edge.target,
    targetPort: (edge.data as { targetPort?: string } | undefined)?.targetPort,
    loop: !!(edge.data as { loop?: unknown } | undefined)?.loop,
  }));

  return (
    <NodeInspector
      wiredPorts={wiredPortsFrom(wires, node.id)}
      loopModes={loopModesInto(wires, node.id)}
      entry={nodeEntry(node)}
      providers={providers}
      defaultProvider={defaultProvider}
      defaultModel={defaultModel}
      defaultEffort={defaultEffort}
      defaultTimeoutMs={defaultTimeoutMs}
      run={run}
      onCopy={onCopy}
      onChange={onChange}
      onRename={onRename}
      onClose={onClose}
      onExport={onExport}
      onDuplicate={['start', 'end'].includes(node.type!) ? undefined : onDuplicate}
      onOpenHelp={onOpenHelp}
      tab={tab}
      onTabChange={onTabChange}
    />
  );
}
