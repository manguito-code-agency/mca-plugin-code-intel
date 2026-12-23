import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { runHook } from "../lib/hook.mjs";
import { workspaceRepos } from "../lib/repos.mjs";
import {
  fakeRepo,
  serenaChoice,
  temporaryFolder,
  write,
} from "./helpers/workspace.mjs";

const pointers = [
  ["worktree", "gitdir: /x/main/.git/worktrees/w\n", /worktree/],
  ["submodule", "gitdir: ../.git/modules/s\n", /submodule/],
  ["separate folder", "gitdir: /x/store\n", /outside this folder/],
  ["broken file", "hello\n", /does not name/],
];

for (const [name, content, reason] of pointers) {
  test(`skips a .git file with a reason: ${name}`, (t) => {
    const root = temporaryFolder(t);
    write(root, "child/.git", content);
    const [repo] = workspaceRepos(root);
    assert.equal(repo.kind, "pointer");
    assert.match(repo.reason, reason);
    assert.equal(runHook({ MCA_WORKSPACE: root }), "");
    assert.equal(readFileSync(join(root, "child/.git"), "utf8"), content);
  });
}

test("follows no link", { skip: process.platform === "win32" }, (t) => {
  const root = temporaryFolder(t);
  const other = temporaryFolder(t);
  fakeRepo(other, "real");
  symlinkSync(join(other, "real"), join(root, "linked-folder"));
  mkdirSync(join(root, "linked-git"));
  symlinkSync(join(other, "real/.git"), join(root, "linked-git/.git"));
  assert.deepEqual(
    workspaceRepos(root).map(({ name, kind }) => [name, kind]),
    [["linked-git", "unsafe"]],
  );
  assert.equal(runHook({ MCA_WORKSPACE: root }), "");
  assert.equal(existsSync(join(other, "real/.git/info")), false);
});

test("lists only git folders directly under the workspace", (t) => {
  const root = temporaryFolder(t);
  fakeRepo(root, "b");
  fakeRepo(root, "a");
  fakeRepo(root, "plain/nested");
  write(root, "file.txt");
  write(root, "empty-git/.git/config");
  assert.deepEqual(
    workspaceRepos(root).map((repo) => repo.name),
    ["a", "b"],
  );
});

const names = [
  "with space",
  "-dash",
  "ünï",
  "a'\"$(x)",
  "line\nbreak",
  "esc\u001b[31m",
];

test(
  "handles odd names and keeps them harmless in the message",
  { skip: process.platform === "win32" },
  (t) => {
    const root = temporaryFolder(t);
    names.forEach((name) => fakeRepo(root, name));
    const { systemMessage } = JSON.parse(runHook({ MCA_WORKSPACE: root }));
    assert.doesNotMatch(systemMessage, /\p{Cc}/u);
    for (const name of names) {
      assert.ok(existsSync(join(root, name, ".git/info/exclude")), name);
    }
  },
);

test("twenty repos: one message, then silence, fast", (t) => {
  const root = temporaryFolder(t);
  Array.from({ length: 20 }, (_, i) => fakeRepo(root, `r${100 + i}`));
  write(root, "r100/.gitignore", "keep\n");
  const started = Date.now();
  assert.match(runHook({ MCA_WORKSPACE: root }), /r100, .* and 12 more/);
  assert.equal(runHook({ MCA_WORKSPACE: root }), "");
  assert.ok(Date.now() - started < 2000);
  assert.equal(readFileSync(join(root, "r100/.gitignore"), "utf8"), "keep\n");
});

const quiet = [
  ["no workspace given", {}],
  ["a workspace that is gone", { MCA_WORKSPACE: "/no/such/folder" }],
];

for (const [name, env] of quiet) {
  test(`hook stays silent with ${name}`, () => {
    assert.equal(runHook(env), "");
  });
}

const own = (root) => write(root, ".git/HEAD", "ref: refs/heads/main\n");
const exclude = (root) => join(root, ".git/info/exclude");

const oneRepo = [
  ["a repo with plain folders", (root) => write(root, "src/a.js")],
  [
    "a repo with a submodule",
    (root) => write(root, "lib/.git", "gitdir: ../.git/modules/lib\n"),
  ],
];

for (const [name, arrange] of oneRepo) {
  test(`treats the workspace as a repo: ${name}`, (t) => {
    const root = temporaryFolder(t);
    own(root);
    arrange(root);
    assert.equal(workspaceRepos(root)[0].path, root);
    assert.match(runHook({ MCA_WORKSPACE: root }), /added \.codegraph\//);
    assert.equal(readFileSync(exclude(root), "utf8"), ".codegraph/\n");
  });
}

test("leaves the workspace alone when it holds child repos", (t) => {
  const root = temporaryFolder(t);
  own(root);
  fakeRepo(root, "a");
  runHook({ MCA_WORKSPACE: root });
  assert.equal(existsSync(exclude(root)), false);
});

test("the hook adds the Serena line only when Serena is chosen", (t) => {
  const root = temporaryFolder(t);
  const repo = fakeRepo(root, "a");
  const read = () => readFileSync(exclude(repo), "utf8");
  assert.doesNotMatch(runHook({ MCA_WORKSPACE: root }), /serena/);
  assert.equal(read(), ".codegraph/\n");
  runHook({ MCA_WORKSPACE: root, ...serenaChoice(t) });
  assert.equal(read(), ".codegraph/\n.serena/\n");
});
