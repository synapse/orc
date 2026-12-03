import { useState } from 'react';
import type { Workflow } from '../../../core/schema.ts';
import { useAutomations } from '../../hooks/useAutomations.ts';
import { Icon } from '../Icon.tsx';
import { AutomationEditor } from './AutomationEditor.tsx';
import { Button } from '@/components/ui/button';

/** The Workflow settings tab: the one schedule attached to this workflow. */
export function ScheduleSettingsTab({ workflow, projectId }: { workflow: Workflow | null; projectId?: string }) {
  const { automations, loading, refresh } = useAutomations();
  const [creating, setCreating] = useState(false);

  if (!workflow || !projectId) {
    return <p className="text-xs text-muted-foreground">Open a saved workflow to schedule it.</p>;
  }

  const existing = automations.find((automation) => automation.workflowId === workflow.id);

  if (loading) return <p className="text-xs text-muted-foreground">Loading schedule…</p>;

  if (!existing && !creating) {
    return (
      <div className="space-y-3" data-testid="schedule-empty">
        <p className="text-xs text-muted-foreground">
          No schedule yet. Automations start this workflow on time while the app is running.
        </p>
        <Button size="sm" onClick={() => setCreating(true)}><Icon name="calendar" size={14} /> Add schedule</Button>
      </div>
    );
  }

  return (
    <AutomationEditor
      key={existing?.updatedAt ?? 'new-schedule'}
      workflow={workflow}
      projectId={projectId}
      automation={existing}
      onSaved={() => { setCreating(false); void refresh(); }}
      onDeleted={() => { setCreating(false); void refresh(); }}
      onCancel={existing ? undefined : () => setCreating(false)}
    />
  );
}
