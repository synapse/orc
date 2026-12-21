import { useEffect, useState } from 'react';
import type { Project, ProjectSummary } from '../../core/projects.ts';
import { runningWorkflows } from '../../core/running-workflows.ts';
import type { ProviderDef } from '../../core/schema.ts';
import { orc } from '../api.ts';
import type { WorkspacePanels } from '../hooks/useWorkspacePanels.ts';
import { AppShell } from './AppShell.tsx';
import { LibraryPane } from './LibraryPane.tsx';
import type { WorkspaceMode } from './NavRail.tsx';
import { NodeInspectorPanel } from './NodeInspectorPanel.tsx';
import { WorkflowContent } from './WorkflowContent.tsx';
import { WorkflowView } from './WorkflowView.tsx';
import { nodeEntry } from './workflow-model.ts';
import type { SettingsTab } from './NodeFields.tsx';
import type { useCatalogs } from '../hooks/useCatalogs.ts';
import type { useDocumentCommands } from '../hooks/useDocumentCommands.ts';
import type { useProjectActions } from '../hooks/useProjectActions.ts';
import type { useRunCommands } from '../hooks/useRunCommands.ts';
import type { useRunMonitor } from '../hooks/useRunMonitor.ts';
import type { useWorkflowDocument } from '../hooks/useWorkflowDocument.ts';
import type { CommunityState } from '../hooks/useCommunity.ts';

interface WorkspaceSurfaceProps {
  mode: WorkspaceMode;
  projects: ProjectSummary[];
  project: Project | null;
  busy: boolean;
  loading: boolean;
  loadError: string;
  panels: WorkspacePanels;
  catalogs: ReturnType<typeof useCatalogs>;
  monitor: ReturnType<typeof useRunMonitor>;
  doc: ReturnType<typeof useWorkflowDocument>;
  documentCommands: ReturnType<typeof useDocumentCommands>;
  projectActions: ReturnType<typeof useProjectActions>;
  runCommands: ReturnType<typeof useRunCommands>;
  community: CommunityState;
  providerDefs: ProviderDef[];
  perform: (fn: () => Promise<unknown>) => void;
  openHelp: (section?: string) => void;
  onModeChange: (mode: WorkspaceMode) => void;
  onOpenProject: () => void;
  onRemoveProject: (project: ProjectSummary) => void;
  onAddWorkflow: () => void;
  onReorderWorkflow: (id: string, toIndex: number) => void;
  onDraftAgent: () => void;
  onValidate: () => void;
  onOpenSettings: () => void;
  onOpenPreferences: () => void;
}

