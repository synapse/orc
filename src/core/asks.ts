/**
 * `{{ask}}` / `{{ask:Title}}` — text the user supplies when a run starts. Every tag is its own question;
 * repeated titles are numbered ("Question", "Question (2)", …).
 * `{{fileRead}}` / `{{fileRead:Title}}` — the same, but answered by picking a Markdown or text file;
 * the tag is replaced by the file's contents (read when the input is answered).
 * `{{filePath}}` / `{{filePath:Title}}` — the same, but the tag is replaced by the picked file's path.
 * `{{tag[name]:Title}}` also saves the answer for the whole run as `{{vars.name}}`.
 * Scanned in every template field of every node (see FIELDS), so a run-input tag works anywhere a {{reference}} does.
 */
const ASK = /\{\{\s*(ask|fileRead|filePath)\s*(?:\[([A-Za-z_][\w-]*)\])?(?:\s*:\s*([^}]*?))?\s*\}\}/g;
/**
 * fillAsks splices answers (data) into node config, and the engine later renders that config as a template.
 * Without this guard a `{{...}}` inside picked file contents (or a typed answer) would be re-interpreted as a
 * live reference — substituting other nodes' output, or failing the run on an unknown one. escapeTemplateData
 * breaks the `{{` so the reference regex can't match it; render() calls restoreTemplateData once substitution is
 * done. The sentinel is shared with render() in graph.ts — the two must stay in sync. Two zero-width spaces
 * (not one) make an accidental collision with authored text vanishingly unlikely: a lone `{​{` in a file or
 * prompt is left exactly as written instead of being "restored" into a fake `{{`.
 */
const TEMPLATE_GUARD = '\u200b\u200b';
export const escapeTemplateData = (text: string) => text.replaceAll('{{', `{${TEMPLATE_GUARD}{`);
export const restoreTemplateData = (text: string) => text.replaceAll(`{${TEMPLATE_GUARD}{`, '{{');
/**
 * The node config fields that hold template text, by node type — the single source of truth shared with
 * `refsOf` in graph.ts (validation). A field refsOf scans must be listed here, so a run-input tag is fillable
 * anywhere a `{{reference}}` is recognised. A field's value may be a string, a string[] (`args`), or a
 * Record<string,string> (`env`, `outputPorts`); `templateSlots` walks every shape in a stable order.
 */
export const FIELDS: Record<string, string[]> = {
  start: ['text', 'args'],
  agent: ['prompt', 'promptHints', 'output', 'resumePrompt', 'args', 'outputPorts'],
  review: ['prompt', 'promptHints', 'output', 'resumePrompt', 'args', 'outputPorts'],
  router: ['prompt', 'promptHints', 'output', 'resumePrompt', 'args', 'outputPorts'],
  vote: ['prompt', 'promptHints', 'output', 'resumePrompt', 'args', 'outputPorts'],
  script: ['command', 'args', 'env'],
  code: ['args', 'env'],
  condition: ['value'],
  foreach: ['items'],
  approval: ['message'],
  plan: ['message'],
  subworkflow: ['input'],
  text: ['template'],
  notify: ['title', 'message'],
  redact: ['value'],
  validate: ['value'],
  compare: ['left', 'right'],
  assert: ['value'],
};

/**
 * Every template string in one config field as get/set slots: the string itself, array items in order, or
 * object values in key order. A missing field or a non-template shape yields no slots. Scanning and filling
 * must walk these in the same order so their per-match answer indices line up.
 */
export interface TemplateSlot { get: () => string; set: (value: string) => void }

export function templateSlots(config: Record<string, unknown>, field: string): TemplateSlot[] {
  const value = config[field];
  if (typeof value === 'string') return [{ get: () => config[field] as string, set: (next) => { config[field] = next; } }];
  if (Array.isArray(value)) {
    const items = value as string[];
    return items.map((_, i) => ({ get: () => items[i], set: (next) => { items[i] = next; } }));
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, string>;
    return Object.keys(record).map((key) => ({ get: () => record[key], set: (next) => { record[key] = next; } }));
  }
  return [];
}
const titleOf = (raw?: string) => raw?.trim() || 'Input';

type Doc = {
  nodes: { type: string; config: Record<string, unknown> }[];
  runInputs?: Record<string, string>;
  runInputKinds?: Record<string, RunInputKind>;
  runVars?: Record<string, string>;
};

/** What a run-input tag collects: typed text, a file's contents (`fileRead`), or a file's path (`filePath`). */
export type RunInputKind = 'text' | 'fileRead' | 'filePath';
const KIND_OF: Record<string, RunInputKind> = { ask: 'text', fileRead: 'fileRead', filePath: 'filePath' };

