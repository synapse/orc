import type { AskDefinition } from '../contract';

export type RunAnswerValues = Record<string, string>;

export function isFileAsk(ask: AskDefinition): boolean {
  return ask.kind === 'fileRead' || ask.kind === 'filePath';
}

/** Every ask starts empty — the contract has no defaults to prefill field values. */
export function initialRunAnswers(asks: AskDefinition[]): RunAnswerValues {
  const out: RunAnswerValues = {};
  for (const ask of asks) out[ask.key] = '';
  return out;
}

export function setRunAnswer(answers: RunAnswerValues, key: string, value: string): RunAnswerValues {
  return { ...answers, [key]: value };
}

function selectedValues(raw: string | undefined): string[] {
  return (raw ?? '').split(/[,\n]/).map((part) => part.trim()).filter(Boolean);
}

/** Toggle one option of a chooseMany ask, keeping stored values in the declared option order. */
export function toggleMultiChoice(ask: AskDefinition, answers: RunAnswerValues, optionValue: string): RunAnswerValues {
  const current = selectedValues(answers[ask.key]);
  const next = current.includes(optionValue)
    ? current.filter((value) => value !== optionValue)
    : [...current, optionValue];
  const ordered = (ask.options ?? []).map((option) => option.value).filter((value) => next.includes(value));
  return { ...answers, [ask.key]: ordered.join(', ') };
}

export function selectedMultiChoice(ask: AskDefinition, answers: RunAnswerValues): string[] {
  const selected = selectedValues(answers[ask.key]);
  const known = (ask.options ?? []).map((option) => option.value);
  return known.filter((value) => selected.includes(value));
}

/**
 * Answers sent to `POST /v1/workflows/:id/runs`.
 * File asks are omitted: the phone cannot pick desktop files, and missing file answers are tolerated.
 */
export function buildStartRunRequest(asks: AskDefinition[], answers: RunAnswerValues): { answers: Record<string, string> } {
  const payload: Record<string, string> = {};
  for (const ask of asks) {
    if (isFileAsk(ask)) continue;
    const value = answers[ask.key];
    if (value !== undefined) payload[ask.key] = value;
  }
  return { answers: payload };
}

export function askHint(ask: AskDefinition): string {
  if (ask.kind === 'fileRead') return 'Set on desktop — reads a Markdown/text file there. Runs with a blank value.';
  if (ask.kind === 'filePath') return 'Set on desktop — picks a file path there. Runs with a blank value.';
  if (ask.kind === 'singleChoice') return 'Pick one option.';
  if (ask.kind === 'multiChoice') return 'Pick any that apply.';
  return '';
}
