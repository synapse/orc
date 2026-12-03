import type { Issue } from '../../core/graph.ts';
import { Icon } from './Icon.tsx';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

export function IssuesBanner({ issues, onDismiss }: { issues: Issue[]; onDismiss: () => void }) {
  if (!issues.length) return null;
  // Only errors block a run; warnings name a weak spot that is allowed to ship.
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.length - errors;

  let summary = 'No blocking issues';
  if (errors) summary = `${errors} issue${errors === 1 ? '' : 's'} to fix before running`;
  if (warnings) summary += ` · ${warnings} warning${warnings === 1 ? '' : 's'}`;

  return (
    <Alert className="issues-banner flex items-start gap-2.5 rounded-none border-y-0 border-b border-warning/30 bg-warning/10 px-4 py-2 text-warning [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:text-warning" role="alert" data-testid="issues-banner">
      <Icon name="circle-alert" size={16} />
      <Collapsible defaultOpen className="max-h-40 min-w-0 flex-1 overflow-auto">
        <CollapsibleTrigger className="text-left text-xs leading-6 font-medium">{summary}</CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-0.5 text-[11px] leading-[1.7]">
            {issues.map((issue, index) => (
              <p key={index} className={issue.severity === 'warning' ? 'text-muted-foreground' : undefined}>
                <span className="font-mono text-[10px] opacity-70">{issue.code}</span>{' '}
                {issue.nodeId && <strong className="font-semibold">{issue.nodeId}: </strong>}{issue.message}
              </p>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
      <Button variant="ghost" size="icon-xs" className="text-warning hover:text-warning" aria-label="Dismiss validation issues" onClick={onDismiss}><Icon name="x" size={14} /></Button>
    </Alert>
  );
}
