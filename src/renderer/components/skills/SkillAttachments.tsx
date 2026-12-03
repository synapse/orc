import { useContext } from 'react';
import { isAgentType, type NodeType } from '../../../core/schema.ts';
import { Field } from '../../form.tsx';
import { Icon } from '../Icon.tsx';
import { SkillsContext } from './SkillsContext.tsx';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export function SkillAttachments({ ids, type, onChange }: { ids: string[]; type: NodeType; onChange: (ids: string[]) => void }) {
  const { skills, onEdit } = useContext(SkillsContext);
  const referenceOnly = !isAgentType(type); // AI-ness comes from the node type, no separate flag
  const move = (index: number, delta: number) => {
    const next = [...ids];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };

  return (
    <section className="skill-attachments rounded-lg border p-3" aria-label="Attached skills" data-testid="skill-attachments">
      <div className="library-section-title mb-1.5 flex items-center justify-between px-1 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground"><span>ATTACHED SKILLS</span><span className="tabular-nums">{ids.length}</span></div>
      <p className="field-hint text-[11px] leading-relaxed text-muted-foreground">{referenceOnly ? 'Reference only. This node does not run an agent.' : 'Applied together in this order. Editing a skill updates every attachment for future runs.'}</p>
      <ul className="attached-skill-list my-2 space-y-0.5" data-testid="attached-skill-list">
        {ids.map((id, index) => {
          const skill = skills.find((item) => item.id === id);
          return (
            <li key={id} className="flex items-center gap-0.5 py-0.5">
              <Button variant="ghost" size="sm" className={cn('attached-skill-name h-auto min-w-0 flex-1 justify-start gap-1.5 rounded-md px-1 py-1 text-left text-[11px]', !skill && 'text-destructive')} data-testid="attached-skill-name" disabled={!skill} onClick={() => skill && onEdit(skill)} title={skill?.description}>
                <Icon name={skill?.icon ?? 'circle-alert'} size={13} />{skill?.name ?? `${id} (missing)`}
              </Button>
              <Button variant="ghost" size="icon-xs" className="size-6" aria-label={`Move ${skill?.name ?? id} earlier`} disabled={!index} onClick={() => move(index, -1)}>↑</Button>
              <Button variant="ghost" size="icon-xs" className="size-6" aria-label={`Move ${skill?.name ?? id} later`} disabled={index === ids.length - 1} onClick={() => move(index, 1)}>↓</Button>
              <Button variant="ghost" size="icon-xs" className="size-6" aria-label={`Detach ${skill?.name ?? id}`} onClick={() => onChange(ids.filter((skillId) => skillId !== id))}><Icon name="x" size={12} /></Button>
            </li>
          );
        })}
      </ul>
      <Field label="Attach skill">
        <Select value="" disabled={referenceOnly} onValueChange={(value) => { if (value) onChange([...ids, value]); }}>
          <SelectTrigger aria-label="Attach skill" className="w-full"><SelectValue placeholder="Choose a skill…" /></SelectTrigger>
          <SelectContent>
            {skills.filter((skill) => !ids.includes(skill.id)).map((skill) => <SelectItem key={skill.id} value={skill.id}>{skill.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      {!ids.length && !referenceOnly && <p className="field-hint text-[11px] leading-relaxed text-muted-foreground">Drag skills from the Skills library onto this node, or choose one above.</p>}
      {ids.some((id) => !skills.some((skill) => skill.id === id)) && (
        <Alert variant={referenceOnly ? 'default' : 'destructive'} className="mt-3">
          <AlertDescription>{referenceOnly ? 'A reference skill is missing.' : 'Remove or replace missing skills before running this node.'}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
