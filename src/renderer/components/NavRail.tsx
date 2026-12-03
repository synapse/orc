import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export type WorkspaceMode = 'nodes' | 'skills' | 'workflows' | 'projects' | 'automations';

const NAV_ITEMS = [
  { id: 'workflows', label: 'Workflows', icon: 'workflow' },
  { id: 'automations', label: 'Automations', icon: 'calendar' },
  { id: 'nodes', label: 'Nodes library', icon: 'blocks' },
  { id: 'skills', label: 'Skills library', icon: 'book-open' },
  { id: 'projects', label: 'Projects', icon: 'folder-open' },
] as const;

export function NavRail({ mode, onSelectMode, onOpenPreferences, onOpenHelp }: {
  mode: WorkspaceMode;
  onSelectMode: (mode: WorkspaceMode) => void;
  onOpenPreferences: () => void;
  onOpenHelp: () => void;
}) {
  return (
    <nav className="nav-rail flex w-14 flex-col items-center gap-2 border-r bg-card py-3.5 max-[960px]:w-12" data-testid="nav-rail" aria-label="Workspace navigation">
      {NAV_ITEMS.map((item) => {
        const active = mode === item.id;
        return (
          <Tooltip key={item.id}>
            <TooltipTrigger asChild>
              <Button
                variant={active ? 'default' : 'ghost'}
                size="icon-lg"
                className={cn(active ? 'cursor-default text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
                aria-label={item.label}
                aria-pressed={active}
                aria-current={active ? 'true' : undefined}
                data-state={active ? 'active' : 'inactive'}
                data-testid={`nav-${item.id}`}
                onClick={() => onSelectMode(item.id)}
              >
                <Icon name={item.icon} size={20} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{item.label}</TooltipContent>
          </Tooltip>
        );
      })}
      <span className="flex-1" />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-lg" className="text-muted-foreground" aria-label="Help and docs" data-testid="nav-help" onClick={onOpenHelp}><Icon name="circle-help" size={20} /></Button>
        </TooltipTrigger>
        <TooltipContent side="right">Help &amp; docs</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-lg" className="text-muted-foreground" aria-label="Preferences" onClick={onOpenPreferences}><Icon name="settings" size={20} /></Button>
        </TooltipTrigger>
        <TooltipContent side="right">Preferences</TooltipContent>
      </Tooltip>
    </nav>
  );
}
