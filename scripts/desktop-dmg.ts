import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { capture } from "./desktop-common.ts";
import { setTimeout as delay } from "node:timers/promises";

export interface HdiutilAttachment {
  image: string;
  device: string;
}

/** Parse the text form of `hdiutil info` into attached images and their primary disk device. */
export function hdiutilAttachments(info: string): HdiutilAttachment[] {
  const attachments: HdiutilAttachment[] = [];
  for (const block of info.split(/^=+\s*$/m)) {
    const image = block.match(/^image-path\s*:\s*(.+?)\s*$/m)?.[1];
    const device = block.match(/^(\/dev\/disk\S+)/m)?.[1];
    if (image && device) attachments.push({ image, device });
  }
  return attachments;
}

/** Attached images left behind by earlier failed DMG attempts in this output directory. */
export function staleDmgAttachments(attachments: HdiutilAttachment[], parentDir: string): HdiutilAttachment[] {
  const parent = path.resolve(parentDir);
  return attachments.filter(({ image }) => {
    const directory = path.dirname(image);
    return path.dirname(directory) === parent && path.basename(directory).startsWith(".dmg-");
  });
}

async function releaseDevice(device: string): Promise<void> {
  try {
    await capture("/usr/bin/hdiutil", ["detach", device], { timeout: 20_000 });
  } catch {
    await capture("/usr/bin/hdiutil", ["detach", "-force", device], { timeout: 20_000 });
  }
}

async function hdiutilInfo(): Promise<HdiutilAttachment[]> {
  const { stdout } = await capture("/usr/bin/hdiutil", ["info"], { timeout: 20_000, maxBuffer: 8 * 1024 * 1024 });
  return hdiutilAttachments(String(stdout));
}

/** A failed hdiutil verification can leave its diskimages-helper attached; detach it before retrying. */
async function releaseAttachedImage(image: string): Promise<void> {
  try {
    for (const attachment of (await hdiutilInfo()).filter(item => item.image === image)) {
      await releaseDevice(attachment.device);
    }
  } catch { /* best effort: the retry still fails safely if cleanup itself fails */ }
}

/** Clean up images leaked by a previous failed attempt before creating a new DMG. */
async function releaseStaleDmgImages(parentDir: string): Promise<void> {
  try {
    for (const attachment of staleDmgAttachments(await hdiutilInfo(), parentDir)) {
      await releaseDevice(attachment.device);
    }
  } catch { /* best effort: a real busy/hdiutil failure still reaches the caller */ }
}

export async function createMacDmg(
  app: string,
  artifact: string,
  volumeName: string,
  execute: (args: string[]) => Promise<void> = async (args) => {
    await capture("/usr/bin/hdiutil", args, { maxBuffer: 4 * 1024 * 1024 });
  },
  pause: (milliseconds: number) => Promise<void> = delay,
  releaseImage: (image: string) => Promise<void> = releaseAttachedImage,
) {
  let image = "";
  const run = async (args: string[]) => {
    for (let attempt = 0; ; attempt++) {
      try {
        await execute(args);
        return;
      } catch (error) {
        if (args[0] === "verify" && image) await releaseImage(image);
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
  await releaseStaleDmgImages(path.dirname(output));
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
    image = path.join(temporary, "bundle.dmg");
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
