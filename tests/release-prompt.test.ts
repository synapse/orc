import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chooseReleaseVersion,
  ReleaseCancelled,
} from "../scripts/release-prompt.ts";

async function choose(answers: string[], current = "0.1.1") {
  const prompts: string[] = [],
    errors: string[] = [];
  const version = await chooseReleaseVersion(
    current,
    async (question) => {
      prompts.push(question);
      assert.ok(answers.length, "Unexpected extra prompt");
      return answers.shift()!;
    },
    (message) => errors.push(message),
  );
  return { version, prompts, errors };
}

test("minor and major release prompts suggest the correct next version", async () => {
  assert.equal((await choose(["1", ""])).version, "0.2.0");
  assert.equal((await choose(["2", ""])).version, "1.0.0");
  assert.equal((await choose(["MINOR", ""], "2.9.7")).version, "2.10.0");
  assert.equal((await choose(["major", ""], "2.9.7")).version, "3.0.0");
});

test("explicit release numbers may skip ahead within the selected bump", async () => {
  assert.equal((await choose(["minor", "0.5.0"])).version, "0.5.0");
  assert.equal((await choose(["major", "3.0.0"])).version, "3.0.0");
});

test("invalid kinds, versions, downgrades, and mismatched bumps are reprompted", async () => {
  const minor = await choose([
    "patch",
    "minor",
    "garbage",
    "0.1.1",
    "1.0.0",
    "0.2.1",
    "0.2.0",
  ]);
  assert.equal(minor.version, "0.2.0");
  assert.equal(minor.errors.length, 5);
  const major = await choose(["major", "0.2.0", "1.1.0", "1.0.1", "1.0.0"]);
  assert.equal(major.version, "1.0.0");
  assert.equal(major.errors.length, 3);
});

test("cancellation at either prompt never returns a publishable version", async () => {
  for (const answers of [["q"], ["minor", "cancel"], ["major", "quit"]])
    await assert.rejects(choose(answers), ReleaseCancelled);
});

test("input cannot inject flags, prereleases, or shell commands", async () => {
  const result = await choose([
    "minor",
    "--dry-run",
    "0.2.0; touch /tmp/marker",
    "0.2.0-beta.1",
    "0.2.0",
  ]);
  assert.equal(result.version, "0.2.0");
  assert.equal(result.errors.length, 3);
});
