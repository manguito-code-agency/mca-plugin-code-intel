import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  truncateSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCheck } from "../lib/check.mjs";
import { atLeast, runSetup } from "../lib/setup.mjs";
import {
  fakeRepo,
  serenaChoice,
  temporaryFolder,
  write,
} from "./helpers/workspace.mjs";

const OUTPUT = { uvx: "uvx 0.14.0 (abc)", npx: "11.16.0" };
const DONE = { code: 0, output: "Done", timedOut: false };
const SLOW = { code: null, output: "", timedOut: true };
const status =
  (state, extra = {}, head = {}) =>
  (args) => {
    const answer = {
      initialized: true,
      projectPath: args.at(-1),
      index: { state, ...extra },
      ...head,
    };
    return { ...DONE, output: `note\n${JSON.stringify(answer)}\n` };
  };

const stepOf = (args) =>
  ["--version", "status", "init", "index"].find((step) => args.includes(step));

async function setup(
  t,
  {
    arrange,
    root = temporaryFolder(t),
    env = {},
    missing = [],
    versions = OUTPUT,
    replies = {},
    platform = "darwin",
  },
) {
  const temporary = temporaryFolder(t);
  arrange?.(root);
  const calls = [];
  let text = "";
  const code = await runSetup({
    env: {
      MCA_WORKSPACE: root,
      PATH: "",
      HOME: temporaryFolder(t),
      GITHUB_TOKEN: "t",
      ...env,
    },
    platform,
    temporary,
    log: (...parts) => (text += `${parts.join(" ")}\n`),
    write: (part) => (text += part),
    resolve: (name) => (missing.includes(name) ? null : `/bin/${name}`),
    spawnRun: async (program, args, options) => {
      const step = stepOf(args);
      calls.push({ step, program, args, options });
      if (step === "--version") {
        const output = versions[program.slice("/bin/".length)];
        return { ...DONE, output };
      }
      const reply =
        replies[step] ?? (step === "status" ? status("complete") : DONE);
      return typeof reply === "function" ? reply(args) : reply;
    },
  });
  const of = (step) => calls.filter((call) => call.step === step);
  return { code, root, temporary, text, calls, of };
}

const twoRepos = (root) => {
  fakeRepo(root, "api");
  fakeRepo(root, "app");
  write(root, "app/.codegraph/codegraph.db");
};

test("setup indexes each repo that has no index, with the pinned package", async (t) => {
  const run = await setup(t, { arrange: twoRepos });
  assert.equal(run.code, 0);
  assert.equal(run.of("init").length, 1);
  const [{ program, args, options }] = run.of("init");
  assert.equal(program, "/bin/npx");
  assert.deepEqual(args, [
    `--prefix=${options.cwd}`,
    "-y",
    "@colbymchenry/codegraph@1.6.7",
    "init",
    "--local-only",
    join(run.root, "api"),
  ]);
  assert.equal(options.env.DO_NOT_TRACK, "1");
  assert.equal(options.env.CODEGRAPH_FORCE_WATCH, "1");
  assert.equal(options.env.GITHUB_TOKEN, undefined);
  assert.ok(options.cwd.startsWith(run.temporary));
  assert.deepEqual(readdirSync(run.temporary), []);
  assert.match(run.text, /^ {2}api: .*indexing\.\.\. indexed$/m);
  assert.match(run.text, /^ {2}app: .*already indexed$/m);
  assert.ok(existsSync(join(run.root, "api/.git/info/exclude")));
});

test("every npx run is pinned away from planted packages", async (t) => {
  const run = await setup(t, { arrange: twoRepos });
  const started = run.calls.filter((call) => call.step !== "--version");
  assert.equal(started.length, 2);
  for (const { args, options } of started) {
    assert.equal(args[0], `--prefix=${options.cwd}`);
  }
});

test("a run stopped partway is indexed again, not called done", async (t) => {
  const first = await setup(t, {
    arrange: (root) => fakeRepo(root, "a"),
    replies: { init: SLOW },
  });
  assert.equal(first.code, 1);
  write(first.root, "a/.codegraph/codegraph.db");
  const second = await setup(t, {
    root: first.root,
    replies: { status: status("indexing") },
  });
  assert.equal(second.code, 0);
  assert.deepEqual(second.of("index")[0].args.slice(3), [
    "index",
    join(first.root, "a"),
  ]);
  assert.doesNotMatch(second.text, /already indexed/);
});

const indexed = (root) => {
  fakeRepo(root, "a");
  write(root, "a/.codegraph/codegraph.db");
};

