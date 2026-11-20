/**
 * `{{ask}}` / `{{ask:Title}}` — text the user supplies when a run starts. Every tag is its own question;
 * repeated titles are numbered ("Question", "Question (2)", …).
 * `{{ask[name]:Title}}` also saves the answer for the whole run as `{{vars.name}}`.
 * Scanned in the Start task/prefix/suffix, agent prompt/prefix/suffix, and agent Output templates.
 */
const ASK = /\{\{\s*ask\s*(?:\[([A-Za-z_][\w-]*)\])?(?:\s*:\s*([^}]*?))?\s*\}\}/g;
const FIELDS: Record<string, string[]> = {
  start: ['text', 'promptPrefix', 'promptSuffix'],
  agent: ['prompt', 'promptPrefix', 'promptSuffix', 'output'],
  review: ['prompt', 'promptPrefix', 'promptSuffix', 'output'],
  router: ['prompt', 'promptPrefix', 'promptSuffix', 'output'],
  vote: ['prompt', 'promptPrefix', 'promptSuffix', 'output'],
  text: ['template'],
  notify: ['message'],
};
const titleOf = (raw?: string) => raw?.trim() || 'Input';

type Doc = {
  nodes: { type: string; config: Record<string, unknown> }[];
  runInputs?: Record<string, string>;
  runVars?: Record<string, string>;
};

/** One ask tag: its answer key, the question shown to the user, and an optional global variable name. */
export interface AskDefinition { key: string; title: string; varName?: string }

/** Every ask tag in document order, keyed by its title (repeats get a " (n)" suffix). */
export function findAskDefinitions(doc: Doc): AskDefinition[] {
  const counts = new Map<string, number>();
  const used = new Set<string>();
  const out: AskDefinition[] = [];
  for (const n of doc.nodes) for (const f of FIELDS[n.type] ?? []) {
    const v = n.config?.[f];
    if (typeof v !== 'string') continue;
    for (const m of v.matchAll(ASK)) {
      const title = titleOf(m[2]);
      let count = counts.get(title) ?? 0;
      let key: string;
      do { count++; key = count === 1 ? title : `${title} (${count})`; } while (used.has(key));
      counts.set(title, count);
      used.add(key);
      out.push({ key, title, ...(m[1] ? { varName: m[1] } : {}) });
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
  out.runInputs = { ...answers };
  const asks = findAskDefinitions(doc);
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
  for (const n of out.nodes) for (const f of FIELDS[n.type] ?? []) {
    const v = n.config?.[f];
    if (typeof v === 'string') n.config[f] = v.replace(ASK, () => answers[asks[index++].key] ?? '');
  }
  return out;
}
