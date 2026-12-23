import { useCallback, useMemo, useRef, useState } from 'react';
import type { Project, ProjectSummary } from '../core/projects.ts';
import type { ProviderDef } from '../core/schema.ts';
import { orc, type ProviderInfo } from './api.ts';
import { AppOverlays } from './components/AppOverlays.tsx';
import type { WorkspaceMode } from './components/NavRail.tsx';
import { Notifications, useNotifications } from './components/Notifications.tsx';
import { RunCtx } from './components/RunContext.tsx';
import { SkillsContext } from './components/skills/SkillsContext.tsx';
import { UpdateNotice } from './components/Updates.tsx';
import { ChangelogDialog } from './components/ChangelogDialog.tsx';
import { useConfirm } from './components/ConfirmProvider.tsx';
import { WorkspaceSurface } from './components/WorkspaceSurface.tsx';
import { useCatalogs } from './hooks/useCatalogs.ts';
import { useDocumentCommands } from './hooks/useDocumentCommands.ts';
import { useProjectActions } from './hooks/useProjectActions.ts';
import { useRunCommands } from './hooks/useRunCommands.ts';
import { useRunMonitor } from './hooks/useRunMonitor.ts';
import { useWorkflowDocument } from './hooks/useWorkflowDocument.ts';
import { useCommunity } from './hooks/useCommunity.ts';
import { useWorkspacePanels } from './hooks/useWorkspacePanels.ts';
import { useAppShortcuts } from './hooks/useAppShortcuts.ts';
import { errorMessage } from './utils/errors.ts';
import { buildRunContext } from './utils/run-context.ts';
import { confirmWorkflowStop } from './utils/workflow-stop.ts';
import { focusSidebarSearch } from './utils/sidebar-search.ts';

