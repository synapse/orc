import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { createProject, type Project, type ProjectSummary } from '../../core/projects.ts';
import type { RunningWorkflow } from '../../core/running-workflows.ts';
import type { ProviderDef } from '../../core/schema.ts';
import { orc, type ProviderInfo } from '../api.ts';
import type { Notify } from '../components/Notifications.tsx';
import type { WorkspaceMode } from '../components/NavRail.tsx';
import { errorMessage } from '../utils/errors.ts';
import type { useCatalogs } from './useCatalogs.ts';
import type { useRunMonitor } from './useRunMonitor.ts';
import type { useWorkflowDocument } from './useWorkflowDocument.ts';

interface ProjectActionsOptions {
  project: Project | null;
  removingProject: ProjectSummary | null;
  setProject: Dispatch<SetStateAction<Project | null>>;
  setProjects: Dispatch<SetStateAction<ProjectSummary[]>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setLoadError: Dispatch<SetStateAction<string>>;
  setProviderDefs: Dispatch<SetStateAction<ProviderDef[]>>;
  setProviders: Dispatch<SetStateAction<ProviderInfo[]>>;
  setMode: Dispatch<SetStateAction<WorkspaceMode>>;
  setShowProjectDialog: Dispatch<SetStateAction<boolean>>;
  setRemovingProject: Dispatch<SetStateAction<ProjectSummary | null>>;
  catalogs: ReturnType<typeof useCatalogs>;
  monitor: ReturnType<typeof useRunMonitor>;
  doc: ReturnType<typeof useWorkflowDocument>;
  notify: Notify;
  report: (error: unknown) => void;
  saveProject: (next: Project) => Promise<Project>;
  switchWorkflow: (id: string) => Promise<void>;
}

/**
 * Loads the project session at startup and owns project-level actions:
 * creating, switching, and removing projects, plus opening a running workflow.
 */
export function useProjectActions({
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
  switchWorkflow,
}: ProjectActionsOptions) {
  const loadProject = (next: Project) => {
    setProject(next);
    doc.open(next.workflows[0] ?? null);

    try {
      localStorage.setItem('orc-project', next.id);
    } catch {
      /* optional preference */
    }
  };

  const initialize = async () => {
    setLoading(true);
    setLoadError('');

    try {
      const [projectList, nodeList, definitions, runList, savedWorkflows, skillList, catalog] = await Promise.all([
        orc.listProjects(),
        orc.getLibrary(),
        orc.listProviders(),
        orc.listRuns(),
        orc.listWorkflows(),
        orc.getSkills(),
        orc.getBuiltinCatalog(),
      ]);

      setProjects(projectList);
      setProviderDefs(definitions);
      monitor.hydrateRuns(runList);

      const stored = await Promise.all(savedWorkflows.map((workflow) => orc.getWorkflow(workflow.id)));
      catalogs.hydrate({
        builtins: catalog,
        library: nodeList,
        skills: skillList,
        templates: [...catalog.workflows, ...stored],
      });

      let preferred: string | null = null;

      try {
        preferred = localStorage.getItem('orc-project');
      } catch {
        /* optional preference */
      }

      const target = projectList.find((item) => item.id === preferred) ?? projectList[0];

      if (target) {
        loadProject(await orc.getProject(target.id));
      }

      void orc.detectProviders().then(setProviders).catch(report);
    } catch (error) {
      setLoadError(errorMessage(error));
      report(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void initialize();
  }, []);

  const selectProject = async (projectId: string, workflowId?: string) => {
    if (projectId === project?.id) {
      if (workflowId) {
        await switchWorkflow(workflowId);
      }

      return;
    }

    setBusy(true);

    try {
      await doc.persist();
      const next = await orc.getProject(projectId);
      loadProject(next);

      if (workflowId) {
        doc.open(next.workflows.find((workflow) => workflow.id === workflowId) ?? null);
      }
    } finally {
      setBusy(false);
    }
  };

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

  const removeProject = async () => {
    if (!removingProject) {
      return;
    }

    setBusy(true);

    try {
      if (removingProject.id !== project?.id) {
        await doc.persist();
      }

      await orc.deleteProject(removingProject.id);
      const remaining = await orc.listProjects();
      setProjects(remaining);

      if (project?.id === removingProject.id) {
        if (remaining[0]) {
          loadProject(await orc.getProject(remaining[0].id));
        } else {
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

  const openRunningWorkflow = async (item: RunningWorkflow) => {
    if (!item.projectId) {
      throw new Error('The project for this run is unavailable.');
    }

    setBusy(true);

    try {
      const saved = await doc.persist();
      const next = item.projectId === project?.id ? saved : await orc.getProject(item.projectId);
      const workflow = next?.workflows.find((candidate) => candidate.id === item.workflowId);

      if (!next || !workflow) {
        throw new Error('This workflow is no longer in the project.');
      }

      if (!doc.isCurrent(workflow.id)) {
        setProject(next);
        doc.open(workflow, false);

        try {
          localStorage.setItem('orc-project', next.id);
        } catch {
          /* optional preference */
        }
      }

      await monitor.openRun(item.runId);
    } finally {
      setBusy(false);
    }
  };

  return {
    initialize,
    loadProject,
    selectProject,
    create,
    removeProject,
    openRunningWorkflow,
  };
}
