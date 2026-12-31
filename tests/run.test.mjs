import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { OUTPUT_LIMIT, resolveProgram, run, trimmedEnv } from "../lib/run.mjs";
import { temporaryFolder, write } from "./helpers/workspace.mjs";

const posix = { skip: process.platform === "win32" };

function program(folder, path) {
  const file = write(folder, path);
  chmodSync(file, 0o755);
  return file;
}

test("takes a program only from outside the workspace", posix, (t) => {
  const workspace = temporaryFolder(t);
  const outside = temporaryFolder(t);
  program(workspace, "bin/uvx");
  const good = program(outside, "good/uvx");
  write(outside, "links/.keep");
  symlinkSync(join(workspace, "bin/uvx"), join(outside, "links/uvx"));
  const PATH = [
    ".",
    "bin",
    join(workspace, "bin"),
    join(outside, "links"),
    join(outside, "good"),
  ].join(delimiter);
  const find = (value) =>
    resolveProgram("uvx", {
      env: { PATH: value },
      workspace,
      platform: "linux",
    });
  assert.equal(find(PATH), good);
  assert.equal(find(join(workspace, "bin")), null);
});

test("passes on no token or proxy and no relative or workspace PATH", (t) => {
  const workspace = temporaryFolder(t);
  const outside = temporaryFolder(t);
  const env = trimmedEnv(
    {
      PATH: [".", workspace, outside].join(delimiter),
      HOME: "/h",
      NPM_TOKEN: "t",
      HTTPS_PROXY: "p",
      CODEGRAPH_DIR: "d",
    },
    workspace,
    { DO_NOT_TRACK: "1" },
  );
  assert.deepEqual(env, { HOME: "/h", PATH: outside, DO_NOT_TRACK: "1" });
});

const scripts = [
  ["a clean exit", "console.log('ok')", { code: 0, timedOut: false }],
  ["a failure", "process.exit(3)", { code: 3, timedOut: false }],
  ["a hang", "setInterval(() => {}, 1000)", { code: null, timedOut: true }],
];

for (const [name, source, expected] of scripts) {
  test(`run reports ${name}`, posix, async (t) => {
    const { code, timedOut } = await run(process.execPath, ["-e", source], {
      env: {},
      cwd: temporaryFolder(t),
      timeoutMs: expected.timedOut ? 300 : 20_000,
    });
    assert.deepEqual({ code, timedOut }, expected);
  });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  test(`run ends the child and says so on ${signal}`, posix, async (t) => {
    const pending = run(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      {
        env: {},
        cwd: temporaryFolder(t),
        timeoutMs: 20_000,
      },
    );
    process.emit(signal);
    const { code, stopped } = await pending;
    assert.deepEqual({ code, stopped }, { code: null, stopped: true });
  });
}

test("run caps the output", async (t) => {
  const { output } = await run(
    process.execPath,
    ["-e", "process.stdout.write('x'.repeat(200000))"],
    { env: {}, cwd: temporaryFolder(t), timeoutMs: 20_000 },
  );
  assert.equal(output.length, OUTPUT_LIMIT);
});

const orphan = `require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 6000)"], { detached: true, stdio: "inherit" }).unref();`;

const holders = [
  ["exits", orphan, 20_000, { code: 0, timedOut: false }],
  [
    "hangs",
    `${orphan} setInterval(() => {}, 1000);`,
    500,
    { code: null, timedOut: true },
  ],
];

for (const [name, source, timeoutMs, expected] of holders) {
  test(
    `run returns when the child ${name} and a grandchild holds the pipe`,
    posix,
    async (t) => {
      const started = Date.now();
      const { code, timedOut } = await run(process.execPath, ["-e", source], {
        env: {},
        cwd: temporaryFolder(t),
        timeoutMs,
      });
      assert.ok(Date.now() - started < 4000);
      assert.deepEqual({ code, timedOut }, expected);
    },
  );
}
