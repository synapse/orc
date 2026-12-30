import { useState } from 'react';
import { BUILTIN_PROVIDERS, type ProviderDef } from '../core/schema.ts';
import { demoteDisabledProvider, moveProvider } from '../core/adapters.ts';
import { orc, type ProviderInfo } from './api.ts';
import { AppearancePreferences } from './components/AppearancePreferences.tsx';
import { CompanionPreferences } from './components/CompanionPreferences.tsx';
import { InterfacePreferences } from './components/InterfacePreferences.tsx';
import { GeneralPreferences } from './components/GeneralPreferences.tsx';
import { SupportPreferences } from './components/SupportPreferences.tsx';
import { Icon } from './components/Icon.tsx';
import { ProviderEditor } from './components/providers/ProviderEditor.tsx';
import { ProviderHelp } from './components/providers/ProviderHelp.tsx';
import { ProviderList } from './components/providers/ProviderList.tsx';
import { builtinCopy } from './components/providers/builtins.ts';
import { useConfirm } from './components/ConfirmProvider.tsx';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

type SectionId = 'general' | 'providers' | 'appearance' | 'interface' | 'companion' | 'support';

const SECTIONS: { id: SectionId; label: string; icon: string }[] = [
  { id: 'general', label: 'General', icon: 'panels-top-left' },
  { id: 'providers', label: 'Providers', icon: 'terminal' },
  { id: 'appearance', label: 'Appearance', icon: 'palette' },
  { id: 'interface', label: 'Interface', icon: 'layout-grid' },
  { id: 'companion', label: 'Companion', icon: 'smartphone' },
  { id: 'support', label: 'Support', icon: 'star' },
];

interface Props {
  providers: ProviderDef[];
  status: ProviderInfo[];
  onClose: () => void;
  onSaved: (list: ProviderDef[]) => void;
}