/** The app frame: library, workflow content, canvas, activity, and inspector. */
export function WorkspaceSurface({
  mode,
  projects,
  project,
  busy,
  loading,
  loadError,
  panels,
  catalogs,
  monitor,
  doc,
  documentCommands,
  projectActions,
  runCommands,
  community,
  providerDefs,
  perform,
  openHelp,
  onModeChange,
  onOpenProject,
  onRemoveProject,
  onAddWorkflow,
  onReorderWorkflow,
  onDraftAgent,
  onValidate,
  onOpenSettings,
  onOpenPreferences,
}: WorkspaceSurfaceProps) {
  const library = (
    <LibraryPane
      mode={mode}
      projects={projects}
      project={project}
      meta={doc.meta}
      runs={monitor.runs}
      busy={busy}
      loading={loading}
      skills={catalogs.skills}
      library={catalogs.library}
      templates={catalogs.templates}
      selectedNode={doc.selectedNode ?? null}
      community={community}
      actions={{
        onNewProject: onOpenProject,
        onRemoveProject,
        onSelectProject: (projectId, workflowId) => perform(() => projectActions.selectProject(projectId, workflowId)),
        onEditSkill: catalogs.setEditingSkill,
        onNewSkill: catalogs.openNewSkill,
        onImportSkill: () => perform(catalogs.importSkill),
        onAttachSkill: (nodeId, skillId) => perform(() => documentCommands.attachSkill(nodeId, skillId)),
        onEditEntry: (entry) => perform(() => documentCommands.editEntry(entry)),
        onAddNode: (entry) => perform(() => documentCommands.addNode(entry)),
        onNewNode: documentCommands.newEntry,
        onDraftAgent,
        onImportNode: () => perform(documentCommands.importNode),
        onAddWorkflow: (template) => perform(() => documentCommands.addWorkflow(template, true)),
        onNewWorkflow: () => perform(documentCommands.addBlankWorkflow),
        onImportWorkflow: () => perform(documentCommands.importWorkflow),
      }}
    />
  );

  const workflowView = (
    <WorkflowView
      doc={doc}
      monitor={monitor}
      project={project}
      panels={panels}
      loading={loading}
      loadError={loadError}
      busy={busy}
      onRetry={() => void projectActions.initialize()}
      onOpenProject={onOpenProject}
      onAddWorkflow={onAddWorkflow}
      onDrop={documentCommands.onDrop}
      onDuplicateNode={documentCommands.duplicateNode}
      onOpenRun={(id) => perform(() => monitor.openRun(id))}
      onCancelRun={(id) => perform(() => orc.cancelRun(id))}
      onCopy={runCommands.copy}
      onDownload={runCommands.downloadLogs}
      onRetryNode={(nodeId) => perform(() => runCommands.retryNode(nodeId))}
      onStopNode={(nodeId) => perform(() => runCommands.stopNode(nodeId))}
      onRestartNode={(nodeId) => perform(() => runCommands.restartNode(nodeId))}
    />
  );

  const currentRunning = monitor.runs.find((item) => item.workflowId === doc.meta?.id && item.status === 'running');

  const content = (
    <WorkflowContent
      project={project}
      meta={doc.meta}
      dirty={doc.dirty}
      busy={busy}
      runs={monitor.runs}
      currentRunning={currentRunning}
      issues={doc.issues}
      canUndo={doc.canUndo}
      canRedo={doc.canRedo}
      onSwitchWorkflow={(id) => perform(() => documentCommands.switchWorkflow(id))}
      onAddWorkflow={onAddWorkflow}
      onReorderWorkflow={onReorderWorkflow}
      onOpenSettings={onOpenSettings}
      onSave={() => perform(documentCommands.save)}
      onValidate={onValidate}
      onCancelRun={(runId) => perform(() => orc.cancelRun(runId))}
      onRun={() => perform(runCommands.prepareRun)}
      onUndo={doc.undo}
      onRedo={doc.redo}
      onDismissIssues={() => doc.setIssues([])}
    >
      {workflowView}
    </WorkflowContent>
  );

  const selectedNode = doc.selectedNode;
  const [inspectorTab, setInspectorTab] = useState<SettingsTab | null>(null);
  useEffect(() => {
    if (!selectedNode) setInspectorTab(null);
  }, [selectedNode]);

  const inspector = selectedNode ? (
    <NodeInspectorPanel
      key={`${doc.meta?.id}-${selectedNode.id}`}
      node={selectedNode}
      edges={doc.edges}
      providers={providerDefs}
      defaultProvider={doc.defaultProvider}
      defaultModel={doc.meta?.settings.model}
      defaultEffort={doc.meta?.settings.effort}
      defaultTimeoutMs={doc.meta?.settings.defaultTimeoutMs}
      run={runCommands.runOnScreen}
      onCopy={runCommands.copy}
      onChange={doc.updateNode}
      onRename={doc.renameSelected}
      onClose={() => doc.setSelected(null)}
      onExport={() => perform(() => catalogs.exportLibraryEntry(nodeEntry(selectedNode)))}
      onDuplicate={() => documentCommands.duplicateNode(selectedNode)}
      onOpenHelp={() => openHelp('node-settings')}
      tab={inspectorTab ?? undefined}
      onTabChange={setInspectorTab}
    />
  ) : null;

  return (
    <AppShell
      panels={panels}
      project={project}
      running={runningWorkflows(projects, monitor.runs)}
      busy={busy}
      loading={loading}
      mode={mode}
      library={library}
      content={content}
      inspector={inspector}
      onSelectMode={(nextMode) => {
        onModeChange(nextMode);
        panels.setLibraryCollapsed(false);
      }}
      onOpenPreferences={onOpenPreferences}
      onOpenHelp={() => openHelp()}
      onOpenRunningWorkflow={projectActions.openRunningWorkflow}
    />
  );
}
