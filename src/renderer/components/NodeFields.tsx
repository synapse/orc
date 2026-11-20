import { useEffect, useId, useState, type ReactNode } from 'react';
import { BUILTIN_LIBRARY, type LibraryEntry } from '../../core/library.ts';
import { CodeLanguages, isAgentType, type ProviderDef, type NodeType } from '../../core/schema.ts';
import { orc, type WorkflowSummary } from '../api.ts';
import { TYPE_LABEL } from './workflow-model.ts';
import { AppSelect, ColorPicker, Field, IconPicker, KV, Lines, Seconds } from '../form.tsx';
import { providerPermissions } from '../../core/schema.ts';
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

type SettingsTab = 'configure' | 'appearance' | 'input' | 'output';

export function NodeFields({ draft, update, providers, defaultProvider = 'claude', library = false, allowTypeChange = false, idField, compact = false, runPanels }: {
  draft: LibraryEntry; update: (patch: Partial<LibraryEntry>) => void; providers: ProviderDef[];
  defaultProvider?: string; library?: boolean; allowTypeChange?: boolean; idField?: ReactNode; compact?: boolean; runPanels?: { input: ReactNode; output: ReactNode };
}) {
  const [tab, setTab] = useState<SettingsTab>('configure');
  const tabsId = useId();
  const { input: inputPanel, output: outputPanel } = runPanels ?? {};
  const tabs: SettingsTab[] = runPanels ? ['configure', 'appearance', 'input', 'output'] : ['configure', 'appearance'];
  const modelsId = useId();
  const config = (patch: Record<string, unknown>) => update({ config: { ...draft.config, ...patch } });
  const isAgent = isAgentType(draft.type);
  const runsProcess = isAgent || draft.type === 'script' || draft.type === 'code';
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  useEffect(() => { if (draft.type === 'subworkflow') orc.listWorkflows().then(setWorkflows).catch(() => {}); }, [draft.type]);
  const key = 'prompt';
  const provider = providers.find((p) => p.id === (draft.config.provider || defaultProvider));
  let configurationError = '';
  if (isAgent) {
    try { resolveProvider({ ...draft.config, prompt: '', args: draft.config.args ?? [], retries: draft.config.retries ?? 0 }, providers, defaultProvider); }
    catch (error) { configurationError = (error as Error).message; }
  }
  const effectivePermission = draft.config.permissionMode;
  const permissionOptions = provider ? providerPermissions(provider) : undefined;
  // A new type starts from its built-in library defaults.
  const changeType = (type: NodeType) => update({ type, config: structuredClone(BUILTIN_LIBRARY.find((e) => e.type === type && e.id !== 'tests')?.config ?? { prompt: '{{start}}\n\n{{input}}', output: '{{output}}', args: [], retries: 0 }) });
  const check = (id: string, checked: boolean, onChange: (checked: boolean) => void, label: ReactNode, title?: string) => <div title={title} className="flex items-center gap-2 text-sm">
    <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} /><Label htmlFor={id} className="font-normal">{label}</Label>
  </div>;
  return <>
    {!compact && <div className="mb-4 flex items-center gap-3 rounded-lg border bg-sidebar p-3">
      <span className={cn('node-icon size-10 rounded-lg', `c-${draft.color}`)}><Icon name={draft.icon} size={22} /></span>
      <div className="min-w-0"><div className="truncate text-sm font-semibold">{draft.name || 'Untitled node'}</div><div className="text-[11px] capitalize text-muted-foreground">{draft.type}{library ? ' · Node library' : ' · Workflow node'}</div></div>
    </div>}
    <Tabs value={tab} onValueChange={(value) => setTab(value as SettingsTab)} className="mb-4 w-full">
      <TabsList aria-label="Node settings" className="w-full">{tabs.map((item) => <TabsTrigger key={item} value={item} id={`${tabsId}-${item}`} data-node-tab={item} aria-controls={`${tabsId}-panel`}>{item === 'configure' ? 'Config' : item === 'appearance' ? 'Appearance' : item === 'input' ? 'Input' : 'Output'}</TabsTrigger>)}</TabsList>
    </Tabs>
    <section role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${tab}`} tabIndex={0} className="flex flex-col gap-4">
    {tab === 'input' ? inputPanel : tab === 'output' ? outputPanel : tab === 'appearance' ? <>
      <Field label="Icon"><IconPicker value={draft.icon} onChange={(icon) => update({ icon })} /></Field>
      <Field label="Color"><ColorPicker value={draft.color} onChange={(color) => update({ color })} /></Field>
    </> : <>
      <div className={cn('grid gap-3', allowTypeChange && 'sm:grid-cols-2')}><Field label="Node name"><Input value={draft.name} onChange={(e) => update({ name: e.target.value })} /></Field>
        {allowTypeChange && <Field label="Node type"><AppSelect ariaLabel="Node type" value={draft.type} onValueChange={(value) => changeType(value as NodeType)} options={(Object.keys(TYPE_LABEL) as NodeType[]).filter((t) => t !== 'start' && t !== 'end').map((t) => ({ value: t, label: TYPE_LABEL[t] }))} /></Field>}</div>
      {!library && (idField ?? <Field label="Node ID"><Input readOnly value={draft.id} /></Field>)}
      <Field label="Description"><Input value={draft.description} onChange={(e) => update({ description: e.target.value })} placeholder="What does this node do?" /></Field>
      {draft.type !== 'approval' && <SkillAttachments ids={draft.skillIds ?? []} type={draft.type} onChange={skillIds => update({ skillIds })} />}
      {draft.type === 'review' && <Alert className="notice info"><AlertDescription>The agent returns GOOD or BAD. Connect both exits; connect BAD back to an earlier step to create a bounded review loop.</AlertDescription></Alert>}
      {draft.type === 'end' && <Alert className="notice info"><AlertDescription>Completes this workflow path. Connect the final step to this node.</AlertDescription></Alert>}
      {draft.type === 'router' && <Alert className="notice info"><AlertDescription>The agent picks one route and exits through it. Describe in the prompt when to pick each route, and connect every exit.</AlertDescription></Alert>}
      {draft.type === 'vote' && <Alert className="notice info"><AlertDescription>Runs the prompt several times at once, then a judge call keeps the best answer. Use it for read-only work: parallel runs share the project folder.</AlertDescription></Alert>}
      {draft.type === 'foreach' && <Alert className="notice info"><AlertDescription>Splits its input into items (a JSON array, or one per line). The <b>each</b> exit runs once per item with <code>{'{{item}}'}</code> and <code>{'{{index}}'}</code>; connect the last step of that branch back here. <b>done</b> runs after the last item, with every result as its output.</AlertDescription></Alert>}
      {draft.type === 'loop' && <Alert className="notice info"><AlertDescription>Runs the <b>body</b> branch the set number of times and passes the previous round’s result into the next. Connect the branch’s last step back here; <b>done</b> runs once after the last round with that result.</AlertDescription></Alert>}
      {draft.type === 'parallel' && <Alert className="notice info"><AlertDescription>Passes its input on. The nodes connected to it run at the same time; join them with a Merge.</AlertDescription></Alert>}
      {draft.type === 'merge' && <Alert className="notice info"><AlertDescription>Waits for every incoming branch and passes on their outputs, each under its node’s name.</AlertDescription></Alert>}
      {draft.type === 'approval' && <Alert className="notice info"><AlertDescription>The run pauses and opens an approval window with this text in full. Approve passes your response on; Reject sends it back as feedback. Loop the reject exit to have the work redone.</AlertDescription></Alert>}
      {draft.type === 'router' && <Field label="Routes · one per line" hint="Letters, digits, _ and -. Each becomes an exit."><Lines value={draft.config.routes ?? []} onChange={(routes) => config({ routes })} /></Field>}
      {draft.type === 'vote' && <Field label="Answers"><Input type="number" min={2} max={5} value={draft.config.count ?? 3} onChange={(e) => config({ count: Number(e.target.value) })} /></Field>}
      {draft.type === 'start' && <>
        <Field label="Task prompt" help={<>Start holds the task text and passes it on as <code>{'{{start}}'}</code> — no AI runs here. Use <code>{'{{ask:Question}}'}</code> to collect an answer when a run starts; <code>{'{{ask[askName]:Question}}'}</code> saves it for every node as <code>{'{{vars.askName}}'}</code>. Its provider is the default for agents on “Same as Start”.</>}>
          <Textarea className="prompt" rows={10} spellCheck={false} value={draft.config.text ?? ''} onChange={(e) => config({ text: e.target.value })} />
        </Field>
        <div className="-mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground"><span>Insert</span>{['{{ask:Task}}', '{{ask[task]:Task}}', '{{project.cwd}}'].map((token) => <Button key={token} variant="outline" size="xs" onClick={() => config({ text: (draft.config.text ?? '') + token })}>{token}</Button>)}</div>
        <Field label="Provider · default for agents on “Same as Start”"><AppSelect ariaLabel="Provider" value={draft.config.provider ?? ''} onValueChange={(value) => config({ provider: value || undefined, permissionMode: undefined })} options={[
          { value: '', label: 'Default (Claude Code)' },
          ...(draft.config.provider && !providers.some((p) => p.id === draft.config.provider && p.enabled !== false)
            ? [{ value: draft.config.provider, label: `${providers.find((p) => p.id === draft.config.provider)?.name ?? draft.config.provider} (${providers.some((p) => p.id === draft.config.provider) ? 'disabled' : 'missing'})`, disabled: true }]
            : []),
          ...providers.filter(p => p.enabled !== false).map((p) => ({ value: p.id, label: p.name })),
        ]} /></Field>
      </>}
      {isAgent && <>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Provider"><AppSelect ariaLabel="Provider" value={draft.config.provider ?? ''} onValueChange={(value) => config({ provider: value || undefined, model: undefined, permissionMode: undefined })} options={[
          { value: '', label: 'Same as Start' },
          ...(draft.config.provider && !providers.some((p) => p.id === draft.config.provider && p.enabled !== false)
            ? [{ value: draft.config.provider, label: `${providers.find((p) => p.id === draft.config.provider)?.name ?? draft.config.provider} (${providers.some((p) => p.id === draft.config.provider) ? 'disabled' : 'missing'})`, disabled: true }]
            : []),
          ...providers.filter(p => p.enabled !== false).map((p) => ({ value: p.id, label: p.name })),
        ]} /></Field>
        <Field label="Model"><div className="model-field flex"><Input aria-label="Model" value={draft.config.model ?? ''} list={modelsId} placeholder={provider?.models[0] || 'Provider default'} onChange={(e) => config({ model: e.target.value || undefined })} /><datalist id={modelsId}>{provider?.models.map((m) => <option key={m}>{m}</option>)}</datalist></div></Field></div>
        <Field label="Thinking"><AppSelect ariaLabel="Thinking" value={draft.config.effort ?? ''} onValueChange={(value) => config({ effort: value || undefined })} options={[
          { value: '', label: 'Default' },
          ...(draft.config.effort && !provider?.efforts.includes(draft.config.effort) ? [{ value: draft.config.effort, label: draft.config.effort }] : []),
          ...(provider?.efforts ?? []).map((e) => ({ value: e, label: e })),
        ]} /></Field>
        {configurationError && <Alert variant="destructive" className="notice error" role="alert"><AlertDescription>{configurationError}</AlertDescription></Alert>}
        {provider?.kind === 'codex' && <CodexSettingsRepair args={draft.config.args ?? []} permissionMode={draft.config.permissionMode} onRepair={config} />}
        <Field label="Prompt" help={<>Use <code>{'{{start}}'}</code> for the task, <code>{'{{input}}'}</code> for the previous step, <code>{'{{nodes.<id>.output}}'}</code> for any node (a node naming itself reads its previous loop pass; one that has not run yet reads as empty), <code>{'{{ask:Question}}'}</code> for a run input, or <code>{'{{vars.askName}}'}</code> for an answer saved by <code>{'{{ask[askName]:Question}}'}</code>.</>}>
          <Textarea className="prompt" rows={14} spellCheck={false} value={draft.config[key] ?? ''} onChange={(e) => config({ [key]: e.target.value })} />
        </Field>
        <div className="-mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground"><span>Insert</span>{['{{start}}', '{{input}}', '{{ask:Task}}', '{{ask[task]:Task}}', '{{vars.name}}', '{{item}}', '{{project.cwd}}', '{{loop.feedback}}', '{{nodes.<id>.output}}'].map((token) => <Button key={token} variant="outline" size="xs" onClick={() => config({ [key]: (draft.config[key] ?? '') + token })}>{token}</Button>)}</div>
        <Collapsible><CollapsibleTrigger asChild><Button variant="outline" size="xs" className="group flex w-full items-center justify-between text-left">Output<Icon name="chevron-down" size={13} className="text-muted-foreground transition-transform group-data-[state=open]:rotate-180" /></Button></CollapsibleTrigger><CollapsibleContent>
          <div className="space-y-3 pt-2">
            <Field label="Output" help={<><code>{'{{output}}'}</code> is the agent's reply. Text around it (and any other reference) is added to what the next step receives. Empty passes the reply unchanged.</>}>
              <Textarea className="prompt" rows={6} spellCheck={false} value={draft.config.output ?? ''} placeholder="{{output}}" onChange={(e) => config({ output: e.target.value || undefined })} />
            </Field>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground"><span>Insert</span>{['{{output}}', '{{start}}', '{{input}}', '{{nodes.<id>.output}}'].map((token) => <Button key={token} variant="outline" size="xs" onClick={() => config({ output: (draft.config.output ?? '') + token })}>{token}</Button>)}</div>
          </div>
        </CollapsibleContent></Collapsible>
        {draft.type !== 'vote' && <Collapsible><CollapsibleTrigger asChild><Button variant="outline" size="xs" className="group flex w-full items-center justify-between text-left">Session reuse<Icon name="chevron-down" size={13} className="text-muted-foreground transition-transform group-data-[state=open]:rotate-180" /></Button></CollapsibleTrigger><CollapsibleContent>
          <div className="space-y-3 pt-2">
            {check('reuse-session', !!draft.config.reuseSession, (checked) => config({ reuseSession: checked }), ' Continue one provider session across loop rounds', 'Later rounds send the continuation prompt instead of the full prompt and attached skills, and keep the project context the agent already loaded. The provider stores the conversation on disk.')}
            {draft.config.reuseSession && <>
              <Field label="Continuation prompt" hint={<>Sent on later rounds instead of the prompt and skills. Usually <code>{'{{input}}'}</code> plus a short reminder.</>}>
                <Textarea className="prompt" rows={6} spellCheck={false} value={draft.config.resumePrompt ?? ''} placeholder="Empty: send the full prompt again (the session still keeps the loaded project context)." onChange={(e) => config({ resumePrompt: e.target.value || undefined })} />
              </Field>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground"><span>Insert</span>{['{{input}}', '{{loop.feedback}}', '{{start}}', '{{item}}'].map((token) => <Button key={token} variant="outline" size="xs" onClick={() => config({ resumePrompt: (draft.config.resumePrompt ?? '') + token })}>{token}</Button>)}</div>
              <Field label="Rounds per session" hint="After this many rounds the node starts a fresh session, so the conversation cannot grow without bound.">
                <Input type="number" min={2} max={20} value={draft.config.maxSessionRounds ?? 5} onChange={(e) => config({ maxSessionRounds: Math.min(20, Math.max(2, Number(e.target.value) || 2)) })} />
              </Field>
            </>}
          </div>
        </CollapsibleContent></Collapsible>}
        {library && (draft.type === 'review' || draft.type === 'router' || draft.type === 'vote') && <Collapsible className="advanced rounded-lg border px-3"><CollapsibleTrigger className="advanced-summary group flex w-full items-center justify-between py-2.5 text-left text-sm font-medium">Routing prompt<Icon name="chevron-down" size={15} className="text-muted-foreground transition-transform group-data-[state=open]:rotate-180" /></CollapsibleTrigger><CollapsibleContent>
          <Alert className="notice warn" role="note"><AlertDescription>Advanced. This text tells the agent how to answer so Orc can pick the exit ({draft.type === 'review' ? 'a final "VERDICT: GOOD" or "VERDICT: BAD" line' : draft.type === 'router' ? 'a final "ROUTE: <name>" line' : 'a final "BEST: <number>" line'}). Changing that format can break this node.</AlertDescription></Alert>
          <Field label="Routing prompt" hint={draft.type === 'router' ? '{{routes}} becomes the route names.' : draft.type === 'vote' ? '{{request}} is the prompt, {{answers}} the numbered answers, {{count}} how many.' : 'Appended after the prompt.'}>
            <Textarea className="prompt" rows={6} spellCheck={false} value={draft.config.routingPrompt ?? ''} placeholder="Empty: the built-in default" onChange={(e) => config({ routingPrompt: e.target.value || undefined })} />
          </Field>
        </CollapsibleContent></Collapsible>}
        <Collapsible><CollapsibleTrigger asChild><Button variant="outline" size="xs" className="group flex w-full items-center justify-between text-left">Prompt prefix &amp; suffix<Icon name="chevron-down" size={13} className="text-muted-foreground transition-transform group-data-[state=open]:rotate-180" /></Button></CollapsibleTrigger><CollapsibleContent>
          <div className="space-y-3 pt-2">
            <Field label="Prefix prompt"><Textarea rows={4} value={draft.config.promptPrefix ?? ''} onChange={(e) => config({ promptPrefix: e.target.value || undefined })} /></Field>
            <Field label="Suffix prompt"><Textarea rows={4} value={draft.config.promptSuffix ?? ''} onChange={(e) => config({ promptSuffix: e.target.value || undefined })} /></Field>
          </div>
        </CollapsibleContent></Collapsible>
      </>}
      {draft.type === 'code' && <>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Language"><AppSelect ariaLabel="Language" value={draft.config.language} onValueChange={(value) => config({ language: value })} options={CodeLanguages.map((l) => ({ value: l, label: l === 'node' ? 'Node.js' : l === 'python' ? 'Python' : 'Bash' }))} /></Field>
          <Field label="Interpreter"><Input value={draft.config.command ?? ''} placeholder={draft.config.language === 'python' ? 'python3' : draft.config.language} onChange={(e) => config({ command: e.target.value || undefined })} /></Field></div>
        <Field label="Code" hint="Runs in the project folder. The previous step arrives on stdin and in ORC_INPUT; also ORC_START, ORC_ITEM, ORC_INDEX, ORC_FEEDBACK, ORC_PROJECT. Printed output becomes {{input}} for the next step.">
          <Textarea className="prompt code" rows={16} spellCheck={false} value={draft.config.code ?? ''} onChange={(e) => config({ code: e.target.value })} />
        </Field>
      </>}
      {(draft.type === 'script' || draft.type === 'code') && <>
        {draft.type === 'script' && <Field label="Executable"><Input value={draft.config.command ?? ''} placeholder="npm" onChange={(e) => config({ command: e.target.value })} /></Field>}
        <Field label="Arguments · one per line"><Lines value={draft.config.args ?? []} onChange={(args) => config({ args })} /></Field>
        <Field label="Environment · KEY=value"><KV value={draft.config.env ?? {}} onChange={(env) => config({ env })} /></Field>
        {check('inherit-env', !!draft.config.inheritEnv, (checked) => config({ inheritEnv: checked }), ' Inherit app environment')}
        {check('branch-exit', !!draft.config.branch, (checked) => config({ branch: checked }), ' Branch on exit code (pass / fail exits instead of failing the run)')}
      </>}
      {draft.type === 'condition' && <>
        <Field label="Value" hint="What to test. Usually {{input}}."><Input value={draft.config.value ?? ''} onChange={(e) => config({ value: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Match"><AppSelect ariaLabel="Match" value={draft.config.match ?? 'contains'} onValueChange={(value) => config({ match: value })} options={[{ value: 'contains', label: 'Contains' }, { value: 'equals', label: 'Equals' }, { value: 'regex', label: 'Regular expression' }]} /></Field>
          <Field label="Pattern"><Input value={draft.config.pattern ?? ''} onChange={(e) => config({ pattern: e.target.value })} /></Field></div>
        {check('ignore-case', draft.config.ignoreCase ?? true, (checked) => config({ ignoreCase: checked }), ' Ignore case')}
      </>}
      {draft.type === 'foreach' && <>
        <Field label="Items" hint="Usually {{input}}: the previous step's list."><Input value={draft.config.items ?? ''} onChange={(e) => config({ items: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Split on" hint="Empty: JSON array or lines."><Input value={draft.config.separator ?? ''} placeholder="---" onChange={(e) => config({ separator: e.target.value || undefined })} /></Field>
          <Field label="Maximum items"><Input type="number" min={1} max={100} value={draft.config.maxItems ?? 20} onChange={(e) => config({ maxItems: Number(e.target.value) })} /></Field></div>
      </>}
      {draft.type === 'loop' && <Field label="Rounds" hint="How many times the body runs."><Input type="number" min={1} max={50} value={draft.config.maxCycles ?? 3} onChange={(e) => config({ maxCycles: Number(e.target.value) })} /></Field>}
      {draft.type === 'approval' && <Field label="Dialog text" hint="Usually {{input}}: the work to read and approve. It is shown in full in the approval window. The response field there also accepts {{input}} and {{nodes.<id>.output}}."><Textarea rows={3} value={draft.config.message ?? ''} onChange={(e) => config({ message: e.target.value })} /></Field>}
      {draft.type === 'subworkflow' && <>
        <Field label="Workflow"><AppSelect ariaLabel="Workflow" value={draft.config.workflowId ?? ''} onValueChange={(value) => config({ workflowId: value })} options={[
          { value: '', label: 'Choose a saved workflow…' },
          ...(draft.config.workflowId && !workflows.some((w) => w.id === draft.config.workflowId) ? [{ value: draft.config.workflowId, label: draft.config.workflowId }] : []),
          ...workflows.map((w) => ({ value: w.id, label: w.name })),
        ]} /></Field>
        <Field label="Input" hint="Answers every {{ask}} question in that workflow."><Input value={draft.config.input ?? ''} onChange={(e) => config({ input: e.target.value })} /></Field>
      </>}
      {draft.type === 'text' && <>
        <Alert className="notice info"><AlertDescription>Builds text from <code>{'{{…}}'}</code> references without calling an agent, e.g. to combine earlier outputs into one input.</AlertDescription></Alert>
        <Field label="Template" hint="{{input}}, {{start}}, {{nodes.<id>.output}}, {{ask:Question}}, {{ask[name]:Question}}, {{vars.name}}…"><Textarea className="prompt" rows={10} spellCheck={false} value={draft.config.template ?? ''} onChange={(e) => config({ template: e.target.value })} /></Field>
        <div className="-mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground"><span>Insert</span>{['{{input}}', '{{start}}', '{{ask[name]:Question}}', '{{vars.name}}', '{{item}}', '{{project.cwd}}', '{{loop.feedback}}', '{{nodes.<id>.output}}'].map((token) => <Button key={token} variant="outline" size="xs" onClick={() => config({ template: (draft.config.template ?? '') + token })}>{token}</Button>)}</div>
      </>}
      {draft.type === 'notify' && <>
        <Alert className="notice info"><AlertDescription>Sends a desktop notification and/or posts to a webhook, then passes its input on. Waiting approvals notify you automatically.</AlertDescription></Alert>
        <Field label="Title"><Input value={draft.config.title ?? ''} onChange={(e) => config({ title: e.target.value })} /></Field>
        <Field label="Message"><Textarea rows={4} value={draft.config.message ?? ''} onChange={(e) => config({ message: e.target.value })} /></Field>
        {check('desktop-notification', draft.config.desktop ?? true, (checked) => config({ desktop: checked }), ' Desktop notification')}
        <Field label="Webhook" hint={'Posts {"text": …} (works with Slack incoming webhooks). Use $ENV_VAR to keep the URL out of the workflow file.'}><Input value={draft.config.webhook ?? ''} placeholder="$SLACK_WEBHOOK_URL" onChange={(e) => config({ webhook: e.target.value || undefined })} /></Field>
      </>}
      {runsProcess && <Collapsible defaultOpen={provider?.kind === 'custom'}><CollapsibleTrigger asChild><Button variant="outline" size="xs" className="group flex w-full items-center justify-between text-left">Execution settings<Icon name="chevron-down" size={13} className="text-muted-foreground transition-transform group-data-[state=open]:rotate-180" /></Button></CollapsibleTrigger><CollapsibleContent>
        <div className="space-y-3 pt-2">
        {isAgent && <>
          <Field label="Executable override"><Input value={draft.config.command ?? ''} placeholder={provider?.command || (provider?.kind === 'custom' ? '/path/to/agent' : provider?.kind)} onChange={(e) => config({ command: e.target.value || undefined })} /></Field>
          {!!permissionOptions?.options.length && <Field label={permissionOptions.label}><AppSelect ariaLabel={permissionOptions.label} value={effectivePermission ?? ''} onValueChange={(value) => config({ permissionMode: value || undefined })} options={[
            { value: '', label: 'Provider default' },
            ...(effectivePermission && !permissionOptions.options.some(([v]) => v === effectivePermission) ? [{ value: effectivePermission, label: `${effectivePermission} (verify for this provider)` }] : []),
            ...permissionOptions.options.map(([v, label]) => ({ value: v, label })),
          ]} /></Field>}
          <Field label="CLI arguments · one per line" hint={provider?.kind === 'custom' ? 'Replaces the provider’s CLI arguments when set.' : undefined}><Lines value={draft.config.args ?? []} onChange={(args) => config({ args })} /></Field>
        </>}
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Timeout · seconds"><Seconds value={draft.config.timeoutMs} onChange={(timeoutMs) => config({ timeoutMs })} /></Field>
          <Field label="Retries"><Input type="number" min={0} max={5} value={draft.config.retries ?? 0} onChange={(e) => config({ retries: Number(e.target.value) })} /></Field></div>
        </div>
      </CollapsibleContent></Collapsible>}
      {draft.type !== 'end' && check('error-exit', !!draft.config.errorExit, (checked) => config({ errorExit: checked || undefined }), ' On failure, take the error exit instead of stopping the run', 'The node shows as failed, and the run continues through its error exit (bottom handle). {{input}} downstream holds the error.')}
    </>}
    </section>
  </>;
}