const ofRepo =
  (path, content = "") =>
  (root) => {
    fakeRepo(root, "a");
    write(root, `a/${path}`, content);
  };

const planted = [
  [
    "a committed file under .codegraph/ and no index",
    ofRepo(".git/index", "DIRC\0\0\0\x02.codegraph/config.json\0"),
    (root) => write(root, "a/.codegraph/config.json", "{}"),
    /committed in git/,
  ],
  [
    "an index that is a folder",
    ofRepo(".codegraph/codegraph.db/x"),
    () => {},
    /not a plain file/,
  ],
  [
    "an index that is a link",
    ofRepo(".codegraph/.keep"),
    (root) =>
      symlinkSync("../../other", join(root, "a/.codegraph/codegraph.db")),
    /holds a link/,
  ],
  [
    "a link beside the index",
    ofRepo(".codegraph/codegraph.db"),
    (root) =>
      symlinkSync("../../other", join(root, "a/.codegraph/codegraph.db-wal")),
    /holds a link/,
  ],
];

for (const platform of ["darwin", "win32"]) {
  for (const [name, first, second, expected] of planted) {
    test(
      `setup on ${platform} skips ${name}`,
      { skip: process.platform === "win32" },
      async (t) => {
        const run = await setup(t, {
          platform,
          arrange: (root) => {
            first(root);
            second(root);
          },
        });
        assert.equal(run.code, 1);
        assert.match(run.text, expected);
        assert.equal(run.of("init").length + run.of("index").length, 0);
      },
    );
  }
}

const states = [
  ["complete", status("complete"), 0, 0],
  ["partial", status("partial"), 1, 0],
  ["failed", status("failed"), 1, 0],
  ["unmarked", status(null), 1, 0],
  ["unreadable", { ...DONE, code: 1 }, 1, 0],
  ["garbled", { ...DONE, output: "{nope" }, 1, 0],
  ["being rebuilt", status("indexing", { rebuildInProgress: true }), 0, 1],
];

for (const [name, reply, rebuilds, code] of states) {
  test(`setup on an index that is ${name}`, async (t) => {
    const run = await setup(t, {
      arrange: indexed,
      replies: { status: reply },
    });
    assert.equal(run.code, code);
    assert.equal(run.of("index").length, rebuilds);
  });
}

test("setup flags an index that came with the repo", async (t) => {
  const run = await setup(t, {
    arrange: (root) => {
      indexed(root);
      write(root, "a/.git/index", "DIRC\0.codegraph/codegraph.db\0");
    },
  });
  assert.equal(run.code, 1);
  assert.match(run.text, /committed in git/);
  assert.equal(run.calls.length, 1);
});

function nested(root) {
  const file = "a/packages/web/.codegraph/config.json";
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: join(root, "a"),
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
    });
  indexed(root);
  write(root, file, "{}");
  git("init", "-q");
  git("add", "-f", "packages");
}

test("a committed .codegraph/ deeper in a repo does not stop setup", async (t) => {
  const run = await setup(t, {
    arrange: nested,
    replies: { status: status("complete") },
  });
  assert.equal(run.code, 0);
  assert.match(run.text, /already indexed/);
});

const gitIndex = (content) => (root) => write(root, "a/.git/index", content);

const unsure = [
  [
    "a folder written in other case",
    gitIndex("DIRC\0\0\0\x02.CodeGraph/codegraph.db\0"),
    /committed in git/,
  ],
  [
    "a file written in other case",
    gitIndex("DIRC\0\0\0\x02.codegraph/CodeGraph.DB\0"),
    /committed in git/,
  ],
  [
    "a version 4 git index",
    gitIndex("DIRC\0\0\0\x04graph.db\0"),
    /could not be checked/,
  ],
  [
    "an oversized git index",
    (root) => truncateSync(gitIndex("DIRC")(root), 67_108_865),
    /could not be checked/,
  ],
];

for (const [name, arrange, expected] of unsure) {
  test(`setup never calls ${name} already indexed`, async (t) => {
    const run = await setup(t, {
      arrange: (root) => {
        indexed(root);
        arrange(root);
      },
    });
    assert.equal(run.code, 1);
    assert.match(run.text, expected);
    assert.doesNotMatch(run.text, /already indexed/);
    assert.equal(run.calls.length, 1);
  });
}

const foreign = [
  ["is not initialized", { initialized: false }],
  ["answers for the parent folder", { projectPath: tmpdir() }],
  ["names no folder", { projectPath: undefined }],
];

