import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  bundleName,
  updateBundleName,
  desktopTarget,
  type DesktopTarget,
  newerVersion,
  releaseVersion,
  repository,
  releaseSource,
} from "../src/main/release-config.ts";
import {
  checkLatest,
  downloadUpdate,
  expectedChecksum,
  fileChecksum,
  installedReleaseNotes,
  selectUpdate,
  type GitHubCommand,
} from "../src/main/updates.ts";
const target = desktopTarget();
const release = (
  version = "0.2.0",
  target: DesktopTarget = desktopTarget(),
) => ({
  tag_name: `v${version}`,
  draft: false,
  prerelease: false,
  assets: [
    { name: updateBundleName(version, target), state: "uploaded", size: 1024 },
    { name: "SHA256SUMS", state: "uploaded", size: 200 },
  ],
});
test("stable versions and bundle names cannot inject flags or paths", () => {
  assert.equal(newerVersion("0.10.0", "0.9.2"), true);
  assert.equal(newerVersion("0.1.0", "0.1.0"), false);
  assert.equal(newerVersion("0.1.0", "0.2.0"), false);
  for (const value of [
    "../0.1.0",
    "v1.0.0",
    "1.0.0-beta",
    "01.2.0",
    "--help",
    "1.2.3\n",
  ])
    assert.throws(() => releaseVersion(value));
  assert.throws(() => bundleName("1.0.0", "../arm64" as DesktopTarget));
  assert.throws(() => bundleName("1.0.0", "mac-arm64", "../zip"));
});
test("updates require complete stable release assets for this architecture", () => {
  assert.equal(selectUpdate(release(), "0.1.0", target)?.version, "0.2.0");
  assert.equal(selectUpdate(release(), "0.2.0", target), undefined);
  assert.equal(
    selectUpdate({ ...release(), draft: true }, "0.1.0", target),
    undefined,
  );
  assert.equal(
    selectUpdate({ ...release(), prerelease: true }, "0.1.0", target),
    undefined,
  );
  assert.throws(() =>
    selectUpdate({ ...release(), assets: [] }, "0.1.0", target),
  );
  assert.throws(() =>
    selectUpdate(
      release(),
      "0.1.0",
      target === "mac-arm64" ? "win-x64" : "mac-arm64",
    ),
  );
});
test("empty feeds and unordered releases do not trigger a downgrade", async () => {
  assert.equal(await checkLatest("0.1.0", target, async () => "[]"), undefined);
  const update = await checkLatest("0.1.0", target, async (args) => {
    assert.equal(args[0], "api");
    assert.ok(
      args.some((arg) =>
        arg.includes(`repos/${releaseSource.owner}/${releaseSource.repo}/releases`),
      ),
    );
    return JSON.stringify([
      release("0.1.1"),
      { ...release("9.0.0"), prerelease: true },
      release("0.3.0"),
    ]);
  });
  assert.equal(update?.version, "0.3.0");
});
test("selected releases carry their Markdown description, including a known empty one", async () => {
  assert.equal(selectUpdate({ ...release(), body: "# Fixed\n\n- a bug" }, "0.1.0", target)?.notes, "# Fixed\n\n- a bug");
  assert.equal(selectUpdate({ ...release(), body: null }, "0.1.0", target)?.notes, "");
  assert.throws(() => selectUpdate({ ...release(), body: 42 }, "0.1.0", target), /description/);
});
test("installed notes fetch the exact release instead of the latest release", async () => {
  let asked = "";
  const notes = await installedReleaseNotes("1.2.3", async (args) => {
    asked = args.at(-1) ?? "";
    return JSON.stringify({ tag_name: "v1.2.3", draft: false, prerelease: false, body: "## Fixed" });
  });
  assert.equal(notes, "## Fixed");
  assert.match(asked, /releases\/tags\/v1\.2\.3$/);
  assert.equal(await installedReleaseNotes("1.2.3", async () => JSON.stringify({ tag_name: "v1.2.3", body: null })), "");
  await assert.rejects(
    () => installedReleaseNotes("1.2.3", async () => JSON.stringify({ tag_name: "v9.9.9", body: "wrong" })),
    /installed Orc release/,
  );
  await assert.rejects(() => installedReleaseNotes("1.2.3", async () => JSON.stringify({ tag_name: "v1.2.3", draft: true, body: "draft" })), /installed Orc release/);
});

