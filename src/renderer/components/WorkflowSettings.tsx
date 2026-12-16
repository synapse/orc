import { useId, useState } from 'react';
import { ExecutionSettings } from './ExecutionSettings.tsx';
import { RunPerformance } from './RunPerformance.tsx';
import { type ProviderDef, Workflow } from '../../core/schema.ts';
import { AppSelect, Field } from '../form.tsx';
import { Icon } from './Icon.tsx';
import { Modal } from './Modal.tsx';
import { ScheduleSettingsTab } from './automations/ScheduleSettingsTab.tsx';
import type { Meta } from './workflow-model.ts';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

interface WorkflowSettingsProps {
  meta: Meta;
  workflow: Workflow | null;
  projectId?: string;
  providers: ProviderDef[];
  onClose: () => void;
  onSave: (meta: Meta) => void;
  onRemove: () => void;
  onDuplicate: (meta: Meta) => void;
  onExport: (meta: Meta) => void;
  onSaveTemplate: (meta: Meta) => void;
}

export function WorkflowSettings({ meta, workflow, projectId, providers, onClose, onSave, onRemove, onDuplicate, onExport, onSaveTemplate }: WorkflowSettingsProps) {
  const [draft, setDraft] = useState(() => structuredClone(meta));
  const [tab, setTab] = useState<'general' | 'provider' | 'schedule' | 'execution' | 'history'>('general');
  const modelsId = useId();
  const settings = draft.settings;
  const validation = Workflow.shape.settings.safeParse(settings);
  const provider = providers.find((item) => item.id === settings.provider);
  const enabled = providers.filter((item) => item.enabled !== false);
  const updateSettings = (patch: Partial<Meta['settings']>) => setDraft({ ...draft, settings: { ...settings, ...patch } });

  return (
    <Modal
      title="Workflow settings"
      onClose={onClose}
      footer={(
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label="More workflow actions" title="More workflow actions"><Icon name="more-vertical" size={16} /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuItem onClick={() => onDuplicate(draft)}><Icon name="copy" size={15} /> Duplicate in project</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onSaveTemplate(draft)}><Icon name="layers" size={15} /> Save to workflow library</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onExport(draft)}><Icon name="upload" size={15} /> Export workflow</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onRemove}><Icon name="trash-2" size={14} /> Remove</Button>
          <span className="flex-1" />
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={!draft.name.trim() || !validation.success} onClick={() => onSave({ ...draft, name: draft.name.trim() })}>Save changes</Button>
        </>
      )}
    >
      <Tabs value={tab} onValueChange={(value) => setTab(value as 'general' | 'provider' | 'schedule' | 'execution' | 'history')} className="mb-4 w-full">
        <TabsList aria-label="Workflow settings sections" className="flex w-full overflow-x-auto">
          <TabsTrigger value="general" data-workflow-tab="general">General</TabsTrigger>
          <TabsTrigger value="provider" data-workflow-tab="provider">Provider</TabsTrigger>
          <TabsTrigger value="schedule" data-workflow-tab="schedule">Schedule</TabsTrigger>
          <TabsTrigger value="execution" data-workflow-tab="execution">Execution</TabsTrigger>
          <TabsTrigger value="history" data-workflow-tab="history">Performance</TabsTrigger>
        </TabsList>
      </Tabs>
      {!validation.success && <p role="alert" className="mb-3 text-xs text-destructive">{validation.error.issues[0].path.join(' · ')} · {validation.error.issues[0].message}</p>}
      {tab === 'execution' && <ExecutionSettings workflow={workflow} value={settings.execution ?? {}} onChange={execution=>updateSettings({execution})}/>}
      {tab === 'history' && <RunPerformance workflowId={meta.id}/>}
      {tab === 'general' && <div className="space-y-4">
        <Field label="Workflow name"><Input aria-label="Workflow name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
        <Field label="Description">
          <Textarea rows={3} value={draft.description ?? ''} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
        </Field>
        <Field label="Default node timeout · seconds">
          <Input
            aria-label="Default node timeout seconds"
            type="number"
            min={1}
            value={settings.defaultTimeoutMs / 1000}
            onChange={(event) => updateSettings({ defaultTimeoutMs: Math.max(1, Number(event.target.value)) * 1000 })}
          />
        </Field>
      </div>}
      {tab === 'provider' && <div className="space-y-4">
        <Field label="Default provider" hint="Used by agent nodes set to Workflow default.">
          <AppSelect ariaLabel="Default provider" value={settings.provider ?? ''} onValueChange={(value) => updateSettings({ provider: value || undefined, model: undefined, effort: undefined })} options={[
            { value: '', label: enabled.length ? 'Automatic (first enabled provider)' : 'No provider enabled' },
            ...(settings.provider && !provider ? [{ value: settings.provider, label: `${settings.provider} (missing)` }] : []),
            ...enabled.map((item) => ({ value: item.id, label: item.name })),
          ]} />
        </Field>
        <Field label="Default model" hint="Empty uses the provider's first model, then its CLI default.">
          <Input aria-label="Default model" value={settings.model ?? ''} list={modelsId} placeholder={provider?.models[0] || 'Provider default'} onChange={(event) => updateSettings({ model: event.target.value || undefined })} />
          <datalist id={modelsId}>{provider?.models.map((model) => <option key={model}>{model}</option>)}</datalist>
        </Field>
        <Field label="Default thinking" hint="Empty leaves the choice to the provider CLI.">
          <AppSelect ariaLabel="Default thinking" value={settings.effort ?? ''} onValueChange={(value) => updateSettings({ effort: value || undefined })} options={[
            { value: '', label: 'Provider default' },
            ...(settings.effort && !provider?.efforts.includes(settings.effort) ? [{ value: settings.effort, label: settings.effort }] : []),
            ...(provider?.efforts ?? []).map((effort) => ({ value: effort, label: effort })),
          ]} />
        </Field>
      </div>}
      {tab === 'schedule' && <ScheduleSettingsTab workflow={workflow} projectId={projectId} />}
    </Modal>
  );
}
