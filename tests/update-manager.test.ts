import { test } from "node:test";
import assert from "node:assert/strict";
import {
  UpdateManager,
  trustedUpdateOrigin,
} from "../src/main/update-manager.ts";
const update = { version: "0.3.0", tag: "v0.3.0", asset: "verified.zip" };
function fixture(
  overrides: Partial<ConstructorParameters<typeof UpdateManager>[0]> = {},
) {
  const revealed: string[] = [];
  const installed: string[] = [];
  let quits = 0;
  let checks = 0,
    downloads = 0;
  const manager = new UpdateManager({
    current: "0.2.0",
    packaged: true,
    check: async () => {
      checks++;
      return update;
    },
    download: async () => {
      downloads++;
      return "/private/verified.zip";
    },
    install: async (file) => {
      installed.push(file);
    },
    quit: () => {
      quits++;
    },
    reveal: (file) => {
      revealed.push(file);
    },
    publish: () => {},
    ...overrides,
  });
  return { manager, revealed, installed, quits: () => quits, counts: () => [checks, downloads] };
}
test("verified update can be dismissed, revealed and reopened without automatic repeat downloads", async () => {
  const s = fixture();
  await s.manager.check();
  assert.equal(s.manager.state.status, "ready");
  assert.equal(s.manager.state.visible, true);
  assert.ok(!JSON.stringify(s.manager.state).includes("/private"));
  s.manager.showDownload();
  assert.deepEqual(s.revealed, ["/private/verified.zip"]);
  s.manager.dismiss();
  await s.manager.check();
  assert.equal(s.manager.state.visible, false);
  assert.deepEqual(s.counts(), [2, 1]);
  await s.manager.check(true);
  assert.equal(s.manager.state.visible, true);
});
test("dismissal while downloading remains dismissed and concurrent checks are ignored", async () => {
  let complete!: (path: string) => void;
  const s = fixture({
    download: () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  });
  const running = s.manager.check();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(s.manager.state.status, "downloading");
  s.manager.dismiss();
  await s.manager.check(true);
  complete("/verified.zip");
  await running;
  assert.equal(s.manager.state.status, "ready");
  assert.equal(s.manager.state.visible, false);
  assert.equal(s.counts()[0], 1);
});
test("failed verification never enables reveal; manual retry reports the error", async () => {
  const s = fixture({
    download: async () => {
      throw new Error("Checksum mismatch");
    },
  });
  await s.manager.check(true);
  assert.equal(s.manager.state.status, "error");
  assert.match(s.manager.state.message, /Checksum mismatch/);
  assert.throws(() => s.manager.showDownload(), /No verified/);
  assert.deepEqual(s.revealed, []);
});
test("development, current release, failed authentication and shutdown states", async () => {
  const development = fixture({ packaged: false });
  await development.manager.check();
  assert.equal(development.manager.state.visible, false);
  await development.manager.check(true);
  assert.match(development.manager.state.message, /packaged builds/);
  const current = fixture({ check: async () => undefined });
  await current.manager.check(true);
  assert.equal(current.manager.state.status, "current");
  const failed = fixture({
    check: async () => {
      throw new Error("Sign in using gh");
    },
  });
  await failed.manager.check();
  assert.equal(failed.manager.state.visible, false);
  await failed.manager.check(true);
  assert.equal(failed.manager.state.visible, true);
  const signal = new AbortController();
  const cancelled = fixture({
    signal: signal.signal,
    download: async () => {
      signal.abort();
      return "never reveal";
    },
  });
  await cancelled.manager.check();
  assert.notEqual(cancelled.manager.state.status, "ready");
  assert.throws(() => cancelled.manager.showDownload());
});
test("only a ready verified update installs once and then quits", async () => {
  const s = fixture();
  await assert.rejects(() => s.manager.install(), /No verified update/);
  await s.manager.check();
  await s.manager.install();
  assert.deepEqual(s.installed, ["/private/verified.zip"]);
  assert.equal(s.quits(), 1);
  assert.equal(s.manager.state.status, "installing");
  assert.match(s.manager.state.message, /Restarting to install Orc 0\.3\.0/);
  await assert.rejects(() => s.manager.install(), /already running/);
});

test("install failure reports an error and no longer pretends to restart", async () => {
  const s = fixture({
    install: async () => {
      throw new Error("Cannot replace the application.");
    },
  });
  await s.manager.check();
  await s.manager.install();
  assert.equal(s.quits(), 0);
  assert.equal(s.manager.state.status, "error");
  assert.match(s.manager.state.message, /Cannot replace/);
  s.manager.showDownload();
  assert.deepEqual(s.revealed, ["/private/verified.zip"]);
});

test("update IPC origin allows only the exact local application origin", () => {
  const origin = "http://127.0.0.1:4310";
  assert.equal(trustedUpdateOrigin(origin + "/?chat=123", origin), true);
  for (const url of [
    "http://127.0.0.1:4311",
    "http://localhost:4310",
    "https://evil.test",
    "file:///tmp/a",
    "invalid",
  ])
    assert.equal(trustedUpdateOrigin(url, origin), false);
});

// Packaged Orc uses file://, whose origin alone is the string "null".
test("packaged update IPC accepts only the application file", () => {
  const app = "file:///Applications/Orc.app/Contents/Resources/app.asar/dist/index.html";
  assert.equal(trustedUpdateOrigin(app + "#settings", app), true);
  assert.equal(trustedUpdateOrigin("file:///tmp/untrusted.html", app), false);
  assert.equal(trustedUpdateOrigin("data:text/html,test", app), false);
});

test("a release description is remembered only after the archive is verified", async () => {
  const remembered: string[] = [];
  const manager = new UpdateManager({
    current: "0.2.0", packaged: true,
    check: async () => ({ ...update, notes: "# Release" }),
    download: async () => "/private/verified.zip",
    install: async () => {}, quit: () => {}, reveal: () => {}, publish: () => {},
    rememberNotes: (candidate) => remembered.push(candidate.notes ?? ""),
  });
  await manager.check();
  assert.deepEqual(remembered, ["# Release"]);
  const failed = new UpdateManager({
    current: "0.2.0", packaged: true,
    check: async () => ({ ...update, notes: "# Release" }),
    download: async () => { throw new Error("checksum failed"); },
    install: async () => {}, quit: () => {}, reveal: () => {}, publish: () => {},
    rememberNotes: (candidate) => remembered.push(candidate.notes ?? ""),
  });
  await failed.check();
  assert.deepEqual(remembered, ["# Release"]);
});
