import { useEffect, useState, type ReactNode } from 'react';
import { AdapterKinds, DEFAULT_EFFORTS, providerPermissions, type AdapterKind, type ProviderDef } from '../../../core/schema.ts';
import { ACP_DEFAULTS, ACP_PACKAGES } from '../../../core/acp-config.ts';
import { orc, type AcpStatus, type ProviderInfo } from '../../api.ts';
import { AppSelect, Field, KV, Lines, Text } from '../../form.tsx';
import { CodexSettingsRepair } from '../CodexSettingsRepair.tsx';
import { useConfirm } from '../ConfirmProvider.tsx';
import { AcpHelp } from './AcpHelp.tsx';
import { ArgumentLine } from './ArgumentLine.tsx';
import { providerHomepage } from './homepages.ts';
import { KIND_LABEL } from './labels.ts';
import { CopyIcon, ExternalLinkIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

const PROMPT_FORM: Record<AdapterKind, string> = {
  claude: 'claude -p <prompt>',
  codex: 'codex exec … <prompt>',
  pi: 'pi -p … <prompt>',
  omp: 'omp -p … <prompt>',
  hermes: 'hermes chat -q <prompt>',
  opencode: 'opencode run … <prompt>',
  freehand: 'freehand -p … <prompt>',
  custom: '',
};

/** One provider settings tab: the tab strip stays put and only this panel's content scrolls. */
function ProviderTab({ value, children, testId }: { value: string; children: ReactNode; testId?: string }) {
  return (
    <TabsContent value={value} data-testid={testId} className="min-h-0 flex-1">
      <ScrollArea className="h-full">
        <div className="flex flex-col gap-4 p-5">{children}</div>
      </ScrollArea>
    </TabsContent>
  );
}

export function ProviderEditor({ provider, savedIds, info, testing, onUpdate, onTest, onRenameId, onDuplicate, onRemove, onReset }: {
  provider: ProviderDef;
  savedIds: Set<string>;
  info?: ProviderInfo;
  testing: boolean;
  onUpdate: (patch: Partial<ProviderDef>) => void;
  onTest: () => void;
  onRenameId: (next: string) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onReset: () => void;
}) {
  const perms = providerPermissions(provider);
  const homepage = providerHomepage(provider.kind);
  const confirm = useConfirm();
  const acpDefault = ACP_DEFAULTS[provider.kind];
  const acpPackage = ACP_PACKAGES[provider.kind];
  const acpSupported = !!acpDefault || !!provider.acp;
  const [tab, setTab] = useState('general');
  const [acpStatus, setAcpStatus] = useState<AcpStatus | 'checking' | null>(null);
  const [acpCheck, setAcpCheck] = useState(0);
  const [installing, setInstalling] = useState(false);
  const [installResult, setInstallResult] = useState<{ ok: boolean; text: string } | null>(null);
  const acpCommand = provider.acp?.command || acpDefault?.command || '';
  const acpArgs = provider.acp?.args?.length ? provider.acp.args : acpDefault?.args ?? [];
  const acpPermission = provider.acp?.permission ?? acpDefault?.permission ?? 'reject';
  const acpActive = (provider.execution ?? 'cli') !== 'cli';
  const activeTab = tab === 'acp' && !acpSupported ? 'general' : tab;
  const updateAcp = (patch: Partial<NonNullable<ProviderDef['acp']>>) => onUpdate({
    acp: {
      command: (patch.command ?? acpCommand).trim() || acpDefault?.command || acpCommand,
      args: patch.args ?? acpArgs,
      env: patch.env ?? provider.acp?.env ?? {},
      permission: patch.permission ?? acpPermission,
    },
  });

  const installAdapter = async () => {
    if (!acpPackage || installing) return;
    if (typeof orc.installAcpAdapter !== 'function') {
      setInstallResult({ ok: false, text: 'Restart Orc to finish updating; this running build does not include the ACP installer yet.' });
      return;
    }
    const approved = await confirm({
      title: `Install ${acpPackage}?`,
      description: 'Downloads the adapter into Orc’s own data folder. It is not added to your PATH or global npm packages. Orc launches it directly with Node, including on Windows.',
      confirmLabel: 'Install adapter',
    });
    if (!approved) return;
    setInstalling(true);
    setInstallResult(null);
    try {
      const result = await orc.installAcpAdapter(provider);
      if (!result.ok || !result.command) {
        setInstallResult({ ok: false, text: result.error ?? 'Installation failed.' });
        return;
      }
      updateAcp({ command: result.command, args: result.args ?? [], env: { ...(provider.acp?.env ?? {}), ...(result.env ?? {}) } });
      setAcpCheck((value) => value + 1);
      setInstallResult({ ok: true, text: acpActive ? 'Adapter installed.' : 'Adapter installed. Choose ACP or Auto above to use it.' });
    } catch (error) {
      setInstallResult({ ok: false, text: (error as Error).message });
    } finally {
      setInstalling(false);
    }
  };

  // Presence check only: the protocol handshake happens during a run, where failures surface per node.
  useEffect(() => {
    if (!acpSupported) return;
    let live = true;
    setAcpStatus('checking');
    orc.acpStatus(provider)
      .then((status) => { if (live) setAcpStatus(status); })
      .catch((error) => { if (live) setAcpStatus({ available: false, command: acpCommand, error: String((error as Error).message) }); });
    return () => { live = false; };
    // The status follows the executable the agent would actually launch.
  }, [acpSupported, acpCommand, provider.kind, acpCheck]);

  const check = (name: string, checked: boolean, onChange: (checked: boolean) => void, label: string, title?: string) => (
    <div className="flex items-center gap-2 text-sm" title={title}>
      <Checkbox id={name} name={name} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor={name} className="font-normal">{label}</Label>
    </div>
  );

  return (
    <div key={provider.id} className="flex h-full min-h-0 flex-col gap-3">
      <Tabs value={activeTab} onValueChange={setTab} data-testid="provider-tabs" className="flex min-h-0 flex-1 flex-col">
        <TabsList aria-label="Provider settings" className="mx-auto mt-4 shrink-0">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="models">Models</TabsTrigger>
          <TabsTrigger value="execution">Execution</TabsTrigger>
          {acpSupported && <TabsTrigger value="acp">ACP</TabsTrigger>}
          <TabsTrigger value="advanced">Advanced</TabsTrigger>
        </TabsList>

        <ProviderTab value="general">
          <div>
            {check('provider-enabled', provider.enabled !== false, (checked) => onUpdate({ enabled: checked }), ' Enable provider')}
            <p className="field-hint mt-1.5 text-xs leading-relaxed text-muted-foreground">Disabled providers keep their settings and cannot run workflow nodes. Changes apply when you save.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name"><Input value={provider.name} onChange={(event) => onUpdate({ name: event.target.value })} /></Field>
            <Field label="ID" hint={provider.builtin || savedIds.has(provider.id) ? 'Fixed: workflows reference it' : 'Used in workflow files'}>
              <Input defaultValue={provider.id} disabled={provider.builtin || savedIds.has(provider.id)} onBlur={(event) => onRenameId(event.target.value.trim())} />
            </Field>
          </div>
          {!provider.builtin && (
            <Field label="Type" hint="How the CLI is invoked and its output read. Changing it resets the reasoning levels.">
              <AppSelect
                ariaLabel="Type"
                value={provider.kind}
                onValueChange={(value) => {
                  const kind = value as AdapterKind;
                  onUpdate({
                    kind,
                    invocation: undefined,
                    permissions: undefined,
                    permissionLabel: undefined,
                    permissionLabels: undefined,
                    defaultPermissionMode: undefined,
                    efforts: DEFAULT_EFFORTS[kind],
                    args: kind === 'custom' ? ['{{prompt}}'] : [],
                  });
                }}
                options={AdapterKinds.map((kind) => ({ value: kind, label: KIND_LABEL[kind] }))}
              />
            </Field>
          )}
          <Field label="Executable" hint={provider.kind === 'custom' ? 'Path or command name. Leave empty to require it on each node.' : `Empty = “${provider.kind}” from your PATH.`}>
            <div className="row flex gap-2" data-testid="provider-row">
              <Text value={provider.command} onChange={(command) => onUpdate({ command })} placeholder={provider.kind === 'custom' ? '/usr/local/bin/my-agent' : info?.path ?? provider.kind} />
              <Button variant="outline" onClick={onTest} className="min-w-20 shrink-0" disabled={provider.enabled === false || testing}>{testing ? 'Testing…' : 'Test'}</Button>
            </div>
          </Field>
          {info && (
            <p className={cn('probe -mt-2 break-all text-xs', info.available ? 'text-success' : info.error ? 'text-destructive' : 'text-muted-foreground')}>
              {info.available ? `✓ ${info.version}` : info.error ? `✕ ${info.error}` : info.version}{info.path ? ` — ${info.path}` : ''}
            </p>
          )}
        </ProviderTab>

        <ProviderTab value="models">
          <Field
            label="Models (one per line)"
            hint={<>Offered on nodes; the <b>first is the default</b>. Empty = the CLI’s own default.{provider.kind === 'codex' ? <> List yours with <code>codex debug models</code>.</> : provider.kind === 'claude' ? <> Aliases <code>opus</code>, <code>sonnet</code>, <code>haiku</code>, <code>fable</code> or full ids.</> : ''}</>}
          >
            <Lines value={provider.models} onChange={(models) => onUpdate({ models })} rows={4} />
          </Field>
          <Field
            label="Thinking / reasoning levels (one per line)"
            hint={<>
              Offered on nodes; unset on a node = the CLI default.{' '}
              {provider.kind !== 'custom' && (
                <Button variant="link" size="xs" className="h-auto px-0" onClick={() => onUpdate({ efforts: DEFAULT_EFFORTS[provider.kind] })}>
                  Reset to {KIND_LABEL[provider.kind]} defaults
                </Button>
              )}
            </>}
          >
            <Lines value={provider.efforts} onChange={(efforts) => onUpdate({ efforts })} rows={4} />
          </Field>
          {perms && perms.options.length > 0 && (
            <Field label={`Default ${perms.label.toLowerCase()}`}>
              <AppSelect
                ariaLabel={`Default ${perms.label.toLowerCase()}`}
                value={provider.defaultPermissionMode ?? ''}
                onValueChange={(value) => onUpdate({ defaultPermissionMode: value || undefined })}
                options={[
                  { value: '', label: 'CLI default' },
                  ...(provider.defaultPermissionMode && !perms.options.some(([value]) => value === provider.defaultPermissionMode)
                    ? [{ value: provider.defaultPermissionMode, label: `${provider.defaultPermissionMode} (verify for this provider)` }]
                    : []),
                  ...perms.options.map(([value, label]) => ({ value, label })),
                ]}
              />
            </Field>
          )}
        </ProviderTab>

        <ProviderTab value="execution">
          {provider.kind === 'codex' && (
            <CodexSettingsRepair args={provider.args} permissionMode={provider.defaultPermissionMode} onRepair={({ args, permissionMode }) => onUpdate({ args, defaultPermissionMode: permissionMode })} />
          )}
          {provider.kind === 'custom' ? (
            <Field label="CLI arguments" hint={<>The executable’s arguments, space-separated. <code>{'{{prompt}}'}</code>, <code>{'{{model}}'}</code> and <code>{'{{effort}}'}</code> are filled in, each as one argument. The tool’s stdout becomes the node’s output.</>}>
              <ArgumentLine value={provider.args} onChange={(args) => onUpdate({ args })} />
              <Table className="prompt-examples mt-2">
                <TableHeader><TableRow><TableHead>Your tool expects</TableHead><TableHead>CLI arguments</TableHead></TableRow></TableHeader>
                <TableBody>
                  <TableRow><TableCell><code>aider --message "…"</code></TableCell><TableCell><code>--message {'{{prompt}}'}</code></TableCell></TableRow>
                  <TableRow><TableCell><code>mytool run --input "…"</code></TableCell><TableCell><code>run --input {'{{prompt}}'}</code></TableCell></TableRow>
                  <TableRow><TableCell><code>mytool "…"</code> (positional)</TableCell><TableCell><code>{'{{prompt}}'}</code></TableCell></TableRow>
                  <TableRow><TableCell><code>mytool</code> reading stdin</TableCell><TableCell><i>leave <code>{'{{prompt}}'}</code> out</i></TableCell></TableRow>
                </TableBody>
              </Table>
            </Field>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">Prompt is passed as <code>{PROMPT_FORM[provider.kind]}</code>; model and reasoning level are added automatically.</p>
              <Field label="Extra arguments (one per line)" hint="Added to every call of this provider. One argument per line, so a flag and its value go on separate lines.">
                <Lines value={provider.args} onChange={(args) => onUpdate({ args })} />
              </Field>
            </>
          )}
          {provider.kind !== 'custom' && (
            <div>
              {check('use-cli-skills', !!provider.useCliSkills, (checked) => onUpdate({ useCliSkills: checked }), ' Load this CLI’s discovered skills')}
              <p className="field-hint mt-1.5 text-xs leading-relaxed text-muted-foreground">Off by default. Skills attached to workflow nodes are always included. Codex omits automatic skill instructions and bundled skills.</p>
            </div>
          )}
          {provider.kind === 'claude' && check('use-hooks', !!provider.useHooks, (checked) => onUpdate({ useHooks: checked }), ' Run my Claude Code hooks in workflow agents', 'Off: workflow agents start without your SessionStart/other hooks (e.g. memory or style plugins). A broken hook can otherwise block every node.')}
        </ProviderTab>

        {acpSupported && (
          <ProviderTab value="acp" testId="provider-acp">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">Agent Client Protocol (ACP)</h3>
              <AcpHelp />
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              ACP is a protocol, not a separate program. When enabled, Orc launches the configured command and exchanges JSON-RPC over its stdin and stdout. Turning it on changes only this provider: its CLI settings stay saved, and other providers keep their own execution choice.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Execution" hint="CLI is the existing integration. ACP starts the agent through the protocol. Auto prefers ACP only when its command is installed.">
                <AppSelect
                  ariaLabel="Execution"
                  value={provider.execution ?? 'cli'}
                  onValueChange={(value) => onUpdate({ execution: value as ProviderDef['execution'] })}
                  options={[
                    { value: 'cli', label: 'CLI (existing)' },
                    { value: 'acp', label: 'ACP' },
                    { value: 'auto', label: 'Auto (ACP if available)' },
                  ]}
                />
              </Field>
              {acpPackage && (
                <Field label="Adapter" hint="Private to Orc; not on your PATH or global npm.">
                  <Button variant="outline" className="w-full" onClick={() => void installAdapter()} disabled={installing}>
                    {installing ? 'Installing…' : 'Install ACP adapter'}
                  </Button>
                </Field>
              )}
              {acpActive && (
                <Field label="Tool permissions" hint="Workflow runs cannot ask you mid-turn. Reject fails agent tool calls safely; Allow lets them run unattended.">
                  <AppSelect
                    ariaLabel="Tool permissions"
                    value={acpPermission}
                    onValueChange={(value) => updateAcp({ permission: value as NonNullable<ProviderDef['acp']>['permission'] })}
                    options={[
                      { value: 'reject', label: 'Reject (safe default)' },
                      { value: 'allow', label: 'Allow ⚠ (unattended)' },
                    ]}
                  />
                </Field>
              )}
            </div>
            {installResult && (
              <p className={cn('text-xs', installResult.ok ? 'text-success' : 'text-destructive')} role={installResult.ok ? undefined : 'alert'}>
                {installResult.text}
              </p>
            )}
            <p className={cn('probe break-all text-xs', acpStatus === 'checking' ? 'text-muted-foreground' : acpStatus?.available ? 'text-success' : 'text-destructive')} data-testid="acp-status">
              {acpStatus === null || acpStatus === 'checking'
                ? 'Checking ACP command…'
                : acpStatus.available
                  ? `✓ ${acpStatus.command} found${acpStatus.path ? ` — ${acpStatus.path}` : ''}`
                  : `✕ ${acpStatus.error ?? `ACP command not found: ${acpStatus.command}`}${provider.execution === 'auto' ? ' (Auto falls back to CLI)' : ''}`}
            </p>
            {acpActive && (
              <>
                <Field
                  label="ACP command"
                  hint={acpDefault && !provider.acp?.command ? `Leave empty to use “${acpDefault.command}”.` : 'Executable launched for each agent turn. No shell is used.'}
                >
                  <div className="row flex gap-2">
                    <Text value={provider.acp?.command ?? ''} onChange={(command) => updateAcp({ command })} placeholder={acpDefault?.command} />
                    <Button variant="outline" className="min-w-20 shrink-0" onClick={() => setAcpCheck((value) => value + 1)}>
                      {acpStatus === 'checking' ? 'Checking…' : 'Check'}
                    </Button>
                  </div>
                </Field>
                <Field label="ACP arguments (one per line)" hint="Passed exactly as written. One argument per line, so a flag and its value go on separate lines.">
                  <Lines value={acpArgs} onChange={(args) => updateAcp({ args })} />
                </Field>
              </>
            )}
            <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-muted-foreground">
              <li>
                <b>Native or adapter.</b>{' '}
                {acpDefault?.command === 'npx'
                  ? 'This provider uses an adapter package. Install ACP adapter puts a private copy in Orc’s data folder, so other tools do not see it; Orc can also launch it with npx on first use. No adapter is needed when the provider supports ACP natively.'
                  : 'This provider speaks ACP itself, so no separate adapter is installed.'}
              </li>
              <li><b>Permissions.</b> Reject is the safe default because a workflow run cannot ask you mid-turn. Allow lets the agent’s tool calls run unattended.</li>
              <li><b>Authentication and sessions.</b> If the agent asks for authentication, sign in through its own CLI and run again. Reuse session on a looping node continues the agent’s conversation when the agent supports loading or resuming sessions.</li>
            </ul>
          </ProviderTab>
        )}

        <ProviderTab value="advanced">
          <Field label="Environment (KEY=value per line)" hint="Non-secret settings only. Keep API keys in your shell environment; the app inherits it.">
            <KV value={provider.env} onChange={(env) => onUpdate({ env })} />
          </Field>
        </ProviderTab>
      </Tabs>
      <Separator className="shrink-0" />
      <div className="row actions flex shrink-0 flex-wrap gap-2 px-5 pb-5 pt-3" data-testid="provider-row-actions">
        <Button variant="outline" className="min-w-20" onClick={onDuplicate}><CopyIcon aria-hidden="true" />Duplicate</Button>
        {provider.builtin && <Button variant="outline" className="min-w-20" onClick={onReset}><RotateCcwIcon aria-hidden="true" />Restore defaults</Button>}
        <Button variant="ghost" className="min-w-20 text-destructive hover:text-destructive" onClick={onRemove}><Trash2Icon aria-hidden="true" />Remove provider</Button>
        {homepage && (
          <Button asChild variant="link" className="ml-auto" data-testid="provider-homepage">
            <a href={homepage} target="_blank" rel="noreferrer" aria-label={`Visit ${KIND_LABEL[provider.kind]} home page`}>
              <ExternalLinkIcon aria-hidden="true" />
              Homepage
            </a>
          </Button>
        )}
      </div>
    </div>
  );
}
