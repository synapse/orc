import { LibraryEntry } from './library.ts';

export interface AgentDraft {
  name: string;
  purpose: string;
  /** A prompt the user already wrote: it is kept verbatim, and only the node's wiring is drafted. */
  prompt?: string;
  type?: 'agent' | 'review';
  icon?: string;
  color?: LibraryEntry['color'];
  /** Ids already in the library: a draft never reuses one, or it would edit that entry instead of adding a node. */
  taken?: string[];
}

/** A stable, readable id from the name: letters, digits, `_` and `-` only. */
export function draftId(name: string): string {
  const slug = name.trim().toLowerCase().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'agent';
}

/** The first free id in that family: `planner`, then `planner-2`, `planner-3`… */
export function freeId(base: string, taken: string[]): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** The purpose as a single description line. */
const summary = (purpose: string): string => purpose.trim().split('\n')[0].trim().slice(0, 120);

/**
 * Draft a library node from a name and a purpose: the prompt body, the node type and its defaults. A pasted prompt is
 * kept exactly as written (only the wiring is drafted), so an agent that already exists is not rewritten.
 */
export function draftAgent(input: AgentDraft): LibraryEntry {
  const type = input.type ?? 'agent';
  const name = input.name.trim() || 'Untitled agent';
  const purpose = input.purpose.trim();
  const brief = summary(purpose) || (type === 'review' ? 'Review the work for this task' : 'Do the task described below');
  const said = /[.!?]$/.test(brief) ? brief : `${brief}.`;
  const prompt = input.prompt?.trim() ? input.prompt.trim()
    : type === 'review'
      ? `${said} Do not modify files. List concrete problems if any.\n\nTask:\n{{start}}\n\nWhat was done:\n{{input}}`
      : `${said}\n\nTask:\n{{start}}\n\nPrevious step:\n{{input}}`;
  return LibraryEntry.parse({
    id: freeId(draftId(name), input.taken ?? []),
    name,
    type,
    icon: input.icon ?? (type === 'review' ? 'scan-eye' : 'bot'),
    color: input.color ?? (type === 'review' ? 'purple' : 'teal'),
    description: summary(purpose),
    config: { prompt, args: [], retries: 0 },
    builtin: false,
  });
}
