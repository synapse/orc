import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
export const capture = promisify(execFile);
export const run = (command: string, args: string[], env = process.env) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${command} exited with status ${code}.`)),
    );
  });
export const npm = (...args: string[]) => {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error("Run desktop scripts through npm run.");
  return run(process.execPath, [cli, ...args]);
};
export async function packageInfo() {
  return JSON.parse(await readFile("package.json", "utf8")) as {
    name: string;
    version: string;
  };
}
