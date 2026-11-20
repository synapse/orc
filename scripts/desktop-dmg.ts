import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { capture } from "./desktop-common.ts";
import { setTimeout as delay } from "node:timers/promises";

export async function createMacDmg(
  app: string,
  artifact: string,
  volumeName: string,
  execute: (args: string[]) => Promise<void> = async (args) => {
    await capture("/usr/bin/hdiutil", args, { maxBuffer: 4 * 1024 * 1024 });
  },
  pause: (milliseconds: number) => Promise<void> = delay,
) {
  const run = async (args: string[]) => {
    for (let attempt = 0; ; attempt++) {
      try {
        await execute(args);
        return;
      } catch (error) {
        const failure = error as NodeJS.ErrnoException & { stderr?: string };
        const busy = ['EAGAIN', 'EBUSY'].includes(failure.code ?? '') ||
          /resource temporarily unavailable|resource busy|device busy/i.test(`${failure.message ?? ''}\n${failure.stderr ?? ''}`);
        if (!busy || attempt >= 4) throw error;
        const milliseconds = 500 * 2 ** attempt;
        console.warn(`hdiutil ${args[0]} is temporarily busy; retrying in ${milliseconds}ms (${attempt + 2}/5)…`);
        await pause(milliseconds);
      }
    }
  };
  const output = path.resolve(artifact);
  await fs.mkdir(path.dirname(output), { recursive: true });
  const temporary = await fs.mkdtemp(path.join(path.dirname(output), ".dmg-"));
  const stage = path.join(temporary, "contents");
  try {
    await fs.mkdir(stage);
    await fs.cp(app, path.join(stage, path.basename(app)), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      verbatimSymlinks: true,
    });
    await fs.symlink("/Applications", path.join(stage, "Applications"));
    const image = path.join(temporary, "bundle.dmg");
    console.log(
      "Creating macOS DMG with hdiutil (no mounted customization volume)…",
    );
    await run([
      "create",
      "-ov",
      "-format",
      "UDZO",
      "-volname",
      volumeName,
      "-srcfolder",
      stage,
      image,
    ]);
    await run(["verify", image]);
    await fs.rename(image, output);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
