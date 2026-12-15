import { useEffect, useId, useState, type ReactNode } from 'react';
import { BUILTIN_LIBRARY, type LibraryEntry } from '../../core/library.ts';
import { CodeLanguages, isAgentType, providerPermissions, type ProviderDef, type NodeType } from '../../core/schema.ts';
import { orc, type WorkflowSummary } from '../api.ts';
import { TYPE_LABEL } from './workflow-model.ts';
import { AppSelect, ColorPicker, Field, IconPicker, JsonValue, KV, Lines, NamedValues } from '../form.tsx';
import { resolveProvider } from '../../core/adapters.ts';
import './node-colors.css';
import { Icon } from './Icon.tsx';
import { SkillAttachments } from './skills/SkillAttachments.tsx';
import { CodexSettingsRepair } from './CodexSettingsRepair.tsx';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { MarkdownTextarea } from './MarkdownText.tsx';
import { tokenTooltip } from '../utils/token-tooltips.ts';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export type SettingsTab = 'configure' | 'prompting' | 'execution' | 'appearance' | 'input' | 'output';
type PromptSection = 'prompt' | 'output';

const TAB_LABEL: Record<SettingsTab, string> = {
  configure: 'Config',
  prompting: 'Prompting',
  execution: 'Execution',
  appearance: 'Appearance',
  input: 'Input',
  output: 'Output',
};

const TAB_ICON: Record<SettingsTab, string> = {
  configure: 'settings',
  prompting: 'messages-square',
  execution: 'terminal',
  appearance: 'sparkles',
  input: 'arrow-down-to-line',
  output: 'upload',
};

type FieldConfig = (patch: Record<string, unknown>) => void;
type FieldProps = { draft: LibraryEntry; config: FieldConfig };

/** Small token buttons that append a reference to the adjacent text field; each carries a short
 *  hover description of what it inserts. `tucked` pulls the row up under a textarea it follows directly. */
const TokenInsert = ({ tokens, onInsert, tucked = true }: { tokens: string[]; onInsert: (token: string) => void; tucked?: boolean }) => (
  <div className={cn('flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground', tucked && '-mt-2')}>
    <span>Insert</span>
    {tokens.map((token) => {
      const tooltip = tokenTooltip(token);
      const button = <Button key={token} variant="outline" size="xs" onClick={() => onInsert(token)}>{token}</Button>;
      return tooltip
        ? (
          <Tooltip key={token}>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent>{tooltip}</TooltipContent>
          </Tooltip>
        )
        : button;
    })}
  </div>
);

/** Checkbox row used across the config panel and the session reuse fields. */
const check = (id: string, checked: boolean, onChange: (checked: boolean) => void, label: ReactNode, title?: string) => (
  <div title={title} className="flex items-center gap-2 text-sm">
    <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
    <Label htmlFor={id} className="font-normal">{label}</Label>
  </div>
);

/** The json node's Extracts field: 1–20 rows of {name, path} — names match the schema's [\w-]+
 *  and are unique (a duplicate would collide as an output port), paths match [\w.-]+. Null is the
 *  emptied editor, which commits as no keys yet. */
function isValidJsonExtracts(value: unknown): boolean {
  if (value === null) return true;
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) return false;

  const names = new Set<string>();
  for (const row of value) {
    if (!row || typeof row !== 'object') return false;
    const { name, path } = row as { name?: unknown; path?: unknown };
    if (typeof name !== 'string' || !/^[\w-]+$/.test(name)) return false;
    if (typeof path !== 'string' || !/^[\w.-]+$/.test(path)) return false;
    names.add(name);
  }

  return names.size === value.length;
}

/** The replace node's Rules field: 1–20 rows of {pattern, mode?, replacement?} — a non-empty
 *  pattern string (regex source or literal text), mode regex|literal when present, replacement
 *  a string when present. */
function isValidReplaceRules(value: unknown): boolean {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) return false;

  return value.every((rule) => {
    if (!rule || typeof rule !== 'object') return false;
    const { pattern, mode, replacement } = rule as { pattern?: unknown; mode?: unknown; replacement?: unknown };
    if (typeof pattern !== 'string' || pattern.length < 1) return false;
    if (mode !== undefined && mode !== 'regex' && mode !== 'literal') return false;
    if (replacement !== undefined && typeof replacement !== 'string') return false;
    return true;
  });
}

