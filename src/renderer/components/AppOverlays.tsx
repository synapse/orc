import type { Dispatch, SetStateAction } from 'react';
import type { Project, ProjectSummary } from '../../core/projects.ts';
import type { ProviderDef } from '../../core/schema.ts';
import { orc, type ProviderInfo } from '../api.ts';
import { EditorOverlays } from './EditorOverlays.tsx';
import { newId } from './workflow-model.ts';
import { PreferencesDialog } from '../Preferences.tsx';
import { ApprovalDialog } from './ApprovalDialog.tsx';
import { AgentWizard } from './AgentWizard.tsx';
import { HelpDialog } from './HelpDialog.tsx';
import type { Notify } from './Notifications.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';
import { RemoveProjectDialog } from './RemoveProjectDialog.tsx';
import { RunDialog } from './RunDialog.tsx';
import { RunSummaryDialog } from './RunSummaryDialog.tsx';
import { WorkflowPickerDialog } from './WorkflowPickerDialog.tsx';
import { WorkflowSettings } from './WorkflowSettings.tsx';
import type { useCatalogs } from '../hooks/useCatalogs.ts';
import type { useDocumentCommands } from '../hooks/useDocumentCommands.ts';
import type { useProjectActions } from '../hooks/useProjectActions.ts';
import type { useRunCommands } from '../hooks/useRunCommands.ts';
import type { useRunMonitor } from '../hooks/useRunMonitor.ts';
import type { useWorkflowDocument } from '../hooks/useWorkflowDocument.ts';

export interface OverlayControls {
  projectDialog: boolean;
  setProjectDialog: Dispatch<SetStateAction<boolean>>;
  picker: boolean;
  setPicker: Dispatch<SetStateAction<boolean>>;
  run: boolean;
  setRun: Dispatch<SetStateAction<boolean>>;
  help: boolean;
  setHelp: Dispatch<SetStateAction<boolean>>;
  helpSection?: string;
  preferences: boolean;
  setPreferences: Dispatch<SetStateAction<boolean>>;
  settings: boolean;
  setSettings: Dispatch<SetStateAction<boolean>>;
  draftingAgent: boolean;
  setDraftingAgent: Dispatch<SetStateAction<boolean>>;
}

interface AppOverlaysProps {
  catalogs: ReturnType<typeof useCatalogs>;
  doc: ReturnType<typeof useWorkflowDocument>;
  monitor: ReturnType<typeof useRunMonitor>;
  projectActions: ReturnType<typeof useProjectActions>;
  documentCommands: ReturnType<typeof useDocumentCommands>;
  runCommands: ReturnType<typeof useRunCommands>;
  providerDefs: ProviderDef[];
  providers: ProviderInfo[];
  setProviderDefs: Dispatch<SetStateAction<ProviderDef[]>>;
  setProviders: Dispatch<SetStateAction<ProviderInfo[]>>;
  project: Project | null;
  busy: boolean;
  removingProject: ProjectSummary | null;
  setRemovingProject: Dispatch<SetStateAction<ProjectSummary | null>>;
  report: (error: unknown) => void;
  perform: (fn: () => Promise<unknown>) => void;
  notify: Notify;
  ui: OverlayControls;
}