for (const [name, head] of foreign) {
  test(`setup runs init when the status ${name}`, async (t) => {
    const run = await setup(t, {
      arrange: indexed,
      replies: { status: status("complete", {}, head) },
    });
    assert.equal(run.of("init").length, 1);
    assert.equal(run.of("index").length, 0);
    assert.doesNotMatch(run.text, /already indexed/);
  });
}

test("setup handles a workspace that is one repo", async (t) => {
  const run = await setup(t, {
    arrange: (root) => write(root, ".git/HEAD", "ref: refs/heads/main\n"),
  });
  assert.equal(run.of("init")[0].args.at(-1), run.root);
  assert.match(run.text, /Repos: 1/);
});

const empty = [
  ["without a repo", { arrange: () => {} }, /Nothing was indexed/],
  [
    "on Windows",
    { arrange: (r) => fakeRepo(r, "a"), platform: "win32" },
    /npx/,
  ],
];

for (const [name, options, why] of empty) {
  test(`setup ${name} says nothing was indexed, not ready`, async (t) => {
    const run = await setup(t, options);
    assert.equal(run.code, 0);
    assert.match(run.text, why);
    assert.match(run.text, /code-intel: nothing was indexed/);
    assert.doesNotMatch(run.text, /is ready/);
  });
}

test("setup names the exclude lines it adds", async (t) => {
  const run = await setup(t, { arrange: twoRepos });
  assert.match(run.text, /api: added \.codegraph\/ to \.git\/info\/exclude;/);
});

test("a temporary folder that stays is named, not a crash", async (t) => {
  if (process.platform === "win32" || process.getuid() === 0) return t.skip();
  let locked;
  t.after(() => chmodSync(locked, 0o755));
  const run = await setup(t, {
    arrange: twoRepos,
    replies: {
      init: (args) => {
        locked = join(args[0].slice("--prefix=".length), "locked");
        write(locked, "file");
        chmodSync(locked, 0);
        return DONE;
      },
    },
  });
  assert.equal(run.code, 0);
  assert.match(run.text, /could not remove the temporary folder/);
});

const shown = [
  /^Tools and licences.*here\):$/m,
  /CodeGraph, @colbymchenry\/codegraph@1\.6\.7: MIT/,
  /\.git\/info\/exclude/,
  /Download: .*about 300 MB/,
  /Repos: 2/,
  /^code-intel setup$/m,
  /code-intel is ready/,
];

const serenaShown = [
  /GPL-3\.0-or-later/,
  /serena-agent==2\.1\.0/,
  /~\/\.serena\//,
  /can run its build files/,
  /uvx: ok/,
];

test("setup with CodeGraph alone never names or checks Serena", async (t) => {
  const run = await setup(t, { arrange: twoRepos });
  shown.forEach((pattern) => assert.match(run.text, pattern));
  assert.doesNotMatch(run.text, /serena|uvx/i);
  assert.equal(run.of("--version").length, 1);
});

test("setup with Serena shows its licence, writes and risk", async (t) => {
  const run = await setup(t, { arrange: twoRepos, env: serenaChoice(t) });
  [...shown, ...serenaShown].forEach((pattern) =>
    assert.match(run.text, pattern),
  );
});

const oldNpx = { ...OUTPUT, npx: "8.12.1" };
const failures = [
  [
    "uvx missing",
    { missing: ["uvx"], serena: true },
    /uvx: not found\..*brew install uv/,
    1,
  ],
  ["npx missing", { missing: ["npx"] }, /skipped: npx is not usable/, 0],
  [
    "an npx that runs folder names",
    { versions: oldNpx },
    /9\.0\.0 or newer/,
    0,
  ],
  [
    "a failed index",
    {
      replies: {
        init: { ...DONE, code: 1, output: "a\n\u001b[31mboom\u001b[0m\n" },
      },
    },
    /api: .*not indexed: boom$/m,
    1,
  ],
  ["a slow index", { replies: { init: SLOW } }, /stopped at the time limit/, 1],
];

for (const [name, { serena, ...options }, expected, inits] of failures) {
  test(`setup reports ${name}`, async (t) => {
    const env = serena ? serenaChoice(t) : {};
    const run = await setup(t, { arrange: twoRepos, env, ...options });
    assert.equal(run.code, 1);
    assert.match(run.text, expected);
    assert.equal(run.of("init").length, inits);
  });
}

