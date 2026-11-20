import type { DragEvent, ReactNode } from 'react';
import type { Project } from '../../core/projects.ts';
import type { Meta } from './workflow-model.ts';
import { CanvasEmpty } from './CanvasEmpty.tsx';

export function CanvasWorkspace({ loading, loadError, project, meta, busy, onRetry, onOpenProject, onAddWorkflow, onDrop, children }: {
  loading: boolean;
  loadError: string;
  project: Project | null;
  meta: Meta | null;
  busy: boolean;
  onRetry: () => void;
  onOpenProject: () => void;
  onAddWorkflow: () => void;
  onDrop: (event: DragEvent) => void;
  children: ReactNode;
}) {
  const empty = loading || loadError || !meta;

  return (
    <main
      className="canvas relative flex h-full min-h-20 min-w-0 overflow-hidden bg-canvas"
      data-testid="canvas-drop"
      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }}
      onDrop={onDrop}
    >
      {empty ? (
        <CanvasEmpty
          loading={loading}
          loadError={loadError}
          project={project}
          busy={busy}
          onRetry={onRetry}
          onAddWorkflow={onAddWorkflow}
          onOpenProject={onOpenProject}
        />
      ) : children}
    </main>
  );
}
