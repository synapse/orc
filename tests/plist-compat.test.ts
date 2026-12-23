import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const plistXml = '<?xml version="1.0"?><plist version="1.0"><dict><key>name</key><string>Orc</string></dict></plist>';

test("the plist compatibility package exposes parse and build to CommonJS and ESM build tools", async () => {
  const require = createRequire(import.meta.url);
  const commonjs = require("../vendor/plist-compat/index.cjs");
  assert.deepEqual(commonjs.parse(plistXml), { name: "Orc" });
  assert.match(commonjs.build({ name: "Orc" }), /<string>Orc<\/string>/);

  const esm = await import(pathToFileURL(path.join(root, "vendor/plist-compat/index.mjs")).href);
  assert.deepEqual(esm.default.parse(plistXml), { name: "Orc" });
  assert.match(esm.build({ name: "Orc" }), /<string>Orc<\/string>/);
});

test("the lockfile cannot resolve an unpatched plist version", () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
  const unsafe = Object.entries(lock.packages as Record<string, { version?: string }>)
    .filter(([location, entry]) => location.endsWith("/node_modules/plist") && entry.version && Number(entry.version.split(".")[0]) < 5);
  assert.deepEqual(unsafe, []);
  const packages = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(packages.overrides.plist, "file:vendor/plist-compat");
});
