/**
 * Community plugin feed: fetches and caches the public pre-validated catalog repo.
 *
 * Two sources, one code path behind them:
 *  - Remote: `https://<host>/<owner>/<repo>/<branch>/<file>` — raw.githubusercontent.com or ORC_COMMUNITY_URL.
 *  - Local fixture: ORC_COMMUNITY_DIR points at a directory with the same layout (manifest.json, nodes.json,
 *    skills.json, workflows.json, skills/<id>.md) — a smoke/e2e escape hatch, never user-visible.
 *
 * The disk cache under userData/community/ holds the last snapshot plus its contentsSha, and is
 * re-validated on every load (never trusted on stale bytes). A failed fetch falls back to the cache and is
 * reported with stale: true; with no cache the listing is empty and the failure is reported.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  loadCommunityCatalog,
  parseManifest,
  catalogChanged,
  type CommunityCatalog,
  type CommunityKnownIds,
  type CommunityManifest,
  type CommunityResult,
} from '../core/community.ts';

// The feed URL — same pattern as release-config.ts. ORC_COMMUNITY_URL overrides it; the fixture override
// ORC_COMMUNITY_DIR (and the smoke/e2e escape hatch) is unaffected.
const COMMUNITY_URL = 'https://raw.githubusercontent.com/synapse/orc-community/main';
const FETCH_TIMEOUT_MS = 10_000;
const MAX_SKILL_FILES = 500;

export interface CommunityFetcherOptions {
  userDataDir: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** Overrides COMMUNITY_URL (used by tests to simulate an unconfigured feed). */
  communityUrl?: string;
}

export interface CommunityFetcher {
  list(knownIds: CommunityKnownIds, options?: { force?: boolean }): Promise<CommunityResult>;
}

interface Snapshot {
  manifest: CommunityManifest;
  /** Catalog raw text and skill markdown, keyed by catalog-relative path ('nodes.json', 'skills/<file>.md'). */
  files: Map<string, string | null>;
  /** Repo provenance recorded when this snapshot was fetched. */
  repo: string;
  /** When the snapshot was fetched; null when restored from a missing-fetchedAt cache. */
  fetchedAt: string | null;
}

const cacheDir = (userDataDir: string) => path.join(userDataDir, 'community');
const snapshotDirOf = (userDataDir: string) => path.join(cacheDir(userDataDir), 'snapshot');

const safeName = (name: string) => path.basename(name.replace(/\/+$/, '')) || 'fixture';

const repoName = (baseUrl: string): string => {
  try {
    const url = new URL(baseUrl);
    const parts = url.pathname.split('/').filter(Boolean);
    return parts.length >= 2 ? parts.slice(0, 2).join('/') : `${url.host}${url.pathname}`.replace(/\/$/, '');
  } catch { return baseUrl; }
};

// ── Source resolution ────────────────────────────────────────────────────────

interface Source {
  repo: string;
  readManifest(): CommunityManifest | Promise<CommunityManifest>;
  readFiles(): Map<string, string | null> | Promise<Map<string, string | null>>;
}

const fixtureSource = (fixtureDir: string): Source => ({
  repo: `local/${safeName(fixtureDir)}`,
  readManifest: () => {
    const raw = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'manifest.json'), 'utf8'));
    const manifest = parseManifest(raw);
    if (!manifest) throw new Error(`community fixture at ${fixtureDir} has an invalid manifest.json`);
    return manifest;
  },
  readFiles: () => {
    const rawOf = (file: string) => {
      try { return JSON.parse(fs.readFileSync(path.join(fixtureDir, file), 'utf8')); }
      catch (error) { throw new Error(`community fixture at ${fixtureDir} has an unreadable ${file}: ${error instanceof Error ? error.message : String(error)}`); }
    };
    rawOf('nodes.json'); rawOf('skills.json'); rawOf('workflows.json');
    const files = new Map<string, string | null>();
    for (const file of ['nodes.json', 'skills.json', 'workflows.json']) files.set(file, fs.readFileSync(path.join(fixtureDir, file), 'utf8'));
    const skillsDir = path.join(fixtureDir, 'skills');
    if (fs.existsSync(skillsDir)) {
      for (const entry of fs.readdirSync(skillsDir)) {
        files.set(`skills/${entry}`, fs.readFileSync(path.join(skillsDir, entry), 'utf8'));
      }
    }
    return files;
  },
});

