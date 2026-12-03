import { cn } from '@/lib/utils';

export function ThemePreview({ theme, mode, testId }: { theme: string; mode: 'light' | 'dark'; testId: string }) {
  return <div
    data-theme={theme}
    data-testid={testId}
    className={cn('theme-preview relative h-[86px] overflow-hidden bg-background', mode === 'dark' && 'dark')}
    aria-hidden="true"
  >
    <div className="flex h-full">
      <div className="flex w-[30%] flex-col gap-1.5 border-r border-border bg-sidebar p-2">
        <div className="flex items-center gap-1">
          <span className="size-2 rounded-[3px] bg-primary" />
          <span className="h-1 w-8 rounded-full bg-foreground/60" />
        </div>
        <span className="h-1 w-3/4 rounded-full bg-muted-foreground/35" />
        <span className="h-1 w-2/3 rounded-full bg-muted-foreground/25" />
        <span className="mt-auto h-4 rounded border border-border bg-card" />
      </div>
      <div className="relative flex-1 bg-canvas p-2.5">
        <div
          className="absolute inset-0 opacity-60"
          style={{ backgroundImage: 'radial-gradient(var(--canvas-dot) 1px, transparent 1px)', backgroundSize: '8px 8px' }}
        />
        <div className="relative w-[70%] rounded-md border border-border bg-card p-1.5 shadow-sm">
          <div className="mb-1 flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-info" />
            <span className="h-1 w-8 rounded-full bg-card-foreground/60" />
          </div>
          <span className="block h-1 w-full rounded-full bg-muted-foreground/25" />
          <span className="mt-1 block h-1 w-2/3 rounded-full bg-muted-foreground/20" />
        </div>
        <div className="absolute right-2 bottom-2 w-[56%] rounded-md border border-border bg-card p-1.5 shadow-sm">
          <div className="mb-1 flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-success" />
            <span className="h-1 w-7 rounded-full bg-card-foreground/60" />
          </div>
          <span className="block h-1 w-4/5 rounded-full bg-muted-foreground/25" />
        </div>
      </div>
    </div>
  </div>;
}
