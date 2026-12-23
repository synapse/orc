import type { DragEvent } from 'react';
import type { Project } from '../../core/projects.ts';
import type { WorkspacePanels } from '../hooks/useWorkspacePanels.ts';
import type { useRunMonitor } from '../hooks/useRunMonitor.ts';
import type { useWorkflowDocument } from '../hooks/useWorkflowDocument.ts';
import { ActivityPanel } from './ActivityPanel.tsx';
import { CanvasColumn } from './CanvasColumn.tsx';
import { CanvasFlow } from './CanvasFlow.tsx';
import { CanvasWorkspace } from './CanvasWorkspace.tsx';
import type { FNode } from './workflow-model.ts';

interface WorkflowViewProps {
  doc: ReturnType<typeof useWorkflowDocument>;
  monitor: ReturnType<typeof useRunMonitor>;
  project: Project | null;
  panels: WorkspacePanels;
  loading: boolean;
  loadError: string;
  busy: boolean;
  onRetry: () => void;
  onOpenProject: () => void;
  onAddWorkflow: () => void;
  onDrop: (event: DragEvent) => void;
  onDuplicateNode: (node: FNode) => void;
  onOpenRun: (id: string) => void;
  onCancelRun: (id: string) => void;
  onCopy: (text: string) => void;
  onDownload: (text: string) => void;
  onRetryNode: (nodeId: string) => void;
  onStopNode: (nodeId: string) => void;
  onRestartNode: (nodeId: string) => void;
}

/** The canvas and the activity panel, wired to the open workflow and its run. */
export function WorkflowView({
  doc,
  monitor,
  project,
  panels,
  loading,
  loadError,
  busy,
  onRetry,
  onOpenProject,
  onAddWorkflow,
  onDrop,
  onDuplicateNode,
  onOpenRun,
  onCancelRun,
  onCopy,
  onDownload,
  onRetryNode,
  onStopNode,
  onRestartNode,
}: WorkflowViewProps) {
  const meta = doc.meta;
  const projectRuns = monitor.runs.filter((item) => project?.workflows.some((workflow) => workflow.id === item.workflowId));

  const canvas = (
    <CanvasWorkspace
      loading={loading}
      loadError={loadError}
      project={project}
      meta={meta}
      busy={busy}
      onRetry={onRetry}
      onOpenProject={onOpenProject}
      onAddWorkflow={onAddWorkflow}
      onDrop={onDrop}
    >
      {meta && (
        <CanvasFlow
          meta={meta}
          nodes={doc.nodes}
          edges={doc.edges}
          selectedNode={doc.selectedNode}
          selectedEdge={doc.selectedEdge}
          initialViewport={doc.initialViewport}
          onNodesChange={doc.onNodesChange}
          onEdgesChange={doc.onEdgesChange}
          onConnect={doc.onConnect}
          onNodeDragStop={doc.onNodeDragStop}
          onSelectNode={doc.setSelected}
          onViewportChange={doc.rememberViewport}
          onDuplicateNode={onDuplicateNode}
          onDeleteNode={doc.removeNode}
          onDeleteEdge={doc.removeEdge}
          onLoopExhaustedChange={doc.setLoopExhausted}
          onStopNode={onStopNode}
          onRestartNode={onRestartNode}
        />
      )}
    </CanvasWorkspace>
  );

  const activity = (
    <ActivityPanel
      runs={projectRuns}
      workflows={project?.workflows ?? []}
      run={monitor.run}
      runPending={monitor.runPending}
      selectedNode={doc.selected}
      onSelectNode={doc.setSelected}
      collapsed={panels.collapsed}
      onToggle={() => panels.setActivityCollapsed(!panels.collapsed)}
      onOpenRun={onOpenRun}
      onCancel={onCancelRun}
      onCopy={onCopy}
      onDownload={onDownload}
      onRetry={onRetryNode}
      retryDisabled={busy || monitor.run?.workflowId !== meta?.id}
      onStopNode={onStopNode}
      onRestartNode={onRestartNode}
    />
  );

  return (
    <CanvasColumn
      attachColumn={panels.attachColumn}
      activityPane={panels.activityPane}
      columnHeight={panels.columnHeight}
      collapsedRef={panels.collapsedRef}
      activityHandle={panels.activityHandle}
      canvas={canvas}
      activity={activity}
      onActivityCollapse={() => panels.setActivityCollapsed(true)}
      onActivityExpand={() => panels.setActivityCollapsed(false)}
    />
  );
}