test("checksums require one exact asset entry", () => {
  const hash = "a".repeat(64);
  assert.equal(expectedChecksum(`${hash}  app.zip\n`, "app.zip"), hash);
  assert.throws(() => expectedChecksum(`${hash}  other.zip\n`, "app.zip"));
  assert.throws(() =>
    expectedChecksum(`${hash}  app.zip\n${hash}  app.zip`, "app.zip"),
  );
});
test("private updates use gh, verify bytes, and reuse only verified cached bundles", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "orc-update-test-"),
  );
  const update = selectUpdate(release(), "0.1.0", target)!;
  let requests = 0;
  const gh: GitHubCommand = async (args) => {
    requests++;
    assert.ok(args.includes(repository));
    assert.ok(args.includes(update.asset));
    const directory = args[args.indexOf("--dir") + 1]!;
    const archive = path.join(directory, update.asset);
    await fs.writeFile(archive, "fixture archive");
    await fs.writeFile(
      path.join(directory, "SHA256SUMS"),
      `${await fileChecksum(archive)}  ${update.asset}\n`,
    );
    return "";
  };
  try {
    const downloaded = await downloadUpdate(update, root, gh);
    assert.equal(await fs.readFile(downloaded, "utf8"), "fixture archive");
    assert.equal(await downloadUpdate(update, root, gh), downloaded);
    assert.equal(requests, 1);
    await assert.rejects(() =>
      downloadUpdate({ ...update, asset: "../../bad.zip" }, root, gh),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("corrupted and interrupted downloads are discarded", async () => {
  for (const interrupt of [true, false]) {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "orc-update-test-"),
    );
    const update = selectUpdate(release(), "0.1.0", target)!;
    try {
      await assert.rejects(
        downloadUpdate(update, root, async (args) => {
          if (interrupt) throw new Error("Download interrupted");
          const directory = args[args.indexOf("--dir") + 1]!;
          await fs.writeFile(path.join(directory, update.asset), "tampered");
          await fs.writeFile(
            path.join(directory, "SHA256SUMS"),
            `${"a".repeat(64)}  ${update.asset}\n`,
          );
          return "";
        }),
      );
      assert.deepEqual(await fs.readdir(root), []);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }
});

test("only Apple Silicon Macs, Windows x64, and Linux x64 are targeted", () => {
  assert.equal(desktopTarget("darwin", "arm64"), "mac-arm64");
  assert.equal(desktopTarget("win32", "x64"), "win-x64");
  assert.equal(desktopTarget("linux", "x64"), "linux-x64");
  assert.throws(() => desktopTarget("darwin", "x64"));
  assert.throws(() => desktopTarget("win32", "arm64"));
  assert.throws(() => desktopTarget("linux", "arm64"));
  assert.throws(() => desktopTarget("linux", "ia32"));
  assert.equal(
    selectUpdate(release("0.3.0", "mac-arm64"), "0.1.0", "mac-arm64")?.asset,
    "Orc-0.3.0-mac-arm64.zip",
  );
  assert.equal(
    selectUpdate(release("0.3.0", "win-x64"), "0.1.0", "win-x64")?.asset,
    "Orc-0.3.0-win-x64.exe",
  );
  assert.equal(
    selectUpdate(release("0.3.0", "linux-x64"), "0.1.0", "linux-x64")?.asset,
    "Orc-0.3.0-linux-x64.AppImage",
  );
});

test("linux bundles are named AppImages and cannot inject paths", () => {
  assert.equal(
    bundleName("1.0.0", "linux-x64", "AppImage"),
    "Orc-1.0.0-linux-x64.AppImage",
  );
  assert.equal(
    updateBundleName("1.0.0", "linux-x64"),
    "Orc-1.0.0-linux-x64.AppImage",
  );
  assert.throws(() => bundleName("1.0.0", "linux-x64", "zip"));
  assert.throws(() => bundleName("1.0.0", "linux-x64", "exe"));
  assert.throws(() => bundleName("1.0.0", "linux-x64", "../AppImage"));
});
