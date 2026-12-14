/**
 * `{{ask}}` / `{{ask:Title}}` — text the user supplies when a run starts. Every tag is its own question;
 * repeated titles are numbered ("Question", "Question (2)", …).
 * `{{chooseOne[vars]:Label|value=Label,…}}` (alias `{{pickOne}}`) — a single-choice question;
 * `{{chooseMany[vars]:Label|value=Label,…}}` (alias `{{pickMany}}`) — a multi-choice question. The
 * dialog shows each option's label (the value itself when no `=Label` is given); the stored answer is
 * the value, or values joined with ", ". `[vars]` saves the answer as `{{vars.name}}`, like `{{ask}}`.
 * `{{fileRead}}` / `{{fileRead:Title}}` — the same, but answered by picking a Markdown or text file;
 * the tag is replaced by the file's contents (read when the input is answered).
 * `{{filePath}}` / `{{filePath:Title}}` — the same, but the tag is replaced by the picked file's path.
 * `{{tag[name]:Title}}` also saves the answer for the whole run as `{{vars.name}}`.
 * Scanned in every template field of every node (see FIELDS), so a run-input tag works anywhere a {{reference}} does.
 */
const ASK = /\{\{\s*(ask|fileRead|filePath|chooseOne|chooseMany|pickOne|pickMany)\s*(?:\[([A-Za-z_][\w-]*)\])?(?:\s*:\s*([^}]*?))?\s*\}\}/g;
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
  http: ['url', 'body', 'headers'],
  'file-read': ['path'],
  'file-write': ['path', 'value'],
  json: ['value'],
  filter: ['items', 'pattern'],
  replace: ['value'],
  variable: ['value'],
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

/** What a run-input tag collects: typed text, one or several choices, a file's contents (`fileRead`), or a file's path (`filePath`). */
export type RunInputKind = 'text' | 'fileRead' | 'filePath' | 'singleChoice' | 'multiChoice';
const KIND_OF: Record<string, RunInputKind> = { ask: 'text', fileRead: 'fileRead', filePath: 'filePath', chooseOne: 'singleChoice', pickOne: 'singleChoice', chooseMany: 'multiChoice', pickMany: 'multiChoice' };

/** One choice of a `{{chooseOne}}` / `{{chooseMany}}` question: `value` is stored and validated, `label` is what the dialog shows. */
export interface ChoiceOption { value: string; label: string }

/**
 * Parse a choice tag's suffix (`Label|value[=Label],…`) into its label and options. A choose tag with
 * no `|` options list asks nothing, so it is an error rather than an empty question. Values may not
 * contain `,`, `|`, `}`, or `=` (the last is the label separator, split on the first one).
 */
function parseChoiceSuffix(raw?: string): { title: string; options: ChoiceOption[] } {
  const bar = raw?.indexOf('|') ?? -1;
  const title = titleOf(bar >= 0 ? raw!.slice(0, bar) : raw);
  if (bar < 0) throw new Error(`Choice question "${title}" needs options after "|" (e.g. {{chooseOne:${title}|Option A,Option B}})`);
  const options: ChoiceOption[] = [];
  for (const entry of raw!.slice(bar + 1).split(',').map((e) => e.trim()).filter(Boolean)) {
    const eq = entry.indexOf('=');
    const value = (eq >= 0 ? entry.slice(0, eq) : entry).trim();
    const label = (eq >= 0 ? entry.slice(eq + 1) : entry).trim();
    if (!value || !label) throw new Error(`Choice question "${title}" has an option with an empty value or label: "${entry}"`);
    if (/[,|}=]/.test(value)) throw new Error(`Choice question "${title}" has an invalid option value "${value}" (values may not contain , | } =)`);
    if (options.some((o) => o.value === value)) throw new Error(`Choice question "${title}" lists the option value "${value}" twice`);
    options.push({ value, label });
  }
  if (!options.length) throw new Error(`Choice question "${title}" needs at least one option after "|"`);
  return { title, options };
}

