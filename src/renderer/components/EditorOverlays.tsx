import type { ProviderDef } from '../../core/schema.ts';
import { NodeEditor } from './NodeEditor.tsx';
import { SkillEditor } from './skills/SkillEditor.tsx';
import { newId } from './workflow-model.ts';
import { isCommunityEntry } from '../utils/community.ts';
import type { useCatalogs } from '../hooks/useCatalogs.ts';
import type { useDocumentCommands } from '../hooks/useDocumentCommands.ts';
import type { useWorkflowDocument } from '../hooks/useWorkflowDocument.ts';

interface EditorOverlaysProps {
  catalogs: ReturnType<typeof useCatalogs>;
  doc: ReturnType<typeof useWorkflowDocument>;
  documentCommands: ReturnType<typeof useDocumentCommands>;
  providerDefs: ProviderDef[];
  perform: (fn: () => Promise<unknown>) => void;
}

/** The skill and node editors, which share the catalog and the document's defaults. */
export function EditorOverlays({ catalogs, doc, documentCommands, providerDefs, perform }: EditorOverlaysProps) {
  const editingSkill = catalogs.editingSkill;
  const editing = documentCommands.editing;

  return (
    <>
      {editingSkill && (
        <SkillEditor
          key={editingSkill.id}
          skill={editingSkill}
          onClose={() => catalogs.setEditingSkill(null)}
          onSave={catalogs.saveSkill}
          onDelete={!editingSkill.builtin && catalogs.skills.some((skill) => skill.id === editingSkill.id)
            ? () => catalogs.deleteSkill(editingSkill.id)
            : undefined}
          onReset={editingSkill.builtin ? () => catalogs.resetSkill(editingSkill.id) : undefined}
          onDuplicate={catalogs.duplicateSkill}
          onExport={catalogs.exportSkill}
        />
      )}
      {editing && (
        <NodeEditor
          key={`${editing.kind}-${editing.entry.id}`}
          title={
            editing.kind === 'new-library'
              ? 'Create a node'
              : editing.kind === 'new-canvas'
                ? 'Add node to workflow'
                : editing.kind === 'library'
                  ? 'Edit library node'
                  : 'Edit workflow node'
          }
          entry={editing.entry}
          providers={providerDefs}
          defaultProvider={doc.defaultProvider}
          defaultModel={doc.meta?.settings.model}
          defaultEffort={doc.meta?.settings.effort}
          defaultTimeoutMs={doc.meta?.settings.defaultTimeoutMs}
          library={editing.kind.includes('library')}
          allowTypeChange={
            editing.kind === 'new-library'
              || (editing.kind === 'library' && !editing.entry.builtin && !isCommunityEntry(editing.entry))
          }
          onSave={documentCommands.saveNode}
          onClose={() => documentCommands.setEditing(null)}
          onDelete={
            editing.kind === 'library' && !editing.entry.builtin && !isCommunityEntry(editing.entry)
              ? () => perform(async () => {
                await catalogs.deleteLibraryEntry(editing.entry.id);
                documentCommands.setEditing(null);
              })
              : undefined
          }
          onExport={(entry) => perform(() => catalogs.exportLibraryEntry(entry))}
          onDuplicate={
            editing.kind.includes('library') && !['start', 'end'].includes(editing.entry.type)
              ? (entry) => documentCommands.setEditing({
                kind: 'new-library',
                entry: {
                  ...structuredClone(entry),
                  id: `node-${newId()}`,
                  name: `${entry.name} (copy)`,
                  builtin: false,
                },
              })
              : undefined
          }
          onReset={
            editing.kind === 'library' && editing.entry.builtin
              ? () => perform(async () => {
                await catalogs.resetLibraryEntry(editing.entry.id);
                documentCommands.setEditing(null);
              })
              : undefined
          }
        />
      )}
    </>
  );
}
