import { BUILTIN_SKILLS } from './catalogs.ts';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { z } from 'zod';
import { Project, type ProjectSummary } from './projects.ts';
import { BUILTIN_LIBRARY, LibraryEntry, mergeLibrary } from './library.ts';
import { mergeSkills } from './skills.ts';
import { SkillDefinition } from './schema.ts';
import { skillFilename } from './sharing.ts';
import { BUILTIN_PROVIDERS, ProviderDef, Workflow, type RunEvent, type RunRecord } from './schema.ts';
import { DEFAULT_COMPANION_PREFERENCES, DEFAULT_INTERFACE_PREFERENCES, DEFAULT_PREFERENCES, normalizeCompanionPreferences, normalizeInterfacePreferences, type AppPreferences, type CompanionPreferences, type InterfacePreferences } from './preferences.ts';
import { runUsage } from './usage.ts';
import { Automation } from './schedule.ts';
import { WebhookTrigger } from './webhook.ts';
import { CompanionDevice } from './companion-contract.ts';
import { StringDecoder } from 'node:string_decoder';

/**
 * File-based persistence: <dir>/workflows/<id>.json, <dir>/runs/<runId>.json + <runId>.events.jsonl.
 * ponytail: plain JSON files instead of SQLite; move to SQLite when run history needs search/indexes.
 */
const overridesOf = <T extends { id: string; builtin: boolean }>(entries: T[], defaults: T[]) => entries.filter(entry => {
  const original = defaults.find(value => value.id === entry.id);
  return !original || !isDeepStrictEqual({ ...entry, builtin: true }, { ...original, builtin: true });
});

const RemovedProvider = z.object({ id: z.string().regex(/^[\w-]+$/), removed: z.literal(true) });

/** One run's summary, as the index caches it. Safe to trust for listings only; the full record lives in the run file. */
interface RunIndexEntry {
  id: string;
  workflowId: string;
  status: RunRecord['status'];
  startedAt: string;
  finishedAt?: string;
  error?: string;
  costUsd: number | null;
}

/** The index entry for a run record, with its total reported cost (null when no node reported one). */
const indexEntry = (r: RunRecord): RunIndexEntry => ({
  id: r.id,
  workflowId: r.workflowId,
  status: r.status,
  startedAt: r.startedAt,
  finishedAt: r.finishedAt,
  error: r.error,
  costUsd: runUsage(r.nodes)?.costUsd ?? null,
});

/** Events the renderer ever keeps (mirrors the cap in src/renderer/eventLog.ts); the events tail stops here. */
const MAX_EVENTS = 5000;

const TAIL_CHUNK = 2 * 1024 * 1024;

/** Read a byte range of a file as a string (byte offsets, so the buffer is not a full-file load). */
const readChunk = (file: string, start: number, end: number): string => {
  const fd = fs.openSync(file, 'r');
  try {
    const length = end - start;
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, start);
    return buffer.toString('utf8');
  } finally { fs.closeSync(fd); }
};

/** The last `wanted` complete lines of a file, walking backwards in chunks instead of loading the whole file. */
const tailLines = (file: string, size: number, wanted: number): string[] => {
  if (size <= TAIL_CHUNK) return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-wanted);
  const chunks: string[] = [];
  let pos = size;
  for (;;) {
    const start = Math.max(0, pos - TAIL_CHUNK);
    chunks.unshift(readChunk(file, start, pos));
    if (start === 0) return chunks.join('').split('\n').filter(Boolean).slice(-wanted);
    pos = start;
    const lines = chunks.join('').split('\n');
    // The first line is a fragment glued across the chunk boundary — drop it unless it is the file's start.
    if (lines.length - 1 >= wanted) return lines.slice(1).filter(Boolean).slice(-wanted);
  }
};

/** Read event lines forward in chunks so a cursor poll does not load a huge JSONL file into one string. */
const scanEventLines = (file: string, onEvent: (event: RunEvent) => void) => {
  const fd = fs.openSync(file, 'r');
  try {
    const chunkSize = 1024 * 1024;
    const decoder = new StringDecoder('utf8');
    const buffer = Buffer.allocUnsafe(chunkSize);
    let carry = '';
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, chunkSize, null);
      carry += read > 0 ? decoder.write(buffer.subarray(0, read)) : decoder.end();
      let newline: number;
      while ((newline = carry.indexOf('\n')) >= 0) {
        const line = carry.slice(0, newline);
        carry = carry.slice(newline + 1);
        if (line) onEvent(JSON.parse(line) as RunEvent);
      }
      if (read === 0) break;
    }
    if (carry.trim()) {
      try { onEvent(JSON.parse(carry) as RunEvent); }
      catch { /* a crash can leave the final line half-written; it is not an event yet */ }
    }
  } finally {
    fs.closeSync(fd);
  }
};

