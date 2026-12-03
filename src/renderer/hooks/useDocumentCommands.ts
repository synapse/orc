import { useCallback, useState, type Dispatch, type DragEvent, type SetStateAction } from 'react';
import type { LibraryEntry } from '../../core/library.ts';
import { instantiateWorkflow, moveWorkflow, type Project } from '../../core/projects.ts';
import { isAgentType, type Workflow } from '../../core/schema.ts';
import { orc } from '../api.ts';
import type { Notify } from '../components/Notifications.tsx';
import { newNodeEntry } from '../components/NodeEditor.tsx';
import { newId, nodeEntry, type FNode } from '../components/workflow-model.ts';
import type { useConfirm } from '../components/ConfirmProvider.tsx';
import type { useCatalogs } from './useCatalogs.ts';
import type { useRunMonitor } from './useRunMonitor.ts';
import type { useWorkflowDocument } from './useWorkflowDocument.ts';

export type Editing = {
  entry: LibraryEntry;
  kind: 'library' | 'new-library' | 'canvas' | 'new-canvas';
  nodeId?: string;
  position?: { x: number; y: number };
};

interface DocumentCommandsOptions {
  doc: ReturnType<typeof useWorkflowDocument>;
  catalogs: ReturnType<typeof useCatalogs>;
  monitor: ReturnType<typeof useRunMonitor>;
  confirm: ReturnType<typeof useConfirm>;
  notify: Notify;
  project: Project | null;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setShowPicker: Dispatch<SetStateAction<boolean>>;
  onWorkflowAdded?: () => void;
  saveProject: (next: Project) => Promise<Project>;
}

/**
 * Actions that change the open workflow or the reusable catalog: switching,
 * adding, and removing workflows, editing nodes, and importing entries.
 */
