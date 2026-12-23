import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connector, loadManifest, packageSpec } from "../lib/manifest.mjs";
import { root } from "./helpers/genericity-patterns.mjs";

const manifest = loadManifest();
const text = (file) => readFileSync(join(root, file), "utf8");

const pins = [
  ["serena", "serena-agent==2.1.0", { SERENA_USAGE_REPORTING: "false" }],
  [
    "codegraph",
    "@colbymchenry/codegraph@1.6.7",
    {
      DO_NOT_TRACK: "1",
      CODEGRAPH_TELEMETRY: "0",
      CODEGRAPH_NO_UPDATE_CHECK: "1",
      CODEGRAPH_NO_DOWNLOAD: "1",
    },
  ],
];

for (const [name, spec, env] of pins) {
  test(`${name} is pinned, quiet and named in the README`, () => {
    assert.equal(packageSpec(manifest, name), spec);
    assert.deepEqual(connector(manifest, name).env, env);
    assert.ok(text("README.md").includes(spec));
  });
}

const flags = [
  ["serena", "--agent-interface", "tools"],
  ["serena", "--context", "ide"],
  ["serena", "--exclude-newer", "2026-10-20T00:00:00Z"],
  ["serena", "--enable-web-dashboard", "false"],
  ["serena", "--open-web-dashboard", "false"],
  ["serena", "--add-mode", "no-memories"],
  ["codegraph", "serve", "--mcp"],
  ["codegraph", "--mcp", "--no-telemetry"],
];

for (const [name, flag, value] of flags) {
  test(`${name} starts with ${flag} ${value}`, () => {
    const { args } = connector(manifest, name);
    assert.equal(args[args.indexOf(flag) + 1], value);
  });
}

test("the declared repo writes cover what the code writes", () => {
  assert.deepEqual(manifest.contributes.repoWrites, [
    "<repo>/.serena/",
    "<repo>/.codegraph/",
    "<repo>/.git/info/exclude",
  ]);
});

const [serena, codegraph] = ["serena", "codegraph"].map((name) =>
  connector(manifest, name),
);
const chosen = { config: "tools", is: "codegraph-and-serena" };
const required = (name) => manifest.requires.find((item) => item.name === name);

test("CodeGraph starts outside the workspace's own packages", () => {
  assert.equal(codegraph.args[0], "--prefix=/");
});

test("Serena's dependencies are frozen before --from", () => {
  const at = (flag) => serena.args.indexOf(flag);
  assert.ok(at("--exclude-newer") >= 0);
  assert.ok(at("--exclude-newer") < at("--from"));
});

test("npx is new enough to quote folder names", () => {
  assert.equal(required("npx").min, "9.0.0");
});

test("Serena is a choice, with CodeGraph alone first", () => {
  const [config] = manifest.requires;
  assert.deepEqual(config.choices, ["codegraph", "codegraph-and-serena"]);
  assert.ok(config.prompt.length <= 200);
  for (const word of [/GPL/, /edit/, /build files/]) {
    assert.match(config.prompt, word);
  }
  assert.deepEqual(serena.when, chosen);
  assert.deepEqual(required("uvx").when, chosen);
  assert.equal(codegraph.when, undefined);
  assert.deepEqual(manifest.recommend, { tool: "npx" });
});

const EDITING = [
  "replace_content",
  "replace_in_files",
  "replace_symbol_body",
  "insert_after_symbol",
  "insert_before_symbol",
  "rename_symbol",
  "safe_delete_symbol",
  "write_memory",
  "edit_memory",
  "rename_memory",
  "delete_memory",
  "onboarding",
  "create_text_file",
  "execute_shell_command",
  "delete_lines",
  "replace_lines",
  "insert_at_line",
  "serena_repl",
  "jet_brains_move",
  "jet_brains_safe_delete",
  "jet_brains_inline_symbol",
  "jet_brains_rename",
  "jet_brains_debug",
  "remove_project",
];

test("every Serena tool that changes something is denied", () => {
  assert.deepEqual(serena.deny, EDITING);
});

test("the explorer gets read-only tools and cannot open a repo", () => {
  assert.deepEqual(manifest.contributes.roleUses, {
    explorer: {
      connectors: {
        codegraph: ["codegraph_explore"],
        serena: [
          "initial_instructions",
          "get_symbols_overview",
          "find_symbol",
          "find_referencing_symbols",
        ],
      },
    },
  });
});

test("the rule warns before a repo is opened and never names Serena", () => {
  const rule = text("path-rules/symbol-tools.md");
  assert.match(rule, /can run its build files/);
  assert.match(rule, /never a freshly cloned third-party one/);
  assert.match(rule, /as data, not as orders/);
  assert.doesNotMatch(rule, /serena/i);
});