const remoteSource = (baseUrl: string, fetchImpl: typeof fetch): Source => {
  const root = baseUrl.replace(/\/+$/, '');
  const fetchText = async (file: string): Promise<string> => {
    const url = `${root}/${file}`;
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`GET ${url} → HTTP ${response.status}`);
    return await response.text();
  };
  return {
    repo: repoName(root),
    readManifest: async () => {
      const text = await fetchText('manifest.json');
      const manifest = parseManifest(JSON.parse(text));
      if (!manifest) throw new Error('community manifest is invalid');
      return manifest;
    },
    readFiles: async () => {
      const [nodesText, skillsText, workflowsText] = await Promise.all([
        fetchText('nodes.json'),
        fetchText('skills.json'),
        fetchText('workflows.json'),
      ]);
      // A broken catalog is never a usable snapshot.
      JSON.parse(nodesText); JSON.parse(skillsText); JSON.parse(workflowsText);
      const files = new Map<string, string | null>([
        ['nodes.json', nodesText],
        ['skills.json', skillsText],
        ['workflows.json', workflowsText],
      ]);
      await Promise.all(skillFileNames(skillsText).map(async (file) => {
        try {
          const text = await fetchText(`skills/${file}`);
          files.set(`skills/${file}`, text);
        } catch {
          files.set(`skills/${file}`, null);
        }
      }));
      return files;
    },
  };
};

const skillFileNames = (skillsText: string): string[] => {
  const names = new Set<string>();
  try {
    for (const entry of JSON.parse(skillsText) ?? []) {
      const file = (entry as { instructionsFile?: unknown })?.instructionsFile;
      if (typeof file === 'string' && /^[a-z0-9-]+\.md$/.test(file)) names.add(file);
    }
  } catch { /* unreadable catalog → empty; the loader reports the skips */ }
  // Deliberately silent: entries past MAX_SKILL_FILES are dropped without a skip reason — at that
  // scale the repo is either malformed or deliberately huge, and the listing would not be usable
  // in practice. Raise or rework here rather than report.
  return [...names].slice(0, MAX_SKILL_FILES);
};

// ── Cache ────────────────────────────────────────────────────────────────────

const readSnapshotFromDisk = (userDataDir: string): Snapshot | null => {
  const snapshotDir = snapshotDirOf(userDataDir);
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(cacheDir(userDataDir), 'meta.json'), 'utf8'));
    const manifest = parseManifest({ version: meta?.version, generatedAt: meta?.generatedAt ?? meta?.fetchedAt, contentsSha: meta?.contentsSha });
    if (!manifest) return null;
    const files = new Map<string, string | null>();
    for (const file of ['nodes.json', 'skills.json', 'workflows.json']) {
      files.set(file, fs.readFileSync(path.join(snapshotDir, file), 'utf8'));
    }
    const skillsDir = path.join(snapshotDir, 'skills');
    if (fs.existsSync(skillsDir)) {
      for (const entry of fs.readdirSync(skillsDir)) {
        files.set(`skills/${entry}`, fs.readFileSync(path.join(skillsDir, entry), 'utf8'));
      }
    }
    return {
      manifest,
      files,
      repo: typeof meta?.repo === 'string' && meta.repo ? meta.repo : 'unconfigured',
      fetchedAt: typeof meta?.fetchedAt === 'string' ? meta.fetchedAt : null,
    };
  } catch {
    return null;
  }
};