/** Every window the app opens over the workspace. */
export function AppOverlays({
  catalogs,
  doc,
  monitor,
  projectActions,
  documentCommands,
  runCommands,
  providerDefs,
  providers,
  setProviderDefs,
  setProviders,
  project,
  busy,
  removingProject,
  setRemovingProject,
  report,
  perform,
  notify,
  ui,
}: AppOverlaysProps) {
  const approval = monitor.approval;

  return (
    <>
      <EditorOverlays
        catalogs={catalogs}
        doc={doc}
        documentCommands={documentCommands}
        providerDefs={providerDefs}
        perform={perform}
      />
      {removingProject && (
        <RemoveProjectDialog
          project={removingProject}
          runs={monitor.runs}
          busy={busy}
          onClose={() => setRemovingProject(null)}
          onRemove={() => perform(projectActions.removeProject)}
        />
      )}
      {ui.projectDialog && (
        <ProjectDialog
          onClose={() => ui.setProjectDialog(false)}
          onCreate={projectActions.create}
        />
      )}
      {ui.picker && project && (
        <WorkflowPickerDialog
          projectName={project.name}
          templates={catalogs.templates}
          busy={busy}
          onClose={() => ui.setPicker(false)}
          onAdd={(template) => perform(() => documentCommands.addWorkflow(template, true))}
          onNew={() => perform(documentCommands.addBlankWorkflow)}
          onImport={() => perform(documentCommands.importWorkflow)}
        />
      )}
      {ui.run && project && doc.meta && (
        <RunDialog
          workflow={doc.document()!}
          onClose={() => ui.setRun(false)}
          onRun={runCommands.launch}
        />
      )}
      {ui.help && (
        <HelpDialog initialSection={ui.helpSection} onClose={() => ui.setHelp(false)} />
      )}
      {ui.preferences && (
        <PreferencesDialog
          providers={providerDefs}
          status={providers}
          onClose={() => ui.setPreferences(false)}
          onSaved={(definitions) => {
            setProviderDefs(definitions);
            void orc.detectProviders().then(setProviders).catch(report);
            notify('Providers saved', 'success');
          }}
        />
      )}
      {ui.settings && doc.meta && (
        <WorkflowSettings
          meta={doc.meta}
          workflow={doc.document()}
          projectId={project?.id}
          providers={providerDefs}
          onClose={() => ui.setSettings(false)}
          onSave={(next) => perform(async () => {
            doc.setMeta(next);
            await doc.persistWithMeta(next);
            ui.setSettings(false);
          })}
          onRemove={() => perform(async () => {
            await documentCommands.removeWorkflow();
            ui.setSettings(false);
          })}
          onDuplicate={(draft) => perform(async () => {
            const workflow = doc.document();

            if (workflow) {
              await documentCommands.addWorkflow({ ...workflow, ...draft });
              ui.setSettings(false);
            }
          })}
          onExport={(draft) => perform(async () => {
            const workflow = doc.document();

            if (workflow && await orc.exportWorkflow({ ...workflow, ...draft })) {
              notify('Workflow exported', 'success');
            }
          })}
          onSaveTemplate={(draft) => perform(async () => {
            const workflow = doc.document();

            if (workflow) {
              catalogs.addTemplate(
                await orc.saveWorkflow({ ...workflow, ...draft, id: `wf-${newId()}`, cwd: undefined }),
              );
              notify('Saved to workflow library', 'success');
            }
          })}
        />
      )}
      {ui.draftingAgent && (
        <AgentWizard
          canPlace={!!doc.meta}
          taken={catalogs.library.map((entry) => entry.id)}
          onClose={() => ui.setDraftingAgent(false)}
          onSave={async (entry, place) => {
            await catalogs.saveLibraryEntry(entry, true);

            if (place) {
              doc.insertNode(
                { ...structuredClone(entry), id: `node-${newId()}`, builtin: false },
                doc.canvasPosition(),
              );
            }

            ui.setDraftingAgent(false);
          }}
        />
      )}
      {monitor.summary && (
        <RunSummaryDialog
          run={monitor.summary}
          onClose={monitor.closeSummary}
        />
      )}
      {approval && (() => {
        const waiting = monitor.waitingApprovals.find(
          (item) => item.id === approval.nodeId && item.attempt === approval.attempt,
        );

        if (!waiting || !monitor.run) {
          return null;
        }

        const node = monitor.run.snapshot.nodes.find((node) => node.id === waiting.id);
        return (
          <ApprovalDialog
            key={monitor.approvalKey(approval)}
            nodeName={node?.name || waiting.id}
            message={waiting.message}
            defaultText={waiting.text}
            form={waiting.form}
            markdown={node?.type === 'plan'}
            onDecide={monitor.decideApproval}
            onClose={monitor.closeApproval}
          />
        );
      })()}
    </>
  );
}
