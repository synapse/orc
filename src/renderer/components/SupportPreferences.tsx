import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';

export function SupportPreferences() {
  return (
    <ScrollArea className="support-preferences min-h-0 flex-1">
      <div className="mx-auto w-full max-w-150 p-5">
        <h3 className="text-sm font-semibold">Support Vorssaint</h3>
        <p className="mt-1 text-xs text-muted-foreground">Vorssaint is free and open source.</p>
        <p className="mt-4 text-sm leading-relaxed">Financial support is never expected. A star on GitHub helps more people discover Vorssaint and makes a real difference to its development.</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button asChild className="gap-2">
            <a href="https://buymeacoffee.com/orcapp" target="_blank" rel="noopener">
              <Icon name="link" size={15} />
              Buy me a coffee
            </a>
          </Button>
          <Button asChild variant="outline" className="gap-2">
            <a href="https://github.com/synapse/orc" target="_blank" rel="noopener">
              <Icon name="star" size={15} />
              GitHub repository
            </a>
          </Button>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          You can also report bugs, request features or follow along on the GitHub repo.
        </p>
      </div>
    </ScrollArea>
  );
}
