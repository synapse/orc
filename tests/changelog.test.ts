import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ChangelogController, jsonChangelogStorage, type ChangelogStorage } from "../src/main/changelog.ts";
import type { DesktopChangelogState } from "../src/core/changelog.ts";

class MemoryStorage implements ChangelogStorage {
  value: unknown = { notes: [] };
  read() { return JSON.parse(JSON.stringify(this.value)); }
  write(record: unknown) { this.value = JSON.parse(JSON.stringify(record)); }
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function fixture(options: {
  current?: string;
  packaged?: boolean;
  storage?: MemoryStorage;
  loadNotes?: (version: string) => Promise<string | null>;
} = {}) {
  const storage = options.storage ?? new MemoryStorage();
  const fetched: string[] = [];
  const states: DesktopChangelogState[] = [];
  const controller = new ChangelogController({
    current: options.current ?? "1.0.0",
    packaged: options.packaged ?? true,
    storage,
    loadNotes: async (version) => {
      fetched.push(version);
      return options.loadNotes ? options.loadNotes(version) : "# Notes\n\n- fixed";
    },
    publish: (state) => states.push(state),
  });
  return { controller, storage, fetched, states };
}
async function nextLaunch(storage: MemoryStorage, current: string, loadNotes?: (version: string) => Promise<string | null>) {
  const next = fixture({ storage, current, loadNotes });
  next.controller.start();
  await flush();
  return { ...next, storage };
}

test("a first launch records a baseline; a later update opens its own release once", async () => {
  const first = fixture({ loadNotes: async () => { throw new Error("must not fetch"); } });
  first.controller.start();
  const fresh = first.storage.read();
  assert.equal(fresh.baselineVersion, "1.0.0");
  assert.equal(first.controller.state.open, false);
  assert.deepEqual(first.fetched, []);

  const updated = await nextLaunch(first.storage, "1.1.0", async (version) => {
    assert.equal(version, "1.1.0");
    return "# New\n\n- One";
  });
  assert.equal(updated.controller.state.open, true);
  assert.equal(updated.controller.state.status, "ready");
  assert.match(updated.controller.state.markdown ?? "", /# New/);
  assert.deepEqual(updated.fetched, ["1.1.0"]);
  updated.controller.presented();
  updated.controller.close();
  assert.equal(updated.storage.read().pendingVersion, undefined);

  const reopened = await nextLaunch(first.storage, "1.1.0", async () => { throw new Error("cached notes must work offline"); });
  assert.equal(reopened.controller.state.open, false);
  reopened.controller.openFromMenu();
  assert.equal(reopened.controller.state.open, true);
  assert.equal(reopened.controller.state.status, "ready");
  await flush();
  // A menu open tries to refresh, but offline it keeps the cached notes.
  assert.deepEqual(reopened.fetched, ["1.1.0"]);
  assert.match(reopened.controller.state.markdown ?? "", /# New/);
});

test("verified download notes win over network fetching, but only for their version", async () => {
  const first = fixture();
  first.controller.start();
  first.controller.rememberNotes("2.0.0", "# Two");
  assert.equal(first.controller.state.open, false);
  const updated = await nextLaunch(first.storage, "2.0.0", async () => { throw new Error("must use verified notes"); });
  assert.equal(updated.controller.state.open, true);
  assert.match(updated.controller.state.markdown ?? "", /# Two/);
  assert.deepEqual(updated.fetched, []);
  updated.controller.close();
  const refreshed = fixture({ storage: first.storage, current: "2.0.0", loadNotes: async () => { throw new Error("must fall back to verified notes"); } });
  refreshed.controller.openFromMenu();
  assert.equal(refreshed.controller.state.status, "ready");
  await flush();
  // A menu open tries to refresh, but when unreachable the verified notes stand.
  assert.deepEqual(refreshed.fetched, ["2.0.0"]);
  assert.match(refreshed.controller.state.markdown ?? "", /# Two/);
});

test("downgrades, same-version launches and a corrupt baseline never prompt", async () => {
  const original = fixture({ current: "2.0.0" });
  original.controller.start();
  const same = await nextLaunch(original.storage, "2.0.0", async () => "# shouldn't appear");
  assert.equal(same.controller.state.open, false);
  assert.deepEqual(same.fetched, []);
  const downgrade = await nextLaunch(original.storage, "1.9.0", async () => "# shouldn't appear");
  assert.equal(downgrade.controller.state.open, false);
  assert.deepEqual(downgrade.fetched, []);

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "orc-changelog-"));
  const file = path.join(temp, "changelog.json");
  fs.writeFileSync(file, "{not json");
  const storage = jsonChangelogStorage(file);
  const states: DesktopChangelogState[] = [];
  const bad = new ChangelogController({
    current: "9.0.0", packaged: true, storage, loadNotes: async () => "bad",
    publish: (state) => states.push(state),
  });
  bad.start();
  assert.equal(bad.state.open, false);
  assert.equal(storage.read().baselineVersion, "9.0.0");
  fs.rmSync(temp, { recursive: true, force: true });
});

test("a crash before presentation retries the pending update without refetching once cached", async () => {
  // Closing counts as seeing it, so start from a pristine update and never present or close it.
  const storage = new MemoryStorage();
  const start = fixture({ storage, loadNotes: () => new Promise(() => {}) });
  start.controller.start();
  const up = await nextLaunch(storage, "1.1.0", () => new Promise(() => {}));
  assert.equal(up.controller.state.open, true);
  assert.equal(up.controller.state.status, "loading");
  const retry = await nextLaunch(storage, "1.1.0", async () => "# Recovered");
  assert.equal(retry.controller.state.open, true);
  assert.equal(retry.controller.state.status, "ready");
  retry.controller.presented();
  const later = await nextLaunch(storage, "1.1.0", async () => { throw new Error("must not fetch"); });
  assert.equal(later.controller.state.open, false);
});

test("loading can be closed without the response reopening the dialog, and a menu click refreshes it", async () => {
  let finish!: (value: string) => void;
  const notes = fixture({ current: "1.0.0" });
  notes.controller.start();
  const updated = await nextLaunch(notes.storage, "1.1.0", () => new Promise((resolve) => { finish = resolve; }));
  // nextLaunch flushed while the promise was unsettled.
  assert.equal(updated.controller.state.status, "loading");
  updated.controller.close();
  assert.equal(updated.controller.state.open, false);
  finish("# Arrived later");
  await flush();
  assert.equal(updated.controller.state.open, false);
  assert.equal(updated.controller.state.status, "ready");
  updated.controller.openFromMenu();
  assert.equal(updated.controller.state.open, true);
  assert.equal(updated.fetched.length, 2);
});

test("a failed fetch is distinct from empty notes and retries on request", async () => {
  const first = fixture();
  first.controller.start();
  let attempts = 0;
  const updated = await nextLaunch(first.storage, "1.1.0", async () => {
    if (attempts++ === 0) throw new Error("GitHub is unavailable");
    return "";
  });
  assert.equal(updated.controller.state.status, "error");
  assert.match(updated.controller.state.message ?? "", /unavailable/);
  updated.controller.retry();
  await flush();
  assert.equal(updated.controller.state.open, true);
  assert.equal(updated.controller.state.status, "empty");
  assert.equal(updated.fetched.length, 2);
  updated.controller.close();
  updated.controller.openFromMenu();
  assert.equal(updated.controller.state.status, "empty");
  assert.equal(updated.fetched.length, 3);
});

test("a menu open refreshes cached notes so post-publish edits show, falling back to the cache offline", async () => {
  const storage = new MemoryStorage();
  storage.value = { baselineVersion: "1.0.0", notes: [{ version: "1.0.0", markdown: "# Old" }] };
  const edited = fixture({ storage, loadNotes: async () => "# Edited after publishing" });
  edited.controller.start();
  assert.deepEqual(edited.fetched, []);
  edited.controller.openFromMenu();
  assert.equal(edited.controller.state.status, "ready");
  assert.match(edited.controller.state.markdown ?? "", /# Old/);
  await flush();
  assert.deepEqual(edited.fetched, ["1.0.0"]);
  assert.match(edited.controller.state.markdown ?? "", /# Edited after publishing/);
  assert.match(storage.read().notes[0].markdown, /# Edited after publishing/);

  const offline = fixture({ storage, loadNotes: async () => { throw new Error("offline"); } });
  offline.controller.start();
  offline.controller.openFromMenu();
  await flush();
  assert.deepEqual(offline.fetched, ["1.0.0"]);
  assert.equal(offline.controller.state.status, "ready");
  assert.match(offline.controller.state.markdown ?? "", /# Edited after publishing/);
});

test("development builds leave launch history and automatic dialogs alone", () => {
  const first = fixture({ packaged: false });
  first.controller.start();
  assert.equal(first.controller.state.open, false);
  assert.deepEqual(first.storage.read(), { notes: [] });
  first.controller.rememberNotes("1.0.0", "# Manual");
  first.controller.openFromMenu();
  assert.equal(first.controller.state.status, "ready");
});