/** One run-input tag: its answer key, the question shown to the user, what it collects, and an optional global variable name. */
export interface AskDefinition { key: string; title: string; kind: RunInputKind; varName?: string }

/** Every ask tag in document order, keyed by its title (repeats get a " (n)" suffix). */
export function findAskDefinitions(doc: Doc): AskDefinition[] {
  const counts = new Map<string, number>();
  const used = new Set<string>();
  const out: AskDefinition[] = [];
  for (const n of doc.nodes) {
    for (const f of FIELDS[n.type] ?? []) {
      for (const slot of templateSlots(n.config ?? {}, f)) {
        for (const m of slot.get().matchAll(ASK)) {
          const title = titleOf(m[3]);
          let count = counts.get(title) ?? 0;
          let key: string;
          do { count++; key = count === 1 ? title : `${title} (${count})`; } while (used.has(key));
          counts.set(title, count);
          used.add(key);
          out.push({ key, title, kind: KIND_OF[m[1]], ...(m[2] ? { varName: m[2] } : {}) });
        }
      }
    }
  }
  return out;
}

/** One key per ask tag, in document order. */
export function findAsks(doc: Doc): string[] {
  return findAskDefinitions(doc).map((ask) => ask.key);
}

/** A copy of the document with every ask replaced by its answer (missing answers become ''). */
export function fillAsks<T extends Doc>(doc: T, answers: Record<string, string>): T {
  const out = structuredClone(doc);
  const asks = findAskDefinitions(doc);
  const runInputs: Record<string, string> = { ...answers };
  for (const ask of asks) runInputs[ask.key] = runInputs[ask.key] ?? '';
  out.runInputs = runInputs;
  // Record which kind each answer was collected for, so a refill can refuse answers whose kind changed
  // under the same title (assertAnswerKinds). Only when the doc has tags: refilling an already-filled
  // doc must not erase the record it carries.
  if (asks.length) out.runInputKinds = Object.fromEntries(asks.map((ask) => [ask.key, ask.kind]));
  const vars: Record<string, string> = { ...doc.runVars };
  const declared = new Map<string, string>();
  for (const ask of asks) {
    if (!ask.varName) continue;
    const previous = declared.get(ask.varName);
    if (previous !== undefined) throw new Error(`Ask variable "${ask.varName}" is declared by both "${previous}" and "${ask.title}"`);
    declared.set(ask.varName, ask.title);
    vars[ask.varName] = answers[ask.key] ?? '';
  }
  if (Object.keys(vars).length || doc.runVars) out.runVars = vars;
  let index = 0;
  for (const n of out.nodes) {
    for (const f of FIELDS[n.type] ?? []) {
      for (const slot of templateSlots(n.config ?? {}, f)) {
        slot.set(slot.get().replace(ASK, () => escapeTemplateData(answers[asks[index++].key] ?? '')));
      }
    }
  }
  return out;
}

const TAG_OF: Record<RunInputKind, string> = { text: 'ask', fileRead: 'fileRead', filePath: 'filePath' };

/**
 * Saved answers are keyed by title only, so editing `{{ask:Spec}}` into `{{filePath:Spec}}` would silently
 * feed the old typed answer beneath the new kind. Retry and automation refills call this first: a recorded
 * kind that no longer matches is a hard error. Records saved before kinds were tracked carry no entry and
 * stay permissive.
 */
export function assertAnswerKinds(definitions: AskDefinition[], savedKinds: Partial<Record<string, RunInputKind>> | undefined): void {
  if (!savedKinds) return;
  for (const def of definitions) {
    const saved = savedKinds[def.key];
    if (saved !== undefined && saved !== def.kind) {
      throw new Error(`"${def.title}" was answered as {{${TAG_OF[saved]}}} but the workflow now asks for {{${TAG_OF[def.kind]}}} — re-answer it in the run dialog or update the automation.`);
    }
  }
}

/**
 * The editor-side counterpart of assertAnswerKinds: saved answers whose recorded kind no longer matches the
 * workflow are dropped (their keys returned as `dropped`) instead of being silently re-labelled with the new
 * kind on save — which is what would let the stale answer sail past the fire-time check. Records saved before
 * kinds were tracked carry no entry and are kept permissive, like assertAnswerKinds.
 */
export function keptAnswersForKinds(
  answers: Record<string, string>,
  savedKinds: Partial<Record<string, RunInputKind>> | undefined,
  definitions: AskDefinition[],
): { answers: Record<string, string>; dropped: string[] } {
  const kindOf = new Map(definitions.map((d) => [d.key, d.kind]));
  const kept: Record<string, string> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(answers)) {
    const saved = savedKinds?.[key];
    const current = kindOf.get(key);
    if (saved !== undefined && current !== undefined && saved !== current) dropped.push(key);
    else kept[key] = value;
  }
  return { answers: kept, dropped };
}