export function useDocumentCommands({
  doc,
  catalogs,
  monitor,
  confirm,
  notify,
  project,
  setBusy,
  setShowPicker,
  onWorkflowAdded,
  saveProject,
}: DocumentCommandsOptions) {
  const [editing, setEditing] = useState<Editing | null>(null);

  const attachSkill = (nodeId: string, skillId: string) => {
    if (!catalogs.skills.some((skill) => skill.id === skillId)) {
      return notify('Skill is no longer available', 'error');
    }

    const node = doc.nodes.find((item) => item.id === nodeId);

    if (!node || node.data.skillIds?.includes(skillId)) {
      return;
    }

    if (!isAgentType(node.type ?? '')) {
      return notify(`${node.data.name || 'This node'} does not run AI, so skills cannot be attached`, 'error');
    }

    doc.addSkill(nodeId, skillId);
  };

  const editEntry = (entry: LibraryEntry) => setEditing({ kind: 'library', entry });

  const newEntry = () => setEditing({ kind: 'new-library', entry: newNodeEntry() });

  const addNode = (entry: LibraryEntry, position?: { x: number; y: number }) => {
    if (!doc.meta) {
      return notify('Add a workflow first', 'info');
    }

    if (doc.isDuplicateSingleton(entry.type)) {
      return notify(`This workflow already has a ${entry.type} node`, 'info');
    }

    setEditing({
      kind: 'new-canvas',
      entry: { ...structuredClone(entry), id: `node-${newId()}`, builtin: false },
      position,
    });
  };

  const duplicateNode = useCallback((node: FNode) => {
    if (!doc.meta) {
      return notify('Add a workflow first', 'info');
    }

    doc.insertNode(
      {
        ...nodeEntry(node),
        id: `node-${newId()}`,
        name: `${node.data.name || node.id} (copy)`,
        builtin: false,
      },
      { x: node.position.x + 40, y: node.position.y + 120 },
    );
  }, [doc.meta, doc.insertNode, notify]);

  const saveNode = async (entry: LibraryEntry) => {
    if (!editing) {
      return;
    }

    if (editing.kind === 'library' || editing.kind === 'new-library') {
      await catalogs.saveLibraryEntry(entry, editing.kind === 'new-library');
    } else if (editing.kind === 'new-canvas') {
      doc.insertNode(entry, editing.position ?? doc.canvasPosition());
    } else if (editing.nodeId) {
      doc.replaceNode(editing.nodeId, entry);
    }

    setEditing(null);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();

    const entry = catalogs.library.find((item) => item.id === event.dataTransfer.getData('application/orc-lib'));

    if (entry && doc.meta) {
      doc.insertNode(
        { ...structuredClone(entry), id: `node-${newId()}`, builtin: false },
        doc.canvasPosition({ x: event.clientX, y: event.clientY }),
      );
    }
  };

  const switchWorkflow = async (id: string) => {
    if (id === doc.meta?.id) {
      return;
    }

    setBusy(true);

    try {
      const saved = await doc.persist();
      doc.open(saved?.workflows.find((workflow) => workflow.id === id) ?? null);
    } finally {
      setBusy(false);
    }
  };

  const addWorkflow = async (template: Workflow, openSettings = false) => {
    setBusy(true);

    try {
      const saved = await doc.persist();

      if (!saved) {
        return;
      }

      const instance = instantiateWorkflow(template, saved);
      await saveProject({ ...saved, workflows: [...saved.workflows, instance] });
      doc.open(instance);
      setShowPicker(false);
      if (openSettings) onWorkflowAdded?.();
      notify(`Added ${instance.name}`, 'success');
    } finally {
      setBusy(false);
    }
  };

  const addBlankWorkflow = async () => {
    const template = catalogs.builtins.workflows.find((workflow) => workflow.id === 'template-blank');

    if (!template) {
      throw new Error('Restore the template-blank entry in workflows.json to create a blank workflow.');
    }

    await addWorkflow(template);
  };

  const reorderWorkflow = async (id: string, toIndex: number) => {
    setBusy(true);

    try {
      const saved = await doc.persist();

      if (!saved) {
        return;
      }

      const workflows = moveWorkflow(saved.workflows, id, toIndex);

      if (workflows === saved.workflows) {
        return;
      }

      await saveProject({ ...saved, workflows });
    } finally {
      setBusy(false);
    }
  };

  const removeWorkflow = async () => {
    if (!doc.meta || !project) {
      return;
    }

    const confirmed = await confirm({
      title: `Remove “${doc.meta.name}”?`,
      description: 'Remove this workflow and its node settings from the project.',
      confirmLabel: 'Remove workflow',
      destructive: true,
    });

    if (!confirmed) {
      return;
    }

    const id = doc.meta.id;

    if (monitor.runs.some((item) => item.workflowId === id && item.status === 'running')) {
      return notify('Cancel active runs first', 'error', 'This workflow is still running.');
    }

    const saved = await saveProject({
      ...project,
      workflows: project.workflows.filter((workflow) => workflow.id !== id),
    });

    doc.open(saved.workflows[0] ?? null);
  };

  const importWorkflow = async () => {
    const imported = await orc.importWorkflow();
    await catalogs.refreshSkills();

    if (!imported) {
      return;
    }

    if (project) {
      await addWorkflow(imported);
    } else {
      const saved = await orc.saveWorkflow({ ...imported, id: `wf-${newId()}` });
      catalogs.addTemplate(saved);
      notify('Workflow imported to library', 'success');
    }
  };

  const importNode = async () => {
    const imported = await orc.importNode();
    await catalogs.refreshSkills();

    if (imported) {
      setEditing({
        kind: 'new-library',
        entry: { ...imported, id: `node-${newId()}`, builtin: false },
      });
    }
  };

  const save = async () => {
    if (doc.dirty && (await doc.persist())) {
      notify('Project saved', 'success');
    }
  };

  return {
    editing,
    setEditing,
    attachSkill,
    editEntry,
    newEntry,
    addNode,
    duplicateNode,
    saveNode,
    onDrop,
    switchWorkflow,
    reorderWorkflow,
    addWorkflow,
    addBlankWorkflow,
    removeWorkflow,
    importWorkflow,
    importNode,
    save,
  };
}
