import type { ReactNode } from 'react';
import type { LibraryEntry } from '../../core/library.ts';
import type { Project, ProjectSummary } from '../../core/projects.ts';
import type { SkillDefinition, Workflow } from '../../core/schema.ts';
import type { CommunitySkill } from '../../core/community.ts';
import type { RunSummary } from '../api.ts';
import type { CommunityState } from '../hooks/useCommunity.ts';
import { Library } from './Library.tsx';
import type { Meta, FNode } from './workflow-model.ts';
import type { WorkspaceMode } from './NavRail.tsx';
import { ProjectLibrary } from './ProjectLibrary.tsx';
import { SkillsLibrary } from './skills/SkillsLibrary.tsx';
import { AutomationsPane } from './automations/AutomationsPane.tsx';

const LABELS: Record<WorkspaceMode, string> = {
  projects: 'Projects',
  nodes: 'Nodes library',
  skills: 'Skills library',
  workflows: 'Workflow library',
  automations: 'Automations',
};

interface LibraryActions {
  onNewProject: () => void;
  onRemoveProject: (project: ProjectSummary) => void;
  onSelectProject: (projectId: string, workflowId?: string) => void;
  onEditSkill: (skill: SkillDefinition) => void;
  onNewSkill: () => void;
  onImportSkill: () => void;
  onAttachSkill: (nodeId: string, skillId: string) => void;
  onEditEntry: (entry: LibraryEntry) => void;
  onAddNode: (entry: LibraryEntry) => void;
  onNewNode: () => void;
  onDraftAgent: () => void;
  onImportNode: () => void;
  onAddWorkflow: (template: Workflow) => void;
  onNewWorkflow: () => void;
  onImportWorkflow: () => void;
  onSaveCommunitySkill: (skill: CommunitySkill) => void;
}

export function LibraryPane({ mode, projects, project, meta, runs, busy, loading, skills, library, templates, selectedNode, actions, community }: {
  mode: WorkspaceMode;
  projects: ProjectSummary[];
  project: Project | null;
  meta: Meta | null;
  runs: RunSummary[];
  busy: boolean;
  loading: boolean;
  skills: SkillDefinition[];
  library: LibraryEntry[];
  templates: Workflow[];
  selectedNode: FNode | null;
  actions: LibraryActions;
  community?: CommunityState;
}) {
  let content: ReactNode;

  if (mode === 'projects') {
    content = (
      <ProjectLibrary
        projects={projects}
        runs={runs}
        currentProject={project?.id}
        currentWorkflow={meta?.id}
        disabled={busy || loading}
        onNew={actions.onNewProject}
        onRemove={actions.onRemoveProject}
        onSelect={actions.onSelectProject}
      />
    );
  } else if (mode === 'automations') {
    content = <AutomationsPane projects={projects} />;
  } else if (mode === 'skills') {
    content = (
      <SkillsLibrary
        skills={skills}
        onEdit={actions.onEditSkill}
        onNew={actions.onNewSkill}
        onImport={actions.onImportSkill}
        selectedNode={selectedNode
          ? {
            id: selectedNode.id,
            name: selectedNode.data.name,
            skillIds: selectedNode.data.skillIds ?? [],
          }
          : undefined}
        onAttach={actions.onAttachSkill}
        community={community}
        onSaveCommunitySkill={actions.onSaveCommunitySkill}
      />
    );
  } else {
    content = (
      <Library
        library={library}
        templates={templates}
        mode={mode}
        onEdit={actions.onEditEntry}
        onAddNode={actions.onAddNode}
        onNewNode={actions.onNewNode}
        onDraftAgent={actions.onDraftAgent}
        onImportNode={actions.onImportNode}
        onAddWorkflow={actions.onAddWorkflow}
        onNewWorkflow={actions.onNewWorkflow}
        onImportWorkflow={actions.onImportWorkflow}
        disabled={!project || busy || loading}
        community={community}
      />
    );
  }

  return (
    <aside
      aria-label={LABELS[mode]}
      className="library-pane @container/library flex h-full min-h-0 flex-col bg-sidebar"
    >
      {content}
    </aside>
  );
}