test(
  "setup does not index through links",
  { skip: process.platform === "win32" },
  async (t) => {
    const other = temporaryFolder(t);
    const run = await setup(t, {
      arrange: (root) => {
        fakeRepo(root, "a");
        symlinkSync(other, join(root, "a/.codegraph"));
      },
    });
    assert.equal(run.code, 1);
    assert.equal(run.of("init").length, 0);
    assert.match(run.text, /\.codegraph is not a real folder/);
  },
);

const thrown = () => {
  throw new Error("cannot start");
};

const oneBad = [
  ["fails", { ...DONE, code: 1, output: "boom" }, /api: .*not indexed: boom$/m],
  ["cannot start", thrown, /api: .*not indexed: cannot start$/m],
];

for (const [name, first, expected] of oneBad) {
  test(`one repo that ${name} does not stop the others`, async (t) => {
    const run = await setup(t, {
      arrange: (root) => {
        fakeRepo(root, "api");
        fakeRepo(root, "web");
      },
      replies: {
        init: (args) =>
          args.at(-1).endsWith("api")
            ? typeof first === "function"
              ? first()
              : first
            : DONE,
      },
    });
    assert.equal(run.code, 1);
    assert.match(run.text, expected);
    assert.match(run.text, /^ {2}web: .*indexing\.\.\. indexed$/m);
  });
}

test("Ctrl-C ends the setup and leaves no temporary folder", async (t) => {
  const run = await setup(t, {
    arrange: twoRepos,
    replies: { init: { ...DONE, code: null, stopped: true } },
  });
  assert.equal(run.code, 130);
  assert.match(run.text, /code-intel: stopped/);
  assert.equal(run.of("status").length, 0);
  assert.deepEqual(readdirSync(run.temporary), []);
});

test("setup on Windows prints the index command and starts no npx", async (t) => {
  const run = await setup(t, { arrange: twoRepos, platform: "win32" });
  assert.equal(run.code, 0);
  assert.equal(run.calls.length, 0);
  assert.match(run.text, /On Windows run this once/);
});

function check(t, { arrange, env = {}, found = true }) {
  const root = temporaryFolder(t);
  arrange(root);
  const lines = [];
  const code = runCheck({
    env: { MCA_WORKSPACE: root, HOME: temporaryFolder(t), ...env },
    platform: "linux",
    log: (...parts) => lines.push(parts.join(" ")),
    resolve: (name) => (found ? `/bin/${name}` : null),
  });
  return { code, root, text: lines.join("\n") };
}

const ready = (root) => fakeRepo(root, "a", ".codegraph/\n");
const worktree = (root) =>
  write(root, "w/.git", "gitdir: /m/.git/worktrees/w\n");

const checks = [
  ["a ready workspace", { arrange: ready }, 0, /a: exclude lines in place/],
  ["a worktree", { arrange: worktree }, 0, /w: skipped, a git worktree/],
  [
    "missing lines",
    { arrange: (root) => fakeRepo(root, "a") },
    1,
    /lines missing: \.codegraph\//,
  ],
  ["missing programs", { arrange: ready, found: false }, 1, /npx: not found/],
];

for (const [name, options, expected, pattern] of checks) {
  test(`test command reports ${name}`, (t) => {
    const run = check(t, options);
    assert.equal(run.code, expected);
    assert.match(run.text, pattern);
  });
}

test("test command names Serena only when it is chosen", (t) => {
  assert.doesNotMatch(check(t, { arrange: ready }).text, /serena|uvx/i);
  const chosen = check(t, { arrange: ready, env: serenaChoice(t) });
  assert.match(chosen.text, /serena: pinned to serena-agent==2\.1\.0/);
  assert.match(chosen.text, /uvx: found/);
});

test("test command changes nothing", (t) => {
  const run = check(t, { arrange: (root) => fakeRepo(root, "a", "x\n") });
  assert.equal(
    readFileSync(join(run.root, "a/.git/info/exclude"), "utf8"),
    "x\n",
  );
});

test("both commands need the kit's workspace", async () => {
  const log = () => {};
  assert.equal(runCheck({ env: {}, log }), 1);
  assert.equal(await runSetup({ env: {}, log }), 1);
});

const versions = [
  ["uvx 0.7.0", "0.7.0", true],
  ["uvx 0.6.9", "0.7.0", false],
  ["uvx 1.0.0", "0.7.0", true],
  ["11.16.0", "7.0.0", true],
  ["no number", "7.0.0", false],
];

for (const [output, min, expected] of versions) {
  test(`version ${output} against ${min}`, () => {
    assert.equal(atLeast(output, min), expected);
  });
}
