import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { trackedNames } from "../lib/git-index.mjs";
import { temporaryFolder, write } from "./helpers/workspace.mjs";

const FILES = [
  ".codegraph/config.json",
  "a",
  "docs/my.codegraph/note.txt",
  "packages/web/.codegraph/config.json",
  "src/a-longer-name.ts",
];

function git(folder, ...args) {
  return execFileSync("git", args, {
    cwd: folder,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: folder, GIT_CONFIG_NOSYSTEM: "1" },
  });
}

function repo(t, format) {
  const folder = temporaryFolder(t);
  git(folder, "init", "-q", `--object-format=${format}`);
  for (const file of FILES) write(folder, file, "x");
  git(folder, "add", "-f", ...FILES);
  return folder;
}

const index = (folder) => readFileSync(join(folder, ".git", "index"));

for (const format of ["sha1", "sha256"]) {
  test(`the names of a ${format} repo are the ones git lists`, (t) => {
    const folder = repo(t, format);
    assert.deepEqual(trackedNames(index(folder)), FILES);
    git(folder, "add", "-N", "-f", write(folder, "later.txt", "x"));
    assert.deepEqual(
      trackedNames(index(folder)),
      git(folder, "ls-files").trim().split("\n"),
    );
  });
}

const unread = [
  ["a damaged index", (data) => data.fill(1, 20, 24)],
  ["an empty index", () => Buffer.alloc(0)],
];

for (const [name, change] of unread) {
  test(`${name} gives no names`, (t) => {
    assert.equal(trackedNames(change(index(repo(t, "sha1")))), null);
  });
}

test("a version 4 index gives no names", (t) => {
  const folder = repo(t, "sha1");
  git(folder, "update-index", "--index-version", "4");
  assert.equal(trackedNames(index(folder)), null);
});
