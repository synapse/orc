import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import type { ImperativePanelHandle } from 'react-resizable-panels';
import type { LibraryEntry } from '../core/library.ts';
import { createProject, instantiateWorkflow, type Project, type ProjectSummary } from '../core/projects.ts';
import { runningWorkflows, type RunningWorkflow } from '../core/running-workflows.ts';
import { isAgentType } from '../core/schema.ts';
import type { ProviderDef, Workflow } from '../core/schema.ts';
import { orc, type ProviderInfo } from './api.ts';
import { PreferencesDialog } from './Providers.tsx';
import { useConfirm } from './components/ConfirmProvider.tsx';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { useCatalogs } from './hooks/useCatalogs.ts';
import { useGroupSize, useTrackedPanel } from './hooks/usePanelLayout.ts';
import { useMediaQuery } from './hooks/useMediaQuery.ts';
import { useRunMonitor } from './hooks/useRunMonitor.ts';
import { useWorkflowDocument } from './hooks/useWorkflowDocument.ts';
import { errorMessage } from './utils/errors.ts';
import { COLLAPSED_PANEL_PX, pxToPct } from './utils/panels.ts';
import { PanelHandle } from './components/PanelHandle.tsx';
import { ProjectDialog } from './components/ProjectDialog.tsx';
import { ProjectLibrary } from './components/ProjectLibrary.tsx';
import { ActivityPanel } from './components/ActivityPanel.tsx';
import { AppHeader } from './components/AppHeader.tsx';
import { ApprovalDialog } from './components/ApprovalDialog.tsx';
import { CanvasColumn } from './components/CanvasColumn.tsx';
import { CanvasFlow } from './components/CanvasFlow.tsx';
import { CanvasWorkspace } from './components/CanvasWorkspace.tsx';
import { Icon } from './components/Icon.tsx';
import { IssuesBanner } from './components/IssuesBanner.tsx';
import { Library } from './components/Library.tsx';
import { Modal } from './components/Modal.tsx';
import { NavRail, type WorkspaceMode } from './components/NavRail.tsx';
import { NodeInspector } from './components/NodeInspector.tsx';
import { NodeEditor, newNodeEntry } from './components/NodeEditor.tsx';
import { AgentWizard } from './components/AgentWizard.tsx';
import { HelpDialog } from './components/HelpDialog.tsx';
import { Notifications, useNotifications } from './components/Notifications.tsx';
import { SkillEditor } from './components/skills/SkillEditor.tsx';
import { SkillsContext } from './components/skills/SkillsContext.tsx';
import { SkillsLibrary } from './components/skills/SkillsLibrary.tsx';
import { UpdateNotice } from './components/Updates.tsx';
import { RunDialog } from './components/RunDialog.tsx';
import { WorkflowSettings } from './components/WorkflowSettings.tsx';
import { WorkflowLibrary } from './components/WorkflowLibrary.tsx';
import { WorkflowTabs } from './components/WorkflowTabs.tsx';
import { WorkflowToolbar } from './components/WorkflowToolbar.tsx';
import { RunCtx } from './components/RunContext.tsx';
import { approvalWaiting, newId, nodeEntry, type FNode } from './components/workflow-model.ts';
import { loopModesInto, wiredPortsFrom, type Wire } from './components/node-wiring.ts';

type Editing = { entry: LibraryEntry; kind: 'library' | 'new-library' | 'canvas' | 'new-canvas'; nodeId?: string; position?: { x: number; y: number } };

