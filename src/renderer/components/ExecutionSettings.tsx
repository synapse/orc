import type { Workflow } from '../../core/schema.ts';
import { Field } from '../form.tsx';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

type Options = NonNullable<Workflow['settings']['execution']>;
interface Props {
  workflow: Workflow | null;
  value: Options;
  onChange: (value: Options) => void;
}

export function ExecutionSettings({workflow,value,onChange}:Props) {
  const update = (patch:Partial<Options>)=>onChange({...value,...patch});
  const number = (key:'reserveTokens'|'maxTokens'|'maxUsd'|'usdPerMillion'|'contextChars'|'repeatLimit'|'shortTaskChars',label:string,min=1) =>
    <Field label={label}><Input type="number" min={min} step={min<1?'any':1} aria-label={label} value={value[key] ?? ''}
      placeholder="Off" onChange={e=>update({[key]:e.target.value ? Number(e.target.value) : undefined})}/></Field>;
  const files = (key:'requiredFiles'|'verifyFiles',label:string)=>
    <Field label={label} hint="One project-relative path per line."><Textarea aria-label={label} rows={2} defaultValue={value[key]?.join('\n')}
      onChange={e=>update({[key]:e.target.value.split('\n').map(v=>v.trim()).filter(Boolean)})}/></Field>;
  const toggle = (key:'lightAgents'|'optionalAgents'|'verifyNodes',id:string,label:string)=>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={value[key]?.includes(id) ?? false}
      onChange={e=>update({[key]:e.target.checked ? [...(value[key] ?? []),id] : value[key]?.filter(v=>v!==id)})}/>{label}</label>;
  return <section className="space-y-4" data-testid="execution-settings">
    <p className="text-xs text-muted-foreground">Optional controls apply to the next run or retry. Blank limits are off.</p>
    <label className="flex gap-2"><input data-testid="isolate-worktree" type="checkbox" checked={!!value.isolate} onChange={e=>update({isolate:e.target.checked})}/>Run in a separate Git worktree. Requires a clean repository root. Changes stay in the worktree.</label>
    <label className="flex gap-2"><input type="checkbox" checked={!!value.checkTools} onChange={e=>update({checkTools:e.target.checked})}/>Check provider and command availability before starting</label>
    <label className="flex gap-2"><input type="checkbox" checked={!!value.requireTests} onChange={e=>update({requireTests:e.target.checked})}/>Require an existing test runner</label>
    {files('requiredFiles','Required inputs')}
    <h3 className="font-semibold">Limits</h3>
    <div className="grid grid-cols-2 gap-3">
      {number('reserveTokens','Token headroom per call')}
      {number('maxTokens','Token limit')}{number('maxUsd','Cost limit in USD',0.0001)}
      {number('usdPerMillion','Fallback USD per million tokens',0.0001)}{number('repeatLimit','Identical failures',2)}
      {number('contextChars','Characters per context value',128)}
    </div>
    <label className="flex gap-2"><input data-testid="strict-budget" type="checkbox" checked={!!value.strictBudget} onChange={e=>update({strictBudget:e.target.checked})}/>Require provider spending cap (Claude CLI with a USD limit only). Unsupported calls will stop before launch.</label>
    <p className="text-xs text-muted-foreground">Usage is checked between calls. In-flight work can exceed limits. Without reported cost or a fallback rate, a cost limit stops the run. Context limits shorten the middle of plain upstream text in agent prompts.</p>
    <h3 className="font-semibold">Routing and handoffs</h3>
    <Field label="Lightweight model" hint="Used on default-provider routers and selected short tasks. Explicit node models take precedence."><Input value={value.lightModel ?? ''} onChange={e=>update({lightModel:e.target.value || undefined})}/></Field>
    {number('shortTaskChars','Short task maximum characters')}
    {workflow?.nodes.map(n=>n.type==='agent' && <details className="rounded-md border p-3" key={n.id}>
      <summary className="cursor-pointer">{n.name || n.id}</summary>
      <div className="mt-3 space-y-3">
        {toggle('lightAgents',n.id,'Use lightweight model for short tasks')}
        {['plan','read-only'].includes(n.config.permissionMode ?? '') && !Object.keys(n.config.outputPorts ?? {}).length &&
          toggle('optionalAgents',n.id,'Optional step · pass input unchanged on short tasks without required fields')}
        <Field label="Required JSON fields" hint="Comma-separated names. A missing or blank field fails the step. Read fields with {{nodes.ID.outputs.field}}.">
          <Input defaultValue={value.handoffs?.[n.id]?.join(', ')} onChange={e=>{
            const keys = [...new Set(e.target.value.split(',').map(k=>k.trim()).filter(Boolean))];
            const handoffs = {...value.handoffs};
            if (keys.length) handoffs[n.id]=keys; else delete handoffs[n.id];
            update({handoffs});
          }}/>
        </Field>
      </div>
    </details>)}
    <h3 className="font-semibold">Required before success</h3>
    {files('verifyFiles','Nonempty output files')}
    <label className="flex gap-2"><input type="checkbox" checked={!!value.requireChanges} onChange={e=>update({requireChanges:e.target.checked})}/>Require new or changed contents for every listed output</label>
    {workflow?.nodes.map(n=>['code','script','validate','assert','quality-gate'].includes(n.type) &&
      <div key={n.id}>{toggle('verifyNodes',n.id,'Require successful check · '+(n.name || n.id))}</div>)}
  </section>;
}
