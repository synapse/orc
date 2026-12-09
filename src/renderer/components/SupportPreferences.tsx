import logoUrl from '../../../assets/icons/orc-1024.png?url';
import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';

export function SupportPreferences() {
  return (
    <div className="support-preferences flex min-h-0 flex-1 overflow-y-auto p-5">
      <div className="m-auto w-full max-w-150 shrink-0 text-center">
        <img src={logoUrl} width={100} height={100} alt="" className="mx-auto mb-4 h-[100px] w-[100px]" />
        <h3 className="text-sm font-semibold">Support Orc</h3>
        <p className="mt-1 text-xs text-muted-foreground">Orc is free and open source.</p>
        <p className="mt-4 text-sm leading-relaxed">Financial support is never expected. A star on GitHub helps more people discover Orc and makes a real difference to its development.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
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
        <div className="mt-6 border-t pt-5">
          <h3 className="text-sm font-semibold">Contribute to the community library</h3>
          <p className="mt-1 text-xs text-muted-foreground">Built a workflow, node or skill worth sharing? Submit it to the community repo and let others discover and install it.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button asChild variant="outline" className="gap-2">
              <a href="https://github.com/synapse/orc-community" target="_blank" rel="noopener">
                <Icon name="git-fork" size={15} />
                Community repository
              </a>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