export function App() {
  const { notify } = useNotifications();
  const confirm = useConfirm();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState<WorkspaceMode>('nodes');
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

  const report = useCallback(
    (error: unknown) => notify('Something went wrong', 'error', errorMessage(error)),
    [notify],
  );
  const perform = useCallback((fn: () => Promise<unknown>) => {
    void fn().catch(report);
  }, [report]);

  const refreshProjects = useCallback(async () => setProjects(await orc.listProjects()), []);

  const saveProject = useCallback(async (next: Project) => {
    const saved = await orc.saveProject(next);
    setProject(saved);
    await refreshProjects();
    return saved;
  }, [refreshProjects]);

  const catalogs = useCatalogs({ notify });

  // The document hook loads a workflow and hands its newest run to the monitor, while the
  // monitor scopes itself to the document's workflow. The two are created once, so they are
  // wired by ref.
  const openRunRef = useRef<(id: string) => Promise<void>>(async () => {});
  const resetRunRef = useRef<() => void>(() => {});
  const projectNames = useRef(new Map<string, string>());

  projectNames.current = new Map(
    projects.flatMap((item) => item.workflows.map((workflow) => [workflow.id, item.name] as const)),
  );

  const projectNameOf = useCallback((workflowId: string) => projectNames.current.get(workflowId), []);

  const doc = useWorkflowDocument({
    project,
    saveProject,
    notify,
    providers: providerDefs,
    onOpened: () => resetRunRef.current(),
    onLatestRun: (id) => openRunRef.current(id),
  });

  const community = useCommunity({ active: mode !== 'projects' && mode !== 'automations' });

  const panels = useWorkspacePanels({ hasSelection: !!doc.selectedNode });

  const revealActivity = useCallback(() => {
    if (panels.collapsedRef.current) {
      panels.setActivityCollapsed(false);
    }
  }, [panels.collapsedRef, panels.setActivityCollapsed]);

  const monitor = useRunMonitor({
    notify,
    workflowId: doc.meta?.id,
    projectNameOf,
    onReveal: revealActivity,
  });

  openRunRef.current = monitor.openRun;
  resetRunRef.current = monitor.reset;

  const documentCommands = useDocumentCommands({
    doc,
    catalogs,
    monitor,
    confirm,
    notify,
    project,
    setBusy,
    setShowPicker,
    onWorkflowAdded: () => setShowSettings(true),
    saveProject,
    community,
  });

  const projectActions = useProjectActions({
    project,
    removingProject,
    setProject,
    setProjects,
    setBusy,
    setLoading,
    setLoadError,
    setProviderDefs,
    setProviders,
    setMode,
    setShowProjectDialog,
    setRemovingProject,
    catalogs,
    monitor,
    doc,
    notify,
    report,
    saveProject,
    switchWorkflow: documentCommands.switchWorkflow,
  });

  const runCommands = useRunCommands({
    doc,
    monitor,
    notify,
    report,
    setBusy,
    revealActivity,
    setShowRun,
  });

  const openHelp = (section?: string) => {
    setHelpSection(section);
    setShowHelp(true);
  };

  // Events no longer flow through React (they live in the module-level event log), so the
  // canvas only re-renders when the run record itself changes — a run update, not a stream of lines.
  const context = useMemo(() => buildRunContext({
    doc,
    monitor,
    providerDefs,
    busy,
    perform,
    retryNode: runCommands.retryNode,
  }), [doc.meta, doc.issues, doc.setLoopMax, doc.defaultProvider, monitor.run, monitor.requestApproval, providerDefs, busy, perform, runCommands.retryNode]);

  const currentRunning = monitor.runs.find((item) => item.workflowId === doc.meta?.id && item.status === 'running');
  const currentRunningRef = useRef(currentRunning);
  currentRunningRef.current = currentRunning;

  useAppShortcuts({
    canRun: !!doc.meta && !busy && !currentRunning,
    onSave: () => perform(documentCommands.save),
    onRun: () => perform(runCommands.prepareRun),
    canStop: !!currentRunning,
    canUndo: doc.canUndo,
    canRedo: doc.canRedo,
    onUndo: doc.undo,
    onRedo: doc.redo,
    onStop: () => {
      if (!currentRunningRef.current) return;
      // Re-read the run at confirm time: it may have ended while the dialog was open.
      void confirmWorkflowStop(confirm, () => {
        const run = currentRunningRef.current;
        if (run) perform(() => orc.cancelRun(run.id));
      });
    },
    onOpenPreferences: () => setShowPreferences(true),
    onToggleSidebar: () => panels.setLibraryCollapsed(!panels.libraryHidden),
    onFocusSearch: () => {
      // Only the open sidebar's field is focused; a collapsed desktop panel keeps the input mounted.
      if (panels.libraryHidden) return;
      focusSidebarSearch();
    },
    onSelectMode: (mode) => {
      setMode(mode);
      panels.setLibraryCollapsed(false);
    },
  });

  return (
    <SkillsContext.Provider
      value={{
        skills: catalogs.skills,
        onAttach: (nodeId, skillId) => perform(() => documentCommands.attachSkill(nodeId, skillId)),
        onEdit: catalogs.setEditingSkill,
      }}
    >
      <RunCtx.Provider value={context}>
        <div className="app flex h-dvh flex-col overflow-hidden bg-background text-foreground">
          <WorkspaceSurface
            mode={mode}
            projects={projects}
            project={project}
            busy={busy}
            loading={loading}
            loadError={loadError}
            panels={panels}
            catalogs={catalogs}
            monitor={monitor}
            doc={doc}
            documentCommands={documentCommands}
            projectActions={projectActions}
            runCommands={runCommands}
            providerDefs={providerDefs}
            perform={perform}
            openHelp={openHelp}
            onModeChange={setMode}
            onOpenProject={() => setShowProjectDialog(true)}
            onRemoveProject={setRemovingProject}
            onAddWorkflow={() => setShowPicker(true)}
            onReorderWorkflow={(id, toIndex) => perform(() => documentCommands.reorderWorkflow(id, toIndex))}
            onDraftAgent={() => setDraftingAgent(true)}
            onOpenSettings={() => setShowSettings(true)}
            onOpenPreferences={() => setShowPreferences(true)}
            community={community}
            onValidate={() => perform(async () => {
              const found = await doc.validate();
              notify(found.length ? `${found.length} workflow issues` : 'Workflow is ready', found.length ? 'error' : 'success');
            })}
          />
          <Notifications>
            <UpdateNotice />
          </Notifications>
          <ChangelogDialog />
          <AppOverlays
            catalogs={catalogs}
            doc={doc}
            monitor={monitor}
            projectActions={projectActions}
            documentCommands={documentCommands}
            runCommands={runCommands}
            providerDefs={providerDefs}
            providers={providers}
            setProviderDefs={setProviderDefs}
            setProviders={setProviders}
            project={project}
            busy={busy}
            removingProject={removingProject}
            setRemovingProject={setRemovingProject}
            report={report}
            perform={perform}
            notify={notify}
            ui={{
              projectDialog: showProjectDialog,
              setProjectDialog: setShowProjectDialog,
              picker: showPicker,
              setPicker: setShowPicker,
              run: showRun,
              setRun: setShowRun,
              help: showHelp,
              setHelp: setShowHelp,
              helpSection,
              preferences: showPreferences,
              setPreferences: setShowPreferences,
              settings: showSettings,
              setSettings: setShowSettings,
              draftingAgent,
              setDraftingAgent,
            }}
          />
        </div>
      </RunCtx.Provider>
    </SkillsContext.Provider>
  );
}
