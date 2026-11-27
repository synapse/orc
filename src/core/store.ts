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

/**
 * File-based persistence: <dir>/workflows/<id>.json, <dir>/runs/<runId>.json + <runId>.events.jsonl.
 * ponytail: plain JSON files instead of SQLite; move to SQLite when run history needs search/indexes.
 */
const overridesOf = <T extends { id: string; builtin: boolean }>(entries: T[], defaults: T[]) => entries.filter(entry => {
  const original = defaults.find(value => value.id === entry.id);
  return !original || !isDeepStrictEqual({ ...entry, builtin: true }, { ...original, builtin: true });
});

const RemovedProvider = z.object({ id: z.string().regex(/^[\w-]+$/), removed: z.literal(true) });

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
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
    fs.renameSync(`${f}.tmp`, f); // atomic replace: a crash never leaves half a file
  };
  const jsonFiles = (d: string) => fs.readdirSync(d).filter((f) => f.endsWith('.json'));

  return {
    listProjects: (): ProjectSummary[] => jsonFiles(projectDir).flatMap((f) => {
      try {
        const file = path.join(projectDir, f);
        const p = Project.parse(readJson(file));
        return [{ id: p.id, name: p.name, cwd: p.cwd, workflowCount: p.workflows.length, workflows: p.workflows.map((w) => ({ id: w.id, name: w.name })), updatedAt: fs.statSync(file).mtime.toISOString() }];
      } catch { return []; }
    }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    getProject: (id: string): Project => Project.parse(readJson(path.join(projectDir, `${safe(id)}.json`))),
    deleteProject: (id: string) => fs.rmSync(path.join(projectDir, `${safe(id)}.json`), { force: true }),
    saveProject: (doc: unknown): Project => {
      const project = Project.parse(doc);
      writeJson(path.join(projectDir, `${safe(project.id)}.json`), project);
      return project;
    },
    /** Library view: summary + last run per workflow, most recently edited first. */
    listWorkflows: (): WorkflowSummary[] => {
      // ponytail: reads every run file per listing; index runs by workflow when history gets large.
      const lastRun = new Map<string, { status: RunRecord['status']; startedAt: string }>();
      for (const f of jsonFiles(runDir)) {
        try {
          const r: RunRecord = readJson(path.join(runDir, f));
          const prev = lastRun.get(r.workflowId);
          if (!prev || prev.startedAt < r.startedAt) lastRun.set(r.workflowId, { status: r.status, startedAt: r.startedAt });
        } catch { /* skip unreadable run */ }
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
    deleteWorkflow: (id: string) => fs.rmSync(path.join(wfDir, `${safe(id)}.json`), { force: true }),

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

    saveRun: (r: RunRecord) => writeJson(path.join(runDir, `${safe(r.id)}.json`), r),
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
    getEvents: (id: string): RunEvent[] => {
      const f = path.join(runDir, `${safe(id)}.events.jsonl`);
      return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    },
    listRuns: (workflowId?: string) =>
      jsonFiles(runDir)
        .flatMap((f) => {
          try {
            const r: RunRecord = readJson(path.join(runDir, f));
            return !workflowId || r.workflowId === workflowId
              ? [{ id: r.id, workflowId: r.workflowId, status: r.status, startedAt: r.startedAt, finishedAt: r.finishedAt, error: r.error }]
              : [];
          } catch { return []; }
        })
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    /** Runs left "running" by a crash or kill: mark them failed on startup. */
    recoverStaleRuns: () => {
      for (const f of jsonFiles(runDir)) {
        const file = path.join(runDir, f);
        try {
          const r: RunRecord = readJson(file);
          if (r.status !== 'running') continue;
          r.status = 'failed';
          r.error = 'application exited while the run was active';
          r.finishedAt = new Date().toISOString();
          for (const n of Object.values(r.nodes)) {
            if (n.status === 'running' || n.status === 'pending') n.status = 'cancelled';
            delete n.waiting; // a dead run can't hold a live approval or a "Start again" pause — clear it so no dead-end button survives
          }
          writeJson(file, r);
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
