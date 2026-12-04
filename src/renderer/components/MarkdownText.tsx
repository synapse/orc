import { useState, type ComponentProps } from 'react';
import { renderMarkdown } from '../markdown.ts';
import './markdown.css';
import { Textarea } from '@/components/ui/textarea';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from './Icon.tsx';
import { cn } from '@/lib/utils';

type MarkdownMode = 'raw' | 'rendered';

/** One eye button shared by read-only blocks and editable fields; its title names the active view. */
function MarkdownToggle({ mode, onChange }: { mode: MarkdownMode; onChange: (mode: MarkdownMode) => void }) {
  const rendered = mode === 'rendered';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="pointer-events-auto inline-flex">
          <Toggle
            pressed={rendered}
            onPressedChange={(pressed) => onChange(pressed ? 'rendered' : 'raw')}
            variant="outline"
            size="sm"
            aria-label={rendered ? 'View as text' : 'View as markdown'}
            className="h-6 w-7 bg-background p-0 opacity-60 shadow-sm transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
          >
            <Icon name="eye" size={12} className="size-3" />
          </Toggle>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">{rendered ? 'View as text' : 'View as markdown'}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Read-only Markdown text with a Raw / Rendered switch pinned to the bottom centre of the box.
 * Raw is the default so existing output stays byte-for-byte selectable and copyable.
 */
export function MarkdownBlock({ text, className, bodyClassName, testId, empty = '(empty)', maxHeightClass = 'max-h-80' }: {
  text: string; className?: string; bodyClassName?: string; testId?: string; empty?: string; maxHeightClass?: string;
}) {
  const [mode, setMode] = useState<MarkdownMode>('raw');
  const body = text || empty;
  return (
    <div className={cn('group relative', className)}>
      <div className={cn('scrollbar-thin overflow-y-auto rounded-lg border bg-secondary', maxHeightClass)}>
        {mode === 'raw'
          ? <pre className={cn('p-3 pb-9', bodyClassName)} data-testid={testId}>{body}</pre>
          : <div className={cn('markdown-body p-3 pb-9 text-sm', bodyClassName)} data-testid={testId} dangerouslySetInnerHTML={{ __html: renderMarkdown(body) }} />}
      </div>
      <div className="pointer-events-none absolute bottom-2 left-2">
        <MarkdownToggle mode={mode} onChange={setMode} />
      </div>
    </div>
  );
}

/**
 * Editable Markdown field: the textarea is the raw view; Rendered shows the current value as sanitized HTML.
 * Any textarea prop (rows, placeholder, data-testid, …) passes through to the raw editor.
 */
export function MarkdownTextarea({ value, onChange, className, previewClassName, ...props }: Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange'> & {
  value: string; onChange: (value: string) => void; previewClassName?: string;
}) {
  const [mode, setMode] = useState<MarkdownMode>('raw');
  return (
    <div className="group relative">
      {mode === 'raw' ? (
        <Textarea {...props} spellCheck={props.spellCheck ?? false} className={cn('prompt pb-9', className)} value={value} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <div className={cn('scrollbar-thin max-h-96 min-h-40 overflow-y-auto rounded-md border bg-secondary px-3 pt-2 pb-9 text-sm', previewClassName)}>
          {value.trim()
            ? <div className="markdown-body" dangerouslySetInnerHTML={{ __html: renderMarkdown(value) }} />
            : <p className="text-muted-foreground">Nothing to preview yet.</p>}
        </div>
      )}
      <div className="pointer-events-none absolute bottom-2 left-2">
        <MarkdownToggle mode={mode} onChange={setMode} />
      </div>
    </div>
  );
}
