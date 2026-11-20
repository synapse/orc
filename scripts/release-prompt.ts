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
  const [major, minor] = releaseVersion(current).split(".").map(Number);
  const suggestions = {
    minor: `${major}.${minor! + 1}.0`,
    major: `${major! + 1}.0.0`,
  };
  const answer = async (question: string) => {
    const value = (await ask(question)).trim();
    if (/^(q|quit|cancel)$/i.test(value)) throw new ReleaseCancelled();
    return value;
  };
  let kind: "minor" | "major";
  while (true) {
    const choice = (
      await answer(
        `Release type: [1] Minor (${suggestions.minor}), [2] Major (${suggestions.major}): `,
      )
    ).toLowerCase();
    if (choice === "1" || choice === "minor") {
      kind = "minor";
      break;
    }
    if (choice === "2" || choice === "major") {
      kind = "major";
      break;
    }
    write("Choose 1/minor or 2/major, or enter q to cancel.");
  }
  while (true) {
    const input = await answer(`New version [${suggestions[kind]}]: `);
    try {
      const next = releaseVersion(input || suggestions[kind]);
      const [nextMajor, nextMinor, patch] = next.split(".").map(Number);
      if (!newerVersion(next, current))
        throw new Error("Choose a version newer than the current version.");
      if (
        kind === "minor" &&
        (nextMajor !== major || nextMinor! <= minor! || patch !== 0)
      )
        throw new Error(
          `A minor release must keep major ${major}, increase the minor number, and end in .0.`,
        );
      if (
        kind === "major" &&
        (nextMajor! <= major! || nextMinor !== 0 || patch !== 0)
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