export function createStore(dir: string) {
  const wfDir = path.join(dir, 'workflows');
  const runDir = path.join(dir, 'runs');
  const projectDir = path.join(dir, 'projects');
  fs.mkdirSync(projectDir, { recursive: true });
  fs.mkdirSync(wfDir, { recursive: true });
  fs.mkdirSync(runDir, { recursive: true });
  const safe = (id: string) => {
    if (!/^[\w-]+$/.test(id)) throw new Error(`invalid id: ${id}`);
    return id;
  };
  const readJson = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
  const writeJson = (f: string, v: unknown) => {
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, path.dirname(f) === runDir ? undefined : 2));
    fs.renameSync(`${f}.tmp`, f); // atomic replace: a crash never leaves half a file
  };
  const preferenceFile = path.join(dir, 'preferences.json');
  const WindowBounds = z.object({
    x: z.number(), y: z.number(),
    width: z.number().positive(), height: z.number().positive(),
    maximized: z.boolean(),
  });
  const Interface = z.object({
    edgeType: z.enum(['default', 'straight', 'step', 'smoothstep']),
    animateRunEdges: z.boolean(),
    showBackground: z.boolean(),
    showMinimap: z.boolean(),
    showControls: z.boolean(),
    preventNodeCollision: z.boolean(),
    focusRunningNode: z.boolean(),
  });
  const Preferences = z.object({ autoUpdate: z.boolean(), windowBounds: WindowBounds.optional(), interface: z.unknown().optional(), companion: z.unknown().optional() });
  const readPreferences = (): AppPreferences => {
    try {
      const parsed = Preferences.parse(readJson(preferenceFile));
      return {
        ...parsed,
        interface: normalizeInterfacePreferences(parsed.interface),
        companion: normalizeCompanionPreferences(parsed.companion),
      };
    } catch {
      return {
        ...DEFAULT_PREFERENCES,
        interface: { ...DEFAULT_INTERFACE_PREFERENCES },
        companion: { ...DEFAULT_COMPANION_PREFERENCES },
      };
    }
  };
  const jsonFiles = (d: string) => fs.readdirSync(d).filter((f) => f.endsWith('.json'));

  // ── Automations: one host-wide file. A deleted project/workflow disables (never deletes) its schedules,
  // so the record survives to be inspected and removed by the user.
  const automationFile = path.join(dir, 'automations.json');
  const readAutomations = (): Automation[] => {
    try { return z.array(Automation).parse(readJson(automationFile)); } catch { return []; }
  };
  const writeAutomations = (list: Automation[]) => writeJson(automationFile, list);
  const disableAutomations = (predicate: (automation: Automation) => boolean, reason: string) => {
    const list = readAutomations();
    let changed = false;
    const now = new Date().toISOString();
    const next = list.map((automation) => {
      if (!automation.active || !predicate(automation)) return automation;
      changed = true;
      return { ...automation, active: false, updatedAt: now, lastSkippedAt: now, skipReason: reason };
    });
    if (changed) writeAutomations(next);
  };

  // ── Webhooks: same host-wide file pattern and same removal policy as automations — a deleted
  // project/workflow disables (never deletes) its triggers, so the record survives to be inspected.
  const webhookFile = path.join(dir, 'webhooks.json');
  const readWebhooks = (): WebhookTrigger[] => {
    try { return z.array(WebhookTrigger).parse(readJson(webhookFile)); } catch { return []; }
  };
  // The file holds plaintext bearer tokens — the app's first on-disk secret — so it is written
  // owner-only where the platform supports it (a no-op on Windows, harmless elsewhere).
  const writeWebhooks = (list: WebhookTrigger[]) => {
    writeJson(webhookFile, list);
    try { fs.chmodSync(webhookFile, 0o600); } catch { /* best effort; the token stays loopback-gated */ }
  };
  const disableWebhooks = (predicate: (webhook: WebhookTrigger) => boolean, reason: string) => {
    const list = readWebhooks();
    let changed = false;
    const now = new Date().toISOString();
    const next = list.map((webhook) => {
      if (!webhook.active || !predicate(webhook)) return webhook;
      changed = true;
      return { ...webhook, active: false, updatedAt: now, skipReason: reason };
    });
    if (changed) writeWebhooks(next);
  };

  // ── Companion devices: per-device bearer tokens stored only as SHA-256 hashes. Read fresh on every
  // request so revoking a device takes effect immediately; owner-only like webhooks.json.
  const companionDeviceFile = path.join(dir, 'companion-devices.json');
  const readCompanionDevices = (): CompanionDevice[] => {
    try { return z.array(CompanionDevice).parse(readJson(companionDeviceFile)); } catch { return []; }
  };
  const writeCompanionDevices = (list: CompanionDevice[]) => {
    writeJson(companionDeviceFile, list);
    try { fs.chmodSync(companionDeviceFile, 0o600); } catch { /* best effort where chmod is unsupported */ }
  };

  // ── Run index: the expensive part of every list operation is parsing every run file (hundreds of MB).
  // A small sibling index caches each run's summary; it is validated lazily against the runs directory
  // (names and mtime) and rebuilt by scanning only when missing or stale. Writes keep it current.
  const indexFile = path.join(dir, 'runs-index.json');
  let indexCache: { mtimeMs: number; entries: RunIndexEntry[] } | null = null;

  const rebuildIndex = (): RunIndexEntry[] => {
    const entries: RunIndexEntry[] = [];
    for (const f of jsonFiles(runDir)) {
      try {
        const r: RunRecord = readJson(path.join(runDir, f));
        entries.push(indexEntry(r));
      } catch { /* skip unreadable run */ }
    }
    return entries;
  };

  const loadPersistedIndex = (): RunIndexEntry[] | null => {
    try {
      const loaded = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      // Entries written before run costs were indexed lack the costUsd key: rebuild so totals appear.
      const hasIndexedCost = (entry: unknown): boolean =>
        entry !== null && typeof entry === 'object' && 'costUsd' in entry;
      if (Array.isArray(loaded) && loaded.every(hasIndexedCost)) return loaded;
    } catch { /* no persisted index */ }
    return null;
  };

  const ensureIndex = (): RunIndexEntry[] => {
    // First use: re-load the persisted index, so startup does not re-parse every run file per launch.
    if (!indexCache) {
      const persisted = loadPersistedIndex();
      if (persisted) {
        indexCache = { mtimeMs: fs.statSync(indexFile).mtimeMs, entries: persisted };
      } else {
        // Persist the rebuild (e.g. a legacy index rejected above), or every launch re-parses all run files.
        const entries = rebuildIndex();
        indexCache = { mtimeMs: fs.statSync(runDir).mtimeMs, entries };
        try { writeJson(indexFile, entries); } catch { /* the index is a cache; a write failure just means a slower rebuild */ }
      }
    }
    const stat = fs.statSync(runDir);
    if (indexCache.mtimeMs >= stat.mtimeMs) {
      const ids = new Set(indexCache.entries.map((entry) => entry.id));
      const files = jsonFiles(runDir).map((f) => f.slice(0, -'.json'.length));
      if (ids.size === files.length && files.every((f) => ids.has(f))) return indexCache.entries;
    }
    // Stale or unavailable: re-scan the runs directory and cache the result.
    const entries = rebuildIndex();
    indexCache = { mtimeMs: fs.statSync(runDir).mtimeMs, entries };
    try { writeJson(indexFile, entries); } catch { /* the index is a cache; a write failure just means a slower rebuild */ }
    return entries;
  };

  const rememberEntry = (entry: RunIndexEntry) => {
    // Patch the cache directly: the run-file write that triggered this bumps the runs directory
    // mtime, so gating on it here would force a full rebuild on every save.
    if (!indexCache) {
      const persisted = loadPersistedIndex();
      indexCache = persisted
        ? { mtimeMs: fs.statSync(indexFile).mtimeMs, entries: persisted }
        : { mtimeMs: fs.statSync(runDir).mtimeMs, entries: rebuildIndex() };
    }
    const entries = [...indexCache.entries.filter((item) => item.id !== entry.id), entry];
    try { writeJson(indexFile, entries); } catch { /* cache write is best-effort */ }
    // A crash between a run-file write and the index write still forces a rebuild on the next
    // launch (the directory mtime stays ahead of the persisted index).
    indexCache = { mtimeMs: fs.statSync(runDir).mtimeMs, entries };
  };

  return {
    listProjects: (): ProjectSummary[] => jsonFiles(projectDir).flatMap((f) => {
      try {
        const file = path.join(projectDir, f);
        const p = Project.parse(readJson(file));
        return [{ id: p.id, name: p.name, cwd: p.cwd, workflowCount: p.workflows.length, workflows: p.workflows.map((w) => ({ id: w.id, name: w.name })), updatedAt: fs.statSync(file).mtime.toISOString() }];
      } catch { return []; }
    }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    getProject: (id: string): Project => Project.parse(readJson(path.join(projectDir, `${safe(id)}.json`))),
    deleteProject: (id: string) => {
      fs.rmSync(path.join(projectDir, `${safe(id)}.json`), { force: true });
      disableAutomations((automation) => automation.projectId === id, 'project removed');
      disableWebhooks((webhook) => webhook.projectId === id, 'project removed');
    },
    saveProject: (doc: unknown): Project => {
      const project = Project.parse(doc);
      const file = path.join(projectDir, `${safe(project.id)}.json`);
      let previous: Project | null = null;
      try { previous = Project.parse(readJson(file)); } catch { /* first save */ }
      writeJson(file, project);
      // A workflow removed from the project leaves its schedule disabled, never silently deleted.
      for (const workflow of previous?.workflows ?? []) {
        if (!project.workflows.some((next) => next.id === workflow.id)) {
          disableAutomations((automation) => automation.workflowId === workflow.id, 'workflow removed');
          disableWebhooks((webhook) => webhook.workflowId === workflow.id, 'workflow removed');
        }
      }
      return project;
    },
    /** Library view: summary + last run per workflow, most recently edited first. */
    listWorkflows: (): WorkflowSummary[] => {
      // The index carries each run's summary, so a listing is a small read instead of a scan of every run file.
      const lastRun = new Map<string, { status: RunRecord['status']; startedAt: string }>();
      for (const r of ensureIndex()) {
        const prev = lastRun.get(r.workflowId);
        if (!prev || prev.startedAt < r.startedAt) lastRun.set(r.workflowId, { status: r.status, startedAt: r.startedAt });
      }
      return jsonFiles(wfDir).flatMap((f) => {
        try {
          const file = path.join(wfDir, f);
          const w = readJson(file);
          return [{
            id: w.id as string, name: w.name as string, description: w.description as string | undefined, cwd: w.cwd as string | undefined,
            nodeCount: Array.isArray(w.nodes) ? w.nodes.length : 0,
            updatedAt: fs.statSync(file).mtime.toISOString(),
            lastRun: lastRun.get(w.id),
          }];
        } catch { return []; }
      }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    getWorkflow: (id: string): Workflow => Workflow.parse(readJson(path.join(wfDir, `${safe(id)}.json`))),
    saveWorkflow: (doc: unknown) => {
      const w = Workflow.parse(doc);
      writeJson(path.join(wfDir, `${safe(w.id)}.json`), w);
      return w;
    },
    deleteWorkflow: (id: string) => {
      fs.rmSync(path.join(wfDir, `${safe(id)}.json`), { force: true });
      disableAutomations((automation) => automation.workflowId === id, 'workflow removed');
      disableWebhooks((webhook) => webhook.workflowId === id, 'workflow removed');
    },
    /** The saved workflow behind a schedule, wherever it lives (workflows are stored inside their project). */
    findWorkflow: (workflowId: string): { projectId: string; workflow: Workflow } | null => {
      for (const file of jsonFiles(projectDir)) {
        try {
          const project = Project.parse(readJson(path.join(projectDir, file)));
          const workflow = project.workflows.find((item) => item.id === workflowId);
          if (workflow) return { projectId: project.id, workflow };
        } catch { /* skip unreadable project */ }
      }
      return null;
    },

    listAutomations: (): Automation[] => readAutomations(),
    getAutomation: (id: string): Automation => {
      const found = readAutomations().find((automation) => automation.id === safe(id));
      if (!found) throw new Error('Automation not found');
      return found;
    },
    saveAutomation: (doc: unknown): Automation => {
      const automation = Automation.parse(doc);
      writeAutomations([...readAutomations().filter((item) => item.id !== automation.id), automation]);
      return automation;
    },
    deleteAutomation: (id: string) => writeAutomations(readAutomations().filter((automation) => automation.id !== safe(id))),

    listWebhooks: (): WebhookTrigger[] => readWebhooks(),
    getWebhook: (id: string): WebhookTrigger => {
      const found = readWebhooks().find((webhook) => webhook.id === safe(id));
      if (!found) throw new Error('Webhook not found');
      return found;
    },
    saveWebhook: (doc: unknown): WebhookTrigger => {
      const webhook = WebhookTrigger.parse(doc);
      writeWebhooks([...readWebhooks().filter((item) => item.id !== webhook.id), webhook]);
      return webhook;
    },
    deleteWebhook: (id: string) => writeWebhooks(readWebhooks().filter((webhook) => webhook.id !== safe(id))),

    listCompanionDevices: (): CompanionDevice[] => readCompanionDevices(),
    saveCompanionDevice: (doc: unknown): CompanionDevice => {
      const device = CompanionDevice.parse(doc);
      writeCompanionDevices([...readCompanionDevices().filter((item) => item.id !== device.id), device]);
      return device;
    },
    deleteCompanionDevice: (id: string) => writeCompanionDevices(readCompanionDevices().filter((item) => item.id !== safe(id))),

    /** Saved overrides plus removal markers keep catalog providers from reappearing after restart. */
    getProviders: (): ProviderDef[] => {
      const f = path.join(dir, 'providers.json');
      let saved: ProviderDef[] = [];
      let removed: string[] = [];
      try {
        const entries = z.array(z.union([RemovedProvider, ProviderDef])).parse(readJson(f));
        removed = entries.flatMap(p => 'removed' in p ? [p.id] : []);
        saved = entries.filter((p): p is ProviderDef => !('removed' in p));
      } catch { /* missing or corrupt: fall back to built-ins */ }
      // Display order is a separate file: an old app never reads it, so a downgrade keeps providers.json valid.
      let order: string[] = [];
      try {
        const ids = readJson(path.join(dir, 'provider-order.json'));
        if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) order = ids;
      } catch { /* no saved order */ }
      const builtins = BUILTIN_PROVIDERS.filter(b => !removed.includes(b.id)).map((b) => {
        const s = saved.find((p) => p.id === b.id);
        return s ? { ...b, ...s, invocation: s.invocation ?? b.invocation, kind: b.kind, builtin: true } : structuredClone(b);
      });
      const list = [...builtins, ...saved.filter((p) => !BUILTIN_PROVIDERS.some((b) => b.id === p.id)).map((p) => ({ ...p, builtin: false }))];
      const rank = new Map(order.map((id, index) => [id, index]));
      // Known ids in saved order first; providers with no saved rank (new built-ins) append in catalog order.
      return [...list.filter((p) => rank.has(p.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!), ...list.filter((p) => !rank.has(p.id))];
    },
    saveProviders: (list: unknown) => {
      const ps = z.array(ProviderDef).parse(list);
      const ids = ps.map((p) => p.id);
      if (new Set(ids).size !== ids.length) throw new Error('provider ids must be unique');
      const removed = BUILTIN_PROVIDERS.filter(b => !ps.some(p => p.id === b.id)).map(b => ({ id: b.id, removed: true }));
      // Order file first: a failure leaving the old providers.json plus a fresh-but-stale order is always valid.
      writeJson(path.join(dir, 'provider-order.json'), ids);
      writeJson(path.join(dir, 'providers.json'), [...overridesOf(ps, BUILTIN_PROVIDERS), ...removed]);
    },

    getSkills: (): SkillDefinition[] => {
      let saved: unknown = [];
      try { saved = readJson(path.join(dir, 'skills.json')); } catch { /* first launch */ }
      if (Array.isArray(saved)) saved = saved.map(entry => {
        if (!entry || typeof entry.instructionsFile !== 'string') return entry;
        if (!/^[\w-]+\/[a-z0-9-]+\.md$/.test(entry.instructionsFile)) throw new Error('Invalid skill Markdown path');
        return { ...entry, instructions: fs.readFileSync(path.join(dir, 'skills', entry.instructionsFile), 'utf8') };
      });
      return mergeSkills(saved, BUILTIN_SKILLS);
    },
    saveSkills: (list: unknown): SkillDefinition[] => {
      const skills = z.array(SkillDefinition).parse(list);
      if (new Set(skills.map(s => s.id)).size !== skills.length) throw new Error('Skill IDs must be unique');
      const metadata = overridesOf(skills, BUILTIN_SKILLS).map(({ instructions, ...skill }) => {
        const folder = path.join(dir, 'skills', safe(skill.id));
        fs.mkdirSync(folder, { recursive: true });
        const filename = skillFilename(skill.name);
        const file = path.join(folder, filename);
        fs.writeFileSync(`${file}.tmp`, instructions);
        fs.renameSync(`${file}.tmp`, file);
        return { ...skill, instructionsFile: `${skill.id}/${filename}` };
      });
      writeJson(path.join(dir, 'skills.json'), metadata);
      return mergeSkills(skills, BUILTIN_SKILLS);
    },
    getLibrary: (): LibraryEntry[] => {
      let saved: unknown = [];
      try { saved = readJson(path.join(dir, 'library.json')); } catch { /* none yet */ }
      return mergeLibrary(saved);
    },
    saveLibrary: (list: unknown) => {
      const entries = z.array(LibraryEntry).parse(list);
      const ids = entries.map((e) => e.id);
      if (new Set(ids).size !== ids.length) throw new Error('library node ids must be unique');
      writeJson(path.join(dir, 'library.json'), overridesOf(entries, BUILTIN_LIBRARY));
      return mergeLibrary(entries);
    },
    getPreferences: readPreferences,
    savePreferences: (patch: Omit<Partial<AppPreferences>, 'interface' | 'companion'> & { interface?: Partial<InterfacePreferences>; companion?: Partial<CompanionPreferences> }): AppPreferences => {
      const patchSchema = z.object({
        autoUpdate: z.boolean().optional(),
        windowBounds: WindowBounds.optional(),
        interface: Interface.partial().optional(),
        companion: z.object({
          enabled: z.boolean().optional(),
          port: z.number().int().min(1).max(65535).optional(),
        }).optional(),
      });
      const { interface: interfacePatch, companion: companionPatch, ...rest } = patchSchema.parse(patch);
      const current = readPreferences();
      const mergedInterface = interfacePatch ? { ...current.interface, ...interfacePatch } : current.interface;
      const mergedCompanion = companionPatch ? { ...current.companion, ...companionPatch } : current.companion;
      const next = { ...current, ...rest, interface: mergedInterface, companion: mergedCompanion };
      writeJson(preferenceFile, next);
      return next;
    },

    saveRun: (r: RunRecord) => {
      writeJson(path.join(runDir, `${safe(r.id)}.json`), r);
      rememberEntry(indexEntry(r));
    },
    /** Per-run artifacts live beside the run JSON; the engine writes them best-effort. */
    artifactDir: (id: string) => { const d = path.join(runDir, safe(id)); fs.mkdirSync(d, { recursive: true }); return d; },
    listArtifacts: (id: string): ArtifactFile[] => {
      const base = path.join(runDir, safe(id));
      const walk = (dir: string, prefix: string): ArtifactFile[] => !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const file = path.join(dir, entry.name);
        const name = `${prefix}${entry.name}`;
        if (entry.isDirectory()) return walk(file, `${name}/`);
        if (!entry.isFile()) return [];
        const stat = fs.statSync(file);
        return [{ name, size: stat.size, modifiedAt: stat.mtime.toISOString() }];
      });
      return walk(base, '').sort((a, b) => a.name.localeCompare(b.name));
    },
    artifactFile: (id: string, name: string) => {
      const base = path.join(runDir, safe(id));
      const file = path.resolve(base, name);
      if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error('Artifact not found');
      return file;
    },
    appendEvent: (e: RunEvent) => fs.appendFileSync(path.join(runDir, `${safe(e.runId)}.events.jsonl`), JSON.stringify(e) + '\n'),
    getRun: (id: string): RunRecord => readJson(path.join(runDir, `${safe(id)}.json`)),
    // The renderer keeps the newest MAX_EVENTS events only, so the full tail is never loaded.
    getEvents: (id: string): RunEvent[] => {
      const f = path.join(runDir, `${safe(id)}.events.jsonl`);
      if (!fs.existsSync(f)) return [];
      const stat = fs.statSync(f);
      const lines = tailLines(f, stat.size, MAX_EVENTS);
      return lines.flatMap((line,i) => {
        try { return [JSON.parse(line)]; }
        catch (error) {
          // A crash can interrupt the final append. Surface corruption elsewhere.
          if (i === lines.length - 1) return [];
          throw error;
        }
      });
    },
    /**
     * Companion polling tail. Omitted `sinceSeq` returns the newest retained MAX_EVENTS events with
     * `truncated` when older events were omitted. With `sinceSeq=N`, scans forward and returns the
     * newest MAX_EVENTS events with `seq > N`; if that skips events (the cursor is older than the
     * retained cap or the file has a sequence gap) the response is marked `truncated` with
     * `earliestSeq` so the phone can reset its cursor. A partial trailing line from an interrupted
     * append is ignored.
     */
    tailEvents: (id: string, sinceSeq?: number): { events: RunEvent[]; earliestSeq?: number; truncated: boolean } => {
      const f = path.join(runDir, `${safe(id)}.events.jsonl`);
      if (!fs.existsSync(f)) return { events: [], truncated: false };
      if (sinceSeq === undefined) {
        const stat = fs.statSync(f);
        // One extra line lets a partial trailing append be discarded without hiding truncation.
        const lines = tailLines(f, stat.size, MAX_EVENTS + 2);
        const events: RunEvent[] = [];
        for (let i = 0; i < lines.length; i++) {
          try { events.push(JSON.parse(lines[i]) as RunEvent); }
          catch (error) {
            if (i === lines.length - 1) continue;
            throw error;
          }
        }
        const truncated = events.length > MAX_EVENTS;
        const tail = truncated ? events.slice(-MAX_EVENTS) : events;
        return { events: tail, truncated, ...(tail.length ? { earliestSeq: tail[0].seq } : {}) };
      }
      // Keep only the newest MAX_EVENTS matches in a ring so a long backlog cannot make the scan
      // build an unbounded array or send a multi-megabyte response.
      const ring: RunEvent[] = [];
      let write = 0;
      let matched = 0;
      scanEventLines(f, (event) => {
        if (event.seq <= sinceSeq) return;
        matched += 1;
        if (ring.length < MAX_EVENTS) {
          ring.push(event);
          return;
        }
        ring[write] = event;
        write = (write + 1) % MAX_EVENTS;
      });
      const events = ring.length < MAX_EVENTS ? ring : [...ring.slice(write), ...ring.slice(0, write)];
      const truncated = matched > MAX_EVENTS || (events.length > 0 && events[0].seq > sinceSeq + 1);
      return { events, truncated, ...(truncated ? { earliestSeq: events[0].seq } : {}) };
    },
    listRuns: (workflowId?: string) =>
      ensureIndex()
        .filter((r) => !workflowId || r.workflowId === workflowId)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    /** Runs left "running" by a crash or kill: mark them failed on startup. Only genuinely running
     *  runs are read — everything else comes from the index, never from a full-file parse. */
    recoverStaleRuns: () => {
      for (const summary of ensureIndex()) {
        if (summary.status !== 'running') continue;
        const file = path.join(runDir, `${safe(summary.id)}.json`);
        try {
          const r: RunRecord = readJson(file);
          if (r.status !== 'running') continue; // the index may lag the file — the file wins
          r.status = 'failed';
          r.error = 'application exited while the run was active';
          r.finishedAt = new Date().toISOString();
          for (const n of Object.values(r.nodes)) {
            if (n.status === 'running' || n.status === 'pending') n.status = 'cancelled';
            delete n.waiting; // a dead run can't hold a live approval or a "Start again" pause — clear it so no dead-end button survives
          }
          writeJson(file, r);
          rememberEntry(indexEntry(r));
        } catch { /* unreadable run file, leave it */ }
      }
    },
  };
}

export type Store = ReturnType<typeof createStore>;

export interface ArtifactFile { name: string; size: number; modifiedAt: string }

export interface WorkflowSummary {
  id: string;
  name: string;
  description?: string;
  cwd?: string;
  nodeCount: number;
  updatedAt: string;
  lastRun?: { status: RunRecord['status']; startedAt: string };
}
