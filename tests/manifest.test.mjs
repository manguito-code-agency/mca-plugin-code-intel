import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "./helpers/genericity-patterns.mjs";

const beside = ["..", join("..", "..")].map((up) =>
  join(root, up, "manguito-code-agency"),
);
const kit = resolve(
  process.env.MCA_KIT_DIR ?? beside.find(existsSync) ?? beside[0],
);
const library = join(kit, "payload/core/lib/plugins/manifest.mjs");
const loaded = existsSync(library)
  ? await import(pathToFileURL(library).href)
  : null;

function reasonToSkip() {
  if (loaded === null) return "set MCA_KIT_DIR to a kit checkout";
  return loaded.GRANTED_CORE_ROLE === undefined
    ? "this kit has no connector deny or explorer grant yet (needs kit 0.3.1)"
    : false;
}

test("the kit accepts mca-plugin.json", { skip: reasonToSkip() }, () => {
  const { parseManifest } = loaded;
  const parsed = parseManifest(readFileSync(join(root, "mca-plugin.json")));
  assert.equal(parsed.reason, undefined);
  assert.equal(parsed.ok, true);
});

test("setup starts by itself and the safe choice is marked", () => {
  const manifest = JSON.parse(
    readFileSync(join(root, "mca-plugin.json"), "utf8"),
  );
  const [config] = manifest.requires;
  assert.equal(manifest.afterInstall, "setup");
  assert.equal(manifest.minKit, "0.3.8");
  assert.equal(config.default, "codegraph");
  assert.deepEqual(Object.keys(config.labels), config.choices);
  assert.match(config.labels["codegraph-and-serena"], /GPL.*downloads/);
  for (const label of Object.values(config.labels)) {
    assert.match(label, /300 MB.*index/);
    assert.ok(label.length <= 80, label);
  }
});

test("package.json and mca-plugin.json carry one version", () => {
  const version = (file) =>
    JSON.parse(readFileSync(join(root, file), "utf8")).version;
  assert.equal(version("mca-plugin.json"), version("package.json"));
});
