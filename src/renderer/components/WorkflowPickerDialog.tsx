import type { Workflow } from '../../core/schema.ts';
import { Modal } from './Modal.tsx';
import { WorkflowLibrary } from './WorkflowLibrary.tsx';

interface WorkflowPickerDialogProps {
  projectName: string;
  templates: Workflow[];
  busy: boolean;
  onClose: () => void;
  onAdd: (template: Workflow) => void;
  onNew: () => void;
  onImport: () => void;
}

export function WorkflowPickerDialog({ projectName, templates, busy, onClose, onAdd, onNew, onImport }: WorkflowPickerDialogProps) {
  return (
    <Modal
      title="Add a workflow"
      description={`Choose a starting point for ${projectName}. Every addition creates an independent copy.`}
      onClose={onClose}
      className="workflow-picker flex h-[min(600px,calc(100dvh-64px))] sm:max-w-195" dataTestId="workflow-picker"
      bodyScroll={false}
    >
      <WorkflowLibrary
        scrollList
        twoColumn
        templates={templates}
        onAdd={onAdd}
        onNew={onNew}
        onImport={onImport}
        disabled={busy}
      />
    </Modal>
  );
}
