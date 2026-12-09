import { Background, ReactFlow, ReactFlowProvider } from '@xyflow/react';
import type { SkillDefinition, Workflow } from '../../core/schema.ts';
import './CanvasFlow.css';
import './node-colors.css';
import { Modal } from './Modal.tsx';
import { edgeTypes } from './OrcEdge.tsx';
import { nodeTypes } from './OrcNode.tsx';
import { SkillsContext } from './skills/SkillsContext.tsx';
import { toFlow } from './workflow-model.ts';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface WorkflowPreviewProps {
  workflow: Workflow;
  /** Skills the node chips resolve names from — the template's bundled skills plus the community catalog's. */
  skills?: SkillDefinition[];
  /** Community templates get the amber border that marks community content. */
  community?: boolean;
  onClose: () => void;
}

/** `1 node` / `2 nodes` · `1 connection` / `2 connections` — the footer's at-a-glance tally. */
const countLabel = (count: number, unit: string) => (count === 1 ? `1 ${unit}` : `${count} ${unit}s`);

/**
 * Read-only look at a workflow template's nodes and how they connect: the editor's own canvas
 * renderers, frozen (no drag, no wiring, no selection). Opened from a workflow library card.
 * The nested ReactFlowProvider gives this instance its own store, isolated from the project
 * canvas behind the dialog.
 */
export function WorkflowPreview({ workflow, skills = [], community = false, onClose }: WorkflowPreviewProps) {
  const [nodes, edges] = toFlow(workflow);

  return (
    <Modal
      title={workflow.name}
      description={workflow.description}
      onClose={onClose}
      className={cn(
        'h-[min(620px,calc(100dvh-64px))] w-[min(880px,calc(100vw-32px))] sm:max-w-none',
        community && 'border-amber-500/50',
      )}
      bodyScroll={false}
      dataTestId="workflow-preview"
      footer={
        <>
          <span className="text-xs text-muted-foreground">
            {countLabel(nodes.length, 'node')} · {countLabel(edges.length, 'connection')}
          </span>
          <span className="flex-1" />
          <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="relative min-h-0 flex-1">
        {/* Read-only preview: the canvas renderers only need the skill list for chip names, so the
            attach/edit handlers are inert no-ops. */}
        <SkillsContext.Provider value={{ skills, onAttach: () => {}, onEdit: () => {} }}>
          <ReactFlowProvider>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              nodesFocusable={false}
              fitView
              fitViewOptions={{ padding: '60px', maxZoom: 1 }}
              minZoom={0.2}
              maxZoom={2}
            >
              <Background gap={24} size={1} />
            </ReactFlow>
          </ReactFlowProvider>
        </SkillsContext.Provider>
      </div>
    </Modal>
  );
}