/** Normalize a choice answer to its stored string form, rejecting anything outside the declared option values (labels are display-only). */
function normalizeChoiceAnswer(ask: AskDefinition, raw: string): string {
  const values = (ask.options ?? []).map((o) => o.value);
  if (ask.kind === 'singleChoice') {
    const value = raw.trim();
    if (!value) return '';
    if (!values.includes(value)) throw new Error(`Answer for "${ask.title}" must be one of: ${values.join(', ')}`);
    return value;
  }
  const picked: string[] = [];
  for (const part of raw.split(/[\n,]/).map((p) => p.trim()).filter(Boolean)) {
    if (!values.includes(part)) throw new Error(`Answer for "${ask.title}" must only use: ${values.join(', ')}`);
    if (!picked.includes(part)) picked.push(part);
  }
  return picked.join(', ');
}

/** One run-input tag: its answer key, the question shown to the user, what it collects, the choices for a choice ask, and an optional global variable name. */
export interface AskDefinition { key: string; title: string; kind: RunInputKind; options?: ChoiceOption[]; varName?: string }

/** Every ask tag in document order, keyed by its title (repeats get a " (n)" suffix). */
export function findAskDefinitions(doc: Doc): AskDefinition[] {
  const counts = new Map<string, number>();
  const used = new Set<string>();
  const out: AskDefinition[] = [];
  for (const n of doc.nodes) {
    for (const f of FIELDS[n.type] ?? []) {
      for (const slot of templateSlots(n.config ?? {}, f)) {
        for (const m of slot.get().matchAll(ASK)) {
          const kind = KIND_OF[m[1]];
          const choice = kind === 'singleChoice' || kind === 'multiChoice' ? parseChoiceSuffix(m[3]) : undefined;
          const title = choice?.title ?? titleOf(m[3]);
          let count = counts.get(title) ?? 0;
          let key: string;
          do { count++; key = count === 1 ? title : `${title} (${count})`; } while (used.has(key));
          counts.set(title, count);
          used.add(key);
          out.push({ key, title, kind, ...(choice ? { options: choice.options } : {}), ...(m[2] ? { varName: m[2] } : {}) });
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
  // Choice answers are normalized (and validated against their option values) once, so runInputs,
  // runVars and the spliced templates all carry the same stored string. Documents are untrusted
  // input: an answer outside the declared options is a hard error, not a silent pass-through.
  const normalized: Record<string, string> = {};
  for (const ask of asks) {
    const raw = answers[ask.key] ?? '';
    normalized[ask.key] = ask.kind === 'singleChoice' || ask.kind === 'multiChoice' ? normalizeChoiceAnswer(ask, raw) : raw;
  }
  // The answers map is external input (a webhook payload, the run dialog, the CLI): only the keys the
  // workflow actually asks for may reach the run record — unknown keys are dropped, never persisted.
  const asked = new Set(asks.map((ask) => ask.key));
  const known: Record<string, string> = Object.fromEntries(Object.entries(answers ?? {}).filter(([key]) => asked.has(key)));
  const runInputs: Record<string, string> = { ...known, ...normalized };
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
    vars[ask.varName] = normalized[ask.key] ?? '';
  }
  if (Object.keys(vars).length || doc.runVars) out.runVars = vars;
  let index = 0;
  for (const n of out.nodes) {
    for (const f of FIELDS[n.type] ?? []) {
      for (const slot of templateSlots(n.config ?? {}, f)) {
        slot.set(slot.get().replace(ASK, () => escapeTemplateData(normalized[asks[index++].key] ?? '')));
      }
    }
  }
  return out;
}

const TAG_OF: Record<RunInputKind, string> = { text: 'ask', fileRead: 'fileRead', filePath: 'filePath', singleChoice: 'chooseOne', multiChoice: 'chooseMany' };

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
