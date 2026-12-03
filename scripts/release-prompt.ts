import { newerVersion, releaseVersion } from "../src/main/release-config.ts";

export class ReleaseCancelled extends Error {
  constructor() {
    super("Release cancelled before building or publishing.");
  }
}

export async function chooseReleaseVersion(
  current: string,
  ask: (question: string) => Promise<string>,
  write: (message: string) => void,
) {
  const [major, minor, patch] = releaseVersion(current).split(".").map(Number);
  const suggestions = {
    patch: `${major}.${minor}.${patch! + 1}`,
    minor: `${major}.${minor! + 1}.0`,
    major: `${major! + 1}.0.0`,
  };
  const answer = async (question: string) => {
    const value = (await ask(question)).trim();
    if (/^(q|quit|cancel)$/i.test(value)) throw new ReleaseCancelled();
    return value;
  };
  let kind: "patch" | "minor" | "major";
  while (true) {
    const choice = (
      await answer(
        `Release type: [1] Patch (${suggestions.patch}), [2] Minor (${suggestions.minor}), [3] Major (${suggestions.major}): `,
      )
    ).toLowerCase();
    if (choice === "1" || choice === "patch") {
      kind = "patch";
      break;
    }
    if (choice === "2" || choice === "minor") {
      kind = "minor";
      break;
    }
    if (choice === "3" || choice === "major") {
      kind = "major";
      break;
    }
    write("Choose 1/patch, 2/minor or 3/major, or enter q to cancel.");
  }
  while (true) {
    const input = await answer(`New version [${suggestions[kind]}]: `);
    try {
      const next = releaseVersion(input || suggestions[kind]);
      const [nextMajor, nextMinor, nextPatch] = next.split(".").map(Number);
      if (!newerVersion(next, current))
        throw new Error("Choose a version newer than the current version.");
      if (
        kind === "patch" &&
        (nextMajor !== major || nextMinor !== minor || nextPatch! <= patch!)
      )
        throw new Error(
          `A patch release must keep major ${major} and minor ${minor}, and increase the patch number.`,
        );
      if (
        kind === "minor" &&
        (nextMajor !== major || nextMinor! <= minor! || nextPatch !== 0)
      )
        throw new Error(
          `A minor release must keep major ${major}, increase the minor number, and end in .0.`,
        );
      if (
        kind === "major" &&
        (nextMajor! <= major! || nextMinor !== 0 || nextPatch !== 0)
      )
        throw new Error(
          "A major release must increase the major number and end in .0.0.",
        );
      return next;
    } catch (error) {
      write(
        error instanceof Error
          ? error.message
          : "Enter a stable X.Y.Z version.",
      );
    }
  }
}
