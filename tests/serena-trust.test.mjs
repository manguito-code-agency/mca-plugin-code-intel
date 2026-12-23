import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runCheck } from "../lib/check.mjs";
import { trustWarning } from "../lib/serena-trust.mjs";
import { runSetup } from "../lib/setup.mjs";
import {
  fakeRepo,
  serenaChoice,
  temporaryFolder,
  write,
} from "./helpers/workspace.mjs";

const KEY = "trusted_project_path_patterns";

const settings = [
  ["no setting at all", "projects: []\n", /has no /],
  ["only a commented one", `# ${KEY}: []\n`, /has no /],
  ["everything trusted", `${KEY}: ["**"]\nprojects: []\n`, /\*\* pattern/],
  ["a list item", `${KEY}:\n  - "**"\n`, /\*\* pattern/],
  ["an unindented item", `${KEY}:\n# note\n- '**'\n`, /\*\* pattern/],
  ["a list over lines", `${KEY}: [\n"/a/**"\n]\n`, /\*\* pattern/],
  ["nothing trusted", `# "**" trusts all\n${KEY}: []\n`, null],
  ["one folder", `${KEY}:\n  - /w/mine\nother: "**"\n`, null],
  ["a trailing note", `${KEY}: [] # not "**"\n`, null],
];

for (const [name, content, expected] of settings) {
  test(`Serena settings with ${name}`, (t) => {
    const home = temporaryFolder(t);
    const file = write(home, ".serena/serena_config.yml", content);
    const warning = trustWarning({ HOME: home });
    if (expected === null) assert.equal(warning, null);
    else assert.match(warning, expected);
    assert.equal(readFileSync(file, "utf8"), content);
  });
}

test("no Serena settings file means no warning", (t) => {
  assert.equal(trustWarning({ HOME: temporaryFolder(t) }), null);
});

test("SERENA_HOME moves the settings file", (t) => {
  const home = temporaryFolder(t);
  write(home, "elsewhere/serena_config.yml", "projects: []\n");
  const env = { HOME: home, SERENA_HOME: join(home, "elsewhere") };
  assert.match(trustWarning(env), /has no /);
});

const chosen = [
  ["with Serena", true, /WARNING: your Serena/],
  ["without Serena", false, /^(?![\s\S]*WARNING)/],
];

for (const [name, serena, expected] of chosen) {
  test(`test command ${name}`, (t) => {
    const root = temporaryFolder(t);
    const home = temporaryFolder(t);
    fakeRepo(root, "a");
    write(home, ".serena/serena_config.yml", "projects: []\n");
    const lines = [];
    runCheck({
      env: {
        MCA_WORKSPACE: root,
        HOME: home,
        ...(serena ? serenaChoice(t) : {}),
      },
      log: (line) => lines.push(line),
      resolve: (program) => `/bin/${program}`,
    });
    assert.match(lines.join("\n"), expected);
  });
}

test("setup warns with Serena and leaves the settings file alone", async (t) => {
  const root = temporaryFolder(t);
  const home = temporaryFolder(t);
  const file = write(home, ".serena/serena_config.yml", "projects: []\n");
  const lines = [];
  await runSetup({
    env: { MCA_WORKSPACE: root, HOME: home, ...serenaChoice(t) },
    log: (line) => lines.push(line),
    resolve: () => null,
    temporary: temporaryFolder(t),
  });
  assert.match(lines.join("\n"), /WARNING: your Serena/);
  assert.equal(readFileSync(file, "utf8"), "projects: []\n");
});
