import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { DesktopChangelogState } from "../core/changelog.ts";
import { newerVersion, releaseVersion } from "./release-config.ts";
import { MAX_RELEASE_NOTES } from "./updates.ts";

interface CachedNotes {
  version: string;
  markdown: string;
}
interface ChangelogRecord {
  baselineVersion?: string;
  pendingVersion?: string;
  notes: CachedNotes[];
}
const stableVersion = z.string().refine((value) => {
  try {
    releaseVersion(value);
    return true;
  } catch {
    return false;
  }
});
const RecordSchema = z.object({
  baselineVersion: stableVersion.optional(),
  pendingVersion: stableVersion.optional(),
  notes: z.array(z.object({ version: stableVersion, markdown: z.string().max(MAX_RELEASE_NOTES) })).max(4).default([]),
});
export interface ChangelogStorage {
  read(): ChangelogRecord;
  write(record: ChangelogRecord): void;
}
/** The updater's private state; invalid or missing files establish a fresh baseline. */
export function jsonChangelogStorage(file: string): ChangelogStorage {
  let temporary = 0;
  return {
    read() {
      try {
        const parsed = RecordSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
        return parsed.success ? parsed.data : { notes: [] };
      } catch {
        return { notes: [] };
      }
    },
    write(record) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const staged = `${file}.${process.pid}.${temporary++}.tmp`;
      fs.writeFileSync(staged, JSON.stringify(record), { mode: 0o600 });
      fs.renameSync(staged, file);
    },
  };
}

/**
 * Owns both the once-per-update notification decision and the one dialog's state.
 * Notes are cached by version; the latest available release is never substituted for the
 * release that is actually installed.
 */
export class ChangelogController {
  state: DesktopChangelogState;
  private record: ChangelogRecord;
  private started = false;
  private request = 0;
  private saved: ChangelogStorage;
  private current: string;
  private packaged: boolean;
  private loadNotes: (version: string) => Promise<string | null>;
  private publishState: (state: DesktopChangelogState) => void;

  constructor(dependencies: {
    current: string;
    packaged: boolean;
    storage: ChangelogStorage;
    loadNotes(version: string): Promise<string | null>;
    publish(state: DesktopChangelogState): void;
  }) {
    this.current = dependencies.current;
    this.packaged = dependencies.packaged;
    this.saved = dependencies.storage;
    this.loadNotes = dependencies.loadNotes;
    this.publishState = dependencies.publish;
    this.record = this.saved.read();
    this.state = { open: false, version: this.current, status: "idle" };
  }

  private persist() {
    try {
      this.saved.write({ ...this.record, notes: [...this.record.notes] });
    } catch {
      /* Update tracking and cached notes are an enhancement; a full disk must not block Orc. */
    }
  }

  private set(state: DesktopChangelogState) {
    this.state = state;
    this.publishState({ ...state });
  }

  private cached(version: string) {
    return this.record.notes.find((note) => note.version === version)?.markdown;
  }

  /** Decide whether this packaged launch follows an update, and remember it for later launches. */
  start() {
    if (this.started || !this.packaged) return;
    this.started = true;
    const previous = this.record.baselineVersion;
    let pending = this.record.pendingVersion;
    let upgrade = false;
    try {
      upgrade = previous !== undefined && newerVersion(this.current, previous);
    } catch {
      /* A development or malformed version is never an installed-release upgrade. */
    }
    if (upgrade) pending = this.current;
    else if (previous === undefined || pending !== this.current) pending = undefined;
    this.record = { ...this.record, baselineVersion: this.current, pendingVersion: pending };
    this.persist();
    if (pending === this.current) this.showCurrent();
  }

  /**
   * A description captured from the verified update archive, or a successfully fetched
   * installed-release description. This never opens the dialog.
   */
  rememberNotes(version: string, markdown: string) {
    try { releaseVersion(version); } catch { return; }
    if (markdown.length > MAX_RELEASE_NOTES) return;
    this.record = {
      ...this.record,
      notes: [{ version, markdown }, ...this.record.notes.filter((note) => note.version !== version)].slice(0, 4),
    };
    this.persist();
    if (version === this.current && !this.state.open && this.state.status === "idle") {
      this.set({ open: false, version: this.current, status: markdown ? "ready" : "empty", markdown });
    }
  }

  /**
   * The native menu can reopen the changelog at any time. An explicit open is a deliberate
   * request for the current notes, so it refreshes from GitHub in the background (the cached
   * copy is shown first) — release descriptions edited after publishing must not stay stale.
   * Automatic post-update launches keep using the cache via showCurrent().
   */
  openFromMenu() {
    if (this.state.open) return;
    const markdown = this.cached(this.current);
    if (markdown !== undefined) {
      this.set({ open: true, version: this.current, status: markdown ? "ready" : "empty", markdown });
      void this.refreshCached();
      return;
    }
    void this.fetchCurrent();
  }

  /** Replace a cached copy with the live one when reachable; silently keep the cache otherwise. */
  private async refreshCached() {
    const version = this.current;
    const request = ++this.request;
    try {
      const markdown = await this.loadNotes(version);
      if (request !== this.request || version !== this.current || markdown === null) return;
      this.rememberNotes(version, markdown);
      this.set({ open: this.state.open, version, status: markdown ? "ready" : "empty", markdown });
    } catch {
      /* Offline or GitHub unreachable: the cached notes already on screen stand. */
    }
  }

  private showCurrent() {
    if (this.state.open) return;
    if (this.state.status === "ready" || this.state.status === "empty" || this.state.status === "loading") {
      this.set({ ...this.state, open: true });
      return;
    }
    const markdown = this.state.status === "error" ? undefined : this.cached(this.current);
    if (markdown !== undefined) {
      this.set({ open: true, version: this.current, status: markdown ? "ready" : "empty", markdown });
      return;
    }
    void this.fetchCurrent();
  }

  private async fetchCurrent() {
    const version = this.current;
    const request = ++this.request;
    this.set({ open: true, version, status: "loading" });
    try {
      const markdown = await this.loadNotes(version);
      if (request !== this.request || version !== this.current) return;
      if (markdown === null) {
        this.set({ open: this.state.open, version, status: "empty" });
        return;
      }
      this.rememberNotes(version, markdown);
      this.set({ open: this.state.open, version, status: markdown ? "ready" : "empty", markdown });
    } catch (error) {
      if (request !== this.request || version !== this.current) return;
      this.set({
        open: this.state.open,
        version,
        status: "error",
        message: error instanceof Error ? error.message : "The release notes could not be loaded.",
      });
    }
  }

  retry() {
    if (this.state.status === "error" && !this.state.open) this.set({ ...this.state, open: true });
    if (this.state.status === "error") void this.fetchCurrent();
  }

  close() {
    if (!this.state.open) return;
    this.presented();
    this.set({ ...this.state, open: false });
  }

  /** A renderer confirms that the dialog was mounted, so a crash before showing retries next launch. */
  presented() {
    if (!this.state.open || this.record.pendingVersion !== this.current) return;
    this.record = { ...this.record, pendingVersion: undefined };
    this.persist();
  }
}
