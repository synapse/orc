import { createContext } from 'react';
import type { SkillDefinition } from '../../../core/schema.ts';

export const SKILL_DRAG = 'application/orc-skill';

export const SkillsContext = createContext<{
  skills: SkillDefinition[];
  onAttach: (nodeId: string, skillId: string) => void;
  onEdit: (skill: SkillDefinition) => void;
}>({ skills: [], onAttach: () => {}, onEdit: () => {} });

export const newSkill = (): SkillDefinition => ({
  id: `skill-${crypto.randomUUID()}`,
  name: 'Untitled skill',
  description: '',
  instructions: '',
  icon: 'book-open',
  color: 'teal',
  builtin: false,
});
