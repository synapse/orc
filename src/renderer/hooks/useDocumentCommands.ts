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
import type { CommunityState } from './useCommunity.ts';
import {
  adoptCommunityNodeEntry,
  adoptCommunityWorkflow,
  communitySourceOf,
  entryIsExecutable,
  isCommunityEntry,
  planSkillAdoption,
  workflowIsExecutable,
  type SkillAdoptionPlan,
} from '../utils/community.ts';
import type { CommunityNode, CommunitySkill } from '../../core/community.ts';
import type { SkillDefinition } from '../../core/schema.ts';
import { errorMessage } from '../utils/errors.ts';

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
  community: CommunityState;
}

const warningFor = (name: string) => `${name} is from an untrusted community source — review it before use.`;

/**
 * Actions that change the open workflow or the reusable catalog: switching,
 * adding, and removing workflows, editing nodes, and importing entries.
 *
 * Community entries are adopted at this layer, at add/adopt time only: referenced skills are copied into the
 * store through the importSkills-style remap (content-equivalent reuse), referenced skillIds are re-mapped to
 * store ids. The untrusted-content warning fires when community content is committed to the project — add,
 * drag-insert, skill attach, workflow add — but never when an entry is opened for review; provenance is
 * signalled there by the row's amber border and popover. Adopted skills are never persisted as community
 * content — the `source` marker stays in-memory only.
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
  community,
}: DocumentCommandsOptions) {
  const [editing, setEditing] = useState<Editing | null>(null);

  // ── Community adoption ────────────────────────────────────────────────────

  const warnIfExecutable = (name: string, executable: boolean) => {
    if (executable) notify('Untrusted community content', 'warning', warningFor(name));
  };

  /** Copy the entry's referenced skills into the store; reuses content-equivalent local copies. */
  const adoptAndSaveSkills = async (plan: { skills: SkillDefinition[]; additions: SkillDefinition[] }) => {
    if (plan.additions.length) await catalogs.saveSkillsList(plan.skills);
  };

  /**
   * Adopt a community node entry: copy its skill references into the store and return the adopted entry.
   * Returns null (after notifying) when adoption fails. Committing callers warn about untrusted content
   * first; opening an entry for review does not.
   */
  const adoptCommunityNode = async (communityEntry: CommunityNode, action: string): Promise<CommunityNode | null> => {
    let adopted;
    try {
      adopted = adoptCommunityNodeEntry(communityEntry, catalogs.skills, community.skills);
    } catch (error) {
      notify(`Cannot ${action} ${communityEntry.name}`, 'error', errorMessage(error));
      return null;
    }
    await adoptAndSaveSkills(adopted);
    return adopted.entry;
  };

  /**
   * Plan and save the store copy of one community skill. Community skills always warn — provenance
   * does not survive adoption, so the warning never fires again at run time. Returns null (after
   * notifying) when the skill cannot be adopted.
   */
  const adoptCommunitySkill = async (skill: CommunitySkill, action: string): Promise<SkillAdoptionPlan | null> => {
    warnIfExecutable(skill.name, true);
    let plan: SkillAdoptionPlan;
    try {
      plan = planSkillAdoption({ skillIds: [skill.id], communitySkills: community.skills, library: catalogs.skills });
    } catch (error) {
      notify(`Cannot ${action} ${skill.name}`, 'error', errorMessage(error));
      return null;
    }
    await adoptAndSaveSkills(plan);
    return plan;
  };

  const attachSkill = async (nodeId: string, skillId: string) => {
    const communitySkill = community.skills.find((skill) => skill.id === skillId);
    if (!communitySkill && !catalogs.skills.some((skill) => skill.id === skillId)) {
      return notify('Skill is no longer available', 'error');
    }

    const node = doc.nodes.find((item) => item.id === nodeId);

    if (!node || node.data.skillIds?.includes(skillId)) {
      return;
    }

    if (!isAgentType(node.type ?? '')) {
      return notify(`${node.data.name || 'This node'} does not run AI, so skills cannot be attached`, 'error');
    }

    if (!communitySkill) {
      doc.addSkill(nodeId, skillId);
      return;
    }

    const plan = await adoptCommunitySkill(communitySkill, 'attach');
    if (!plan) return;
    const storeId = plan.remap.get(communitySkill.id)!;
    const current = doc.nodes.find((item) => item.id === nodeId);
    if (!current || current.data.skillIds?.includes(storeId)) return;
    doc.addSkill(nodeId, storeId);
  };

  const editEntry = async (entry: LibraryEntry) => {
    if (!isCommunityEntry(entry)) return setEditing({ kind: 'library', entry });
    const communityEntry = community.nodes.find((node) => node.id === entry.id);
    if (!communityEntry) return notify('Community entry is no longer available', 'error');
    const adopted = await adoptCommunityNode(communityEntry, 'open');
    if (!adopted) return;
    setEditing({ kind: 'library', entry: adopted });
  };

  const newEntry = () => setEditing({ kind: 'new-library', entry: newNodeEntry() });

  const addNode = async (entry: LibraryEntry, position?: { x: number; y: number }) => {
    if (!doc.meta) {
      return notify('Add a workflow first', 'info');
    }

    if (doc.isDuplicateSingleton(entry.type)) {
      return notify(`This workflow already has a ${entry.type} node`, 'info');
    }

    if (!isCommunityEntry(entry)) {
      setEditing({
        kind: 'new-canvas',
        entry: { ...structuredClone(entry), id: `node-${newId()}`, builtin: false },
        position,
      });
      return;
    }

    const communityEntry = community.nodes.find((node) => node.id === entry.id);
    if (!communityEntry) return notify('Community entry is no longer available', 'error');

    warnIfExecutable(communityEntry.name, entryIsExecutable(communityEntry));
    const adopted = await adoptCommunityNode(communityEntry, 'add');
    if (!adopted) return;

    setEditing({
      kind: 'new-canvas',
      entry: { ...structuredClone(adopted), id: `node-${newId()}`, builtin: false },
      position,
    });
  };

  const duplicateNode = useCallback((node: FNode) => {
    if (!doc.meta) {
      return notify('Add a workflow first', 'info');
    }

    doc.insertNode(
      {
        // Duplicating keeps the provenance marker via nodeEntry but never re-warns: the original add already did.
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
      if (isCommunityEntry(editing.entry)) {
        // The dialog re-validated the entry (stripping `source`); re-adopt any edited skill refs against the store.
        let plan: SkillAdoptionPlan;
        try {
          plan = planSkillAdoption({ skillIds: entry.skillIds ?? [], communitySkills: community.skills, library: catalogs.skills });
        } catch (error) {
          throw new Error(errorMessage(error)); // the editor dialog shows this as its error line
        }
        await adoptAndSaveSkills(plan);
        const id = catalogs.library.some((item) => item.id === entry.id) ? `node-${newId()}` : entry.id;
        await catalogs.saveLibraryEntry({ ...entry, id, builtin: false }, true);
      } else {
        await catalogs.saveLibraryEntry(entry, editing.kind === 'new-library');
      }
    } else if (editing.kind === 'new-canvas') {
      // The dialog re-validated the entry (stripping the in-memory provenance marker); re-attach it.
      const source = communitySourceOf(editing.entry);
      doc.insertNode(source ? { ...entry, source } : entry, editing.position ?? doc.canvasPosition());
    } else if (editing.nodeId) {
      doc.replaceNode(editing.nodeId, entry);
    }

    setEditing(null);
  };

  const onDrop = async (event: DragEvent) => {
    event.preventDefault();

    const communityId = event.dataTransfer.getData('application/orc-lib-community');
    if (communityId) {
      const communityEntry = community.nodes.find((node) => node.id === communityId);
      if (!communityEntry) return;

      if (!doc.meta) {
        return notify('Add a workflow first', 'info');
      }

      if (doc.isDuplicateSingleton(communityEntry.type)) {
        return notify(`This workflow already has a ${communityEntry.type} node`, 'info');
      }

      warnIfExecutable(communityEntry.name, entryIsExecutable(communityEntry));
      const adopted = await adoptCommunityNode(communityEntry, 'add');
      if (!adopted) return;

      doc.insertNode(
        { ...structuredClone(adopted), id: `node-${newId()}`, builtin: false },
        doc.canvasPosition({ x: event.clientX, y: event.clientY }),
      );
      return;
    }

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
      if (isCommunityEntry(template)) {
        const communityTemplate = community.workflows.find((workflow) => workflow.id === template.id);
        if (!communityTemplate) {
          notify('Community workflow is no longer available', 'error');
          return;
        }

        warnIfExecutable(communityTemplate.name, workflowIsExecutable(communityTemplate));

        let adopted;
        try {
          adopted = adoptCommunityWorkflow(communityTemplate, catalogs.skills, community.skills);
        } catch (error) {
          notify(`Cannot add ${communityTemplate.name}`, 'error', errorMessage(error));
          return;
        }
        await adoptAndSaveSkills(adopted);
        template = adopted.workflow;
      }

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
