import type { SkillDefinition } from '../../core/schema.ts';

/**
 * Pure matcher for the skill combobox filter: a skill matches when the trimmed,
 * lowercased query appears in its name or description. An empty query matches
 * everything so the list opens unfiltered.
 */
export function skillMatchesQuery(
  skill: Pick<SkillDefinition, 'name' | 'description'>,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  // Match each field separately: concatenating would coerce a missing
  // description to the literal string "undefined" and let a query match
  // across the name/description boundary.
  return skill.name.toLowerCase().includes(q) || (skill.description ?? '').toLowerCase().includes(q);
}

/** cmdk filter adapter: 1 when the skill behind `value` matches `search`, 0 otherwise. */
export function skillCommandFilter(
  skills: Pick<SkillDefinition, 'id' | 'name' | 'description'>[],
  value: string,
  search: string,
): number {
  const skill = skills.find((item) => item.id === value);
  return skill && skillMatchesQuery(skill, search) ? 1 : 0;
}