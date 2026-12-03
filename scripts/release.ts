import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { npm, packageInfo } from "./desktop-common.ts";
import { chooseReleaseVersion, ReleaseCancelled } from "./release-prompt.ts";
import { knownBuildAdvisoryFlag } from "./release-audit.ts";

try {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--dry-run" && arg !== knownBuildAdvisoryFlag))
    throw new Error(`Usage: npm run release -- [--dry-run] [${knownBuildAdvisoryFlag}]`);
  if (!stdin.isTTY || !stdout.isTTY)
    throw new Error(
      "Run npm run release in an interactive terminal. For automation, use npm run desktop:release -- X.Y.Z.",
    );
  const current = (await packageInfo()).version;
  const dryRun = args.includes("--dry-run");
  console.log(
    `Orc ${current} — ${dryRun ? "release preview" : "build and publish to GitHub"}`,
  );
  console.log(
    "Choose patch for bug fixes, minor for new features, or major for breaking changes. Enter q at either prompt to cancel.",
  );
  const readline = createInterface({ input: stdin, output: stdout });
  const cancellation = new AbortController();
  readline.on("SIGINT", () => cancellation.abort());
  readline.on("close", () => cancellation.abort());
  let next: string;
  try {
    next = await chooseReleaseVersion(
      current,
      (question) =>
        readline.question(question, { signal: cancellation.signal }),
      (message) => console.log(message),
    );
  } finally {
    readline.close();
  }
  console.log(
    `\n${dryRun ? "Previewing" : "Building and publishing"} Orc ${next}…`,
  );
  await npm(
    "run",
    "desktop:release",
    "--",
    next,
    ...(dryRun ? ["--dry-run"] : []),
    ...(args.includes(knownBuildAdvisoryFlag) ? [knownBuildAdvisoryFlag] : []),
  );
} catch (error) {
  if (
    error instanceof ReleaseCancelled ||
    (error instanceof Error && error.name === "AbortError")
  ) {
    console.log("\nRelease cancelled before building or publishing.");
    process.exitCode = 130;
  } else {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
