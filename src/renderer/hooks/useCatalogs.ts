import { useCallback, useState } from 'react';
import { BUILTIN_LIBRARY, type LibraryEntry } from '../../core/library.ts';
import type { SkillDefinition, Workflow } from '../../core/schema.ts';
import { orc } from '../api.ts';
import type { Notify } from '../components/Notifications.tsx';
import { newSkill } from '../components/skills/SkillsContext.tsx';

export type Builtins = { nodes: LibraryEntry[]; skills: SkillDefinition[]; workflows: Workflow[] };

/** The reusable catalog: node library entries, skills, and workflow templates, with their editors. */
export function useCatalogs({ notify }: { notify: Notify }) {
  const [builtins, setBuiltins] = useState<Builtins>({ nodes: [], skills: [], workflows: [] });
  const [library, setLibrary] = useState<LibraryEntry[]>(BUILTIN_LIBRARY);
  const [skills, setSkills] = useState<SkillDefinition[]>([]);
  const [templates, setTemplates] = useState<Workflow[]>([]);
  const [editingSkill, setEditingSkill] = useState<SkillDefinition | null>(null);

  /** Seed the catalog from the main process at startup. */
  const hydrate = useCallback((next: { builtins?: Builtins; library?: LibraryEntry[]; skills?: SkillDefinition[]; templates?: Workflow[] }) => {
    if (next.builtins) setBuiltins(next.builtins);
    if (next.library) setLibrary(next.library);
    if (next.skills) setSkills(next.skills);
    if (next.templates) setTemplates(next.templates);
  }, []);

  /** Re-read skills after an import may have added some. */
  const refreshSkills = async () => setSkills(await orc.getSkills());

  /** Persist a full skills list (the store merges builtins back in) and hold the result. */
  const saveSkillsList = async (list: SkillDefinition[]): Promise<void> => {
    setSkills(await orc.saveSkills(list));
  };
  const addTemplate = (workflow: Workflow) => setTemplates((items) => [...items, workflow]);

  const saveSkill = async (skill: SkillDefinition) => {
    const next = skills.some((item) => item.id === skill.id) ? skills.map((item) => item.id === skill.id ? skill : item) : [...skills, skill];
    setSkills(await orc.saveSkills(next));
    setEditingSkill(null);
    notify('Skill saved', 'success', 'Attachments use these instructions in future runs.');
  };

  const deleteSkill = async (id: string) => {
    setSkills(await orc.saveSkills(skills.filter((skill) => skill.id !== id)));
    setEditingSkill(null);
    notify('Skill deleted', 'info', 'Existing attachments will show a missing skill until removed or replaced.');
  };

  /** Restore a built-in skill to its shipped instructions. */
  const resetSkill = async (id: string) => {
    const original = builtins.skills.find((skill) => skill.id === id);
    if (original) await saveSkill(original);
  };

  const duplicateSkill = (skill: SkillDefinition) => setEditingSkill({ ...structuredClone(skill), id: `skill-${crypto.randomUUID()}`, builtin: false, name: `${skill.name} (copy)` });
  const importSkill = async () => {
    const skill = await orc.importSkill();
    if (skill) setEditingSkill(skill);
  };
  const exportSkill = async (skill: SkillDefinition) => { if (await orc.exportSkill(skill)) notify('Skill exported', 'success'); };
  const openNewSkill = () => setEditingSkill(newSkill());

  const saveLibraryEntry = async (entry: LibraryEntry, isNew: boolean) => {
    const next = isNew ? [...library, entry] : library.map((item) => item.id === entry.id ? entry : item);
    setLibrary(await orc.saveLibrary(next));
    notify('Node saved to library', 'success');
  };

  const deleteLibraryEntry = async (id: string) => {
    setLibrary(await orc.saveLibrary(library.filter((entry) => entry.id !== id)));
  };

  /** Restore a built-in library node to its shipped defaults. */
  const resetLibraryEntry = async (id: string) => {
    const original = builtins.nodes.find((entry) => entry.id === id);
    if (!original) return;
    setLibrary(await orc.saveLibrary(library.map((entry) => entry.id === original.id ? original : entry)));
    notify('Defaults restored', 'success');
  };

  const exportLibraryEntry = async (entry: LibraryEntry) => { if (await orc.exportNode(entry)) notify('Node exported', 'success'); };

  return {
    builtins, library, skills, templates, editingSkill, setEditingSkill, hydrate, refreshSkills, addTemplate,
    saveSkill, deleteSkill, resetSkill, duplicateSkill, importSkill, exportSkill, openNewSkill,
    saveSkillsList,
    saveLibraryEntry, deleteLibraryEntry, resetLibraryEntry, exportLibraryEntry,
  };
}
