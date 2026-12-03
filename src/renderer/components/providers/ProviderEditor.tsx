import { AdapterKinds, DEFAULT_EFFORTS, providerPermissions, type AdapterKind, type ProviderDef } from '../../../core/schema.ts';
import type { ProviderInfo } from '../../api.ts';
import { AppSelect, Field, KV, Lines, Text } from '../../form.tsx';
import { CodexSettingsRepair } from '../CodexSettingsRepair.tsx';
import { ArgumentLine } from './ArgumentLine.tsx';
import { KIND_LABEL } from './labels.ts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

const PROMPT_FORM: Record<AdapterKind, string> = {
  claude: 'claude -p <prompt>',
  codex: 'codex exec … <prompt>',
  pi: 'pi -p … <prompt>',
  omp: 'omp -p … <prompt>',
  hermes: 'hermes chat -q <prompt>',
  opencode: 'opencode run … <prompt>',
  custom: '',
};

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
  const check = (name: string, checked: boolean, onChange: (checked: boolean) => void, label: string, title?: string) => (
    <div className="flex items-center gap-2 text-sm" title={title}>
      <Checkbox id={name} name={name} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor={name} className="font-normal">{label}</Label>
    </div>
  );

  return (
    <div key={provider.id} className="flex flex-col gap-4">
      <div>
        {check('provider-enabled', provider.enabled !== false, (checked) => onUpdate({ enabled: checked }), ' Enable provider')}
        <p className="field-hint mt-1.5 text-xs leading-relaxed text-muted-foreground">Disabled providers keep their settings and cannot run workflow nodes. Changes apply when you save.</p>
      </div>
      {provider.kind === 'codex' && (
        <CodexSettingsRepair args={provider.args} permissionMode={provider.defaultPermissionMode} onRepair={({ args, permissionMode }) => onUpdate({ args, defaultPermissionMode: permissionMode })} />
      )}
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
      <Field label="Environment (KEY=value per line)" hint="Non-secret settings only. Keep API keys in your shell environment; the app inherits it.">
        <KV value={provider.env} onChange={(env) => onUpdate({ env })} />
      </Field>
      <Separator />
      <div className="row actions flex flex-wrap gap-2" data-testid="provider-row-actions">
        <Button variant="outline" className="min-w-20" onClick={onDuplicate}>Duplicate</Button>
        {provider.builtin && <Button variant="outline" className="min-w-20" onClick={onReset}>Reset to defaults</Button>}
        <Button variant="ghost" className="min-w-20 text-destructive hover:text-destructive" onClick={onRemove}>Remove provider</Button>
      </div>
    </div>
  );
}
