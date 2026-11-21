import type { ProjectSummary } from '../../core/projects.ts';
import type { RunSummary } from '../api.ts';
import { Icon } from './Icon.tsx';
import { Modal } from './Modal.tsx';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

interface RemoveProjectDialogProps {
  project: ProjectSummary;
  runs: RunSummary[];
  busy: boolean;
  onClose: () => void;
  onRemove: () => void;
}

export function RemoveProjectDialog({ project, runs, busy, onClose, onRemove }: RemoveProjectDialogProps) {
  const activeRuns = runs.some((run) => run.status === 'running' && project.workflows.some((workflow) => workflow.id === run.workflowId));

  return (
    <Modal
      title={`Remove ${project.name}?`}
      description="Remove this project and its workflow instances from Orc."
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      footer={(
        <>
          <span className="flex-1" />
          <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy || activeRuns}
            onClick={onRemove}
          >
            {busy ? 'Removing…' : 'Remove project'}
          </Button>
        </>
      )}
    >
      <p className="text-sm">The connected folder and all of its files will be kept.</p>
      <p className="mt-1 mb-3 font-mono text-xs break-all text-muted-foreground">{project.cwd}</p>
      {activeRuns && (
        <Alert>
          <Icon name="info" size={15} />
          <AlertDescription>
            This project has active runs. Wait for them to finish or stop them before removing it.
          </AlertDescription>
        </Alert>
      )}
    </Modal>
  );
}
