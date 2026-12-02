import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  bundleName,
  checksumFile,
  newerVersion,
  releaseVersion,
  repository,
  repositoryUrl,
  releaseSource,
  releaseBranch,
} from "../src/main/release-config.ts";
import { capture, npm, packageInfo, run } from "./desktop-common.ts";
import { auditReleaseDependencies, knownBuildAdvisoryFlag } from "./release-audit.ts";
import { prepareRelease } from "./release-prepare.ts";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const allowKnownBuildAdvisory = args.includes(knownBuildAdvisoryFlag);
const requested = args.filter((arg) => arg !== "--dry-run" && arg !== knownBuildAdvisoryFlag);
if (requested.length > 1)
  throw new Error(
    `Usage: npm run desktop:release -- [patch|minor|major|X.Y.Z] [--dry-run] [${knownBuildAdvisoryFlag}]`,
  );
const current = (await packageInfo()).version;
const bump = requested[0] ?? "patch";
const parts = releaseVersion(current).split(".").map(Number);
const next = releaseVersion(
  bump === "patch"
    ? `${parts[0]}.${parts[1]}.${parts[2]! + 1}`
    : bump === "minor"
      ? `${parts[0]}.${parts[1]! + 1}.0`
      : bump === "major"
        ? `${parts[0]! + 1}.0.0`
        : bump,
);
if (!newerVersion(next, current))
  throw new Error("The release version must be newer than package.json.");
const tag = `v${next}`;
const files = [
  bundleName(next, "mac-arm64"),
  bundleName(next, "mac-arm64", "dmg"),
  bundleName(next, "win-x64"),
  bundleName(next, "win-x64", "exe"),
  bundleName(next, "linux-x64", "AppImage"),
  checksumFile,
].map((file) => path.join("release", file));
if (dryRun) {
  if (allowKnownBuildAdvisory) console.warn(`Preview includes explicit acceptance of the build-only picomatch (4.0.7) and tar (7.x) advisories through 2026-12-18; all other high/critical findings still block.`);
  console.log(
    `Release ${current} → ${next} to ${repository}\nRequire clean ${releaseBranch}; test and audit; bump version; build macOS arm64, Windows x64, and Linux x64 bundles; commit version; push ${releaseBranch} and ${tag}; create draft; upload ${files.join(", ")}; publish as latest.\nNo files, tags, pushes, or releases were changed.`,
  );
} else {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error(
      "Create three-platform desktop releases on Apple Silicon macOS.",
    );
  const branch = (
    await capture("git", ["branch", "--show-current"])
  ).stdout.trim();
  const dirty = (await capture("git", ["status", "--porcelain"])).stdout;
  const remote = (await capture("git", ["remote", "get-url", "origin"])).stdout
    .trim()
    .replace(/\.git$/, "");
  if (branch !== releaseBranch || dirty)
    throw new Error(
      `Commit your work and run releases from a clean ${releaseBranch} branch.`,
    );
  if (remote !== repositoryUrl)
    throw new Error(
      "origin must point to the configured Orc release repository.",
    );
  await run("gh", [
    "api",
    "--hostname",
    releaseSource.host,
    `repos/${releaseSource.owner}/${releaseSource.repo}`,
    "--silent",
  ]);
  await run("git", ["fetch", "origin", releaseBranch, "--tags"]);
  const head = (await capture("git", ["rev-parse", "HEAD"])).stdout.trim();
  const upstream = (
    await capture("git", ["rev-parse", `origin/${releaseBranch}`])
  ).stdout.trim();
  if (head !== upstream)
    throw new Error(
      `Push/pull ${releaseBranch} before releasing; local HEAD must match origin/${releaseBranch}.`,
    );
  const tags = (await capture("git", ["tag", "--list", tag])).stdout.trim();
  if (tags) throw new Error(`${tag} already exists. Choose a new version.`);
  await npm("run", "check");
  await auditReleaseDependencies(allowKnownBuildAdvisory);
  await prepareRelease(
    process.cwd(),
    () => npm("version", next, "--no-git-tag-version", "--ignore-scripts"),
    async () => {
      await npm("run", "desktop:bundle");
      await npm(
        "run",
        "test:desktop",
        "--",
        "release/mac-arm64/Orc.app/Contents/MacOS/Orc",
      );
    },
  );
  await run("git", ["add", "package.json", "package-lock.json"]);
  await run("git", ["commit", "-m", `chore: release ${tag}`]);
  await run("git", ["tag", "-a", tag, "-m", `Orc ${next}`]);
  await run("git", [
    "push",
    "--atomic",
    "origin",
    `HEAD:${releaseBranch}`,
    `refs/tags/${tag}`,
  ]);
  const temporary = await fs.mkdtemp(
    path.join(os.tmpdir(), "orc-release-"),
  );
  try {
    const notes = path.join(temporary, "notes.md");
    await fs.writeFile(
      notes,
      `## Desktop app\n\n- Visual orchestrator for CLI agents, with macOS arm64 DMG/ZIP, Windows x64 installer/ZIP, and Linux x64 AppImage bundles.\n- Automatic GitHub update checks and checksum-verified background downloads; installation is manual.\n\n## Installation\n\nCopy Orc.app to Applications on macOS, run the Windows EXE installer, or download and run the Linux AppImage. These builds use local signing only and are not notarized. Agent CLIs and an authenticated GitHub CLI must be installed separately. Your projects and workflows are stored separately from the app. See the [installation and updates guide](${repositoryUrl}/blob/${tag}/docs/DESKTOP.md).\n\nWindows bundles are provided but native workflow execution has not been certified; packaged smoke validation runs on macOS.\n`,
    );
    await run("gh", [
      "release",
      "create",
      tag,
      ...files,
      "--repo",
      repository,
      "--verify-tag",
      "--draft",
      "--title",
      `Orc ${next}`,
      "--generate-notes",
      "--notes-file",
      notes,
    ]);
    await run("gh", [
      "release",
      "edit",
      tag,
      "--repo",
      repository,
      "--draft=false",
      "--latest",
    ]);
    console.log(`Published ${repositoryUrl}/releases/tag/${tag}`);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