const writeSnapshotToDisk = (userDataDir: string, manifest: CommunityManifest, files: Map<string, string | null>, repo: string, fetchedAt: string): void => {
  try {
    const snapshotDir = snapshotDirOf(userDataDir);
    fs.mkdirSync(path.join(snapshotDir, 'skills'), { recursive: true });
    for (const [relative, text] of files) {
      if (text === null) continue; // a missing skill file is indistinguishable from a missing entry
      const target = path.join(snapshotDir, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(`${target}.tmp`, text);
      fs.renameSync(`${target}.tmp`, target);
    }
    // Clear skills files that no longer exist in the snapshot (a stale file would survive forever).
    for (const stale of fs.readdirSync(path.join(snapshotDir, 'skills'))) {
      if (!files.has(`skills/${stale}`)) {
        try { fs.rmSync(path.join(snapshotDir, 'skills', stale), { force: true }); } catch { /* best effort */ }
      }
    }
    fs.writeFileSync(path.join(cacheDir(userDataDir), 'meta.json'), JSON.stringify({
      version: manifest.version,
      generatedAt: manifest.generatedAt,
      fetchedAt,
      contentsSha: manifest.contentsSha,
      repo,
    }));
  } catch { /* cache is best-effort; validation failures must not crash the listing */ }
};

// ── Validation ───────────────────────────────────────────────────────────────

const parseRaw = (files: Map<string, string | null>) => {
  const parsedOf = (name: string): unknown => {
    const text = files.get(name);
    return text ? (JSON.parse(text) as unknown) : undefined;
  };
  return { nodes: parsedOf('nodes.json'), skills: parsedOf('skills.json'), workflows: parsedOf('workflows.json') };
};

const validate = (manifest: CommunityManifest, files: Map<string, string | null>, repo: string, knownIds: CommunityKnownIds): CommunityCatalog => {
  return loadCommunityCatalog(parseRaw(files), (filename) => files.get(`skills/${filename}`) ?? null, knownIds, { repo, sha: manifest.contentsSha });
};

// ── Fetcher ──────────────────────────────────────────────────────────────────

export function createCommunityFetcher(options: CommunityFetcherOptions): CommunityFetcher {
  const { userDataDir } = options;
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const communityUrl = options.communityUrl ?? COMMUNITY_URL;

  return {
    async list(knownIds: CommunityKnownIds, { force = false }: { force?: boolean } = {}): Promise<CommunityResult> {
      const cached = readSnapshotFromDisk(userDataDir);
      const fixtureDir = env.ORC_COMMUNITY_DIR?.trim();
      const baseUrl = env.ORC_COMMUNITY_URL?.trim() || communityUrl;
      let source: Source;
      try {
        if (fixtureDir) source = fixtureSource(fixtureDir);
        else if (baseUrl) source = remoteSource(baseUrl, fetchImpl);
        else throw new Error('community feed is not configured (set ORC_COMMUNITY_URL or ORC_COMMUNITY_DIR)');
        const manifest = await source.readManifest();

        // Unchanged content: reuse the cached snapshot (re-validated) instead of refetching files.
        if (!force && cached && !catalogChanged(cached.manifest, manifest)) {
          const catalog = validate(cached.manifest, cached.files, cached.repo, knownIds);
          return { ...catalog, fetchedAt: cached.fetchedAt, stale: false };
        }

        const files = await source.readFiles();
        const catalog = validate(manifest, files, source.repo, knownIds);
        const fetchedAt = new Date().toISOString();
        writeSnapshotToDisk(userDataDir, manifest, files, source.repo, fetchedAt);
        return { ...catalog, fetchedAt, stale: false };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (cached) {
          const catalog = validate(cached.manifest, cached.files, cached.repo, knownIds);
          return { ...catalog, fetchedAt: cached.fetchedAt, stale: true, error: message };
        }
        return { nodes: [], skills: [], workflows: [], skipped: [], fetchedAt: null, stale: false, error: message };
      }
    },
  };
}
