import { useEffect, useState } from 'react';
import type { ProjectSummary } from '../../../core/projects.ts';
import type { Automation } from '../../../core/schedule.ts';
import type { Workflow } from '../../../core/schema.ts';
import { orc } from '../../api.ts';
import { errorMessage } from '../../utils/errors.ts';
import { AppSelect, Field } from '../../form.tsx';
import { Modal } from '../Modal.tsx';
import { AutomationEditor } from './AutomationEditor.tsx';

export interface WorkflowChoice { workflowId: string; workflowName: string; projectId: string; projectName: string }

export function workflowChoices(projects: ProjectSummary[]): WorkflowChoice[] {
  return projects.flatMap((project) => project.workflows.map((workflow) => ({
    workflowId: workflow.id,
    workflowName: workflow.name,
    projectId: project.id,
    projectName: project.name,
  })));
}

/** Pick a workflow (for a new automation) then edit the schedule. */
export function AutomationDialog({ automation, choices, onClose, onChanged }: {
  automation?: Automation;
  choices: WorkflowChoice[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [chosen, setChosen] = useState(automation?.workflowId ?? '');
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [error, setError] = useState('');
  const choice = choices.find((item) => item.workflowId === chosen);

  useEffect(() => {
    if (!choice) { setWorkflow(null); return; }
    let cancelled = false;
    setError('');
    orc.getProject(choice.projectId)
      .then((project) => {
        if (cancelled) return;
        const found = project.workflows.find((item) => item.id === choice.workflowId);
        if (!found) throw new Error('This workflow is no longer in its project.');
        setWorkflow(found);
      })
      .catch((reason) => { if (!cancelled) setError(errorMessage(reason)); });
    return () => { cancelled = true; };
  }, [choice?.projectId, choice?.workflowId]);

  return (
    <Modal
      title={automation ? 'Edit automation' : 'New automation'}
      description="Runs start on time while Orc is open."
      onClose={onClose}
      className="automation-dialog"
    >
      {error && <p role="alert" className="mb-3 text-xs text-destructive">{error}</p>}
      {!automation && (
        <div className="mb-4">
          <Field label="Workflow">
            <AppSelect
              ariaLabel="Workflow"
              value={chosen}
              onValueChange={setChosen}
              placeholder="Choose a workflow…"
              options={choices.map((item) => ({
                value: item.workflowId,
                label: `${item.projectName} · ${item.workflowName}`,
              }))}
            />
          </Field>
        </div>
      )}
      {workflow && choice
        ? (
          <AutomationEditor
            key={workflow.id}
            workflow={workflow}
            projectId={choice.projectId}
            automation={automation}
            onSaved={() => { onChanged(); onClose(); }}
            onDeleted={() => { onChanged(); onClose(); }}
            onCancel={onClose}
          />
        )
        : !error && <p className="text-xs text-muted-foreground">{chosen ? 'Loading workflow…' : 'Choose a workflow to schedule it.'}</p>}
    </Modal>
  );
}
