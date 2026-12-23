import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import {
  addExcludes,
  excludeLines,
  excludeState,
  MAX_EXCLUDE_BYTES,
} from "../lib/exclude.mjs";
import { fakeRepo, temporaryFolder, write } from "./helpers/workspace.mjs";

const BOTH = ".serena/\n.codegraph/\n";
const LINES = excludeLines(true);
const read = (repo) => readFileSync(join(repo, ".git/info/exclude"), "utf8");

const written = [
  ["no exclude file", undefined, BOTH],
  ["an empty file", "", BOTH],
  ["other lines", "*.log\n", `*.log\n${BOTH}`],
  ["no final newline", "*.log", `*.log\n${BOTH}`],
  ["one line there", ".serena/\n", BOTH],
  ["CRLF lines", "a\r\n.codegraph/\r\n", "a\r\n.codegraph/\r\n.serena/\n"],
  ["a commented line", "# .serena/\n", `# .serena/\n${BOTH}`],
  ["a negated line", "!.serena/\n", `!.serena/\n${BOTH}`],
  ["an indented line", "  .serena/\n", `  .serena/\n${BOTH}`],
];

for (const [name, before, after] of written) {
  test(`adds the missing lines once: ${name}`, (t) => {
    const repo = fakeRepo(temporaryFolder(t), "a", before);
    assert.equal(addExcludes(repo, LINES).status, "added");
    assert.equal(addExcludes(repo, LINES).status, "present");
    assert.equal(read(repo), after);
  });
}

const covered = [
  ["exact", BOTH],
  ["without slashes", ".serena\n.codegraph\n"],
  ["anchored", "/.serena/\n/.codegraph\n"],
  ["trailing spaces", ".serena/  \r\n.codegraph/\t\n"],
];

for (const [name, content] of covered) {
  test(`leaves a covered file alone: ${name}`, (t) => {
    const repo = fakeRepo(temporaryFolder(t), "a", content);
    assert.equal(addExcludes(repo, LINES).status, "present");
    assert.equal(read(repo), content);
  });
}

const outside = (root) => write(root, "outside.txt", "keep\n");
const info = (repo) => join(repo, ".git/info");

const refused = [
  [
    "the exclude file is a link",
    /not a plain file/,
    (root, repo) => {
      mkdirSync(info(repo));
      symlinkSync(outside(root), join(info(repo), "exclude"));
    },
  ],
  [
    "the info folder is a link",
    /not a real folder/,
    (root, repo) => {
      outside(root);
      symlinkSync(root, info(repo));
    },
  ],
  [
    "the exclude file has a second name",
    /second name/,
    (root, repo) => {
      mkdirSync(info(repo));
      linkSync(outside(root), join(info(repo), "exclude"));
    },
  ],
  [
    "the exclude file is huge",
    /larger than/,
    (root, repo) => {
      outside(root);
      write(repo, ".git/info/exclude", "x".repeat(MAX_EXCLUDE_BYTES + 1));
    },
  ],
  [
    "the exclude path is a folder",
    /not a plain file/,
    (root, repo) => {
      outside(root);
      mkdirSync(join(info(repo), "exclude"), { recursive: true });
    },
  ],
];

for (const [name, reason, arrange] of refused) {
  test(
    `writes nothing when ${name}`,
    { skip: process.platform === "win32" },
    (t) => {
      const root = temporaryFolder(t);
      const repo = fakeRepo(root, "a");
      arrange(root, repo);
      const result = addExcludes(repo, LINES);
      assert.equal(result.status, "blocked");
      assert.match(result.reason, reason);
      assert.equal(readFileSync(join(root, "outside.txt"), "utf8"), "keep\n");
      assert.equal(existsSync(join(root, "exclude")), false);
    },
  );
}

const readOnlySkip =
  process.platform === "win32" || process.getuid?.() === 0
    ? "needs file permissions"
    : false;

const locked = [
  ["read-only file", "exclude", 0o444, /cannot be written/],
  ["unreadable file", "exclude", 0o000, /cannot be read/],
];

for (const [name, file, mode, reason] of locked) {
  test(`reports a ${name}`, { skip: readOnlySkip }, (t) => {
    const repo = fakeRepo(temporaryFolder(t), "a", "*.log\n");
    const path = join(info(repo), file);
    chmodSync(path, mode);
    const result = addExcludes(repo, LINES);
    chmodSync(path, 0o644);
    assert.equal(result.status, "blocked");
    assert.match(result.reason, reason);
    assert.equal(read(repo), "*.log\n");
  });
}

test("looking does not write", (t) => {
  const repo = fakeRepo(temporaryFolder(t), "a");
  assert.deepEqual(excludeState(repo, LINES).missing, [
    ".serena/",
    ".codegraph/",
  ]);
  assert.equal(existsSync(info(repo)), false);
});

test("asks only for the CodeGraph line without Serena", (t) => {
  const repo = fakeRepo(temporaryFolder(t), "a");
  assert.equal(addExcludes(repo, excludeLines(false)).status, "added");
  assert.equal(read(repo), ".codegraph/\n");
});