/** The prompt textarea plus its insert tokens; the inspector keeps it in Config, the modal moves it to the Prompt tab. */
const PromptFields = ({ draft, config }: FieldProps) => (
  <>
    <Field label="Prompt" help={<>Use <code>{'{{start}}'}</code> for the task, <code>{'{{input}}'}</code> for the previous step, <code>{'{{nodes.<id>.output}}'}</code> for any node (a node naming itself reads its previous loop pass; one that has not run yet reads as empty), <code>{'{{ask:Question}}'}</code>, <code>{'{{fileRead:Question}}'}</code> or <code>{'{{filePath:Question}}'}</code> for a run input, or <code>{'{{vars.askName}}'}</code> for an answer saved by <code>{'{{ask[askName]:Question}}'}</code>.</>}>
      <MarkdownTextarea className="prompt" data-testid="prompt-textarea" rows={14} value={draft.config.prompt ?? ''} onChange={(prompt) => config({ prompt })} />
    </Field>
    <TokenInsert tucked={false} tokens={['{{start}}', '{{input}}', '{{ask:Task}}', '{{fileRead:Spec}}', '{{filePath:Notes}}', '{{ask[task]:Task}}', '{{vars.name}}', '{{item}}', '{{project.cwd}}', '{{loop.feedback}}', '{{nodes.<id>.output}}', '{{in.<port>}}']} onInsert={(token) => config({ prompt: (draft.config.prompt ?? '') + token })} />
    <Field label="Prompt hints" hint={<>Added after the prompt, before attached skills. The round's loop mode and feedback, then the routing contract, come last.</>} help={<>Same <code>{'{{…}}'}</code> references as the prompt. Use it when one node type appears in several places: a reviewer told to check a plan, then one told to check a diff.</>}>
      <MarkdownTextarea className="prompt" rows={4} value={draft.config.promptHints ?? ''} placeholder="Optional. What this placement specifically needs." onChange={(promptHints) => config({ promptHints: promptHints || undefined })} />
    </Field>
    <TokenInsert tucked={false} tokens={['{{start}}', '{{input}}', '{{nodes.<id>.output}}', '{{loop.feedback}}']} onInsert={(token) => config({ promptHints: (draft.config.promptHints ?? '') + token })} />
  </>
);

const OutputFields = ({ draft, config, wiredPorts }: FieldProps & { wiredPorts?: string[] }) => (
  <>
    <Field label="Output" help={<><code>{'{{output}}'}</code> is the agent's reply. Text around it (and any other reference) is added to what the next step receives. Empty passes the reply unchanged.</>}>
      <Textarea className="prompt" rows={6} spellCheck={false} value={draft.config.output ?? ''} placeholder="{{output}}" onChange={(e) => config({ output: e.target.value || undefined })} />
    </Field>
    <TokenInsert tucked={false} tokens={['{{output}}', '{{start}}', '{{input}}', '{{nodes.<id>.output}}']} onInsert={(token) => config({ output: (draft.config.output ?? '') + token })} />
    <NamedValues
      label="Output ports"
      value={draft.config.outputPorts ?? {}}
      onChange={(outputPorts) => config({ outputPorts: Object.keys(outputPorts).length ? outputPorts : undefined })}
      addLabel="Add output port"
      newName="port"
      namePlaceholder="plan"
      valuePlaceholder="{{output}}"
      valueRows={2}
      description={<>Publish part of the reply under a name. Each port becomes a labelled output on the node's right edge; drag from it to label a wire, and the next node reads <code className="whitespace-nowrap">{'{{in.<name>}}'}</code>. Empty publishes the whole reply.</>}
      help={<>Example: a reviewer fed the plan and the diff reads <code>{'{{in.plan}}'}</code> and <code>{'{{in.diff}}'}</code> instead of one merged blob. A port nothing reads is only a warning, not an error.</>}
      empty="No ports yet. Add one when the next node should receive a named part of the reply instead of the whole of it."
      rowNote={(name) => wiredPorts
        ? <>{wiredPorts.includes(name) ? 'Wired' : 'Not wired yet'} · next node reads <code className="whitespace-nowrap">{`{{in.${name}}}`}</code></>
        : <>Next node reads <code className="whitespace-nowrap">{`{{in.${name}}}`}</code></>}
    />
  </>
);

const SessionReuseFields = ({ draft, config }: FieldProps) => (
  <>
    {check('reuse-session', !!draft.config.reuseSession, (checked) => config({ reuseSession: checked }), ' Continue one provider session across loop rounds', 'Later rounds send the continuation prompt instead of the full prompt and attached skills, and keep the project context the agent already loaded. The provider stores the conversation on disk.')}
    {draft.config.reuseSession && (
      <>
        <Field label="Continuation prompt" hint={<>Sent on later rounds instead of the prompt and skills. Usually <code>{'{{input}}'}</code> plus a short reminder.</>}>
          <MarkdownTextarea className="prompt" rows={6} value={draft.config.resumePrompt ?? ''} placeholder="Empty: send the full prompt again (the session still keeps the loaded project context)." onChange={(resumePrompt) => config({ resumePrompt: resumePrompt || undefined })} />
        </Field>
        <TokenInsert tucked={false} tokens={['{{input}}', '{{loop.feedback}}', '{{start}}', '{{item}}']} onInsert={(token) => config({ resumePrompt: (draft.config.resumePrompt ?? '') + token })} />
        <Field label="Rounds per session" hint="After this many rounds the node starts a fresh session, so the conversation cannot grow without bound.">
          <Input type="number" min={2} max={20} value={draft.config.maxSessionRounds ?? 5} onChange={(e) => config({ maxSessionRounds: Math.min(20, Math.max(2, Number(e.target.value) || 2)) })} />
        </Field>
      </>
    )}
  </>
);

/** How the process runs; agent-only fields appear when the node resolves to one. */
const ExecutionFields = ({ draft, config, permissionOptions, defaultTimeoutMs }: FieldProps & { permissionOptions?: ReturnType<typeof providerPermissions>; defaultTimeoutMs: number }) => {
  const effectivePermission = draft.config.permissionMode;
  return (
    <>
      {isAgentType(draft.type) && !!permissionOptions?.options.length && (
        <Field label={permissionOptions.label}>
          <AppSelect
            ariaLabel={permissionOptions.label}
            value={effectivePermission ?? ''}
            onValueChange={(value) => config({ permissionMode: value || undefined })}
            options={[
              { value: '', label: 'Provider default' },
              ...(effectivePermission && !permissionOptions.options.some(([v]) => v === effectivePermission) ? [{ value: effectivePermission, label: `${effectivePermission} (verify for this provider)` }] : []),
              ...permissionOptions.options.map(([v, label]) => ({ value: v, label })),
            ]}
          />
        </Field>
      )}
      <div className="grid gap-3">
        <Field label="Timeout · seconds">
          <Input aria-label="Timeout seconds" type="number" min={1} step={1} placeholder={String(defaultTimeoutMs / 1000)} value={draft.config.timeoutMs ? draft.config.timeoutMs / 1000 : ''} onChange={(e) => config({ timeoutMs: e.target.value ? Number(e.target.value) * 1000 : undefined })} />
        </Field>
        <Field label="Retries" hint="Automatic retries after a process failure or timeout. 0 disables them; loop rounds are separate.">
          <Input aria-label="Retries" type="number" min={0} max={5} value={draft.config.retries ?? 0} onChange={(e) => config({ retries: Number(e.target.value) })} />
        </Field>
      </div>
    </>
  );
};

/** Prompt group inside Config: the prompt itself and the reply pass-through. */
function PromptTabs({ draft, config, wiredPorts }: FieldProps & { wiredPorts?: string[] }) {
  const [section, setSection] = useState<PromptSection>('prompt');
  return (
    <Tabs value={section} onValueChange={(value) => setSection(value as PromptSection)} className="w-full">
      <TabsList aria-label="Prompt sections">
        <TabsTrigger value="prompt">Prompt</TabsTrigger>
        <TabsTrigger value="output">Reply &amp; ports</TabsTrigger>
      </TabsList>
      <TabsContent value="prompt" className="flex flex-col gap-3 pt-2">
        <PromptFields draft={draft} config={config} />
      </TabsContent>
      <TabsContent value="output" className="flex flex-col gap-3 pt-2">
        <OutputFields draft={draft} config={config} wiredPorts={wiredPorts} />
      </TabsContent>
    </Tabs>
  );
}

/** Execution and session settings share one main tab, without another nested tab list. */
function ExecutionTabs({ draft, config, permissionOptions, defaultTimeoutMs }: FieldProps & { permissionOptions?: ReturnType<typeof providerPermissions>; defaultTimeoutMs: number }) {
  const offersReuse = isAgentType(draft.type) && draft.type !== 'vote';
  return (
    <div className="flex flex-col gap-4">
      <ExecutionFields draft={draft} config={config} permissionOptions={permissionOptions} defaultTimeoutMs={defaultTimeoutMs} />
      {offersReuse && (
        <div className="border-t pt-4">
          <SessionReuseFields draft={draft} config={config} />
        </div>
      )}
    </div>
  );
}

/** The inspector gives its tab content the scrollbar so the tab strip stays visible. */
function SettingsBody({ scroll, children }: { scroll?: boolean; children: ReactNode }) {
  if (!scroll) return <>{children}</>;
  return (
    <ScrollArea className="inspector-body min-h-0 flex-1" data-testid="inspector-body">
      <div className="px-4 pb-4 text-sm">{children}</div>
    </ScrollArea>
  );
}

export function NodeFields({ draft, update, providers, defaultProvider = '', defaultModel = '', defaultEffort = '', defaultTimeoutMs = 30 * 60_000, library = false, allowTypeChange = false, idField, compact = false, bodyScroll = false, runPanels, wiredPorts, loopModes, tab: controlledTab, onTabChange }: {
  draft: LibraryEntry; update: (patch: Partial<LibraryEntry>) => void; providers: ProviderDef[];
  defaultProvider?: string; defaultModel?: string; defaultEffort?: string; defaultTimeoutMs?: number; library?: boolean; allowTypeChange?: boolean; idField?: ReactNode; compact?: boolean; runPanels?: { input: ReactNode; output: ReactNode };
  /** The host clips this component to a height (inspector panel): keep the tab strip fixed and scroll only the tab content. */
  bodyScroll?: boolean;
  /** Workflow context: ports a wire carries, and loop return labels a mode can be named after. Absent in the library. */
  wiredPorts?: string[]; loopModes?: string[];
  /** Controlled tab (workflow inspector); absent in the library, which keeps its own internal tab. */
  tab?: SettingsTab; onTabChange?: (tab: SettingsTab) => void;
}) {
  const [internalTab, setInternalTab] = useState<SettingsTab>('configure');
  const tab = controlledTab ?? internalTab;
  const tabsId = useId();
  const { input: inputPanel, output: outputPanel } = runPanels ?? {};
  const isAgent = isAgentType(draft.type);
  const runsProcess = isAgent || draft.type === 'script' || draft.type === 'code';
  const hasPrompting = isAgent || draft.type === 'start';
  const tabs: SettingsTab[] = [
    'configure',
    ...(hasPrompting ? ['prompting' as const] : []),
    ...(runsProcess ? ['execution' as const] : []),
    'appearance',
    ...(runPanels ? ['input' as const, 'output' as const] : []),
  ];
  // The tab set changes with the node type; fall back when the open tab is gone.
  const activeTab = tabs.includes(tab) ? tab : 'configure';
  const config = (patch: Record<string, unknown>) => update({ config: { ...draft.config, ...patch } });
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  useEffect(() => { if (draft.type === 'subworkflow') orc.listWorkflows().then(setWorkflows).catch(() => {}); }, [draft.type]);
  const provider = providers.find((p) => p.id === (draft.config.provider || defaultProvider));
  // A stored model may be absent from the selected provider's catalog (e.g. imported workflows):
  // keep it as a visible "(not listed)" option so the value is not silently dropped.
  const staleModel = draft.config.model !== undefined && !provider?.models.includes(draft.config.model) ? draft.config.model : undefined;
  // Provider selects share one shape: a placeholder, a stale/disabled selection, then the enabled providers.
  const providerOptions = (placeholder: string) => {
    const selected = draft.config.provider ? providers.find((p) => p.id === draft.config.provider) : undefined;
    const staleLabel = selected?.enabled === false ? 'disabled' : 'missing';
    const needsStaleOption = !!draft.config.provider && (!selected || selected.enabled === false);
    return [
      { value: '', label: placeholder },
      ...(needsStaleOption ? [{ value: draft.config.provider, label: `${selected?.name ?? draft.config.provider} (${staleLabel})`, disabled: true }] : []),
      ...providers.filter((p) => p.enabled !== false).map((p) => ({ value: p.id, label: p.name })),
    ];
  };
  let configurationError = '';
  if (isAgent) {
    try { resolveProvider({ ...draft.config, prompt: '', args: draft.config.args ?? [], retries: draft.config.retries ?? 0 }, providers, defaultProvider); }
    catch (error) { configurationError = (error as Error).message; }
  }
  const permissionOptions = provider ? providerPermissions(provider) : undefined;
  // A new type starts from its built-in library defaults.
  const changeType = (type: NodeType) => update({ type, config: structuredClone(BUILTIN_LIBRARY.find((e) => e.type === type && e.id !== 'tests')?.config ?? { prompt: '{{start}}\n\n{{input}}', output: '{{output}}', args: [], retries: 0 }) });

  return (
    <div className={cn('flex flex-col', bodyScroll && 'min-h-0 flex-1')}>
      {!compact && (
        <div className="mb-4 flex items-center gap-3 rounded-lg border bg-sidebar p-3">
          <span className={cn('node-icon size-10 rounded-lg', `c-${draft.color}`)}>
            <Icon name={draft.icon} size={22} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{draft.name || 'Untitled node'}</div>
            <div className="text-[11px] capitalize text-muted-foreground">{draft.type}{library ? ' · Node library' : ' · Workflow node'}</div>
          </div>
        </div>
      )}
      <Tabs value={activeTab} onValueChange={(value) => (onTabChange ?? setInternalTab)(value as SettingsTab)} className={cn('mb-4 w-full', bodyScroll && 'shrink-0 px-4 pt-3')}>
        <TabsList aria-label="Node settings" className="w-full">
          {tabs.map((item) => (
            <Tooltip key={item}>
              <TooltipTrigger asChild>
                <span className="flex h-full flex-1 items-center">
                  <TabsTrigger value={item} id={`${tabsId}-${item}`} data-node-tab={item} aria-label={TAB_LABEL[item]} aria-controls={`${tabsId}-panel`} className="w-full">
                    <Icon name={TAB_ICON[item]} size={16} />
                  </TabsTrigger>
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom">{TAB_LABEL[item]}</TooltipContent>
            </Tooltip>
          ))}
        </TabsList>
      </Tabs>
      <SettingsBody scroll={bodyScroll}>
        <section role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${activeTab}`} tabIndex={0} className="flex flex-col gap-4">
          {activeTab === 'input' ? inputPanel
            : activeTab === 'output' ? outputPanel
            : activeTab === 'appearance' ? (
              <>
                <Field label="Icon"><IconPicker value={draft.icon} onChange={(icon) => update({ icon })} /></Field>
                <Field label="Color"><ColorPicker value={draft.color} onChange={(color) => update({ color })} /></Field>
              </>
            )
            : activeTab === 'prompting' ? (
              <>
                {draft.type === 'start' && (
                  <>
                    <Field label="Task prompt" help={<>Start holds the task text and passes it on as <code>{'{{start}}'}</code> — no AI runs here. Use <code>{'{{ask:Question}}'}</code> — or <code>{'{{fileRead:Question}}'}</code> / <code>{'{{filePath:Question}}'}</code> for a picked file, or <code>{'{{chooseOne[stack]:Stack|ts,py}}'}</code> / <code>{'{{chooseMany[tests]:Tests|unit,e2e}}'}</code> for a choice — to collect answers when a run starts; a <code>[name]</code> segment on any of them saves the answer for every node as <code>{'{{vars.name}}'}</code>.</>}>
                      <MarkdownTextarea className="prompt" rows={10} value={draft.config.text ?? ''} onChange={(text) => config({ text })} />
                    </Field>
                    <TokenInsert tokens={['{{ask:Task}}', '{{fileRead:Spec}}', '{{filePath:Notes}}', '{{ask[task]:Task}}', '{{chooseOne[stack]:Stack|ts,py,go}}', '{{chooseMany[tests]:Tests|unit,e2e}}', '{{project.cwd}}']} onInsert={(token) => config({ text: (draft.config.text ?? '') + token })} />
                  </>
                )}
                {isAgent && (
                  <>
                    <PromptTabs draft={draft} config={config} wiredPorts={wiredPorts} />
                    {library && (draft.type === 'review' || draft.type === 'router' || draft.type === 'vote') && (
                      <Collapsible className="advanced rounded-lg border px-3">
                        <CollapsibleTrigger className="advanced-summary group flex w-full items-center justify-between py-2.5 text-left text-sm font-medium">
                          Routing prompt<Icon name="chevron-down" size={15} className="text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <Alert data-testid="notice" data-tone="warn" className="notice warn" role="note">
                            <AlertDescription>Advanced. This text tells the agent how to answer so Orc can pick the exit ({draft.type === 'review' ? 'a final "VERDICT: GOOD" or "VERDICT: BAD" line' : draft.type === 'router' ? 'a final "ROUTE: <name>" line' : 'a final "BEST: <number>" line'}). Changing that format can break this node.</AlertDescription>
                          </Alert>
                          <Field label="Routing prompt" hint={draft.type === 'router' ? '{{routes}} becomes the route names.' : draft.type === 'vote' ? '{{request}} is the prompt, {{answers}} the numbered answers, {{count}} how many.' : 'Appended after the prompt.'}>
                            <MarkdownTextarea className="prompt" rows={6} value={draft.config.routingPrompt ?? ''} placeholder="Empty: the built-in default" onChange={(routingPrompt) => config({ routingPrompt: routingPrompt || undefined })} />
                          </Field>
                        </CollapsibleContent>
                      </Collapsible>
                    )}
                    {draft.type === 'review' && (
                      <Collapsible className="advanced rounded-lg border px-3">
                        <CollapsibleTrigger className="advanced-summary group flex w-full items-center justify-between py-2.5 text-left text-sm font-medium">
                          Roles<Icon name="chevron-down" size={15} className="text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <Field label="Reviewer roles" hint={<>A JSON array of <code>{'{"key","label","focus","model?","effort?"}'}</code>. One independent reviewer runs per role, each with its own focus and optionally its own model; their findings merge into one verdict, with the role on every issue.</>}>
                            <JsonValue rows={6} value={draft.config.roles ?? null} onChange={(roles) => config({ roles: Array.isArray(roles) && roles.length ? roles : undefined })} valid={(v) => v === null || (Array.isArray(v) && v.every((role) => role && typeof role === 'object' && typeof role.key === 'string'))} />
                          </Field>
                        </CollapsibleContent>
                      </Collapsible>
                    )}
                    {isAgentType(draft.type) && (
                      <Collapsible className="advanced rounded-lg border px-3">
                        <CollapsibleTrigger className="mode-toggle advanced-summary group flex w-full items-center justify-start gap-1.5 py-2.5 text-left text-sm font-medium" data-testid="mode-toggle">
                          <span>Mode directives</span>{(draft.config.modeDirectives && Object.keys(draft.config.modeDirectives).length > 0) && <span className="rounded-full bg-secondary px-1.5 text-[10px] font-normal text-muted-foreground">{Object.keys(draft.config.modeDirectives).length}</span>}<Icon name="chevron-down" size={15} className="ml-auto text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
                        </CollapsibleTrigger>
                        <CollapsibleContent className="space-y-3 pb-4">
                          <Alert data-testid="notice" data-tone="warn" className="notice warn mb-1" role="note">
                            <AlertDescription>Only a loop round uses this. When a wire loops back into this node, the round starts with <code className="whitespace-nowrap">## Mode: &lt;name&gt;</code> and the matching instruction, followed by the feedback text. The first pass sends neither.</AlertDescription>
                          </Alert>
                          <NamedValues
                            label="Mode directives"
                            value={draft.config.modeDirectives ?? {}}
                            onChange={(modeDirectives) => config({ modeDirectives: Object.keys(modeDirectives).length ? modeDirectives : undefined })}
                            addLabel="Add mode"
                            newName="mode"
                            namePlaceholder="revise"
                            valuePlaceholder="What to do differently on the re-run…"
                            valueRows={4}
                            suggestions={loopModes ? ['revise', ...loopModes] : ['revise']}
                            description={loopModes === undefined
                              ? <>Name a row after the label on a loop wire back into this node, or <code>revise</code> for any other loop round. A loop wire's label is the output port it was dragged from.</>
                              : loopModes.length > 0
                                ? <>Name a row after a loop wire's label ({loopModes.map((mode, index) => <span key={mode}>{index > 0 && ', '}<code>{mode}</code></span>)}), or <code>revise</code> for any other loop round.</>
                                : <>No loop wire back into this node carries a label yet. <code>revise</code> still applies to every loop round.</>}
                            help={<>One node can plan and re-plan, or review and re-review: the first pass gets the prompt alone, the loop round gets the mode instruction and the feedback. Leave it empty for the plain feedback block.</>}
                            empty="No modes yet. Add one named revise to tell a loop round what to change."
                            rowNote={(mode) => mode === 'revise'
                              ? <>Used when no loop wire names another mode.</>
                              : loopModes === undefined ? <>Sent when a loop sends the work back.</>
                              : loopModes.includes(mode) ? <>Matches the loop wire labelled <code>{mode}</code>.</>
                              : <>No loop wire into this node is labelled <code>{mode}</code>; it still applies when it is the only mode.</>}
                          />
                        </CollapsibleContent>
                      </Collapsible>
                    )}
                  </>
                )}
              </>
            )
            : activeTab === 'execution' ? (
              <>
                {isAgent && (
                  <>
                    <div className="grid gap-3">
                      <Field label="Provider">
                        <AppSelect ariaLabel="Provider" value={draft.config.provider ?? ''} onValueChange={(value) => config({ provider: value || undefined, model: undefined, permissionMode: undefined, command: undefined })} options={providerOptions(`Workflow default${defaultProvider ? ` (${providers.find((p) => p.id === defaultProvider)?.name ?? defaultProvider})` : ''}`)} />
                      </Field>
                      <Field label="Model">
                        <AppSelect
                          ariaLabel="Model"
                          value={draft.config.model ?? ''}
                          onValueChange={(value) => config({ model: value || undefined })}
                          options={[
                            { value: '', label: defaultModel ? `Workflow default (${defaultModel})` : 'Provider default' },
                            ...(staleModel ? [{ value: staleModel, label: `${staleModel} (not listed)` }] : []),
                            ...(provider?.models ?? []).map((m) => ({ value: m, label: m })),
                          ]}
                        />
                      </Field>
                    </div>
                    <Field label="Thinking">
                      <AppSelect ariaLabel="Thinking" value={draft.config.effort ?? ''} onValueChange={(value) => config({ effort: value || undefined })} options={[{ value: '', label: defaultEffort ? `Workflow default (${defaultEffort})` : 'Provider default' }, ...(provider?.efforts ?? []).map((e) => ({ value: e, label: e }))]} />
                    </Field>
                    {configurationError && (
                      <Alert variant="destructive" data-testid="notice" data-tone="error" className="notice error" role="alert">
                        <AlertDescription>{configurationError}</AlertDescription>
                      </Alert>
                    )}
                    {/* Repair only ever renders on stale/imported data: the live repair path is Preferences → Providers → Extra arguments (no node-args field exists on agent nodes). */}
                    {provider?.kind === 'codex' && <CodexSettingsRepair args={draft.config.args ?? []} permissionMode={draft.config.permissionMode} onRepair={config} />}
                  </>
                )}
                {isAgentType(draft.type) && check('fan-out', !!draft.config.fanOut, (checked) => config({ fanOut: checked }), ' Parallel research inside this agent', 'Adds a fan-out block: send independent dispatches in one message and never wait for a lane with sleep or polling.')}
                <ExecutionTabs draft={draft} config={config} permissionOptions={permissionOptions} defaultTimeoutMs={defaultTimeoutMs} />
              </>
            )
            : (
              <div className="contents">
                <div className={cn('grid gap-3', allowTypeChange && 'sm:grid-cols-2')}>
                  <Field label="Node name">
                    <Input value={draft.name} onChange={(e) => update({ name: e.target.value })} />
                  </Field>
                  {allowTypeChange && (
                    <Field label="Node type">
                      <AppSelect ariaLabel="Node type" value={draft.type} onValueChange={(value) => changeType(value as NodeType)} options={(Object.keys(TYPE_LABEL) as NodeType[]).filter((t) => t !== 'start' && t !== 'end').map((t) => ({ value: t, label: TYPE_LABEL[t] }))} />
                    </Field>
                  )}
                </div>
                {!library && (idField ?? <Field label="Node ID"><Input readOnly value={draft.id} /></Field>)}
                <Field label="Description">
                  <Input value={draft.description} onChange={(e) => update({ description: e.target.value })} placeholder="What does this node do?" />
                </Field>
                {draft.type !== 'start' && draft.type !== 'approval' && draft.type !== 'plan' && <SkillAttachments ids={draft.skillIds ?? []} type={draft.type} onChange={skillIds => update({ skillIds })} />}
                {isAgent && provider?.kind === 'custom' && (
                  <Field label="Command" hint={<>The custom CLI this node runs. The provider “Custom CLI (set per node)” carries no command of its own, so each node sets its own.</>}>
                    <Input value={draft.config.command ?? ''} placeholder="/path/to/agent" onChange={(e) => config({ command: e.target.value || undefined })} />
                  </Field>
                )}
                {draft.type === 'review' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>The agent returns GOOD or BAD. Connect both exits; connect BAD back to an earlier step to create a bounded review loop.</AlertDescription></Alert>}
                {draft.type === 'end' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Completes this workflow path. Connect the final step to this node.</AlertDescription></Alert>}
                {draft.type === 'router' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>The agent picks one route and exits through it. Describe in the prompt when to pick each route, and connect every exit.</AlertDescription></Alert>}
                {draft.type === 'vote' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Runs the prompt several times at once, then a judge call keeps the best answer. Use it for read-only work: parallel runs share the project folder.</AlertDescription></Alert>}
                {draft.type === 'foreach' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Splits its input into items (a JSON array, or one per line). The <b>each</b> exit runs once per item with <code>{'{{item}}'}</code> and <code>{'{{index}}'}</code>; connect the last step of that branch back here. <b>done</b> runs after the last item, with every result as its output.</AlertDescription></Alert>}
                {draft.type === 'loop' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Runs the <b>body</b> branch the set number of times and passes the previous round’s result into the next. Connect the branch’s last step back here; <b>done</b> runs once after the last round with that result.</AlertDescription></Alert>}
                {draft.type === 'parallel' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Passes its input on. The nodes connected to it run at the same time; join them with a Merge.</AlertDescription></Alert>}
                {draft.type === 'serial' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Passes its input on. The nodes connected to it run one after another; join them with a Merge.</AlertDescription></Alert>}
                {draft.type === 'merge' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Waits for every incoming branch and passes on their outputs, each under its node’s name.</AlertDescription></Alert>}
                {draft.type === 'approval' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>The run pauses and opens an approval window with this text in full. Approve passes your response on; Reject sends it back as feedback. Loop the reject exit to have the work redone.</AlertDescription></Alert>}
                {draft.type === 'plan' && <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>The run pauses and opens a plan review with this text in full as Markdown. Approve passes your edited plan on; Reject asks for a reason and sends it back as feedback. Loop the reject exit to have the plan redone.</AlertDescription></Alert>}
                {draft.type === 'router' && (
                  <Field label="Routes · one per line" hint="Letters, digits, _ and -. Each becomes an exit.">
                    <Lines value={draft.config.routes ?? []} onChange={(routes) => config({ routes })} />
                  </Field>
                )}
                {draft.type === 'vote' && (
                  <Field label="Answers">
                    <Input type="number" min={2} max={5} value={draft.config.count ?? 3} onChange={(e) => config({ count: Number(e.target.value) })} />
                  </Field>
                )}
                {draft.type === 'code' && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Language">
                        <AppSelect ariaLabel="Language" value={draft.config.language} onValueChange={(value) => config({ language: value })} options={CodeLanguages.map((l) => ({ value: l, label: l === 'node' ? 'Node.js' : l === 'python' ? 'Python' : 'Bash' }))} />
                      </Field>
                      <Field label="Interpreter">
                        <Input value={draft.config.command ?? ''} placeholder={draft.config.language === 'python' ? 'python3' : draft.config.language} onChange={(e) => config({ command: e.target.value || undefined })} />
                      </Field>
                    </div>
                    <Field label="Outputs" help={<>Names this script prints as <code>NAME=value</code> on its own line of stdout (the last line for a name wins). Each becomes <code>{'{{nodes.<id>.outputs.NAME}}'}</code>, and a wire dragged from that port's socket hands it to <code>{'{{in.NAME}}'}</code>. One name per line.</>}>
                      <Lines rows={2} value={draft.config.outputs ?? []} onChange={(outputs) => config({ outputs: outputs.map((name) => name.trim()).filter(Boolean) })} />
                    </Field>
                    <Field label="Code" hint="Runs in the project folder. The previous step arrives on stdin and in ORC_INPUT; also ORC_START, ORC_ITEM, ORC_INDEX, ORC_FEEDBACK, ORC_PROJECT. Printed output becomes {{input}} for the next step.">
                      <Textarea className="prompt code" rows={16} spellCheck={false} value={draft.config.code ?? ''} onChange={(e) => config({ code: e.target.value })} />
                    </Field>
                  </>
                )}
                {(draft.type === 'script' || draft.type === 'code') && (
                  <>
                    {draft.type === 'script' && (
                      <Field label="Executable">
                        <Input value={draft.config.command ?? ''} placeholder="npm" onChange={(e) => config({ command: e.target.value })} />
                      </Field>
                    )}
                    <Field label="Arguments · one per line">
                      <Lines value={draft.config.args ?? []} onChange={(args) => config({ args })} />
                    </Field>
                    <Field label="Environment · KEY=value">
                      <KV value={draft.config.env ?? {}} onChange={(env) => config({ env })} />
                    </Field>
                    {check('inherit-env', !!draft.config.inheritEnv, (checked) => config({ inheritEnv: checked }), ' Inherit app environment')}
                    {check('branch-exit', !!draft.config.branch, (checked) => config({ branch: checked }), ' Branch on exit code (pass / fail exits instead of failing the run)')}
                  </>
                )}
                {draft.type === 'condition' && (
                  <>
                    <Field label="Value" hint="What to test. Usually {{input}}.">
                      <Input value={draft.config.value ?? ''} onChange={(e) => config({ value: e.target.value })} />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Match">
                        <AppSelect ariaLabel="Match" value={draft.config.match ?? 'contains'} onValueChange={(value) => config({ match: value })} options={[{ value: 'contains', label: 'Contains' }, { value: 'equals', label: 'Equals' }, { value: 'regex', label: 'Regular expression' }]} />
                      </Field>
                      <Field label="Pattern">
                        <Input value={draft.config.pattern ?? ''} onChange={(e) => config({ pattern: e.target.value })} />
                      </Field>
                    </div>
                    {check('ignore-case', draft.config.ignoreCase ?? true, (checked) => config({ ignoreCase: checked }), ' Ignore case')}
                  </>
                )}
                {draft.type === 'foreach' && (
                  <>
                    <Field label="Items" hint="Usually {{input}}: the previous step's list.">
                      <Input value={draft.config.items ?? ''} onChange={(e) => config({ items: e.target.value })} />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Split on" hint="Empty: JSON array or lines.">
                        <Input value={draft.config.separator ?? ''} placeholder="---" onChange={(e) => config({ separator: e.target.value || undefined })} />
                      </Field>
                      <Field label="Maximum items">
                        <Input type="number" min={1} max={100} value={draft.config.maxItems ?? 20} onChange={(e) => config({ maxItems: Number(e.target.value) })} />
                      </Field>
                    </div>
                  </>
                )}
                {draft.type === 'loop' && (
                  <Field label="Rounds" hint="How many times the body runs.">
                    <Input type="number" min={1} max={50} value={draft.config.maxCycles ?? 3} onChange={(e) => config({ maxCycles: Number(e.target.value) })} />
                  </Field>
                )}
                {draft.type === 'approval' && (
                  <Field label="Dialog text" hint="Usually {{input}}: the work to read and approve. It is shown in full in the approval window. The response field there also accepts {{input}} and {{nodes.<id>.output}}.">
                    <Textarea rows={3} value={draft.config.message ?? ''} onChange={(e) => config({ message: e.target.value })} />
                  </Field>
                )}
                {draft.type === 'plan' && (
                  <Field label="Plan text" hint="Usually {{input}}: the plan to read and approve. It is shown as rendered Markdown in the plan review window; the reviewer edits it there and approves. The response field there also accepts {{input}} and {{nodes.<id>.output}}.">
                    <Textarea rows={3} value={draft.config.message ?? ''} onChange={(e) => config({ message: e.target.value })} />
                  </Field>
                )}
                {draft.type === 'approval' && (
                  <Field label="Answer form" hint={<>A JSON form the person fills in: <code>{'{"title","fields":[{"key","label","type","required","options","min","max","step","defaultFrom","showWhen":{"key","equals"}}]}'}</code>. Types: string, number, boolean, enum (options), multiselect (options), slider (min/max/step), date, file, and note (shown, no answer). <code>defaultFrom</code> prefills from a reference; <code>showWhen</code> hides a field until another answer equals its value. Required, choice, range and date answers are checked before the run continues; the answers reach the next node as <code>{'{{nodes.<id>.outputs.form}}'}</code> (JSON).</>}>
                    <JsonValue rows={6} value={draft.config.form ?? null} onChange={(form) => config({ form: form && typeof form === 'object' && Array.isArray(form.fields) && form.fields.length ? form : undefined })} valid={(v) => v === null || (!!v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.fields))} />
                  </Field>
                )}
                {draft.type === 'subworkflow' && (
                  <>
                    <Field label="Workflow">
                      <AppSelect ariaLabel="Workflow" value={draft.config.workflowId ?? ''} onValueChange={(value) => config({ workflowId: value })} options={[
                        { value: '', label: 'Choose a saved workflow…' },
                        ...(draft.config.workflowId && !workflows.some((w) => w.id === draft.config.workflowId) ? [{ value: draft.config.workflowId, label: draft.config.workflowId }] : []),
                        ...workflows.map((w) => ({ value: w.id, label: w.name })),
                      ]} />
                    </Field>
                    <Field label="Input" hint="Answers every {{ask}}, {{fileRead}} and {{filePath}} question in that workflow: as text, as the contents of the file the input names, and as the path.">
                      <Input value={draft.config.input ?? ''} onChange={(e) => config({ input: e.target.value })} />
                    </Field>
                  </>
                )}
                {draft.type === 'text' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Builds text from <code>{'{{…}}'}</code> references without calling an agent, e.g. to combine earlier outputs into one input.</AlertDescription></Alert>
                    <Field label="Template" hint="{{input}}, {{start}}, {{nodes.<id>.output}}, {{ask:Question}}, {{fileRead:Question}}, {{filePath:Question}}, {{ask[name]:Question}}, {{vars.name}}…">
                      <Textarea className="prompt" rows={10} spellCheck={false} value={draft.config.template ?? ''} onChange={(e) => config({ template: e.target.value })} />
                    </Field>
                    <TokenInsert tokens={['{{input}}', '{{start}}', '{{ask[name]:Question}}', '{{fileRead:Question}}', '{{filePath:Question}}', '{{vars.name}}', '{{item}}', '{{project.cwd}}', '{{loop.feedback}}', '{{nodes.<id>.output}}']} onInsert={(token) => config({ template: (draft.config.template ?? '') + token })} />
                  </>
                )}
                {draft.type === 'notify' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Sends a desktop notification and/or posts to a webhook, then passes its input on. Waiting approvals notify you automatically.</AlertDescription></Alert>
                    <Field label="Title">
                      <Input value={draft.config.title ?? ''} onChange={(e) => config({ title: e.target.value })} />
                    </Field>
                    <Field label="Message">
                      <Textarea rows={4} value={draft.config.message ?? ''} onChange={(e) => config({ message: e.target.value })} />
                    </Field>
                    {check('desktop-notification', draft.config.desktop ?? true, (checked) => config({ desktop: checked }), ' Desktop notification')}
                    <Field label="Webhook" hint={'Posts {"text": …} (works with Slack incoming webhooks). Use $ENV_VAR to keep the URL out of the workflow file.'}>
                      <Input value={draft.config.webhook ?? ''} placeholder="$SLACK_WEBHOOK_URL" onChange={(e) => config({ webhook: e.target.value || undefined })} />
                    </Field>
                  </>
                )}
                {draft.type === 'redact' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Rewrites text deterministically: every rule's pattern is replaced with its replacement. Rules that do not parse stop the run. Non-branching; its output passes on unchanged.</AlertDescription></Alert>
                    <Field label="Value" hint="Usually {{input}}: the text to transform.">
                      <Input value={draft.config.value ?? '{{input}}'} onChange={(e) => config({ value: e.target.value || undefined })} />
                    </Field>
                    <Field label="Rules" help={<>A JSON array of <code>{'{"pattern","mode","replacement"}'}</code>. <code>mode</code> is <code>regex</code> (default) or <code>literal</code> (the pattern is matched as fixed text). <code>replacement</code> defaults to <code>[redacted]</code>. Up to 20 rules; a rule that does not parse fails the run.</>}>
                      <JsonValue rows={8} value={draft.config.rules ?? null} onChange={(rules) => config({ rules: Array.isArray(rules) && rules.length ? rules : undefined })} valid={(v) => Array.isArray(v) && v.length >= 1 && v.length <= 20 && v.every((r) => r && typeof r === 'object' && typeof r.pattern === 'string' && r.pattern.length >= 1 && (r.mode === undefined || r.mode === 'regex' || r.mode === 'literal') && (r.replacement === undefined || typeof r.replacement === 'string'))} />
                    </Field>
                  </>
                )}
                {draft.type === 'validate' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Parses the rendered value as JSON; optionally requires dot-path keys (e.g. <code>items.0.name</code>) to exist. Exits <b>valid</b> or <b>invalid</b> and publishes the reason.</AlertDescription></Alert>
                    <Field label="Value" hint="Usually {{input}}: the JSON under test. A ```json fence is tolerated.">
                      <Input value={draft.config.value ?? '{{input}}'} onChange={(e) => config({ value: e.target.value || undefined })} />
                    </Field>
                    <Field label="Required keys · one dot-path per line" hint="Keys that must exist, e.g. summary, items.0.name. Empty: any parseable JSON passes.">
                      <Lines rows={3} value={draft.config.requireKeys ?? []} onChange={(keys) => config({ requireKeys: keys.map((k) => k.trim()).filter(Boolean) })} />
                    </Field>
                  </>
                )}
                {draft.type === 'compare' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Compares two rendered values and exits <b>match</b> or <b>mismatch</b>. On mismatch the output becomes a line diff of the two values. In regex mode the right side is a pattern to test against the left.</AlertDescription></Alert>
                    <Field label="Left" hint="Usually {{input}}: the value under test.">
                      <Input value={draft.config.left ?? '{{input}}'} onChange={(e) => config({ left: e.target.value || undefined })} />
                    </Field>
                    <Field label="Right" hint={draft.config.mode === 'regex' ? 'A regular expression pattern to test against the left side.' : 'The expected value.'}>
                      <Input value={draft.config.right ?? ''} onChange={(e) => config({ right: e.target.value || undefined })} />
                    </Field>
                    <Field label="Mode">
                      <AppSelect ariaLabel="Mode" value={draft.config.mode ?? 'exact'} onValueChange={(value) => config({ mode: value })} options={[{ value: 'exact', label: 'Exact' }, { value: 'contains', label: 'Contains' }, { value: 'regex', label: 'Regular expression' }]} />
                    </Field>
                    <div className="flex flex-wrap items-center gap-4">
                      {check('trim', draft.config.trim ?? true, (checked) => config({ trim: checked }), ' Trim')}
                      {check('ignore-case-compare', !!draft.config.ignoreCase, (checked) => config({ ignoreCase: checked }), ' Ignore case')}
                    </div>
                  </>
                )}
                {draft.type === 'assert' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>A named checklist of checks against the rendered value. Exits <b>pass</b> when every check holds, <b>fail</b> otherwise; the output and <code>failedChecks</code> say which checks failed.</AlertDescription></Alert>
                    <Field label="Value" hint="Usually {{input}}: the text under test.">
                      <Input value={draft.config.value ?? '{{input}}'} onChange={(e) => config({ value: e.target.value || undefined })} />
                    </Field>
                    {check('ignore-case-assert', draft.config.ignoreCase ?? true, (checked) => config({ ignoreCase: checked }), ' Ignore case')}
                    <Field label="Checks" help={<>A JSON array of <code>{'{"name","pattern","match"}'}</code>. <code>match</code> is <code>regex</code> (default) or <code>contains</code> (the pattern is matched as fixed text). Up to 20 checks.</>}>
                      <JsonValue rows={8} value={draft.config.checks ?? null} onChange={(checks) => config({ checks: Array.isArray(checks) && checks.length ? checks : undefined })} valid={(v) => Array.isArray(v) && v.length >= 1 && v.length <= 20 && v.every((c) => c && typeof c === 'object' && typeof c.name === 'string' && c.name.trim().length >= 1 && typeof c.pattern === 'string' && c.pattern.length >= 1 && (c.match === undefined || c.match === 'regex' || c.match === 'contains'))} />
                    </Field>
                  </>
                )}
                {draft.type === 'quality-gate' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Workflow-level gate. Runs no agent and makes no claims about the work — it checks the run's actual evidence (required nodes, artifacts, structured outputs, critique issues, refinement iterations, accessibility and QA) and exits <b>approved</b> or <b>needs-refinement</b>. BLOCKED and FAILED stop the run with the report attached. Frontend rules live in this config, not in the gate.</AlertDescription></Alert>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Validation level">
                        <AppSelect ariaLabel="Validation level" value={draft.config.validationLevel ?? 'standard'} onValueChange={(value) => config({ validationLevel: value })} options={[{ value: 'basic', label: 'Basic' }, { value: 'standard', label: 'Standard' }, { value: 'strict', label: 'Strict' }]} />
                      </Field>
                      <Field label="Max refinement iterations" hint="0 disables the backstop.">
                        <Input type="number" min={0} max={50} value={draft.config.maxRefinementIterations ?? 2} onChange={(e) => config({ maxRefinementIterations: Math.max(0, Number(e.target.value)) })} />
                      </Field>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Level meaning" hint={<>Standard blocks critical and high (major) issues; Strict also blocks medium (minor) and requires screenshots, console errors and a passing build.</>}>
                        <span className="text-[10px] text-muted-foreground">Standard blocks critical &amp; high (major); Strict also blocks medium (minor) and requires screenshots, console errors and a passing build.</span>
                      </Field>
                      <div className="flex items-end">
                        {check('block-medium', !!draft.config.blockMedium, (checked) => config({ blockMedium: checked }), ' Block on medium (minor) issues (Standard)')}
                      </div>
                    </div>
                    <Field label="Required nodes · one per line" hint="Node ids that must have completed successfully before the gate can pass.">
                      <Lines value={draft.config.requiredNodes ?? []} onChange={(requiredNodes) => config({ requiredNodes: requiredNodes.map((n) => n.trim()).filter(Boolean) })} />
                    </Field>
                    <Field label="Artifacts" hint={<>A JSON array of <code>{'{"path": "…", "label": "…"}'}</code> checked in the project folder.</>}>
                      <JsonValue rows={4} value={draft.config.requireArtifacts ?? null} onChange={(requireArtifacts) => config({ requireArtifacts: Array.isArray(requireArtifacts) && requireArtifacts.length ? requireArtifacts : undefined })} valid={(v) => v === null || (Array.isArray(v) && v.every((a) => a && typeof a === 'object' && typeof a.path === 'string' && a.path.trim().length >= 1))} />
                    </Field>
                    <Field label="Structured outputs" hint={<>A JSON array of <code>{'{"nodeId": "…", "kind": "review | refinement-report | json"}'}</code>.</>}>
                      <JsonValue rows={4} value={draft.config.requireOutputs ?? null} onChange={(requireOutputs) => config({ requireOutputs: Array.isArray(requireOutputs) && requireOutputs.length ? requireOutputs : undefined })} valid={(v) => v === null || (Array.isArray(v) && v.every((o) => o && typeof o === 'object' && typeof o.nodeId === 'string' && o.nodeId.trim().length >= 1 && ['review', 'refinement-report', 'json'].includes(o.kind)))} />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Critique node" hint="First visual critic (context for the report).">
                        <Input value={draft.config.critiqueNode ?? ''} placeholder="critic-1" onChange={(e) => config({ critiqueNode: e.target.value || undefined })} />
                      </Field>
                      <Field label="Second critique node" hint="The independent re-check of the refinement.">
                        <Input value={draft.config.secondCritiqueNode ?? ''} placeholder="critic-2" onChange={(e) => config({ secondCritiqueNode: e.target.value || undefined })} />
                      </Field>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Refiner node" hint="The design refiner whose report cross-checks the issues.">
                        <Input value={draft.config.refinerNode ?? ''} placeholder="refiner" onChange={(e) => config({ refinerNode: e.target.value || undefined })} />
                      </Field>
                      <Field label="Refinement loop edge id" hint="The loop edge whose firings count as iterations (gate needs-refinement → refiner).">
                        <Input value={draft.config.refinementLoopId ?? ''} placeholder="refinement-loop" onChange={(e) => config({ refinementLoopId: e.target.value || undefined })} />
                      </Field>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Accessibility node" hint="Standard/Strict: must succeed with a good verdict.">
                        <Input value={draft.config.accessibilityNode ?? ''} placeholder="accessibility" onChange={(e) => config({ accessibilityNode: e.target.value || undefined })} />
                      </Field>
                      <Field label="QA node" hint="Standard/Strict: must succeed and pass.">
                        <Input value={draft.config.qaNode ?? ''} placeholder="qa" onChange={(e) => config({ qaNode: e.target.value || undefined })} />
                      </Field>
                    </div>
                    <Field label="Screenshots" hint="Strict: desktop and mobile are required; paths are relative to the project folder.">
                      <div className="flex flex-col gap-2">
                        <Input placeholder="desktop/qa.png" value={draft.config.screenshots?.desktop ?? ''} onChange={(e) => config({ screenshots: { ...draft.config.screenshots, desktop: e.target.value || undefined } })} />
                        <Input placeholder="mobile/qa.png" value={draft.config.screenshots?.mobile ?? ''} onChange={(e) => config({ screenshots: { ...draft.config.screenshots, mobile: e.target.value || undefined } })} />
                        <Input placeholder="tablet/qa.png (optional)" value={draft.config.screenshots?.tablet ?? ''} onChange={(e) => config({ screenshots: { ...draft.config.screenshots, tablet: e.target.value || undefined } })} />
                      </div>
                    </Field>
                    <Field label="Build command" hint="Strict: run for build evidence. Without it the gate cannot verify strict criteria and reports NOT VERIFIED — it never fabricates a pass.">
                      <Input placeholder="npm test" value={draft.config.buildCommand ?? ''} onChange={(e) => config({ buildCommand: e.target.value || undefined })} />
                    </Field>
                    <Field label="Report name" hint="Written to the run's artifact folder.">
                      <Input value={draft.config.reportName ?? 'design-quality-gate-report.md'} onChange={(e) => config({ reportName: e.target.value })} />
                    </Field>
                  </>
                )}
                {draft.type === 'discover' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Lists files matching a relative glob, read-only, from the workflow's project folder. Symlinks are skipped. Over <b>maxFiles</b> is a hard failure. The output is the sorted file list, one per line — feed it to a For each.</AlertDescription></Alert>
                    <Field label="Pattern" help={<>A relative glob, e.g. <code>{'src/**/*.ts'}</code>. <code>*</code> covers one path segment, <code>**</code> any depth, <code>?</code> one character. Must not be absolute or contain <code>..</code>.</>}>
                      <Input value={draft.config.pattern ?? ''} placeholder="src/**" onChange={(e) => config({ pattern: e.target.value || undefined })} />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Maximum files">
                        <Input type="number" min={1} max={500} value={draft.config.maxFiles ?? 100} onChange={(e) => config({ maxFiles: e.target.value ? Number(e.target.value) : undefined })} />
                      </Field>
                      <div className="flex items-end">
                        {check('checksum', draft.config.checksum ?? true, (checked) => config({ checksum: checked }), ' Publish sha256 checksums', 'The output also carries a checksums map (path → sha256) in JSON form.')}
                      </div>
                    </div>
                  </>
                )}
                {draft.type === 'http' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Sends a templated HTTP request and publishes the response <code>status</code> and body. Header values are templates too, but they are never recorded on the run — they often carry auth secrets. A non-2xx answer fails the node.</AlertDescription></Alert>
                    <Field label="URL" hint="Must be an http(s) URL once rendered. {{input}}, {{start}} and node references work here.">
                      <Input value={draft.config.url ?? ''} placeholder="https://api.example.com/{{input}}" onChange={(e) => config({ url: e.target.value })} />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Method">
                        <AppSelect ariaLabel="Method" value={draft.config.method ?? 'GET'} onValueChange={(value) => config({ method: value })} options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m }))} />
                      </Field>
                      <Field label="Timeout · seconds">
                        <Input aria-label="HTTP timeout seconds" type="number" min={1} max={300} value={draft.config.timeoutMs ? Math.round(draft.config.timeoutMs / 1000) : 30} onChange={(e) => config({ timeoutMs: Math.min(300, Math.max(1, Number(e.target.value) || 30)) * 1000 })} />
                      </Field>
                    </div>
                    <Field label="Headers · KEY=value" hint="Values are rendered as templates. Not recorded on the run.">
                      <KV value={draft.config.headers ?? {}} onChange={(headers) => config({ headers })} />
                    </Field>
                    <Field label="Body" hint="Sent verbatim once rendered. Empty sends no body.">
                      <Textarea rows={5} spellCheck={false} value={draft.config.body ?? ''} placeholder="{{input}}" onChange={(e) => config({ body: e.target.value })} />
                    </Field>
                  </>
                )}
                {draft.type === 'wait' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Pauses the run, then passes its input on. Stopping the run cancels the wait immediately. Give either a duration or a timestamp, not both.</AlertDescription></Alert>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Seconds" hint="1 second to 24 hours.">
                        <Input aria-label="Wait seconds" type="number" min={1} max={86400} value={draft.config.seconds ?? ''} placeholder="60" onChange={(e) => config({ seconds: e.target.value ? Number(e.target.value) : undefined, until: undefined })} />
                      </Field>
                      <Field label="Until" hint="ISO timestamp; the run waits until that moment (max 24 h ahead).">
                        <Input aria-label="Wait until" value={draft.config.until ?? ''} placeholder="2026-01-01T09:00:00Z" onChange={(e) => config({ until: e.target.value || undefined, seconds: undefined })} />
                      </Field>
                    </div>
                  </>
                )}
                {draft.type === 'file-read' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Reads one file from the project folder and publishes its contents as the output. The path must be relative and stay inside the project (no <code>..</code>); files over the cap fail the node.</AlertDescription></Alert>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Path" hint="Relative to the project folder, e.g. docs/notes.md. Templates work here.">
                        <Input value={draft.config.path ?? ''} placeholder="README.md" onChange={(e) => config({ path: e.target.value })} />
                      </Field>
                      <Field label="Maximum bytes">
                        <Input aria-label="File-read max bytes" type="number" min={1} value={draft.config.maxBytes ?? 1048576} onChange={(e) => config({ maxBytes: Math.max(1, Number(e.target.value) || 1048576) })} />
                      </Field>
                    </div>
                  </>
                )}
                {draft.type === 'file-write' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Writes the rendered value to a file in the project folder, creating parent directories as needed. Same traversal guards as File read: relative paths only, no <code>..</code>.</AlertDescription></Alert>
                    <Field label="Path" hint="Relative to the project folder, e.g. reports/summary.md.">
                      <Input value={draft.config.path ?? ''} placeholder="output.md" onChange={(e) => config({ path: e.target.value })} />
                    </Field>
                    <Field label="Value" hint="Usually {{input}}: the text to write.">
                      <Textarea rows={6} spellCheck={false} value={draft.config.value ?? '{{input}}'} onChange={(e) => config({ value: e.target.value })} />
                    </Field>
                    <TokenInsert tokens={['{{input}}', '{{start}}', '{{nodes.<id>.output}}', '{{vars.name}}']} onInsert={(token) => config({ value: (draft.config.value ?? '') + token })} />
                  </>
                )}
                {draft.type === 'git' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Read-only git facts about the project folder. Nothing is committed, staged or changed; a missing repository or a failing command fails the node.</AlertDescription></Alert>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Operation">
                        <AppSelect ariaLabel="Git operation" value={draft.config.op ?? 'status'} onValueChange={(value) => config({ op: value })} options={[
                          { value: 'status', label: 'status (porcelain)' },
                          { value: 'diff-stat', label: 'diff --stat' },
                          { value: 'log', label: 'log (oneline)' },
                          { value: 'branch', label: 'current branch' },
                        ]} />
                      </Field>
                      {draft.config.op === 'log' && (
                        <Field label="Commits">
                          <Input aria-label="Git log count" type="number" min={1} max={100} value={draft.config.count ?? 10} onChange={(e) => config({ count: Math.min(100, Math.max(1, Number(e.target.value) || 10)) })} />
                        </Field>
                      )}
                    </div>
                  </>
                )}
                {draft.type === 'json' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Parses the rendered value as JSON and pulls each dot-path key out as a named output: <code>{'{{nodes.<id>.outputs.<name>}}'}</code>. A key that is not there fails the node naming it.</AlertDescription></Alert>
                    <Field label="Value" hint="Usually {{input}}: the JSON under test. A ```json fence is tolerated.">
                      <Input value={draft.config.value ?? '{{input}}'} onChange={(e) => config({ value: e.target.value || undefined })} />
                    </Field>
                    <Field label="Extracts" help={<>A JSON array of <code>{'{"name","path"}'}</code>. <code>name</code> becomes the output key; <code>path</code> is a dot-path into the parsed value (arrays by index, e.g. <code>items.0.title</code>). Up to 20.</>}>
                      <JsonValue rows={6} value={draft.config.keys ?? null} onChange={(keys) => config({ keys: Array.isArray(keys) && keys.length ? keys : undefined })} valid={isValidJsonExtracts} />
                    </Field>
                  </>
                )}
                {draft.type === 'filter' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Keeps or drops items of a list (a JSON array, or one per line) by pattern — trim a Discover worklist before a For each. The kept items become the output, one per line.</AlertDescription></Alert>
                    <Field label="Items" hint="Usually {{input}}: the list to filter.">
                      <Input value={draft.config.items ?? '{{input}}'} onChange={(e) => config({ items: e.target.value || undefined })} />
                    </Field>
                    <Field label="Split on" hint="Empty: JSON array or lines.">
                      <Input value={draft.config.separator ?? ''} placeholder="---" onChange={(e) => config({ separator: e.target.value || undefined })} />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Mode">
                        <AppSelect ariaLabel="Filter mode" value={draft.config.mode ?? 'keep'} onValueChange={(value) => config({ mode: value })} options={[{ value: 'keep', label: 'Keep matches' }, { value: 'drop', label: 'Drop matches' }]} />
                      </Field>
                      <Field label="Match">
                        <AppSelect ariaLabel="Filter match" value={draft.config.match ?? 'contains'} onValueChange={(value) => config({ match: value })} options={[{ value: 'contains', label: 'Contains' }, { value: 'regex', label: 'Regular expression' }]} />
                      </Field>
                    </div>
                    <Field label="Pattern">
                      <Input value={draft.config.pattern ?? ''} onChange={(e) => config({ pattern: e.target.value })} />
                    </Field>
                    {check('ignore-case-filter', draft.config.ignoreCase ?? true, (checked) => config({ ignoreCase: checked }), ' Ignore case')}
                  </>
                )}
                {draft.type === 'replace' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Rewrites text deterministically with a chain of replacements. Unlike Redact, capture groups work: <code>$1</code> and <code>&amp;</code> in the replacement refer to the match. A rule that does not parse stops the run.</AlertDescription></Alert>
                    <Field label="Value" hint="Usually {{input}}: the text to transform.">
                      <Input value={draft.config.value ?? '{{input}}'} onChange={(e) => config({ value: e.target.value || undefined })} />
                    </Field>
                    <Field label="Rules" help={<>A JSON array of <code>{'{"pattern","mode","replacement"}'}</code>. <code>mode</code> is <code>regex</code> (default) or <code>literal</code>. <code>replacement</code> defaults to empty (deletion). Up to 20 rules.</>}>
                      <JsonValue rows={8} value={draft.config.rules ?? null} onChange={(rules) => config({ rules: Array.isArray(rules) && rules.length ? rules : undefined })} valid={isValidReplaceRules} />
                    </Field>
                  </>
                )}
                {draft.type === 'variable' && (
                  <>
                    <Alert data-testid="notice" data-tone="info" className="notice info"><AlertDescription>Sets a run variable every later node can read as <code>{'{{vars.name}}'}</code> — e.g. a field the JSON extract node pulled out. The saved workflow's variables are untouched; this lives and dies with the run.</AlertDescription></Alert>
                    <Field label="Name" hint="Letters, digits, _ and -; must start with a letter or _.">
                      <Input value={draft.config.name ?? ''} placeholder="summary" onChange={(e) => config({ name: e.target.value })} />
                    </Field>
                    <Field label="Value" hint="Usually a reference like {{nodes.json.outputs.summary}}.">
                      <Input value={draft.config.value ?? '{{input}}'} onChange={(e) => config({ value: e.target.value || undefined })} />
                    </Field>
                    <TokenInsert tokens={['{{input}}', '{{start}}', '{{nodes.<id>.output}}', '{{nodes.<id>.outputs.<name>}}']} onInsert={(token) => config({ value: (draft.config.value ?? '') + token })} />
                  </>
                )}
                {draft.type !== 'end' && draft.type !== 'start' && check('error-exit', !!draft.config.errorExit, (checked) => config({ errorExit: checked || undefined }), ' On failure, take the error exit instead of stopping the run', 'The node shows as failed, and the run continues through its error exit (the socket on the right edge). {{input}} downstream holds the error.')}
                {draft.type === 'end' && check('end-show-summary', !!draft.config.showSummary, (checked) => config({ showSummary: checked || undefined }), ' Show summary when the run finishes', 'A dialog opens when a run of this workflow ends: total time, token spend per node and provider, cost, and the outcome. It only opens for the run on the canvas; other workflows just notify.')}
              </div>
            )}
        </section>
      </SettingsBody>
    </div>
  );
}
