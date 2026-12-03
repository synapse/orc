import type { RunSummary } from '../api.ts';
import { Icon } from './Icon.tsx';
import type { Meta } from './workflow-model.ts';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export function WorkflowToolbar({ meta, dirty, busy, currentRunning, onOpenSettings, onSave, onValidate, onCancel, onRun }: {
  meta: Meta;
  dirty: boolean;
  busy: boolean;
  currentRunning?: RunSummary;
  onOpenSettings: () => void;
  onSave: () => void;
  onValidate: () => void;
  onCancel: () => void;
  onRun: () => void;
}) {
  return (
    <div className="canvas-toolbar flex min-h-12.5 items-center gap-2 border-b bg-background px-5" data-testid="canvas-toolbar">
      <h1 className="wf-title min-w-0 truncate text-[17px] font-semibold tracking-tight" data-testid="workflow-title">{meta.name || 'Untitled workflow'}</h1>
      <span className="flex-1 max-[600px]:hidden" />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Workflow settings" onClick={onOpenSettings}><Icon name="settings" size={16} /></Button>
        </TooltipTrigger>
        <TooltipContent>Workflow settings</TooltipContent>
      </Tooltip>
      <Button variant="outline" size="sm" onClick={onSave} disabled={busy} title="Save project · ⌘S"><Icon name={dirty ? 'save' : 'check'} size={14} />{dirty ? 'Save' : 'Saved'}</Button>
      <Button variant="outline" size="sm" className="validate-button max-[1180px]:hidden" data-testid="validate-button" onClick={onValidate}><Icon name="shield-check" size={14} />Validate</Button>
      {currentRunning ? (
        <Button size="sm" variant="destructive" className="stop-button px-3.5" aria-label="Stop workflow run" onClick={onCancel} title="Stop workflow · ⌘Enter"><Icon name="square" size={13} />Stop workflow</Button>
      ) : (
        <Button size="sm" className="run-button px-3.5" data-testid="run-button" disabled={busy} onClick={onRun} title="Run workflows · ⌘Enter"><Icon name="play" size={14} />Run workflow</Button>
      )}
    </div>
  );
}
