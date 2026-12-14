import { useContext, useState } from 'react';
import { isAgentType, type NodeType } from '../../../core/schema.ts';
import { Field } from '../../form.tsx';
import { Icon } from '../Icon.tsx';
import { SkillsContext } from './SkillsContext.tsx';
import { skillCommandFilter } from '../../utils/skill-filter.ts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export function SkillAttachments({ ids, type, onChange }: { ids: string[]; type: NodeType; onChange: (ids: string[]) => void }) {
  const { skills, onEdit } = useContext(SkillsContext);
  const [pickerOpen, setPickerOpen] = useState(false);
  const referenceOnly = !isAgentType(type); // AI-ness comes from the node type, no separate flag
  const available = skills.filter((skill) => !ids.includes(skill.id));
  const move = (index: number, delta: number) => {
    const next = [...ids];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };
  const attach = (skillId: string) => { onChange([...ids, skillId]); setPickerOpen(false); };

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
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger
            aria-label="Attach skill"
            data-testid="attach-skill-trigger"
            disabled={referenceOnly}
            className="flex w-full items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
          >
            <span className="truncate text-muted-foreground">Choose a skill…</span>
            <Icon name="chevron-down" size={16} className="opacity-50" />
          </PopoverTrigger>
          <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-52 p-0" data-testid="attach-skill-picker">
            <Command filter={(value, search) => skillCommandFilter(available, value, search)}>
              <CommandInput placeholder="Search skills…" aria-label="Search skills" />
              <CommandList>
                <CommandEmpty>{available.length ? 'No matching skills.' : 'All skills are already attached.'}</CommandEmpty>
                <CommandGroup>
                  {available.map((skill) => (
                    <CommandItem key={skill.id} value={skill.id} data-skill-id={skill.id} data-testid="attach-skill-option" title={skill.description} onSelect={() => attach(skill.id)}>
                      <Icon name={skill.icon} size={14} />
                      <span className="truncate">{skill.name}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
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
