import type { CSSProperties, ReactNode } from 'react';
import type { Project } from '../../core/projects.ts';
import type { RunningWorkflow } from '../../core/running-workflows.ts';
import { pxToPct } from '../utils/panels.ts';
import type { WorkspacePanels } from '../hooks/useWorkspacePanels.ts';
import { AppHeader } from './AppHeader.tsx';
import type { WorkspaceMode } from './NavRail.tsx';
import { NavRail } from './NavRail.tsx';
import { PanelHandle } from './PanelHandle.tsx';
import { ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';

interface AppShellProps {
  panels: WorkspacePanels;
  project: Project | null;
  running: RunningWorkflow[];
  busy: boolean;
  loading: boolean;
  mode: WorkspaceMode;
  library: ReactNode;
  content: ReactNode;
  inspector: ReactNode | null;
  onSelectMode: (mode: WorkspaceMode) => void;
  onOpenPreferences: () => void;
  onOpenHelp: () => void;
  onOpenRunningWorkflow: (item: RunningWorkflow) => Promise<void>;
}

export function AppShell({ panels, project, running, busy, loading, mode, library, content, inspector, onSelectMode, onOpenPreferences, onOpenHelp, onOpenRunningWorkflow }: AppShellProps) {
  const libraryHidden = panels.libraryHidden;

  return (
    <>
      <AppHeader
        project={project}
        libraryHidden={libraryHidden}
        onToggleLibrary={() => panels.setLibraryCollapsed(!libraryHidden)}
        running={running}
        disabled={busy || loading}
        onOpenRunningWorkflow={onOpenRunningWorkflow}
      />
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <NavRail
          mode={mode}
          libraryHidden={libraryHidden}
          onSelectMode={onSelectMode}
          onOpenPreferences={onOpenPreferences}
          onOpenHelp={onOpenHelp}
        />
        <div ref={panels.attachShell} className="flex min-h-0 min-w-0 flex-1">
          {!panels.isPhone ? (
            <ResizablePanelGroup
              ref={panels.shellPane.groupRef}
              direction="horizontal"
              id="orc-shell"
              className="min-h-0 min-w-0 flex-1"
              onLayout={(layout) => panels.shellPane.track(layout[0], panels.shellWidth, !panels.libraryHiddenRef.current)}
            >
              <ResizablePanel
                ref={panels.libraryHandle}
                id="orc-library"
                collapsible
                collapsedSize={0}
                minSize={Math.min(34, pxToPct(panels.shellPane.min, panels.shellWidth) || 17)}
                maxSize={Math.min(48, pxToPct(panels.shellPane.max, panels.shellWidth) || 35)}
                defaultSize={pxToPct(panels.shellPane.size, panels.shellWidth) || 22}
                onCollapse={() => panels.setLibraryHidden(true)}
                onExpand={() => panels.setLibraryHidden(false)}
              >
                {library}
              </ResizablePanel>
              {!libraryHidden && (
                <PanelHandle
                  aria-label="Resize library panel"
                  data-testid="library-resize"
                  pane={panels.shellPane}
                  homePanel="first"
                />
              )}
              <ResizablePanel id="orc-main">
                <WorkspaceMain panels={panels} content={content} inspector={inspector} />
              </ResizablePanel>
            </ResizablePanelGroup>
          ) : (
            <>
              {!libraryHidden && (
                <div
                  className="absolute inset-y-0 left-12 z-20 min-h-0 border-r bg-sidebar shadow-lg"
                  style={{ width: `min(${panels.shellPane.size}px, calc(100vw - 48px))` } as CSSProperties}
                >
                  {library}
                </div>
              )}
              <WorkspaceMain panels={panels} content={content} inspector={inspector} />
            </>
          )}
        </div>
      </div>
    </>
  );
}

function WorkspaceMain({ panels, content, inspector }: {
  panels: WorkspacePanels;
  content: ReactNode;
  inspector: ReactNode | null;
}) {
  return (
    <div className="workspace-main flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <div ref={panels.attachBody} className="workspace-body relative flex min-h-0 min-w-0 flex-1">
        {panels.isCompact ? (
          <>
            {content}
            {inspector && (
              <div
                className="absolute inset-y-0 right-0 z-10 border-l bg-sidebar shadow-md"
                style={{ width: `min(${panels.inspectorPane.size}px, calc(100vw - 48px))` } as CSSProperties}
              >
                {inspector}
              </div>
            )}
          </>
        ) : (
          <ResizablePanelGroup
            ref={panels.inspectorPane.groupRef}
            direction="horizontal"
            id="orc-body"
            className="min-h-0 min-w-0 flex-1"
            onLayout={(layout) => panels.inspectorPane.track(layout[1], panels.bodyWidth, !!inspector)}
          >
            <ResizablePanel id="orc-content">
              {content}
            </ResizablePanel>
            {inspector && (
              <PanelHandle
                aria-label="Resize node inspector"
                data-testid="inspector-resize"
                pane={panels.inspectorPane}
                homePanel="second"
              />
            )}
            {inspector && (
              <ResizablePanel
                id="orc-inspector"
                minSize={Math.min(49, pxToPct(panels.inspectorPane.min, panels.bodyWidth) || 23)}
                maxSize={Math.min(45, pxToPct(panels.inspectorPane.max, panels.bodyWidth) || 41)}
                defaultSize={pxToPct(panels.inspectorPane.size, panels.bodyWidth) || 26}
              >
                {inspector}
              </ResizablePanel>
            )}
          </ResizablePanelGroup>
        )}
      </div>
    </div>
  );
}
