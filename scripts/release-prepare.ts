import { promises as fs } from "node:fs";
import path from "node:path";

export async function prepareRelease(
  root: string,
  bump: () => Promise<void>,
  prepare: () => Promise<void>,
) {
  const files = ["package.json", "package-lock.json"].map(name => path.join(root, name));
  const original = await Promise.all(files.map(file => fs.readFile(file)));
  await bump();
  const bumped = await Promise.all(files.map(file => fs.readFile(file)));
  try {
    await prepare();
  } catch (error) {
    const current = await Promise.all(files.map(file => fs.readFile(file)));
    if (current.every((content, index) => content.equals(bumped[index]!))) {
      await Promise.all(files.map((file, index) => fs.writeFile(file, original[index]!)));
      console.warn("Release preparation failed; restored the previous package versions.");
    } else {
      console.warn("Release preparation failed; package files changed during preparation. Preserved them for manual recovery.");
    }
    throw error;
  }
}
