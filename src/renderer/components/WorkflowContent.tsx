import type { ReactNode } from 'react';
import type { Issue } from '../../core/graph.ts';
import type { Project } from '../../core/projects.ts';
import type { RunSummary } from '../api.ts';
import { IssuesBanner } from './IssuesBanner.tsx';
import type { Meta } from './workflow-model.ts';
import { WorkflowTabs } from './WorkflowTabs.tsx';
import { WorkflowToolbar } from './WorkflowToolbar.tsx';
import { Tabs, TabsContent } from '@/components/ui/tabs';

interface WorkflowContentProps {
  project: Project | null;
  meta: Meta | null;
  dirty: boolean;
  busy: boolean;
  runs: RunSummary[];
  currentRunning?: RunSummary;
  issues: Issue[];
  children: ReactNode;
  canUndo: boolean;
  canRedo: boolean;
  onSwitchWorkflow: (id: string) => void;
  onReorderWorkflow: (id: string, toIndex: number) => void;
  onAddWorkflow: () => void;
  onOpenSettings: () => void;
  onSave: () => void;
  onValidate: () => void;
  onCancelRun: (runId: string) => void;
  onRun: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDismissIssues: () => void;
}

/** The tabbed workflow surface: workflow tabs, toolbar, issues, and the canvas column. */
export function WorkflowContent({
  project,
  meta,
  dirty,
  busy,
  runs,
  currentRunning,
  issues,
  children,
  canUndo,
  canRedo,
  onSwitchWorkflow,
  onReorderWorkflow,
  onAddWorkflow,
  onOpenSettings,
  onSave,
  onValidate,
  onCancelRun,
  onRun,
  onUndo,
  onRedo,
  onDismissIssues,
}: WorkflowContentProps) {
  return (
    <div className="workspace-content flex h-full min-h-0 min-w-0 flex-1 flex-col" data-testid="workspace-content">
      <Tabs
        value={meta?.id ?? ''}
        onValueChange={(id) => {
          if (id !== meta?.id) {
            onSwitchWorkflow(id);
          }
        }}
        className="flex min-h-0 flex-1 flex-col gap-y-0"
      >
        {project && project.workflows.length > 0 && (
          <WorkflowTabs
            workflows={project.workflows}
            currentId={meta?.id}
            currentName={meta?.name ?? ''}
            dirty={dirty}
            busy={busy}
            runs={runs}
            onAdd={onAddWorkflow}
            onReorder={onReorderWorkflow}
          />
        )}
        <TabsContent value={meta?.id ?? ''} className="flex min-h-0 flex-1 flex-col">
          {meta && (
            <WorkflowToolbar
              meta={meta}
              dirty={dirty}
              busy={busy}
              currentRunning={currentRunning}
              canUndo={canUndo}
              canRedo={canRedo}
              onOpenSettings={onOpenSettings}
              onSave={onSave}
              onValidate={onValidate}
              onCancel={() => currentRunning && onCancelRun(currentRunning.id)}
              onRun={onRun}
              onUndo={onUndo}
              onRedo={onRedo}
            />
          )}
          <IssuesBanner issues={issues} onDismiss={onDismissIssues} />
          {children}
        </TabsContent>
      </Tabs>
    </div>
  );
}
