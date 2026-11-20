export const releaseSource = {
  host: "github.com",
  owner: "synapse",
  repo: "orc",
} as const;
export const repository = `${releaseSource.host}/${releaseSource.owner}/${releaseSource.repo}`;
export const repositoryUrl = `https://${repository}`;
export const checksumFile = "SHA256SUMS";
export function releaseVersion(value: string): string {
  if (
    !/^\d+\.\d+\.\d+$/.test(value) ||
    value.split(".").some((part) => String(Number(part)) !== part)
  )
    throw new Error(
      "Use a stable version such as 0.1.1 (no prerelease suffix).",
    );
  return value;
}
export function newerVersion(candidate: string, current: string) {
  const next = releaseVersion(candidate).split(".").map(Number);
  const previous = releaseVersion(current).split(".").map(Number);
  for (let index = 0; index < 3; index++) {
    if (next[index] !== previous[index]) return next[index]! > previous[index]!;
  }
  return false;
}
export type DesktopTarget = "mac-arm64" | "win-x64";
export function desktopTarget(
  platform = process.platform,
  arch = process.arch,
): DesktopTarget {
  if (platform === "darwin" && arch === "arm64") return "mac-arm64";
  if (platform === "win32" && arch === "x64") return "win-x64";
  throw new Error(
    "Desktop builds support Apple Silicon macOS and Windows x64 only.",
  );
}
export function bundleName(
  version: string,
  target: DesktopTarget,
  extension = "zip",
) {
  releaseVersion(version);
  if (!(
    (target === "mac-arm64" && ["zip", "dmg"].includes(extension)) ||
    (target === "win-x64" && ["zip", "exe"].includes(extension))
  ))
    throw new Error("Unsupported desktop bundle format or architecture.");
  return `Orc-${version}-${target}.${extension}`;
}
export const updateBundleName = (version: string, target: DesktopTarget) =>
  bundleName(version, target, target === "win-x64" ? "exe" : "zip");
