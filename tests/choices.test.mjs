import { test } from "node:test";
import assert from "node:assert/strict";
import { WITH_SERENA, kitContext } from "../lib/kit.mjs";
import { serenaChoice } from "./helpers/workspace.mjs";

const chose = (tools) => ({ MCA_PLUGIN_CHOICES: JSON.stringify({ tools }) });

const rows = [
  ["the workspace chose less", chose("codegraph"), "codegraph"],
  ["no variable", {}, WITH_SERENA],
  ["an unreadable variable", { MCA_PLUGIN_CHOICES: "{" }, WITH_SERENA],
  ["a variable that is no object", { MCA_PLUGIN_CHOICES: "null" }, WITH_SERENA],
  ["a value that is not allowed", chose("serena"), WITH_SERENA],
];

for (const [name, env, tools] of rows) {
  test(`tools with ${name}`, (t) => {
    const found = kitContext({ ...serenaChoice(t), ...env });
    assert.equal(found.choices.tools, tools);
    assert.equal(found.serena, tools === WITH_SERENA);
  });
}

test("the workspace's choice adds Serena without a settings file", () => {
  assert.equal(kitContext(chose(WITH_SERENA)).serena, true);
});