export function PreferencesDialog({ providers, status, onClose, onSaved }: Props) {
  const confirm = useConfirm();
  const [tab, setTab] = useState<SectionId>('general');
  const [draft, setDraft] = useState<ProviderDef[]>(() => structuredClone(providers));
  const [selId, setSelId] = useState(providers[0]?.id);
  const [tests, setTests] = useState<Record<string, ProviderInfo | 'testing'>>({});
  const [error, setError] = useState('');
  const savedIds = new Set(providers.map((provider) => provider.id)); // ids already referenced by workflows can't be renamed
  const selected = draft.find((provider) => provider.id === selId);
  const dirty = JSON.stringify(draft) !== JSON.stringify(providers);

  const update = (patch: Partial<ProviderDef>) => setDraft((items) => {
    const next = items.map((provider) => (provider.id === selId ? { ...provider, ...patch } : provider));
    // Disabling the current default drops it out of the default slot immediately.
    return patch.enabled === false ? demoteDisabledProvider(next, selId) : next;
  });

  const move = (id: string, toIndex: number) => setDraft((items) => moveProvider(items, id, toIndex));

  const add = () => {
    let number = 1;
    while (draft.some((provider) => provider.id === `provider-${number}`)) number++;
    const provider: ProviderDef = {
      id: `provider-${number}`,
      name: `New provider ${number}`,
      kind: 'custom',
      models: [],
      efforts: [],
      args: ['{{prompt}}'],
      env: {},
      builtin: false,
      useHooks: false,
    };
    setDraft((items) => [...items, provider]);
    setSelId(provider.id);
  };

  const duplicate = () => {
    if (!selected) return;
    let number = 2;
    while (draft.some((provider) => provider.id === `${selected.id}-${number}`)) number++;
    const provider = { ...structuredClone(selected), id: `${selected.id}-${number}`, name: `${selected.name} (copy)`, builtin: false };
    setDraft((items) => [...items, provider]);
    setSelId(provider.id);
  };
  const remove = () => {
    if (!selected) return;
    const drop = () => {
      const remaining = draft.filter((provider) => provider.id !== selected.id);
      setDraft(remaining);
      setSelId(remaining[Math.min(draft.findIndex((provider) => provider.id === selected.id), remaining.length - 1)]?.id);
    };
    if (!savedIds.has(selected.id)) return drop();
    void confirm({
      title: `Remove “${selected.name}”?`,
      description: 'Workflows using it will need another provider.',
      confirmLabel: 'Remove provider',
      destructive: true,
    }).then((ok) => { if (ok) drop(); });
  };

  const builtins = BUILTIN_PROVIDERS.filter((builtin) => builtin.id !== 'custom');

  const addBuiltin = (id: string) => {
    const provider = builtinCopy(id, draft);
    if (!provider) return;
    setDraft((items) => [...items, provider]);
    setSelId(provider.id);
  };

  const reset = () => selected && update(BUILTIN_PROVIDERS.find((builtin) => builtin.id === selected.id)!);

  const renameId = (next: string) => {
    if (!selected || next === selected.id) return;
    if (!/^[\w-]+$/.test(next) || draft.some((provider) => provider.id === next)) {
      return setError('ID must be unique: letters, digits, _ or -');
    }
    setError('');
    setDraft((items) => items.map((provider) => (provider.id === selected.id ? { ...provider, id: next } : provider)));
    setSelId(next);
  };

  const test = async () => {
    if (!selected) return;
    setTests((items) => ({ ...items, [selected.id]: 'testing' }));
    const result = await orc.testProvider({ ...selected, args: selected.args.filter(Boolean) }).catch((error) => ({
      id: selected.id,
      available: false,
      version: '',
      error: String(error.message),
    }));
    setTests((items) => ({ ...items, [selected.id]: result }));
  };

  const save = async () => {
    try {
      const saved = await orc.saveProviders(draft.map((provider) => ({
        ...provider,
        args: provider.args.filter(Boolean),
        ...(provider.acp ? { acp: { ...provider.acp, args: provider.acp.args.filter(Boolean) } } : {}),
        models: provider.models.map((model) => model.trim()).filter(Boolean),
        efforts: provider.efforts.map((effort) => effort.trim()).filter(Boolean),
      })));
      onSaved(saved);
      onClose();
    } catch (error) {
      setError((error as Error).message);
    }
  };
  const close = () => {
    if (!dirty) return onClose();
    void confirm({
      title: 'Discard provider changes?',
      description: 'Unsaved provider settings will be lost.',
      confirmLabel: 'Discard',
      destructive: true,
    }).then((ok) => { if (ok) onClose(); });
  };

  const info = (id: string) => {
    const result = tests[id];
    return result && result !== 'testing' ? result : status.find((item) => item.id === id);
  };
  const selectedInfo = selected && info(selected.id);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent
        showCloseButton={false}
        data-testid="preferences-dialog"
        className="preferences flex h-[min(660px,88vh)] max-h-[calc(100dvh-40px)] w-[min(920px,94vw)] flex-col gap-0 p-0 outline-none sm:max-w-[min(920px,94vw)]"
        aria-label="Preferences"
        aria-describedby={undefined}
        initialFocus={() => document.getElementById('preferences-general-tab') ?? undefined}
      >
        <header className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b px-5 pb-2.5 pt-2.5">
          <div className="min-w-0">
            <DialogTitle className="text-base leading-tight font-semibold">Preferences</DialogTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">Make Orc work your way.</p>
          </div>
          <div data-testid="preferences-tabs" className="min-w-0">
            <Tabs value={tab} onValueChange={(value) => setTab(value as SectionId)}>
              <TabsList aria-label="Preferences sections" className="mx-auto max-[600px]:w-full max-[600px]:overflow-x-auto">
                {SECTIONS.map((section) => (
                  <TabsTrigger
                    key={section.id}
                    value={section.id}
                    id={`preferences-${section.id}-tab`}
                    className="flex-none gap-1.5 px-2.5 text-xs"
                  >
                    <Icon name={section.icon} size={14} />
                    {section.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
          <div className="flex justify-end">
            <Button variant="ghost" size="icon-sm" aria-label="Close preferences" onClick={close}>
              <Icon name="x" size={16} />
            </Button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col">
          <section className="flex min-h-0 flex-1 flex-col" id="preferences-general" role="tabpanel" aria-labelledby="preferences-general-tab" hidden={tab !== 'general'} tabIndex={0}>
            <GeneralPreferences />
          </section>
          <section className="flex min-h-0 flex-1 flex-col" id="preferences-providers" role="tabpanel" aria-labelledby="preferences-providers-tab" hidden={tab !== 'providers'} tabIndex={0}>
            <header className="shrink-0 border-b px-5 py-4">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">Providers</h2>
                <ProviderHelp />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Named CLI configurations. Agent nodes pick one; node settings override the defaults here. Stored on this machine, never in workflow files.</p>
            </header>
            <div className="providers-body grid min-h-0 flex-1 grid-cols-[230px_1fr] max-[600px]:grid-cols-1 max-[600px]:grid-rows-[minmax(100px,27%)_1fr]" data-testid="providers-body">
              <ProviderList
                providers={draft}
                selectedId={selId}
                info={info}
                onSelect={(id) => { setSelId(id); setError(''); }}
                onMove={move}
                onAdd={add}
                builtins={builtins}
                onAddBuiltin={addBuiltin}
              />
              {!selected && (
                <div className="pane min-h-0 overflow-hidden" data-testid="provider-pane">
                  <ScrollArea className="h-full">
                    <p className="p-5 text-xs text-muted-foreground">No providers configured. Add a provider or add a built-in to run agent nodes.</p>
                  </ScrollArea>
                </div>
              )}
              {selected && (
                <div className="pane min-h-0 overflow-hidden" data-testid="provider-pane">
                  <ProviderEditor
                    provider={selected}
                    savedIds={savedIds}
                    info={selectedInfo}
                    testing={tests[selected.id] === 'testing'}
                    onUpdate={update}
                    onTest={test}
                    onRenameId={renameId}
                    onDuplicate={duplicate}
                    onRemove={remove}
                    onReset={reset}
                  />
                </div>
              )}
            </div>
          </section>
          <section className="flex min-h-0 flex-1 flex-col" id="preferences-appearance" role="tabpanel" aria-labelledby="preferences-appearance-tab" hidden={tab !== 'appearance'} tabIndex={0}>
            <AppearancePreferences />
          </section>
          <section className="flex min-h-0 flex-1 flex-col" id="preferences-interface" role="tabpanel" aria-labelledby="preferences-interface-tab" hidden={tab !== 'interface'} tabIndex={0}>
            <InterfacePreferences />
          </section>
          <section className="flex min-h-0 flex-1 flex-col" id="preferences-companion" role="tabpanel" aria-labelledby="preferences-companion-tab" hidden={tab !== 'companion'} tabIndex={0}>
            <CompanionPreferences active={tab === 'companion'} />
          </section>
          <section className="flex min-h-0 flex-1 flex-col" id="preferences-support" role="tabpanel" aria-labelledby="preferences-support-tab" hidden={tab !== 'support'} tabIndex={0}>
            <SupportPreferences />
          </section>
        </div>
        <footer className="flex shrink-0 items-center gap-2 border-t px-5 py-2.5" data-testid="preferences-footer">
          {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
          <span className="flex-1" />
          <Button variant="outline" size="sm" onClick={close}>{tab === 'providers' ? 'Cancel' : 'Done'}</Button>
          {dirty && tab !== 'providers' && <span className="text-xs text-muted-foreground">Unsaved provider changes</span>}
          {tab === 'providers' && <Button size="sm" onClick={save} disabled={!dirty}>Save providers</Button>}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