export function App() {
  const { notify } = useNotifications();
  const confirm = useConfirm();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState<WorkspaceMode>('nodes');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removingProject, setRemovingProject] = useState<ProjectSummary | null>(null);
  const [showProjectDialog, setShowProjectDialog] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [helpSection, setHelpSection] = useState<string>();
  const [showPicker, setShowPicker] = useState(false);
  const [showRun, setShowRun] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [draftingAgent, setDraftingAgent] = useState(false);
  const [providerDefs, setProviderDefs] = useState<ProviderDef[]>([]);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const collapsedRef = useRef(false);
  collapsedRef.current = collapsed;
  const [libraryHidden, setLibraryHidden] = useState(window.innerWidth <= 600);
  const libraryCollapsedRef = useRef(libraryHidden);
  libraryCollapsedRef.current = libraryHidden;
  const isPhone = useMediaQuery('(max-width: 600px)');
  const isCompact = useMediaQuery('(max-width: 1180px)');

  // Measured panes: shadcn Resizable groups are percentage-based; the app persists pixel sizes.
  const [attachShell, shellWidth] = useGroupSize('width');
  const [attachBody, bodyWidth] = useGroupSize('width');
  const [attachColumn, columnHeight] = useGroupSize('height');
  const shellPane = useTrackedPanel({ key: 'orc-library-width', initial: 300, min: 240, max: 480 });
  const libraryHandle = useRef<ImperativePanelHandle | null>(null);
  // Collapsing (not unmounting) the library panel keeps the canvas subtree mounted, so the
  // workflow viewport — zoom and pan — survives the sidebar toggle.
  const setLibraryCollapsed = useCallback((next: boolean) => {
    libraryCollapsedRef.current = next; // flip before the imperative call so the panel's synchronous onLayout gate sees it
    setLibraryHidden(next);
    if (isPhone) return;
    if (next) libraryHandle.current?.collapse();
    else libraryHandle.current?.resize(pxToPct(shellPane.size, shellWidth));
  }, [isPhone, shellPane.size, shellWidth]);
  const inspectorPane = useTrackedPanel({ key: 'orc-inspector-width', initial: 360, min: 320, max: 560 });
  const activityPane = useTrackedPanel({ key: 'orc-activity-height', initial: 220, min: 130, max: 520 });
  const activityHandle = useRef<ImperativePanelHandle | null>(null);
  const setActivityCollapsed = useCallback((next: boolean) => {
    collapsedRef.current = next; // flip before the imperative call so the panel's synchronous onLayout gate sees it
    setCollapsed(next);
    if (next) activityHandle.current?.collapse();
    else activityHandle.current?.expand();
  }, []);

  const report = useCallback((error: unknown) => notify('Something went wrong', 'error', errorMessage(error)), [notify]);
  const revealActivity = useCallback(() => { if (collapsedRef.current) setActivityCollapsed(false); }, [setActivityCollapsed]);
  const perform = (fn: () => Promise<unknown>) => { void fn().catch(report); };

  const refreshProjects = async () => setProjects(await orc.listProjects());
  const saveProject = async (next: Project) => {
    const saved = await orc.saveProject(next);
    setProject(saved);
    await refreshProjects();
    return saved;
  };

  // The document hook loads a workflow and hands its newest run to the monitor, while the monitor
  // scopes itself to the document's workflow. The two are created once, so they are wired by ref.
  const openRunRef = useRef<(id: string) => Promise<void>>(async () => {});
  const resetRunRef = useRef<() => void>(() => {});
  const projectNames = useRef(new Map<string, string>());
  projectNames.current = new Map(projects.flatMap((item) => item.workflows.map((workflow) => [workflow.id, item.name] as const)));
  const projectNameOf = useCallback((workflowId: string) => projectNames.current.get(workflowId), []);

  const catalogs = useCatalogs({ notify });
  const doc = useWorkflowDocument({
    project,
    saveProject,
    notify,
    providers: providerDefs,
    onOpened: () => resetRunRef.current(),
    onLatestRun: (id) => openRunRef.current(id),
  });
  const monitor = useRunMonitor({
    notify,
    workflowId: doc.meta?.id,
    projectNameOf,
    onReveal: revealActivity,
  });
  openRunRef.current = monitor.openRun;
  resetRunRef.current = monitor.reset;

  const loadProject = (next: Project) => {
    setProject(next);
    doc.open(next.workflows[0] ?? null);
    try { localStorage.setItem('orc-project', next.id); } catch { /* optional preference */ }
  };

  const initialize = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [projectList, nodeList, definitions, runList, savedWorkflows, skillList, catalog] = await Promise.all([
        orc.listProjects(), orc.getLibrary(), orc.listProviders(), orc.listRuns(), orc.listWorkflows(), orc.getSkills(), orc.getBuiltinCatalog(),
      ]);
      setProjects(projectList);
      setProviderDefs(definitions);
      monitor.hydrateRuns(runList);
      const stored = await Promise.all(savedWorkflows.map((workflow) => orc.getWorkflow(workflow.id)));
      catalogs.hydrate({ builtins: catalog, library: nodeList, skills: skillList, templates: [...catalog.workflows, ...stored] });
      let preferred: string | null = null;
      try { preferred = localStorage.getItem('orc-project'); } catch { /* optional preference */ }
      const target = projectList.find((item) => item.id === preferred) ?? projectList[0];
      if (target) loadProject(await orc.getProject(target.id));
      void orc.detectProviders().then(setProviders).catch(report);
    } catch (error) {
      setLoadError(errorMessage(error));
      report(error);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void initialize(); }, []);

  const create = async (name: string, cwd: string) => {
    setBusy(true);
    try {
      await doc.persist();
      const next = await saveProject(createProject(cwd, name));
      loadProject(next);
      setMode('projects');
      setShowProjectDialog(false);
      notify(`Created ${next.name}`, 'success', 'Add a workflow to get started.');
    } finally {
      setBusy(false);
    }
  };
  const switchWorkflow = async (id: string) => {
    if (id === doc.meta?.id) return;
    setBusy(true);
    try {
      const saved = await doc.persist();
      doc.open(saved?.workflows.find((workflow) => workflow.id === id) ?? null);
    } finally {
      setBusy(false);
    }
  };
  const openRunningWorkflow = async (item: RunningWorkflow) => {
    if (!item.projectId) throw new Error('The project for this run is unavailable.');
    setBusy(true);
    try {
      const saved = await doc.persist();
      const next = item.projectId === project?.id ? saved : await orc.getProject(item.projectId);
      const workflow = next?.workflows.find((candidate) => candidate.id === item.workflowId);
      if (!next || !workflow) throw new Error('This workflow is no longer in the project.');
      if (!doc.isCurrent(workflow.id)) {
        setProject(next);
        doc.open(workflow, false);
        try { localStorage.setItem('orc-project', next.id); } catch { /* optional preference */ }
      }
      await monitor.openRun(item.runId);
    } finally {
      setBusy(false);
    }
  };
  const addWorkflow = async (template: Workflow) => {
    setBusy(true);
    try {
      const saved = await doc.persist();
      if (!saved) return;
      const instance = instantiateWorkflow(template, saved);
      await saveProject({ ...saved, workflows: [...saved.workflows, instance] });
      doc.open(instance);
      setShowPicker(false);
      notify(`Added ${instance.name}`, 'success');
    } finally {
      setBusy(false);
    }
  };
  const addBlankWorkflow = async () => {
    const template = catalogs.builtins.workflows.find((workflow) => workflow.id === 'template-blank');
    if (!template) throw new Error('Restore the template-blank entry in workflows.json to create a blank workflow.');
    await addWorkflow(template);
  };
  const removeWorkflow = async () => {
    if (!doc.meta || !project) return;
    if (!await confirm({ title: `Remove “${doc.meta.name}”?`, description: 'Remove this workflow and its node settings from the project.', confirmLabel: 'Remove workflow', destructive: true })) return;
    const id = doc.meta.id;
    if (monitor.runs.some((item) => item.workflowId === id && item.status === 'running')) return notify('Cancel active runs first', 'error', 'This workflow is still running.');
    const saved = await saveProject({ ...project, workflows: project.workflows.filter((workflow) => workflow.id !== id) });
    doc.open(saved.workflows[0] ?? null);
  };
  const removeProject = async () => {
    if (!removingProject) return;
    setBusy(true);
    try {
      if (removingProject.id !== project?.id) await doc.persist();
      await orc.deleteProject(removingProject.id);
      const remaining = await orc.listProjects();
      setProjects(remaining);
      if (project?.id === removingProject.id) {
        if (remaining[0]) loadProject(await orc.getProject(remaining[0].id));
        else {
          setProject(null);
          doc.open(null);
          localStorage.removeItem('orc-project');
        }
      }
      setRemovingProject(null);
      notify('Project removed', 'success', 'The connected folder and its files are unchanged.');
    } finally {
      setBusy(false);
    }
  };

  const attachSkill = (nodeId: string, skillId: string) => {
    if (!catalogs.skills.some((skill) => skill.id === skillId)) return notify('Skill is no longer available', 'error');
    const node = doc.nodes.find((item) => item.id === nodeId);
    if (!node || node.data.skillIds?.includes(skillId)) return;
    if (!isAgentType(node.type ?? '')) return notify(`${node.data.name || 'This node'} does not run AI, so skills cannot be attached`, 'error');
    doc.addSkill(nodeId, skillId);
  };

  const addNode = (entry: LibraryEntry, position?: { x: number; y: number }) => {
    if (!doc.meta) return notify('Add a workflow first', 'info');
    if (doc.isDuplicateSingleton(entry.type)) return notify(`This workflow already has a ${entry.type} node`, 'info');
    setEditing({ kind: 'new-canvas', entry: { ...structuredClone(entry), id: `node-${newId()}`, builtin: false }, position });
  };
  /** Copy a node onto the canvas next to itself, keeping its configuration. */
  const duplicateNode = (node: FNode) => {
    if (!doc.meta) return notify('Add a workflow first', 'info');
    doc.insertNode({ ...nodeEntry(node), id: `node-${newId()}`, name: `${node.data.name || node.id} (copy)`, builtin: false }, { x: node.position.x + 40, y: node.position.y + 120 });
  };
  const saveNode = async (entry: LibraryEntry) => {
    if (!editing) return;
    if (editing.kind === 'library' || editing.kind === 'new-library') await catalogs.saveLibraryEntry(entry, editing.kind === 'new-library');
    else if (editing.kind === 'new-canvas') doc.insertNode(entry, editing.position ?? doc.canvasPosition());
    else if (editing.nodeId) doc.replaceNode(editing.nodeId, entry);
    setEditing(null);
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const entry = catalogs.library.find((item) => item.id === event.dataTransfer.getData('application/orc-lib'));
    if (entry && doc.meta) doc.insertNode({ ...structuredClone(entry), id: `node-${newId()}`, builtin: false }, doc.canvasPosition({ x: event.clientX, y: event.clientY }));
  };

  const prepareRun = async () => { if (await doc.persist()) setShowRun(true); };
  const openHelp = (section?: string) => { setHelpSection(section); setShowHelp(true); };
  const launch = async (workflow: Workflow) => {
    const problems = await orc.validate(workflow);
    if (workflow.id === doc.meta?.id) doc.setIssues(problems);
    const errors = problems.filter((problem) => problem.severity === 'error');
    if (errors.length) throw new Error(`${workflow.name}: ${errors.map((problem) => problem.message).join('; ')}`);
    monitor.beginRun(workflow.id);
    try {
      const id = await orc.startRun(workflow);
      await monitor.openRun(id);
    } catch (error) {
      monitor.abandonRun();
      report(error);
      throw error;
    }
    setShowRun(false);
    if (collapsedRef.current) setActivityCollapsed(false);
    notify('Workflow started', 'info');
  };
  const retryNode = async (nodeId: string) => {
    const workflow = doc.document();
    const source = monitor.run;
    if (!workflow || !source || workflow.id !== source.workflowId) throw new Error('Open this run’s workflow before retrying a node.');
    setBusy(true);
    try {
      await doc.persist();
      const id = await orc.retryRun({ runId: source.id, nodeId, workflow });
      if (doc.isCurrent(workflow.id)) await monitor.openRun(id);
      notify('Retry started', 'info', 'Completed steps reuse their saved outputs. Steps that execute again use their current settings.');
    } finally {
      setBusy(false);
    }
  };
  const importWorkflow = async () => {
    const imported = await orc.importWorkflow();
    await catalogs.refreshSkills();
    if (imported) {
      if (project) await addWorkflow(imported);
      else {
        const saved = await orc.saveWorkflow({ ...imported, id: `wf-${newId()}` });
        catalogs.addTemplate(saved);
        notify('Workflow imported to library', 'success');
      }
    }
  };
  const importNode = async () => {
    const imported = await orc.importNode();
    await catalogs.refreshSkills();
    if (imported) setEditing({ kind: 'new-library', entry: { ...imported, id: `node-${newId()}`, builtin: false } });
  };
  const save = async () => { if (doc.dirty && (await doc.persist())) notify('Project saved', 'success'); };
  const copy = (text: string) => perform(async () => {
    await navigator.clipboard.writeText(text);
    notify('Copied to clipboard', 'success');
  });
  const downloadLogs = (text: string) => perform(async () => {
    const name = monitor.run ? `${monitor.run.snapshot.name}-${new Date(monitor.run.startedAt).toISOString().replace(/[:.]/g, '-')}` : 'workflow-output';
    if (await orc.exportLogs({ name, text })) notify('Logs saved', 'success');
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (window.document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 's') { event.preventDefault(); perform(save); }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && doc.meta && !busy) { event.preventDefault(); perform(prepareRun); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const editingSkill = catalogs.editingSkill;
  const projectRuns = monitor.runs.filter((item) => project?.workflows.some((workflow) => workflow.id === item.workflowId));
  const currentRunning = projectRuns.find((item) => item.workflowId === doc.meta?.id && item.status === 'running');
  const runOnScreen = monitor.run?.workflowId === doc.meta?.id ? monitor.run : null;
  const context = {
    nodes: runOnScreen ? runOnScreen.nodes : {},
    issues: new Set(doc.issues.flatMap((issue) => issue.nodeId ? [issue.nodeId] : [])),
    edgeCounts: runOnScreen ? runOnScreen.edgeCounts ?? {} : {},
    setLoopMax: doc.setLoopMax,
    defaultProvider: doc.defaultProvider,
    providerNames: Object.fromEntries(providerDefs.map((provider) => [provider.id, provider.name])),
    onRetry: runOnScreen && (runOnScreen.status === 'failed' || runOnScreen.status === 'cancelled') ? (nodeId: string) => perform(() => retryNode(nodeId)) : undefined,
    retrying: busy,
    onReviewApproval: runOnScreen && runOnScreen.status === 'running'
      ? (nodeId: string) => { if (approvalWaiting(runOnScreen.nodes[nodeId])) monitor.requestApproval(nodeId); }
      : undefined,
  };

  // Re-apply persisted pixel sizes whenever the measured group changes (window resizes, panel splits).
  // Layout effects (not effects): the correction must commit before paint — with passive effects
  // the flush paints the stale percentage layout at the new width first, and the app wobbles.
  // While the library panel is collapsed the group keeps its [0, 100] layout.
  useLayoutEffect(() => {
    shellPane.apply(shellWidth, (px) => libraryCollapsedRef.current ? [0, 100] : [pxToPct(px, shellWidth), 100 - pxToPct(px, shellWidth)]);
  }, [shellWidth]);
  useLayoutEffect(() => {
    if (doc.selectedNode) inspectorPane.apply(bodyWidth, (px) => [100 - pxToPct(px, bodyWidth), pxToPct(px, bodyWidth)]);
  }, [bodyWidth, doc.selectedNode]);
  useLayoutEffect(() => {
    activityPane.apply(columnHeight, (px) => collapsedRef.current
      ? [100 - pxToPct(COLLAPSED_PANEL_PX, columnHeight), pxToPct(COLLAPSED_PANEL_PX, columnHeight)]
      : [100 - pxToPct(px, columnHeight), pxToPct(px, columnHeight)]);
  }, [columnHeight]);

  const libraryPane = (
    <aside aria-label={mode === 'projects' ? 'Projects' : mode === 'nodes' ? 'Nodes library' : mode === 'skills' ? 'Skills library' : 'Workflow library'} className="library-pane @container/library flex h-full min-h-0 flex-col bg-sidebar">
      {mode === 'projects' ? (
        <ProjectLibrary
          projects={projects}
          runs={monitor.runs}
          currentProject={project?.id}
          currentWorkflow={doc.meta?.id}
          disabled={busy || loading}
          onNew={() => setShowProjectDialog(true)}
          onRemove={setRemovingProject}
          onSelect={(projectId, workflowId) => perform(async () => {
            if (projectId === project?.id) {
              if (workflowId) await switchWorkflow(workflowId);
              return;
            }
            setBusy(true);
            try {
              await doc.persist();
              const next = await orc.getProject(projectId);
              loadProject(next);
              if (workflowId) doc.open(next.workflows.find((workflow) => workflow.id === workflowId) ?? null);
            } finally {
              setBusy(false);
            }
          })}
        />
      ) : mode === 'skills' ? (
        <SkillsLibrary
          skills={catalogs.skills}
          onEdit={catalogs.setEditingSkill}
          onNew={catalogs.openNewSkill}
          onImport={() => perform(catalogs.importSkill)}
          selectedNode={doc.selectedNode ? { id: doc.selectedNode.id, name: doc.selectedNode.data.name, skillIds: doc.selectedNode.data.skillIds ?? [] } : undefined}
          onAttach={attachSkill}
        />
      ) : (
        <Library
          library={catalogs.library}
          templates={catalogs.templates}
          mode={mode}
          onEdit={(entry) => setEditing({ kind: 'library', entry })}
          onAddNode={(entry) => addNode(entry)}
          onNewNode={() => setEditing({ kind: 'new-library', entry: newNodeEntry() })}
          onDraftAgent={() => setDraftingAgent(true)}
          onImportNode={() => perform(importNode)}
          onAddWorkflow={(template) => perform(() => addWorkflow(template))}
          onNewWorkflow={() => perform(addBlankWorkflow)}
          onImportWorkflow={() => perform(importWorkflow)}
          disabled={!project || busy || loading}
        />
      )}
    </aside>
  );

  const activityPanel = (
    <ActivityPanel
      runs={projectRuns}
      workflows={project?.workflows ?? []}
      run={monitor.run}
      events={monitor.events}
      selectedNode={doc.selected}
      collapsed={collapsed}
      onToggle={() => setActivityCollapsed(!collapsed)}
      onOpenRun={(id) => perform(() => monitor.openRun(id))}
      onCancel={(id) => perform(() => orc.cancelRun(id))}
      onCopy={copy}
      onDownload={downloadLogs}
      onRetry={(nodeId) => perform(() => retryNode(nodeId))}
      retryDisabled={busy || monitor.run?.workflowId !== doc.meta?.id}
    />
  );

  const canvas = (
    <CanvasWorkspace
      loading={loading}
      loadError={loadError}
      project={project}
      meta={doc.meta}
      busy={busy}
      onRetry={() => void initialize()}
      onOpenProject={() => setShowProjectDialog(true)}
      onAddWorkflow={() => setShowPicker(true)}
      onDrop={onDrop}
    >
      {doc.meta && (
        <CanvasFlow
          meta={doc.meta}
          nodes={doc.nodes}
          edges={doc.edges}
          selectedNode={doc.selectedNode}
          selectedEdge={doc.selectedEdge}
          initialViewport={doc.initialViewport}
          onNodesChange={doc.onNodesChange}
          onEdgesChange={doc.onEdgesChange}
          onConnect={doc.onConnect}
          onSelectNode={doc.setSelected}
          onViewportChange={doc.rememberViewport}
          onDuplicateNode={duplicateNode}
          onDeleteNode={doc.removeNode}
          onDeleteEdge={doc.removeEdge}
          onLoopExhaustedChange={doc.setLoopExhausted}
        />
      )}
    </CanvasWorkspace>
  );

  const canvasColumn = (
    <CanvasColumn
      attachColumn={attachColumn}
      activityPane={activityPane}
      columnHeight={columnHeight}
      collapsedRef={collapsedRef}
      activityHandle={activityHandle}
      canvas={canvas}
      activity={activityPanel}
      onActivityCollapse={() => setCollapsed(true)}
      onActivityExpand={() => setCollapsed(false)}
    />
  );

  const content = (
    <div className="workspace-content flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <Tabs value={doc.meta?.id ?? ''} onValueChange={(id) => { if (id !== doc.meta?.id) perform(() => switchWorkflow(id)); }} className="flex min-h-0 flex-1 flex-col gap-y-0">
        {project && project.workflows.length > 0 && (
          <WorkflowTabs
            workflows={project.workflows}
            currentId={doc.meta?.id}
            currentName={doc.meta?.name ?? ''}
            dirty={doc.dirty}
            busy={busy}
            runs={monitor.runs}
            onAdd={() => setShowPicker(true)}
          />
        )}
        <TabsContent value={doc.meta?.id ?? ''} className="flex min-h-0 flex-1 flex-col">
          {doc.meta && (
            <WorkflowToolbar
              meta={doc.meta}
              dirty={doc.dirty}
              busy={busy}
              currentRunning={currentRunning}
              onOpenSettings={() => setShowSettings(true)}
              onSave={() => perform(save)}
              onValidate={() => perform(async () => {
                const found = await doc.validate();
                notify(found.length ? `${found.length} workflow issues` : 'Workflow is ready', found.length ? 'error' : 'success');
              })}
              onCancel={() => currentRunning && perform(() => orc.cancelRun(currentRunning.id))}
              onRun={() => perform(prepareRun)}
            />
          )}
          <IssuesBanner issues={doc.issues} onDismiss={() => doc.setIssues([])} />
          {canvasColumn}
        </TabsContent>
      </Tabs>
    </div>
  );

  const selectedNode = doc.selectedNode;
  // A loop wire's label names a mode directive; a wire out of an output port marks that port as read.
  const wires: Wire[] = doc.edges.map((edge) => ({
    source: edge.source, target: edge.target,
    targetPort: (edge.data as { targetPort?: string } | undefined)?.targetPort,
    loop: !!(edge.data as { loop?: unknown } | undefined)?.loop,
  }));
  const inspector = selectedNode ? (
    <NodeInspector
      key={`${doc.meta?.id}-${selectedNode.id}`}
      wiredPorts={wiredPortsFrom(wires, selectedNode.id)}
      loopModes={loopModesInto(wires, selectedNode.id)}
      entry={nodeEntry(selectedNode)}
      providers={providerDefs}
      defaultProvider={doc.defaultProvider}
      run={runOnScreen}
      onCopy={copy}
      onChange={doc.updateNode}
      onRename={doc.renameSelected}
      onClose={() => doc.setSelected(null)}
      onExport={() => perform(() => catalogs.exportLibraryEntry(nodeEntry(selectedNode)))}
      onDuplicate={['start', 'end'].includes(selectedNode.type!) ? undefined : () => duplicateNode(selectedNode)}
      onOpenHelp={() => openHelp('node-settings')}
    />
  ) : null;

  const main = (
    <div className="workspace-main flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <div ref={attachBody} className="workspace-body relative flex min-h-0 min-w-0 flex-1">
        {isCompact ? (
          <>
            {content}
            {inspector && <div className="absolute inset-y-0 right-0 z-10 border-l bg-sidebar shadow-md" style={{ width: `min(${inspectorPane.size}px, calc(100vw - 48px))` } as CSSProperties}>{inspector}</div>}
          </>
        ) : (
          <ResizablePanelGroup
            ref={inspectorPane.groupRef}
            direction="horizontal"
            id="orc-body"
            className="min-h-0 min-w-0 flex-1"
            onLayout={(layout) => inspectorPane.track(layout[1], bodyWidth, !!doc.selectedNode)}
          >
            <ResizablePanel id="orc-content">{content}</ResizablePanel>
            {inspector && <PanelHandle aria-label="Resize node inspector" data-testid="inspector-resize" pane={inspectorPane} homePanel="second" />}
            {inspector && (
              <ResizablePanel
                id="orc-inspector"
                minSize={Math.min(49, pxToPct(inspectorPane.min, bodyWidth) || 23)}
                maxSize={Math.min(45, pxToPct(inspectorPane.max, bodyWidth) || 41)}
                defaultSize={pxToPct(inspectorPane.size, bodyWidth) || 26}
              >
                {inspector}
              </ResizablePanel>
            )}
          </ResizablePanelGroup>
        )}
      </div>
    </div>
  );

  return (
    <SkillsContext.Provider value={{ skills: catalogs.skills, onAttach: attachSkill, onEdit: catalogs.setEditingSkill }}>
      <RunCtx.Provider value={context}>
        <div className="app flex h-dvh flex-col overflow-hidden bg-background text-foreground">
          <AppHeader
            project={project}
            libraryHidden={libraryHidden}
            onToggleLibrary={() => setLibraryCollapsed(!libraryHidden)}
            running={runningWorkflows(projects, monitor.runs)}
            disabled={busy || loading}
            onOpenRunningWorkflow={openRunningWorkflow}
          />
          <div className="relative flex min-h-0 min-w-0 flex-1">
            <NavRail
              mode={mode}
              libraryHidden={libraryHidden}
              onSelectMode={(nextMode) => { setMode(nextMode); setLibraryHidden(false); }}
              onOpenPreferences={() => setShowPreferences(true)}
              onOpenHelp={() => openHelp()}
            />
            <div ref={attachShell} className="flex min-h-0 min-w-0 flex-1">
              {!isPhone ? (
                <ResizablePanelGroup
                  ref={shellPane.groupRef}
                  direction="horizontal"
                  id="orc-shell"
                  className="min-h-0 min-w-0 flex-1"
                  onLayout={(layout) => shellPane.track(layout[0], shellWidth, !libraryCollapsedRef.current)}
                >
                  <ResizablePanel
                    ref={libraryHandle}
                    id="orc-library"
                    collapsible
                    collapsedSize={0}
                    minSize={Math.min(34, pxToPct(shellPane.min, shellWidth) || 17)}
                    maxSize={Math.min(48, pxToPct(shellPane.max, shellWidth) || 35)}
                    defaultSize={pxToPct(shellPane.size, shellWidth) || 22}
                    onCollapse={() => setLibraryHidden(true)}
                    onExpand={() => setLibraryHidden(false)}
                  >
                    {libraryPane}
                  </ResizablePanel>
                  {!libraryHidden && <PanelHandle aria-label="Resize library panel" data-testid="library-resize" pane={shellPane} homePanel="first" />}
                  <ResizablePanel id="orc-main">{main}</ResizablePanel>
                </ResizablePanelGroup>
              ) : (
                <>
                  {isPhone && !libraryHidden && <div className="absolute inset-y-0 left-12 z-20 min-h-0 border-r bg-sidebar shadow-lg" style={{ width: `min(${shellPane.size}px, calc(100vw - 48px))` } as CSSProperties}>{libraryPane}</div>}
                  {main}
                </>
              )}
            </div>
          </div>
          <Notifications><UpdateNotice /></Notifications>
          {editingSkill && (
            <SkillEditor
              key={editingSkill.id}
              skill={editingSkill}
              onClose={() => catalogs.setEditingSkill(null)}
              onSave={catalogs.saveSkill}
              onDelete={!editingSkill.builtin && catalogs.skills.some((skill) => skill.id === editingSkill.id) ? () => catalogs.deleteSkill(editingSkill.id) : undefined}
              onReset={editingSkill.builtin ? () => catalogs.resetSkill(editingSkill.id) : undefined}
              onDuplicate={catalogs.duplicateSkill}
              onExport={catalogs.exportSkill}
            />
          )}
          {editing && (
            <NodeEditor
              key={`${editing.kind}-${editing.entry.id}`}
              title={editing.kind === 'new-library' ? 'Create a node' : editing.kind === 'new-canvas' ? 'Add node to workflow' : editing.kind === 'library' ? 'Edit library node' : 'Edit workflow node'}
              entry={editing.entry}
              providers={providerDefs}
              defaultProvider={doc.defaultProvider}
              library={editing.kind.includes('library')}
              allowTypeChange={editing.kind === 'new-library' || editing.kind === 'library' && !editing.entry.builtin}
              onSave={saveNode}
              onClose={() => setEditing(null)}
              onDelete={editing.kind === 'library' && !editing.entry.builtin ? () => perform(async () => {
                await catalogs.deleteLibraryEntry(editing.entry.id);
                setEditing(null);
              }) : undefined}
              onExport={(entry) => perform(() => catalogs.exportLibraryEntry(entry))}
              onDuplicate={editing.kind.includes('library') && !['start', 'end'].includes(editing.entry.type) ? (entry) => setEditing({ kind: 'new-library', entry: { ...structuredClone(entry), id: `node-${newId()}`, name: `${entry.name} (copy)`, builtin: false } }) : undefined}
              onReset={editing.kind === 'library' && editing.entry.builtin ? () => perform(async () => {
                await catalogs.resetLibraryEntry(editing.entry.id);
                setEditing(null);
              }) : undefined}
            />
          )}
          {removingProject && (
            <Modal
              title={`Remove ${removingProject.name}?`}
              description="Remove this project and its workflow instances from Orc."
              onClose={() => { if (!busy) setRemovingProject(null); }}
              footer={(
                <>
                  <span className="flex-1" />
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => setRemovingProject(null)}>Cancel</Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={busy || monitor.runs.some((item) => item.status === 'running' && removingProject.workflows.some((workflow) => workflow.id === item.workflowId))}
                    onClick={() => perform(removeProject)}
                  >
                    {busy ? 'Removing…' : 'Remove project'}
                  </Button>
                </>
              )}
            >
              <p className="text-sm">The connected folder and all of its files will be kept.</p>
              <p className="mt-1 mb-3 font-mono text-xs break-all text-muted-foreground">{removingProject.cwd}</p>
              {monitor.runs.some((item) => item.status === 'running' && removingProject.workflows.some((workflow) => workflow.id === item.workflowId)) && (
                <Alert><Icon name="info" size={15} /><AlertDescription>This project has active runs. Wait for them to finish or stop them before removing it.</AlertDescription></Alert>
              )}
            </Modal>
          )}
          {showProjectDialog && <ProjectDialog onClose={() => setShowProjectDialog(false)} onCreate={create} />}
          {showPicker && (
            <Modal
              title="Add a workflow"
              description={`Choose a starting point for ${project?.name}. Every addition creates an independent copy.`}
              onClose={() => setShowPicker(false)}
              className="workflow-picker flex h-[min(600px,calc(100dvh-64px))] sm:max-w-195"
              bodyScroll={false}
            >
              <WorkflowLibrary scrollList templates={catalogs.templates} onAdd={(template) => perform(() => addWorkflow(template))} onNew={() => perform(addBlankWorkflow)} onImport={() => perform(importWorkflow)} disabled={busy} />
            </Modal>
          )}
          {showRun && project && doc.meta && <RunDialog workflow={doc.document()!} onClose={() => setShowRun(false)} onRun={launch} />}
          {showHelp && <HelpDialog initialSection={helpSection} onClose={() => setShowHelp(false)} />}
          {showPreferences && (
            <PreferencesDialog
              providers={providerDefs}
              status={providers}
              onClose={() => setShowPreferences(false)}
              onSaved={(definitions) => { setProviderDefs(definitions); void orc.detectProviders().then(setProviders).catch(report); notify('Providers saved', 'success'); }}
            />
          )}
          {showSettings && doc.meta && (
            <WorkflowSettings
              meta={doc.meta}
              onClose={() => setShowSettings(false)}
              onSave={(next) => { doc.setMeta(next); doc.markDirty(); setShowSettings(false); }}
              onRemove={() => perform(async () => { await removeWorkflow(); setShowSettings(false); })}
              onDuplicate={(draft) => perform(async () => {
                const workflow = doc.document();
                if (workflow) { await addWorkflow({ ...workflow, ...draft }); setShowSettings(false); }
              })}
              onExport={(draft) => perform(async () => {
                const workflow = doc.document();
                if (workflow && await orc.exportWorkflow({ ...workflow, ...draft })) notify('Workflow exported', 'success');
              })}
              onSaveTemplate={(draft) => perform(async () => {
                const workflow = doc.document();
                if (workflow) {
                  catalogs.addTemplate(await orc.saveWorkflow({ ...workflow, ...draft, id: `wf-${newId()}`, cwd: undefined }));
                  notify('Saved to workflow library', 'success');
                }
              })}
            />
          )}
          {draftingAgent && (
            <AgentWizard
              canPlace={!!doc.meta}
              taken={catalogs.library.map((entry) => entry.id)}
              onClose={() => setDraftingAgent(false)}
              onSave={async (entry, place) => {
                await catalogs.saveLibraryEntry(entry, true);
                if (place) doc.insertNode({ ...structuredClone(entry), id: `node-${newId()}`, builtin: false }, doc.canvasPosition());
                setDraftingAgent(false);
              }}
            />
          )}
          {monitor.approval && (() => {
            const waiting = monitor.waitingApprovals.find((item) => item.id === monitor.approval!.nodeId && item.attempt === monitor.approval!.attempt);
            if (!waiting || !monitor.run) return null;
            return (
              <ApprovalDialog
                key={monitor.approvalKey(monitor.approval)}
                nodeName={monitor.run.snapshot.nodes.find((node) => node.id === waiting.id)?.name || waiting.id}
                message={waiting.message}
                defaultText={waiting.text}
                form={waiting.form}
                onDecide={monitor.decideApproval}
                onClose={monitor.closeApproval}
              />
            );
          })()}
        </div>
      </RunCtx.Provider>
    </SkillsContext.Provider>
  );
}
