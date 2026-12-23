import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import {
  updateBundleName,
  desktopTarget,
  type DesktopTarget,
  checksumFile,
  newerVersion,
  releaseVersion,
  releaseSource,
  repository,
} from "./release-config.ts";
const exec = promisify(execFile);
export type GitHubCommand = (
  args: string[],
  signal?: AbortSignal,
) => Promise<string>;
export const githubCommand: GitHubCommand = async (args, signal) => {
  try {
    const { stdout } = await exec("gh", args, {
      signal,
      timeout: args[0] === "api" ? 30_000 : 15 * 60_000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    });
    return stdout;
  } catch {
    throw new Error(
      `GitHub update access failed. Install gh and run: gh auth login --hostname ${releaseSource.host}. Check your network and repository access, then try again.`,
    );
  }
};
export const MAX_RELEASE_NOTES = 250_000;
/** GitHub stores the visible changelog in the release description (`body`). */
export function releaseNotes(body: unknown) {
  if (body === undefined || body === null) return "";
  if (typeof body !== "string") throw new Error("Invalid GitHub release description.");
  if (body.length > MAX_RELEASE_NOTES)
    throw new Error("The GitHub release description is too long to display.");
  return body;
}
export interface AvailableUpdate {
  version: string;
  tag: string;
  asset: string;
  /** Markdown from the release description. Absent on updates selected before this field existed. */
  notes?: string;
}
export function selectUpdate(
  value: unknown,
  current: string,
  target: DesktopTarget,
): AvailableUpdate | undefined {
  if (!value || typeof value !== "object")
    throw new Error("Invalid GitHub release response.");
  const release = value as Record<string, unknown>;
  if (release.draft || release.prerelease) return;
  if (
    typeof release.tag_name !== "string" ||
    !/^v\d+\.\d+\.\d+$/.test(release.tag_name)
  )
    throw new Error("Latest release does not use a stable vX.Y.Z tag.");
  const version = release.tag_name.slice(1);
  if (!newerVersion(version, current)) return;
  const asset = updateBundleName(version, target);
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const ready = (name: string, limit: number) =>
    assets.some(
      (item) =>
        item &&
        typeof item === "object" &&
        item.name === name &&
        item.state === "uploaded" &&
        Number.isSafeInteger(item.size) &&
        item.size > 0 &&
        item.size <= limit,
    );
  if (!ready(asset, 2 * 1024 ** 3) || !ready(checksumFile, 64 * 1024))
    throw new Error(
      `The latest release is missing a complete ${target} bundle or its checksums.`,
    );
  return { version, tag: release.tag_name, asset, notes: releaseNotes(release.body) };
}
export function expectedChecksum(contents: string, filename: string) {
  const matches = contents
    .split(/\r?\n/)
    .map((line) => /^([a-f0-9]{64}) [ *](.+)$/.exec(line))
    .filter((match) => match?.[2] === filename);
  if (matches.length !== 1)
    throw new Error("The update checksum is missing or ambiguous.");
  return matches[0]![1]!;
}
export async function fileChecksum(file: string) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
}
/** Fetch the description for an installed release, never for a newer available one. */
export async function installedReleaseNotes(
  version: string,
  gh = githubCommand,
  signal?: AbortSignal,
) {
  const stable = releaseVersion(version);
  const output = await gh(
    [
      "api",
      "--hostname",
      releaseSource.host,
      `repos/${releaseSource.owner}/${releaseSource.repo}/releases/tags/v${stable}`,
    ],
    signal,
  );
  const release: unknown = JSON.parse(output);
  if (!release || typeof release !== "object")
    throw new Error("Invalid GitHub release response.");
  const metadata = release as Record<string, unknown>;
  if (
    metadata.draft ||
    metadata.prerelease ||
    metadata.tag_name !== `v${stable}`
  )
    throw new Error("The installed Orc release does not have published notes.");
  return releaseNotes(metadata.body);
}

export async function downloadUpdate(
  update: AvailableUpdate,
  cache: string,
  gh = githubCommand,
  signal?: AbortSignal,
) {
  // Never accept an asset name or destination path directly from release metadata.
  if (
    update.asset !== updateBundleName(update.version, desktopTarget()) ||
    update.tag !== `v${update.version}`
  )
    throw new Error("Unexpected update bundle.");
  await fs.mkdir(cache, { recursive: true, mode: 0o700 });
  const destination = path.join(cache, update.version);
  try {
    const manifest = await fs.readFile(
      path.join(destination, checksumFile),
      "utf8",
    );
    const archive = path.join(destination, update.asset);
    if (
      (await fileChecksum(archive)) === expectedChecksum(manifest, update.asset)
    )
      return archive;
  } catch {
    /* Incomplete or invalid caches are never installed or trusted. */
  }
  const stage = await fs.mkdtemp(path.join(cache, "download-"));
  try {
    await gh(
      [
        "release",
        "download",
        update.tag,
        "--repo",
        repository,
        "--pattern",
        update.asset,
        "--pattern",
        checksumFile,
        "--dir",
        stage,
      ],
      signal,
    );
    const archive = path.join(stage, update.asset);
    const manifest = path.join(stage, checksumFile);
    const archiveStat = await fs.lstat(archive);
    const manifestStat = await fs.lstat(manifest);
    if (
      !archiveStat.isFile() ||
      archiveStat.size === 0 ||
      archiveStat.size > 2 * 1024 ** 3 ||
      !manifestStat.isFile() ||
      manifestStat.size > 64 * 1024
    )
      throw new Error("Invalid downloaded update files.");
    const expected = expectedChecksum(
      await fs.readFile(manifest, "utf8"),
      update.asset,
    );
    if ((await fileChecksum(archive)) !== expected)
      throw new Error(
        "Update checksum verification failed. The download was discarded.",
      );
    try {
      await fs.rename(stage, destination);
      return path.join(destination, update.asset);
    } catch (error) {
      // A previous invalid cache may already exist. Keep the verified download
      // under its unique staging name rather than deleting another directory.
      if (
        ["EEXIST", "ENOTEMPTY"].includes(
          (error as NodeJS.ErrnoException).code ?? "",
        )
      )
        return archive;
      throw error;
    }
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
}
export async function checkLatest(
  current: string,
  target: DesktopTarget,
  gh = githubCommand,
  signal?: AbortSignal,
) {
  const output = await gh(
    [
      "api",
      "--hostname",
      releaseSource.host,
      `repos/${releaseSource.owner}/${releaseSource.repo}/releases?per_page=100`,
    ],
    signal,
  );
  const releases: unknown = JSON.parse(output);
  if (!Array.isArray(releases))
    throw new Error("Invalid GitHub releases response.");
  // GitHub lists draft/prerelease entries too. Choose the newest stable version,
  // never a downgrade, and never silently switch architecture.
  let latest: Record<string, unknown> | undefined;
  for (const candidate of releases) {
    if (
      !candidate ||
      typeof candidate !== "object" ||
      candidate.draft ||
      candidate.prerelease ||
      typeof candidate.tag_name !== "string" ||
      !/^v\d+\.\d+\.\d+$/.test(candidate.tag_name)
    )
      continue;
    if (
      !latest ||
      newerVersion(
        candidate.tag_name.slice(1),
        String(latest.tag_name).slice(1),
      )
    )
      latest = candidate;
  }
  return latest ? selectUpdate(latest, current, target) : undefined;
}
